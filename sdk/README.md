# @vibe-ad/embedded-sdk

Embed Vibe in your app. This server-side TypeScript SDK for the [Vibe Developer Platform](https://developers.vibe.co/) mints the tokens your users need to work with Vibe inside your product, and manages which Vibe accounts and advertisers each of your users (external identities) may reach.

It holds the app's client secret: run it on a server only, never in a browser, an edge runtime exposed to users, or any bundle shipped to the client.

The SDK wraps the HTTP flow of the guide [Give your users their own token (sub-tokens)](https://developers.vibe.co/v2027-01-01/docs/give-your-users-their-own-token-sub-tokens): read it for the model behind `ext_id`, sub-tokens and access (what a sub-token can reach, how access changes apply, the errors), or to implement the same flow without the SDK, in another language.

## Requirements

- Node.js 22.12 or later.
- An ES module project, or `require()` of ES modules (on by default from Node.js 22.12). The package is ESM only.
- A Vibe app that is an API key client (Client Credentials). OAuth apps cannot request sub-tokens.

## Install

```sh
npm install @vibe-ad/embedded-sdk
```

## Usage

Create one instance per process, in a server-only module, and share it: the token cache and the deduplication of requests in flight only work within one instance.

```ts
import { VibeServerClient } from '@vibe-ad/embedded-sdk';

export const vibe = new VibeServerClient({
  clientId: process.env.VIBE_CLIENT_ID!,
  clientSecret: process.env.VIBE_CLIENT_SECRET!,
  baseUrl: 'https://api.vibe.co',
  scopes: ['account:read', 'account:write' /* , the scopes your app needs */],
});
```

All four settings are required. `scopes` lists everything the app requests, and every scope must be granted to the app in Vibe.

### Mint a sub-token for one of your users

```ts
import { ExternalTokenDeniedError } from '@vibe-ad/embedded-sdk';

try {
  const token = await vibe.getExternalToken(extId, accountId);
  // token.accessToken, token.expiresAt, token.advertisers
} catch (error) {
  if (error instanceof ExternalTokenDeniedError) {
    // The user has no access to this account.
  }
  throw error;
}
```

Pass `{ scopes }` as a third argument to narrow the sub-token to a subset of the configured scopes. Without it, the sub-token gets every configured scope except `account:read` and `account:write`, which Vibe keeps for the app token.

### Manage access

| Method | Purpose |
| --- | --- |
| `setAccountAccess(extId, accountId, { advertisers })` | Give a user access to an account: `['*']` for every advertiser, now and later, or a list of advertiser IDs. Replaces the previous access on that account. |
| `removeAccountAccess(extId, accountId)` | Remove a user's access to one account. |
| `deleteExternalIdentity(extId)` | Remove a user and all their access. |
| `getExternalIdentity(extId)` | Read a user's access, or `null` when they have none. |
| `createAccount({ name, extId? })` | Create a Vibe account (multi-tenant apps), and give `extId` access to every advertiser of it. |
| `listAccounts()` | List the accounts the app manages. |
| `getAppToken()` | The app's own token. Never send it to a browser. |

### Errors

| Error | Cause |
| --- | --- |
| `TypeError` | Invalid input caught before any call (missing config, malformed `extId`, scopes outside the config). |
| `ExternalTokenDeniedError` | The user has no access to the account, or the app no longer manages it. |
| `AccountAccessNotSetError` | `createAccount` created the account but could not give access to it: retry `setAccountAccess` with `error.accountId`, not `createAccount`. |
| `VibeApiError` | Any other refusal from Vibe, with its HTTP `status` and error `type`. |

## Token caching

`VibeServerClient` keeps the app token and each sub-token (per `extId`, `accountId` and scopes) in memory until 60 s before they expire, with one request in flight per token. `setAccountAccess`, `removeAccountAccess` and `deleteExternalIdentity` drop that identity's tokens, but only in the current process: other processes or instances keep theirs until they expire, at most 30 minutes. Expired tokens are removed whenever a new one is stored, so memory follows the identities active in the last 30 minutes.

Every request fails after 30 s without an answer.

## Development

```sh
npm ci
npm run lint
npm run format:check
npm run typecheck
npm test
npm run build
npm run check:package   # checks what npm would publish (publint, Are the Types Wrong?)
```

CI runs the same checks on every pull request that changes `sdk/` (`.github/workflows/sdk.yaml`). Releases are described in [CONTRIBUTING.md](https://github.com/vibe-ad/vibe-embedded-toolkit/blob/main/CONTRIBUTING.md#releasing-the-sdk).

## License

MIT
