import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AccountAccessNotSetError, ExternalTokenDeniedError, VibeApiError } from './errors.js';
import { VibeServerClient } from './vibe-server-client.js';

const config = {
  clientId: 'client-id',
  clientSecret: 's3cr+t/=',
  baseUrl: 'https://api.example.test',
  scopes: ['account:read', 'account:write', 'campaigns:read'],
};

function jwt(claims: Record<string, unknown>): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'RS256' })}.${encode(claims)}.signature`;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

// Without scope, as when the authorization server grants exactly the requested scopes.
function token(claims: Record<string, unknown> = {}): Response {
  return json(200, { access_token: jwt(claims), token_type: 'bearer', expires_in: 1800 });
}

function noContent(): Response {
  return new Response(null, { status: 204 });
}

let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;

function respondWith(...responses: Response[]): void {
  for (const response of responses) {
    fetchMock.mockResolvedValueOnce(response);
  }
}

function call(index: number): { url: string; init: RequestInit } {
  const [url, init] = fetchMock.mock.calls[index] ?? [];
  return { url: String(url), init: init ?? {} };
}

function header(index: number, name: string): string | undefined {
  return (call(index).init.headers as Record<string, string>)[name];
}

function form(index: number): URLSearchParams {
  return call(index).init.body as URLSearchParams;
}

beforeEach(() => {
  fetchMock = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('constructor', () => {
  it.each(['clientId', 'clientSecret', 'baseUrl'] as const)('throws when %s is missing', (key) => {
    expect(() => new VibeServerClient({ ...config, [key]: '' })).toThrow(`${key} is required`);
    expect(() => new VibeServerClient({ ...config, [key]: undefined as unknown as string })).toThrow(
      `${key} is required`,
    );
  });

  it.each([[[]], [undefined], [['account:read', 'two words']]])('throws when scopes is %j', (scopes) => {
    expect(() => new VibeServerClient({ ...config, scopes: scopes as string[] })).toThrow('scopes');
  });

  it.each(['not a url', 'https://api.example.test?x=1', 'https://api.example.test#x'])(
    'throws for the baseUrl %s',
    (baseUrl) => {
      expect(() => new VibeServerClient({ ...config, baseUrl })).toThrow('baseUrl');
    },
  );

  it('does not expose the client secret', () => {
    const client = new VibeServerClient(config);

    expect(JSON.stringify(client)).not.toContain(config.clientSecret);
    expect(Object.values(client)).not.toContain(config.clientSecret);
  });
});

describe('getAppToken', () => {
  it('requests client_credentials with the scopes and no audience', async () => {
    vi.useFakeTimers({ now: new Date('2026-11-25T10:00:00Z') });
    respondWith(token({ ext: { account_id: '*' } }));

    const result = await new VibeServerClient(config).getAppToken();

    expect(call(0).url).toBe('https://api.example.test/oauth2/token');
    expect(call(0).init.method).toBe('POST');
    expect(header(0, 'Authorization')).toBe(`Basic ${btoa('client-id:s3cr%2Bt%2F%3D')}`);
    expect(header(0, 'Content-Type')).toBe('application/x-www-form-urlencoded');
    expect(Object.fromEntries(form(0))).toEqual({
      grant_type: 'client_credentials',
      scope: 'account:read account:write campaigns:read',
    });
    expect(result.expiresAt).toEqual(new Date('2026-11-25T10:30:00Z'));
  });

  it('removes a trailing slash from baseUrl', async () => {
    respondWith(token());

    await new VibeServerClient({ ...config, baseUrl: 'https://api.example.test/' }).getAppToken();

    expect(call(0).url).toBe('https://api.example.test/oauth2/token');
  });

  it('normalizes baseUrl, so the audience matches the gateway', async () => {
    respondWith(token({ ext: { advertiser_ids: ['*'] } }));

    await new VibeServerClient({ ...config, baseUrl: ' https://API.Example.test/ ' }).getExternalToken('user_1', 42);

    expect(call(0).url).toBe('https://api.example.test/oauth2/token');
    expect(form(0).get('audience')).toBe('https://api.example.test/external/user_1/42');
  });

  it('returns the scopes granted in the token response', async () => {
    respondWith(json(200, { access_token: jwt({}), expires_in: 1800, scope: 'account:read campaigns:read' }));

    const result = await new VibeServerClient(config).getAppToken();

    expect(result.scopes).toEqual(['account:read', 'campaigns:read']);
  });

  it('returns the requested scopes when the response has no scope', async () => {
    respondWith(json(200, { access_token: jwt({}), expires_in: 1800 }));

    const result = await new VibeServerClient(config).getAppToken();

    expect(result.scopes).toEqual(['account:read', 'account:write', 'campaigns:read']);
  });

  it('sets a timeout on every request', async () => {
    respondWith(token(), json(200, []));

    await new VibeServerClient(config).listAccounts();

    expect(call(0).init.signal).toBeInstanceOf(AbortSignal);
    expect(call(1).init.signal).toBeInstanceOf(AbortSignal);
  });

  it('throws a VibeApiError with the OAuth error', async () => {
    respondWith(json(401, { error: 'invalid_client', error_description: 'Client authentication failed.' }));

    const error = await new VibeServerClient(config).getAppToken().catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(VibeApiError);
    expect(error).toMatchObject({ status: 401, type: 'invalid_client', message: 'Client authentication failed.' });
  });

  it('throws when the response has no access_token', async () => {
    respondWith(json(200, { token_type: 'bearer' }));

    await expect(new VibeServerClient(config).getAppToken()).rejects.toMatchObject({ type: 'invalid_token_response' });
  });
});

describe('getExternalToken', () => {
  it('sends the identity and account in the audience', async () => {
    respondWith(token({ ext: { account_id: 42, advertiser_ids: ['adv-1', 'adv-2'], ext_id: 'user_1' } }));

    const result = await new VibeServerClient(config).getExternalToken('user_1', 42);

    expect(Object.fromEntries(form(0))).toEqual({
      grant_type: 'client_credentials',
      scope: 'campaigns:read',
      audience: 'https://api.example.test/external/user_1/42',
    });
    expect(result).toMatchObject({ extId: 'user_1', accountId: 42, advertisers: ['adv-1', 'adv-2'] });
  });

  it("reads ['*'] as every advertiser", async () => {
    respondWith(token({ ext: { advertiser_ids: ['*'] } }));

    const result = await new VibeServerClient(config).getExternalToken('user_1', 42);

    expect(result.advertisers).toEqual(['*']);
  });

  it('reads advertiser_ids at the top level when ext has none', async () => {
    respondWith(token({ advertiser_ids: ['adv-1'] }));

    const result = await new VibeServerClient(config).getExternalToken('user_1', 42);

    expect(result.advertisers).toEqual(['adv-1']);
  });

  it('throws when the access token is not a JWT', async () => {
    respondWith(json(200, { access_token: 'opaque-token', expires_in: 1800 }));

    await expect(new VibeServerClient(config).getExternalToken('user_1', 42)).rejects.toThrow('not a JWT');
  });

  it('throws when the token has no advertiser_ids', async () => {
    respondWith(token({ ext: {} }));

    await expect(new VibeServerClient(config).getExternalToken('user_1', 42)).rejects.toThrow('advertiser_ids');
  });

  it.each([
    [400, 'invalid_request'],
    [403, 'access_denied'],
  ])('throws ExternalTokenDeniedError on %i %s', async (status, error) => {
    respondWith(json(status, { error }));

    const caught = await new VibeServerClient(config).getExternalToken('user_1', 42).catch((e: unknown) => e);

    expect(caught).toBeInstanceOf(ExternalTokenDeniedError);
    expect(caught).toMatchObject({ extId: 'user_1', accountId: 42 });
    expect((caught as Error).cause).toBeInstanceOf(VibeApiError);
  });

  it('keeps other token errors as VibeApiError', async () => {
    respondWith(json(401, { error: 'invalid_client' }));

    const caught = await new VibeServerClient(config).getExternalToken('user_1', 42).catch((e: unknown) => e);

    expect(caught).not.toBeInstanceOf(ExternalTokenDeniedError);
    expect(caught).toMatchObject({ status: 401, type: 'invalid_client' });
  });

  it.each(['', '.', '..', 'with space', 'a/b', 'é', 'a'.repeat(129)])(
    'rejects the extId %j before any call',
    async (extId) => {
      await expect(new VibeServerClient(config).getExternalToken(extId, 42)).rejects.toThrow(TypeError);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('accepts every allowed extId character, up to 128 of them', async () => {
    respondWith(token({ ext: { advertiser_ids: ['*'] } }), token({ ext: { advertiser_ids: ['*'] } }));
    const client = new VibeServerClient(config);

    await client.getExternalToken('Az09._~-', 42);
    await client.getExternalToken('a'.repeat(128), 42);

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('names the rejected extId', async () => {
    await expect(new VibeServerClient(config).getExternalToken('jane@doe.com', 42)).rejects.toThrow(
      expect.objectContaining({ message: expect.stringContaining('"jane@doe.com"') }),
    );
  });

  it.each([0, -1, 1.5, Number.NaN, 2_147_483_648])('rejects the accountId %d before any call', async (accountId) => {
    await expect(new VibeServerClient(config).getExternalToken('user_1', accountId)).rejects.toThrow(TypeError);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('management calls', () => {
  const identity = { ext_id: 'user_1', accounts: [{ account_id: 42, advertisers: ['adv-1'] }] };

  it('use the app token and the API revision', async () => {
    respondWith(token(), json(200, identity));

    await new VibeServerClient(config).setAccountAccess('user_1', 42, { advertisers: ['adv-1'] });

    expect(form(0).has('audience')).toBe(false);
    expect(call(1).url).toBe('https://api.example.test/external-identities/user_1/accounts/42');
    expect(call(1).init.method).toBe('PUT');
    expect(header(1, 'Authorization')).toMatch(/^Bearer ey/);
    expect(header(1, 'X-Vibe-Revision')).toBe('2027-01-01');
    expect(header(1, 'Content-Type')).toBe('application/json');
    expect(JSON.parse(call(1).init.body as string)).toEqual({ advertisers: ['adv-1'] });
  });

  it('setAccountAccess returns the identity', async () => {
    respondWith(token(), json(200, identity));

    const result = await new VibeServerClient(config).setAccountAccess('user_1', 42, { advertisers: ['adv-1'] });

    expect(result).toEqual({ extId: 'user_1', accounts: [{ accountId: 42, advertisers: ['adv-1'] }] });
  });

  it('removeAccountAccess deletes the access to one account', async () => {
    respondWith(token(), noContent());

    await new VibeServerClient(config).removeAccountAccess('user_1', 42);

    expect(call(1).url).toBe('https://api.example.test/external-identities/user_1/accounts/42');
    expect(call(1).init.method).toBe('DELETE');
    expect(call(1).init.body).toBeUndefined();
  });

  it('deleteExternalIdentity deletes the identity', async () => {
    respondWith(token(), noContent());

    await new VibeServerClient(config).deleteExternalIdentity('user_1');

    expect(call(1).url).toBe('https://api.example.test/external-identities/user_1');
    expect(call(1).init.method).toBe('DELETE');
  });

  it('accepts a 200 with an empty body', async () => {
    respondWith(token(), new Response(null, { status: 200 }));

    await expect(new VibeServerClient(config).deleteExternalIdentity('user_1')).resolves.toBeUndefined();
  });

  it('getExternalIdentity returns the identity', async () => {
    respondWith(token(), json(200, { ext_id: 'user_1', accounts: [{ account_id: 42, advertisers: ['*'] }] }));

    const result = await new VibeServerClient(config).getExternalIdentity('user_1');

    expect(call(1).init.method).toBe('GET');
    expect(result).toEqual({ extId: 'user_1', accounts: [{ accountId: 42, advertisers: ['*'] }] });
  });

  it('getExternalIdentity returns null on 404', async () => {
    respondWith(token(), json(404, { error: { type: 'not_found', message: 'Not found', status: 404 } }));

    await expect(new VibeServerClient(config).getExternalIdentity('user_1')).resolves.toBeNull();
  });

  it('getExternalIdentity throws when the gateway has no route', async () => {
    respondWith(token(), json(404, { error: { type: 'route_not_found', message: 'Route not found', status: 404 } }));

    await expect(new VibeServerClient(config).getExternalIdentity('user_1')).rejects.toMatchObject({
      status: 404,
      type: 'route_not_found',
    });
  });

  it('listAccounts maps the accounts', async () => {
    respondWith(token(), json(200, [{ id: 42, name: 'Acme', currency: 'USD', status: 'ACTIVE' }]));

    const result = await new VibeServerClient(config).listAccounts();

    expect(call(1).url).toBe('https://api.example.test/accounts');
    expect(result).toEqual([{ accountId: 42, name: 'Acme' }]);
  });

  it('turns the error envelope into a VibeApiError', async () => {
    respondWith(
      token(),
      json(422, { error: { type: 'validation', message: 'Validation failed', status: 422, request_id: 'r1' } }),
    );

    const caught = await new VibeServerClient(config)
      .setAccountAccess('user_1', 42, { advertisers: ['other'] })
      .catch((e: unknown) => e);

    expect(caught).toBeInstanceOf(VibeApiError);
    expect(caught).toMatchObject({ status: 422, type: 'validation', message: 'Validation failed' });
  });

  it('keeps the status of an error without an envelope', async () => {
    respondWith(token(), new Response('Bad gateway', { status: 502 }));

    await expect(new VibeServerClient(config).listAccounts()).rejects.toMatchObject({ status: 502, type: 'unknown' });
  });

  it('validates the extId and accountId before any call', async () => {
    const client = new VibeServerClient(config);

    await expect(client.setAccountAccess('a b', 42, { advertisers: ['*'] })).rejects.toThrow(TypeError);
    await expect(client.removeAccountAccess('user_1', 0)).rejects.toThrow(TypeError);
    await expect(client.getExternalIdentity('..')).rejects.toThrow(TypeError);
    await expect(client.deleteExternalIdentity('')).rejects.toThrow(TypeError);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('createAccount', () => {
  const account = { id: 42, name: 'Acme', currency: 'USD', timezone: 'UTC', status: 'ONBOARDING' };

  it('creates the account', async () => {
    respondWith(token(), json(201, account));

    const result = await new VibeServerClient(config).createAccount({ name: 'Acme' });

    expect(call(1).url).toBe('https://api.example.test/accounts');
    expect(call(1).init.method).toBe('POST');
    expect(JSON.parse(call(1).init.body as string)).toEqual({ name: 'Acme' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result).toEqual({ accountId: 42 });
  });

  it("gives the identity ['*'] on the new account", async () => {
    respondWith(
      token(),
      json(201, account),
      json(200, { ext_id: 'user_1', accounts: [{ account_id: 42, advertisers: ['*'] }] }),
    );

    const result = await new VibeServerClient(config).createAccount({ name: 'Acme', extId: 'user_1' });

    expect(call(2).url).toBe('https://api.example.test/external-identities/user_1/accounts/42');
    expect(call(2).init.method).toBe('PUT');
    expect(JSON.parse(call(2).init.body as string)).toEqual({ advertisers: ['*'] });
    expect(result).toEqual({ accountId: 42 });
  });

  it('checks the extId before creating the account', async () => {
    await expect(new VibeServerClient(config).createAccount({ name: 'Acme', extId: '..' })).rejects.toThrow(TypeError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('gives the new accountId when the grant fails after the account is created', async () => {
    respondWith(
      token(),
      json(201, account),
      json(503, { error: { type: 'service_unavailable', message: 'Unavailable', status: 503 } }),
    );

    const caught = await new VibeServerClient(config)
      .createAccount({ name: 'Acme', extId: 'user_1' })
      .catch((e: unknown) => e);

    expect(caught).toBeInstanceOf(AccountAccessNotSetError);
    expect(caught).toMatchObject({ accountId: 42, extId: 'user_1', message: expect.stringContaining('42') });
    expect((caught as Error).cause).toMatchObject({ status: 503 });
  });

  it('keeps the error as is when the account creation fails', async () => {
    respondWith(token(), json(422, { error: { type: 'validation', message: 'Validation failed', status: 422 } }));

    const caught = await new VibeServerClient(config)
      .createAccount({ name: '', extId: 'user_1' })
      .catch((e: unknown) => e);

    expect(caught).toBeInstanceOf(VibeApiError);
    expect(caught).toMatchObject({ status: 422 });
  });
});

describe('token caching', () => {
  const external = (advertiserIds: string[] = ['*']) => token({ ext: { advertiser_ids: advertiserIds } });

  function deferred(): { promise: Promise<Response>; resolve: (response: Response) => void } {
    let resolve!: (response: Response) => void;
    const promise = new Promise<Response>((res) => {
      resolve = res;
    });
    return { promise, resolve };
  }

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-11-25T10:00:00Z'), toFake: ['Date'] });
  });

  it('reuses the app token across management calls', async () => {
    respondWith(token(), json(200, []), json(200, []));
    const client = new VibeServerClient(config);

    await client.listAccounts();
    await client.listAccounts();

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(call(1).init.headers).toEqual(call(2).init.headers);
  });

  it('requests a new app token and retries once when the API answers 401', async () => {
    const unauthorized = () => json(401, { error: { type: 'unauthorized', message: 'Unauthorized', status: 401 } });
    respondWith(token({ jti: 'old' }), unauthorized(), token({ jti: 'new' }), json(200, []), json(200, []));
    const client = new VibeServerClient(config);

    await expect(client.listAccounts()).resolves.toEqual([]);
    await client.listAccounts();

    expect(fetchMock).toHaveBeenCalledTimes(5);
    expect(call(2).url).toBe('https://api.example.test/oauth2/token');
    expect(header(3, 'Authorization')).not.toBe(header(1, 'Authorization'));
    expect(header(4, 'Authorization')).toBe(header(3, 'Authorization'));
  });

  it('throws when the API still answers 401 with a new app token', async () => {
    const unauthorized = () => json(401, { error: { type: 'unauthorized', message: 'Unauthorized', status: 401 } });
    respondWith(token(), unauthorized(), token(), unauthorized());

    await expect(new VibeServerClient(config).listAccounts()).rejects.toMatchObject({ status: 401 });
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('keeps a token until 60 s before it expires', async () => {
    respondWith(external(), external());
    const client = new VibeServerClient(config);

    const first = await client.getExternalToken('user_1', 42);
    vi.setSystemTime(new Date('2026-11-25T10:28:59.999Z'));
    const cached = await client.getExternalToken('user_1', 42);
    vi.setSystemTime(new Date('2026-11-25T10:29:00Z'));
    await client.getExternalToken('user_1', 42);

    expect(cached).toBe(first);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('caches per identity and account', async () => {
    respondWith(external(), external(), external());
    const client = new VibeServerClient(config);

    await client.getExternalToken('user_1', 42);
    await client.getExternalToken('user_1', 43);
    await client.getExternalToken('user_2', 42);
    await client.getExternalToken('user_1', 42);

    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('requests a new app token 60 s before it expires', async () => {
    respondWith(token({ jti: 'first' }), token({ jti: 'second' }));
    const client = new VibeServerClient(config);

    const first = await client.getAppToken();
    vi.setSystemTime(new Date('2026-11-25T10:28:59.999Z'));
    expect(await client.getAppToken()).toBe(first);
    vi.setSystemTime(new Date('2026-11-25T10:29:00Z'));
    const second = await client.getAppToken();

    expect(second.accessToken).not.toBe(first.accessToken);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('keeps the app token apart from sub-tokens', async () => {
    respondWith(token(), external());
    const client = new VibeServerClient(config);

    await client.getAppToken();
    await client.getExternalToken('user_1', 42);
    await client.getAppToken();

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('shares one request between concurrent calls', async () => {
    const response = deferred();
    fetchMock.mockReturnValueOnce(response.promise);
    const client = new VibeServerClient(config);

    const calls = Promise.all([client.getExternalToken('user_1', 42), client.getExternalToken('user_1', 42)]);
    response.resolve(external());
    const [first, second] = await calls;

    expect(first).toBe(second);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not cache a failed request', async () => {
    respondWith(json(403, { error: 'access_denied' }), external());
    const client = new VibeServerClient(config);

    await expect(client.getExternalToken('user_1', 42)).rejects.toBeInstanceOf(ExternalTokenDeniedError);
    await client.getExternalToken('user_1', 42);

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['setAccountAccess', (client: VibeServerClient) => client.setAccountAccess('user_1', 42, { advertisers: ['*'] })],
    ['removeAccountAccess', (client: VibeServerClient) => client.removeAccountAccess('user_1', 42)],
    ['deleteExternalIdentity', (client: VibeServerClient) => client.deleteExternalIdentity('user_1')],
  ])("%s drops the identity's tokens", async (_name, write) => {
    respondWith(
      external(),
      external(),
      external(),
      token(),
      json(200, { ext_id: 'user_1', accounts: [] }),
      external(),
      external(),
    );
    const client = new VibeServerClient(config);
    await client.getExternalToken('user_1', 42);
    await client.getExternalToken('user_1', 43);
    await client.getExternalToken('user_10', 42);

    await write(client);
    await client.getExternalToken('user_1', 42);
    await client.getExternalToken('user_1', 43);
    await client.getExternalToken('user_10', 42);

    expect(fetchMock).toHaveBeenCalledTimes(7);
  });

  it("drops the identity's tokens when the write fails", async () => {
    respondWith(
      external(),
      token(),
      json(503, { error: { type: 'service_unavailable', message: 'Unavailable', status: 503 } }),
      external(),
    );
    const client = new VibeServerClient(config);
    await client.getExternalToken('user_1', 42);

    await expect(client.removeAccountAccess('user_1', 42)).rejects.toBeInstanceOf(VibeApiError);
    await client.getExternalToken('user_1', 42);

    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('does not cache a token requested before a write that lands after it', async () => {
    const response = deferred();
    fetchMock.mockReturnValueOnce(response.promise);
    respondWith(token(), noContent(), external());
    const client = new VibeServerClient(config);

    const before = client.getExternalToken('user_1', 42);
    await client.deleteExternalIdentity('user_1');
    response.resolve(external(['adv-1']));
    await before;
    const after = await client.getExternalToken('user_1', 42);

    expect(after.advertisers).toEqual(['*']);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('createAccount with extId drops the tokens of that identity', async () => {
    respondWith(
      external(),
      token(),
      json(201, { id: 42, name: 'Acme' }),
      json(200, { ext_id: 'user_1', accounts: [{ account_id: 42, advertisers: ['*'] }] }),
      external(),
    );
    const client = new VibeServerClient(config);
    await client.getExternalToken('user_1', 42);

    await client.createAccount({ name: 'Acme', extId: 'user_1' });
    await client.getExternalToken('user_1', 42);

    expect(fetchMock).toHaveBeenCalledTimes(5);
  });
});

describe('sub-token scopes', () => {
  const external = () => token({ ext: { advertiser_ids: ['*'] } });

  const withCampaigns = { ...config, scopes: ['account:write', 'campaigns:read', 'account:read', 'audiences:write'] };

  it('requests the config scopes other than account:* by default', async () => {
    respondWith(external());

    await new VibeServerClient(withCampaigns).getExternalToken('user_1', 42);

    expect(form(0).get('scope')).toBe('audiences:write campaigns:read');
  });

  it('keeps account:* on the app token', async () => {
    respondWith(token());

    await new VibeServerClient(withCampaigns).getAppToken();

    expect(form(0).get('scope')).toBe('account:read account:write audiences:write campaigns:read');
  });

  it('throws before any call when the config only has account scopes', async () => {
    const accountOnly = { ...config, scopes: ['account:read', 'account:write'] };

    await expect(new VibeServerClient(accountOnly).getExternalToken('user_1', 42)).rejects.toThrow('app-only');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('requests a subset of the config scopes', async () => {
    respondWith(external());

    await new VibeServerClient(config).getExternalToken('user_1', 42, { scopes: ['account:read'] });

    expect(form(0).get('scope')).toBe('account:read');
  });

  it.each([[['account:read', 'campaigns:write']], [[]], [['two words']]])(
    'rejects the scopes %j before any call',
    async (scopes) => {
      await expect(new VibeServerClient(config).getExternalToken('user_1', 42, { scopes })).rejects.toThrow(TypeError);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('names the scopes outside the config', async () => {
    await expect(
      new VibeServerClient(config).getExternalToken('user_1', 42, { scopes: ['campaigns:write'] }),
    ).rejects.toThrow('campaigns:write');
  });

  it('caches per set of scopes, whatever their order', async () => {
    respondWith(external(), external());
    const client = new VibeServerClient(config);

    await client.getExternalToken('user_1', 42);
    await client.getExternalToken('user_1', 42, { scopes: ['campaigns:read', 'campaigns:read'] });
    await client.getExternalToken('user_1', 42, { scopes: ['campaigns:read', 'account:read'] });
    await client.getExternalToken('user_1', 42, { scopes: ['account:read', 'campaigns:read'] });

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('drops the narrowed tokens of an identity on write', async () => {
    respondWith(external(), token(), noContent(), external());
    const client = new VibeServerClient(config);

    await client.getExternalToken('user_1', 42, { scopes: ['account:read'] });
    await client.removeAccountAccess('user_1', 42);
    await client.getExternalToken('user_1', 42, { scopes: ['account:read'] });

    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
});
