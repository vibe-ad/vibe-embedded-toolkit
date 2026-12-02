import { readAdvertisers } from './claims.js';
import { AccountAccessNotSetError, ExternalTokenDeniedError, VibeApiError } from './errors.js';
import { TokenCache } from './token-cache.js';
import type {
  AccessToken,
  Account,
  AccountAccess,
  AdvertiserAccess,
  ExternalIdentity,
  ExternalToken,
  VibeServerClientConfig,
} from './types.js';
import { assertAccountId, assertExtId } from './validation.js';

const API_REVISION = '2027-01-01';

// Vibe removes these from every sub-token, so they are not requested for one by default.
const APP_TOKEN_ONLY_SCOPES = new Set(['account:read', 'account:write']);

// The authorization server answers invalid_request for an audience the client may not request,
// and access_denied when the token hook refuses the identity or the account.
const DENIED_TOKEN_ERRORS = new Set(['invalid_request', 'access_denied']);

// Without an answer by then, a request fails rather than holding every caller sharing it.
const REQUEST_TIMEOUT_MS = 30_000;

interface TokenResponse {
  access_token: string;
  expires_in: number;
  scope?: string;
}

interface AccountResponse {
  id: number;
  name: string;
}

interface ExternalIdentityResponse {
  ext_id: string;
  accounts: { account_id: number; advertisers: AdvertiserAccess }[];
}

// Holds the app's client secret: server-side only, never in a browser.
export class VibeServerClient {
  readonly #clientId: string;
  readonly #clientSecret: string;
  readonly #baseUrl: string;
  readonly #scopes: readonly string[];
  readonly #defaultExternalScopes: readonly string[];
  readonly #appTokens = new TokenCache<AccessToken>();
  readonly #externalTokens = new TokenCache<ExternalToken>();

  constructor(config: VibeServerClientConfig) {
    this.#clientId = requireString(config.clientId, 'clientId');
    this.#clientSecret = requireString(config.clientSecret, 'clientSecret');
    this.#baseUrl = parseBaseUrl(requireString(config.baseUrl, 'baseUrl'));
    this.#scopes = parseScopes(config.scopes, 'VibeServerClient: scopes');
    this.#defaultExternalScopes = this.#scopes.filter((scope) => !APP_TOKEN_ONLY_SCOPES.has(scope));
  }

  async getAppToken(): Promise<AccessToken> {
    return this.#appTokens.get('app', () => this.#requestToken(this.#scopes));
  }

