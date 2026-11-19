---
name: vibeco-embed-auth
description: Set up the token bridge and the browser client layer that Vibe UI components embedded in a partner's own product depend on. The partner's server keeps the Vibe client credentials and refresh tokens, mints or refreshes short-lived access tokens, and hands only the access token to the browser. There, a token provider keeps it fresh and a single Vibe client layer makes every call to the Vibe API, with typed operations, pagination, error mapping, retries and uploads. Use as the first step before building or generating any embeddable Vibe UI component, or when wiring the token endpoint, browser token storage, token renewal, the token provider, or the client layer, including adding an operation a component needs. NOT for the server-only OAuth or Client Credentials implementation with no browser component (use vibeco-developers-auth), NOT for creating the app or choosing scopes in the Vibe dashboard (use vibeco-developers-app-setup), and NOT for server-side resource API clients (use vibeco-developers-api-client).
license: MIT
---

# Vibe embed auth: the token bridge and client layer for UI components

Embedded Vibe UI components run in the partner's front end and call `https://api.vibe.co` with a Bearer access token. This skill builds what they stand on, in three pieces:

1. **The token endpoint**, on the partner's server, which keeps every credential and is the only place a token is minted or renewed.
2. **The token provider**, in the browser, which holds a short-lived access token and renews it through the server.
3. **The client layer**, in the browser, which is the only code that calls the Vibe API.

Build these before any component. Components are then built with `vibeco-embed-component-building`. They make every Vibe call through the client layer and never touch tokens or credentials.

## Read the live pages

Resolve these through the index before writing code; they win over this file if details change:

- `https://developers.vibe.co/docs/start-your-client-credentials-flow.md`
- `https://developers.vibe.co/docs/start-your-oauth-flow.md`
- `https://developers.vibe.co/docs/universal-authorization.md`
- `https://developers.vibe.co/docs/api-versioning.md`
- `https://developers.vibe.co/docs/api-concepts.md`
- `https://developers.vibe.co/docs/pagination-rules.md`
- The reference page of every operation the client layer exposes.

## Rules

These are the boundary. Apply them as written.

1. **Credentials never leave the server.** `client_id` with `client_secret`, refresh tokens, authorization codes and PKCE verifiers stay in server-side storage. None of them appears in front-end code, bundles, build-time environment variables exposed to the client (`NEXT_PUBLIC_*`, `VITE_*`, `REACT_APP_*` and similar), HTML, cookies readable by scripts, or browser storage.
2. **Only the server talks to the token endpoint.** `POST https://api.vibe.co/oauth2/token` is never called from the browser, for the first token or for renewal.
3. **The browser holds the access token only.** The server returns the access token and its expiry, nothing else.
4. **Renewal starts in the front end and runs on the server.** The front end asks the partner's own token endpoint for a fresh token; the server requests or refreshes it from Vibe.
5. **The token endpoint is the partner's, authenticated by the partner's session.** It only returns a token for the Vibe installation mapped to the signed-in partner user and tenant. An unauthenticated or cross-tenant request gets `401` or `403`, never a token.
6. **Mint the browser token with the minimum scopes.** The browser token carries only the scopes the embedded components need. When the server also needs broader scopes for its own jobs, request a separate, narrower token for the browser. The Client Credentials grant accepts a `scope` parameter; confirm on the live page how the OAuth Connection flow narrows scopes before relying on it.
7. **Only the client layer calls the Vibe API.** It is the only browser code that reads the token provider, builds the `Authorization` header, or sends requests to `api.vibe.co`. Components import the client layer, never the token provider or credentials.

## Fit the existing codebase

Inspect before editing, and reuse what exists:

- **Server:** framework and routing, session or auth middleware, tenant model, secret loading, database and encryption, HTTP client, logger, CSRF protection.
- **Front end:** framework, existing HTTP client and interceptors, how the app already keeps auth state (context, store, module singleton), how it shares services with components (context, provide/inject, dependency injection), Content Security Policy (`connect-src` must allow `api.vibe.co`), SSR or static rendering.
- **Existing Vibe integration:** if server-side token storage, refresh and installation mapping already exist, reuse them. If they do not, build them first with `vibeco-developers-auth`, then come back here.
- **Existing Vibe client layer:** if the project already has one, extend it instead of creating a second one.

## Server: the token endpoint

Add one route on the partner's server, for example `POST /api/vibe/token`. Follow the project's naming.

1. Authenticate the caller with the partner's existing session middleware and apply its CSRF protection. Do not open this route to other origins with CORS.
2. Resolve the Vibe installation for the signed-in user's tenant. If none exists or it is disconnected, return a typed error the front end can turn into a "connect Vibe" state.
3. Return a cached access token when it has more than a safety margin (for example 60 seconds) before expiry. Otherwise:
   - **Client Credentials:** request a new token with the narrowed browser scopes.
   - **OAuth Connection:** refresh with the stored refresh token and persist the rotated refresh token atomically, as `vibeco-developers-auth` describes.
   Share one in-flight request per installation so concurrent calls cannot trigger parallel refreshes.
4. Respond with `{ "access_token": "...", "expires_at": <epoch seconds> }`, plus `Cache-Control: no-store`. Compute `expires_at` from `expires_in`. Never include a refresh token, the client ID or secret, or raw upstream error bodies.
5. Map upstream failures: `invalid_client` or `invalid_grant` means the installation needs reconnecting; return that state, not a retry loop. Log the failure without any token or credential.

## Browser: storing the access token

Pick storage from the codebase, with this order of preference:

