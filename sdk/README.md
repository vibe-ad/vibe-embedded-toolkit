# sdk

Server-side TypeScript SDK for the Vibe public API: issues tokens and manages external identities for partner apps. It holds the app's client secret, so it must never run in a browser.

## Token caching

`VibeServerClient` keeps the app token and each sub-token (per `extId` and `accountId`) in memory until 60 s before they expire, with one request in flight per token. `setAccountAccess`, `removeAccountAccess` and `deleteExternalIdentity` drop that identity's tokens, but only in the current process: other processes or instances keep theirs until they expire, at most 30 minutes. Expired tokens are removed whenever a new one is stored, so memory follows the identities active in the last 30 minutes.

Every request fails after 30 s without an answer.

## Commands

```sh
npm install
npm run lint
npm run format:check
npm run typecheck
npm test
npm run build
```

CI runs the same checks on every PR that changes `sdk/` (`.github/workflows/sdk.yaml`).