  // Without options.scopes, the sub-token requests the config scopes other than account:*.
  async getExternalToken(extId: string, accountId: number, options?: { scopes?: string[] }): Promise<ExternalToken> {
    assertExtId(extId);
    assertAccountId(accountId);
    const scopes = options?.scopes === undefined ? this.#defaultExternalScopes : this.#narrowScopes(options.scopes);
    if (scopes.length === 0) {
      throw new TypeError('getExternalToken: the config has no scope a sub-token can carry (account:* are app-only)');
    }
    return this.#externalTokens.get(`${extId}/${accountId}/${scopes.join(' ')}`, () =>
      this.#requestExternalToken(extId, accountId, scopes),
    );
  }

  async listAccounts(): Promise<Account[]> {
    const accounts = await this.#api<AccountResponse[]>('GET', '/accounts');
    return accounts.map((account) => ({ accountId: account.id, name: account.name }));
  }

  // Multi-tenant apps only. With extId, a failed grant throws AccountAccessNotSetError
  // with the new accountId, so the caller retries setAccountAccess, not createAccount.
  async createAccount(input: { name: string; extId?: string }): Promise<{ accountId: number }> {
    if (input.extId !== undefined) {
      assertExtId(input.extId);
    }
    const account = await this.#api<AccountResponse>('POST', '/accounts', { name: input.name });
    if (input.extId !== undefined) {
      try {
        await this.setAccountAccess(input.extId, account.id, { advertisers: ['*'] });
      } catch (error) {
        throw new AccountAccessNotSetError(account.id, input.extId, { cause: error });
      }
    }
    return { accountId: account.id };
  }

  async setAccountAccess(
    extId: string,
    accountId: number,
    access: { advertisers: AdvertiserAccess },
  ): Promise<ExternalIdentity> {
    assertExtId(extId);
    assertAccountId(accountId);
    try {
      const identity = await this.#api<ExternalIdentityResponse>(
        'PUT',
        `/external-identities/${extId}/accounts/${accountId}`,
        { advertisers: access.advertisers },
      );
      return toExternalIdentity(identity);
    } finally {
      this.#forgetTokens(extId);
    }
  }

  async removeAccountAccess(extId: string, accountId: number): Promise<void> {
    assertExtId(extId);
    assertAccountId(accountId);
    try {
      await this.#api<void>('DELETE', `/external-identities/${extId}/accounts/${accountId}`);
    } finally {
      this.#forgetTokens(extId);
    }
  }

  async getExternalIdentity(extId: string): Promise<ExternalIdentity | null> {
    assertExtId(extId);
    try {
      return toExternalIdentity(await this.#api<ExternalIdentityResponse>('GET', `/external-identities/${extId}`));
    } catch (error) {
      // A gateway route_not_found means the route is missing, not the identity.
      if (error instanceof VibeApiError && error.status === 404 && error.type !== 'route_not_found') {
        return null;
      }
      throw error;
    }
  }

  async deleteExternalIdentity(extId: string): Promise<void> {
    assertExtId(extId);
    try {
      await this.#api<void>('DELETE', `/external-identities/${extId}`);
    } finally {
      this.#forgetTokens(extId);
    }
  }

  // Only this process: other processes keep their tokens until they expire.
  #forgetTokens(extId: string): void {
    this.#externalTokens.deleteWhere((key) => key.startsWith(`${extId}/`));
  }

  #narrowScopes(scopes: string[]): readonly string[] {
    const narrowed = parseScopes(scopes, 'getExternalToken: scopes');
    const outside = narrowed.filter((scope) => !this.#scopes.includes(scope));
    if (outside.length > 0) {
      throw new TypeError(`getExternalToken: scopes must be among the client's scopes, got ${outside.join(', ')}`);
    }
    return narrowed;
  }

  async #requestExternalToken(extId: string, accountId: number, scopes: readonly string[]): Promise<ExternalToken> {
    let token: AccessToken;
    try {
      token = await this.#requestToken(scopes, `${this.#baseUrl}/external/${extId}/${accountId}`);
    } catch (error) {
      if (error instanceof VibeApiError && DENIED_TOKEN_ERRORS.has(error.type)) {
        throw new ExternalTokenDeniedError(extId, accountId, { cause: error });
      }
      throw error;
    }
    return { ...token, extId, accountId, advertisers: readAdvertisers(token.accessToken) };
  }

  async #requestToken(scopes: readonly string[], audience?: string): Promise<AccessToken> {
    const body = new URLSearchParams({ grant_type: 'client_credentials', scope: scopes.join(' ') });
    if (audience !== undefined) {
      body.set('audience', audience);
    }
    const credentials = `${encodeURIComponent(this.#clientId)}:${encodeURIComponent(this.#clientSecret)}`;
    const response = await fetch(`${this.#baseUrl}/oauth2/token`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${btoa(credentials)}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw await readOAuthError(response);
    }
    const token = (await response.json()) as Partial<TokenResponse>;
    if (typeof token.access_token !== 'string' || typeof token.expires_in !== 'number') {
      throw new VibeApiError(
        response.status,
        'invalid_token_response',
        'The token response has no access_token or expires_in',
      );
    }
    return {
      accessToken: token.access_token,
      // OAuth omits scope when it equals the requested one (RFC 6749 §5.1).
      scopes: typeof token.scope === 'string' ? token.scope.split(' ').filter(Boolean) : [...scopes],
      expiresAt: new Date(Date.now() + token.expires_in * 1000),
    };
  }

  async #api<T>(method: string, path: string, body?: unknown): Promise<T> {
    const token = await this.getAppToken();
    let response = await this.#send(method, path, body, token.accessToken);
    // The cached app token may no longer be accepted (secret rotated, client recreated):
    // retry once with a new one. A 401 means the request was not processed, so a POST is safe too.
    if (response.status === 401) {
      await response.body?.cancel();
      this.#appTokens.delete('app', token);
      response = await this.#send(method, path, body, (await this.getAppToken()).accessToken);
    }
    if (!response.ok) {
      throw await readApiError(response);
    }
    // 204, or a 200 with an empty body (e.g. a DELETE).
    const text = await response.text();
    return (text === '' ? undefined : JSON.parse(text)) as T;
  }

  #send(method: string, path: string, body: unknown, accessToken: string): Promise<Response> {
    return fetch(`${this.#baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'X-Vibe-Revision': API_REVISION,
        Accept: 'application/json',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  }
}

function requireString(value: string, name: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError(`VibeServerClient: ${name} is required`);
  }
  return value;
}

// The external audience is built as {baseUrl}/external and must match the
// gateway's prefix exactly: the URL is normalized (spaces, host case) and a
// trailing slash is removed.
function parseBaseUrl(baseUrl: string): string {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new TypeError(`VibeServerClient: baseUrl is not a URL: ${baseUrl}`);
  }
  if (url.search !== '' || url.hash !== '') {
    throw new TypeError(`VibeServerClient: baseUrl must not have a query or fragment: ${baseUrl}`);
  }
  return url.href.replace(/\/+$/, '');
}

// Sorted and deduplicated, so that the same scopes share one cached token.
function parseScopes(scopes: string[], name: string): readonly string[] {
  if (
    !Array.isArray(scopes) ||
    scopes.length === 0 ||
    scopes.some((scope) => typeof scope !== 'string' || !/^\S+$/.test(scope))
  ) {
    throw new TypeError(`${name} must be a non-empty list of scopes without spaces`);
  }
  return [...new Set(scopes)].sort();
}

function toExternalIdentity(identity: ExternalIdentityResponse): ExternalIdentity {
  return {
    extId: identity.ext_id,
    accounts: identity.accounts.map((account): AccountAccess => ({
      accountId: account.account_id,
      advertisers: account.advertisers,
    })),
  };
}

async function readOAuthError(response: Response): Promise<VibeApiError> {
  const body = await readJson(response);
  const type = typeof body?.['error'] === 'string' ? body['error'] : 'unknown';
  const description = body?.['error_description'];
  const message = typeof description === 'string' ? description : `Token request failed with status ${response.status}`;
  return new VibeApiError(response.status, type, message);
}

async function readApiError(response: Response): Promise<VibeApiError> {
  const body = await readJson(response);
  const error = body?.['error'];
  if (typeof error === 'object' && error !== null) {
    const { type, message } = error as Record<string, unknown>;
    return new VibeApiError(
      response.status,
      typeof type === 'string' ? type : 'unknown',
      typeof message === 'string' ? message : `Request failed with status ${response.status}`,
    );
  }
  return new VibeApiError(response.status, 'unknown', `Request failed with status ${response.status}`);
}

async function readJson(response: Response): Promise<Record<string, unknown> | undefined> {
  try {
    const body: unknown = await response.json();
    return typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}