| Option | When to use it | Notes |
| --- | --- | --- |
| In memory (module variable, context, store) | Default. | Lost on reload; the provider fetches a new one from the server. Smallest exposure. |
| `sessionStorage` | The app needs the token to survive a reload within the tab, and already keeps auth state there. | Readable by any script on the origin. |
| `localStorage` | Only when the codebase already stores its own bearer tokens there and the user accepts the trade-off. | Readable by any script on the origin, shared across tabs, persists after the tab closes. Say so in the handoff. |
| Cookie | Not for the Vibe token. | An `HttpOnly` cookie cannot be read to build the `Authorization` header, and a script-readable cookie adds no protection over storage while being sent to the partner's server on every request. |

Whatever the choice, store only `access_token` and `expires_at`, clear them on sign-out and tenant switch, and never log them or send them to analytics or error reporting.

## Browser: the token provider

The client layer is the only consumer of this contract. Implement it in the project's language and framework:

```ts
export interface VibeTokenProvider {
  /** Returns a valid access token, fetching a fresh one from the partner's server when needed. */
  getAccessToken(): Promise<string>;
  /** Drops the cached token, for example after a 401 from api.vibe.co. */
  invalidate(): void;
}
```

Behavior:

1. Return the cached token when it is more than the safety margin away from `expires_at`.
2. Otherwise call the partner's token endpoint with the session credentials the app already uses, and store the result.
3. Deduplicate: concurrent callers share one pending request.
4. When the token endpoint reports a disconnected installation, reject with a typed disconnected error instead of retrying.

## Browser: the client layer

One module, in the project's language and framework, through which every Vibe call goes: reads before display, searches, writes on user action, job polling and uploads. Build it on the host's existing HTTP client when there is one.

### Operations

- Expose one typed function per API operation the components use, named after the operation in the reference (for example list channels, search locations, create a strategy). Take the types from the OpenAPI schema when the project already generates code from schemas; otherwise write them from the live reference pages, never from memory.
- Add operations as components need them, in this module. Components never build URLs, query strings or request bodies themselves.
- Every operation accepts an abort signal, or the host's equivalent, so components can cancel outdated requests.
- Write operations that support an `idempotency_key` accept one from the caller and send it unchanged.

### Request pipeline

For every request:

1. Get a token from `VibeTokenProvider.getAccessToken()`.
2. Send `Authorization: Bearer <token>` and the pinned `X-Vibe-Revision`. The revision is configuration and may be exposed to the client.
3. On a `401` with `error.type` `invalid_token`, call `invalidate()`, get a new token and retry once. A second `401` is not retried.
4. On a `429`, wait for `Retry-After` when present, otherwise back off, and retry a bounded number of times.
5. On a network error or a `5xx`, retry reads with backoff. Retry writes only when they carry an idempotency key.
6. Never log tokens, request bodies with partner data, or signed URLs.

### Pagination

Follow the live pagination rules. Expose both a single-page call, which returns the items and what is needed to fetch the next page, and a helper that iterates pages for callers that need the full list. Do not fetch every page by default.

### Errors

Turn every failure into one typed error with a stable `kind`, so components can choose a state without parsing responses:

| `kind` | Cause | What a component shows |
| --- | --- | --- |
| `disconnected` | The token endpoint reports the installation needs reconnecting. | A "connect Vibe" state. |
| `unauthorized` | A `401` remains after the single retry. | An error, without retry. |
| `forbidden` | `403`: the token lacks a scope. | Feature unavailable, without retry. |
| `validation` | `400` or `422` with field details. | Errors next to the matching fields. |
| `not_found` | `404`. | An empty or "not found" state. |
| `rate_limited` | `429` after the bounded retries. | An error with retry. |
| `transient` | Network error or `5xx` after retries. | An error with retry. |

Keep the API's error type, message and field details on the error for display and logging, but never the raw response body.

### Uploads

Expose one helper per upload flow, such as a creative video or an audience CSV. Each helper requests the upload target through the documented operation, sends the file to it, and reports progress. It supports abort, maps failures to the error kinds above, and returns what the next API call needs (for example a file ID). Follow the live reference for the upload target. When it is a presigned storage URL, send no Vibe token to it and never log the URL.

### Identity and lifecycle

- Expose the pinned revision and a stable identifier of the current Vibe installation or tenant, without any token. Components include them in their cache keys.
- Expose an event, or the host's equivalent, when the user signs out or switches tenant, so components and caches can clear Vibe data.
- Share the client layer with components the way the app shares other services, for example a React context, a provide/inject, or a constructor argument. Create one instance per signed-in session.

## Tests

With mocked HTTP, verify:

- the token endpoint rejects unauthenticated and cross-tenant callers, returns only `access_token` and `expires_at` with `no-store`, reuses the cache before the margin, and makes one upstream request under concurrency;
- the browser token carries the narrowed scopes;
- the provider deduplicates concurrent calls, renews before expiry, clears on sign-out, and reports a disconnected installation as a typed error;
- the client layer sends the token and `X-Vibe-Revision`, retries once after `invalid_token`, does not retry `403`, honors `Retry-After`, retries writes only with an idempotency key, maps each failure to its `kind`, follows pagination, aborts on signal, and uploads without sending the Vibe token to a storage URL;
- no client secret, refresh token or `oauth2/token` call appears in the front-end bundle or code: search the built output for the secret's environment variable name and for `oauth2/token`;
- outside the client layer, no front-end code references `api.vibe.co`, the `Authorization` header or the token provider;
- logs and error reports contain no token or signed URL.

Keep live credentials out of automated tests.

## Handoff

Report:

- the token endpoint route and how it authenticates callers;
- the scopes on the browser token;
- where the browser stores the token and why;
- the token provider's and the client layer's locations, and how components receive the client layer;
- the operations and upload helpers the client layer exposes;
- the tests that passed;
- anything left for the user to verify in the dedicated test advertiser.
