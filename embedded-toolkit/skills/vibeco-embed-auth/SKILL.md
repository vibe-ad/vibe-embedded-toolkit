---
name: vibeco-embed-auth
description: Set up what embedded Vibe UI components stand on, namely the partner server's token endpoint (per-user sub-tokens, or an app token in the single-access case), access grants for the partner's users, the browser token provider, and the single Vibe client layer that makes every Vibe call and maps failures to typed errors. Use first, before building any embedded Vibe component, or when wiring tokens, sub-tokens, access grants or the client layer. NOT for server-only integrations with no browser component (use vibeco-developers-auth).
license: MIT
---

# Vibe embed auth: the token bridge and client layer for UI components

Embedded Vibe UI components run in the partner's front end and call `https://api.vibe.co` with a Bearer access token. This skill builds what they stand on, in three pieces:

1. **The token endpoint**, on the partner's server, which keeps every credential and is the only place a token is minted.
2. **The token provider**, in the browser, which holds a short-lived access token and renews it through the server.
3. **The client layer**, in the browser, which is the only code that calls the Vibe API.

Build these before any component. Components are then built with `vibeco-embed-component-building`. They make every Vibe call through the client layer and never touch tokens or credentials.

## Before anything else: load the server SDK skill when it applies

Check the partner's server now, before reading further or writing any code:

- it runs **JavaScript or TypeScript on Node.js 22.12 or later**;
- the Vibe app uses **Client credentials**;
- the project can install npm packages (the SDK is `@vibe-ad/embedded-sdk` on npmjs.org), or the code already imports `VibeServerClient`.

When all three hold, **load `vibeco-embed-server-sdk` now**, in addition to this skill, and build the token endpoint and the access management with it. When a human can answer, tell them you will use the SDK and why, and switch to the HTTP contract below if they prefer no dependency. In an autonomous session, use the SDK without asking. In every other case, do not load it, and implement the HTTP contract below.

Whichever applies, keep this skill for everything else: the choice of token, the token endpoint's contract and typed errors, the token provider, the client layer and the tests. The SDK only replaces the sub-token request and the access routes.

The partner's server handles **tokens and access only**. Every business call (campaigns, strategies, audiences, creatives, reports, balance, invoices, uploads) goes from the browser, through the client layer, with the browser's token:

| Code | Talks to Vibe for | Never does |
| --- | --- | --- |
| Partner's server: token endpoint and access management (HTTP contract below, or the Vibe server SDK) | `POST /oauth2/token`, the `/external-identities` routes, `/accounts` | Any business call, or relaying the browser's business calls |
| Browser: client layer | Every business operation the components need | Minting tokens, managing access |
| Browser: components | Nothing directly: they call the client layer | `fetch`, tokens, the SDK |

Calling the Vibe API from the browser is the intended design of the embed, not a shortcut to fix. Using the Vibe server SDK does not change it: the SDK mints tokens and manages access, and makes no business call. Do not move business calls to the server (a proxy route, server components, server actions or loaders calling `api.vibe.co`) unless the user asks for it explicitly; that is then a server-side integration, built with `vibeco-developers-api-client`.

## Read the live pages

The embed runs on revision `2027-01-01`, so read the docs of that revision. They win over this file if details change. Find any other page through that revision's index, `https://developers.vibe.co/v2027-01-01/llms.txt`:

- `https://developers.vibe.co/v2027-01-01/docs/give-your-users-their-own-token-sub-tokens.md`: **the guide to implement sub-tokens without the SDK**, for any server language: giving a user access to an account, requesting a sub-token, what it cannot do, how access changes apply, and its errors. Follow it, with the sections below, whenever the server does not use `vibeco-embed-server-sdk`.
- The reference of the access routes: `https://developers.vibe.co/v2027-01-01/reference/setexternalidentityaccountaccess.md`, `removeexternalidentityaccountaccess.md`, `getexternalidentity.md` and `deleteexternalidentity.md`, in the same folder.
- `https://developers.vibe.co/v2027-01-01/docs/choose-between-oauth-connection-and-client-credentials.md`: the app's authentication method is fixed when the app is created, and only Client credentials apps can request sub-tokens.
- `https://developers.vibe.co/v2027-01-01/docs/start-your-client-credentials-flow.md`
- `https://developers.vibe.co/v2027-01-01/docs/start-your-oauth-flow.md`, only for an OAuth Connection app.
- `https://developers.vibe.co/v2027-01-01/reference/oauth2token.md`: the token endpoint, its Basic authentication, and the scopes Vibe grants on request (`account:read`, `account:write`, `billing:read`).
- `https://developers.vibe.co/v2027-01-01/docs/universal-authorization.md`: required headers and authorization errors.
- `https://developers.vibe.co/v2027-01-01/docs/api-versioning.md`
- `https://developers.vibe.co/v2027-01-01/docs/api-concepts.md`
- `https://developers.vibe.co/v2027-01-01/docs/pagination-rules.md`
- The reference page of every operation the client layer exposes, found through the index.

## First decision: which token the browser gets

Whatever reaches the browser can be read by anyone who opens the page (developer tools, any script on it) and replayed until it expires. So the browser token must carry no more than what the signed-in partner user may do in Vibe.

| Token | What it allows | When to use it |
| --- | --- | --- |
| **Sub-token** for an external identity (default) | One Vibe account, and only the advertisers granted to that partner user, without the `account:*` scopes. | Every product where partner users sign in: one token per user, limited to what that user may see. |
| **App token** | Everything the Vibe app can do: every account it manages, every advertiser, every scope it holds. | Only the single-access case: everyone who can reach the page is already trusted with every account and advertiser the Vibe app manages (one operator, or one team with full control of the partner's Vibe accounts). An "internal" page used by employees with different permissions is not this case. |

Pick the sub-token unless the user confirms the single-access case. Sub-tokens need:

- a Vibe app that uses **Client credentials**. A Vibe app that uses the OAuth Connection flow cannot request sub-tokens; it can only use the app token, so it is limited to the single-access case;
- the **`account:write` and `account:read` scopes** on the app, to manage access grants. Vibe grants them on request: if the app lacks them, tell the user to ask Vibe before going further;
- the API revision **`2027-01-01`** or later for the access routes.

When the user picks the app token, or the app uses the OAuth Connection flow, explain the consequence in plain words and get an explicit confirmation that the page is reached by a single access before writing code. If several isolated users can reach it, or the user is unsure, stop: say that this use needs sub-tokens, and do not improvise a workaround (client-side filtering does not restrict what the token allows). When no human can answer (autonomous session, batch run), build with sub-tokens if the app can use them; otherwise build with the app token and open the handoff with the warning of the Handoff section.

## Rules

These are the boundary. Apply them as written.

1. **Credentials never leave the server.** `client_id` with `client_secret`, refresh tokens, authorization codes and PKCE verifiers stay in server-side storage. None of them appears in front-end code, bundles, build-time environment variables exposed to the client (`NEXT_PUBLIC_*`, `VITE_*`, `REACT_APP_*` and similar), HTML, cookies readable by scripts, or browser storage.
2. **Only the server talks to the token endpoint.** `POST https://api.vibe.co/oauth2/token` is never called from the browser, for the first token or for renewal.
3. **The browser holds the access token only.** The server returns the access token and its expiry, nothing else.
4. **Renewal starts in the front end and runs on the server.** The front end asks the partner's own token endpoint for a fresh token; the server requests a new one from Vibe.
5. **The token endpoint is the partner's, authenticated by the partner's session.** It derives the external identity and the allowed accounts from the session, never from the request body or query. An unauthenticated caller gets `401`; a request for an account the signed-in user may not reach gets `403`, never a token.
6. **The browser gets a sub-token unless the single-access case is confirmed** (see the first decision). Request only the scopes the embedded components need, and never `account:read` or `account:write`. Add `billing:read` only when the user may see the billing of the whole account: it is not limited to the user's advertisers.
7. **Access grants are managed by the server, with the app token.** Granting, changing and revoking a user's access happens in the partner's server code, never from a browser request that the user controls.
8. **Only the client layer calls the Vibe API.** It is the only browser code that reads the token provider, builds the `Authorization` header, or sends requests to `api.vibe.co`. Components import the client layer, never the token provider, the SDK or credentials. On the server, only the token endpoint and the access management code talk to Vibe, and never for a business call.
9. **Every failure reaches the user as a typed state.** The token endpoint answers a typed error, the token provider and the client layer turn every failure into an error with a `kind`, and components render a state for each `kind`. No failure ends as an unhandled exception, a bare `500`, an endless loader or a generic "Something went wrong".

## Fit the existing codebase

Inspect before editing, and reuse what exists:

- **Server:** language and framework, routing, session or auth middleware, user and tenant model, roles and permissions, secret loading, database, HTTP client, logger, CSRF protection.
- **Front end:** framework, existing HTTP client and interceptors, how the app already keeps auth state (context, store, module singleton), how it shares services with components (context, provide/inject, dependency injection), Content Security Policy (`connect-src` must allow `api.vibe.co`), SSR or static rendering.
- **Existing Vibe integration:** if server-side credential storage and token requests already exist, reuse them. If they do not, build the Client credentials part first with `vibeco-developers-auth`, then come back here.
- **Existing Vibe client layer:** if the project already has one, extend it instead of creating a second one.

**Vibe server SDK:** if the check at the top of this skill says the SDK applies and `vibeco-embed-server-sdk` is not loaded yet, load it now. The token provider, the client layer, its error kinds and the components are built exactly as below either way.

## Server: sub-tokens for the partner's users

Without the SDK, implement this part by following the live guide of revision `2027-01-01`, `https://developers.vibe.co/v2027-01-01/docs/give-your-users-their-own-token-sub-tokens.md`, and the reference of the access routes (see Read the live pages). They give the format of `ext_id`, the requests and their bodies, the limits, the rate limits, the token lifetime and the errors: read those there, not here, since they can change. This section only adds the choices the embed makes on top of them.

### Map the partner's model onto Vibe

- **External identity (`ext_id`)**: one stable, opaque identifier per partner user, **unique across all of the partner's tenants**. Access is stored per app and `ext_id`, whatever the account: if user `42` of customer A and user `42` of customer B share the `ext_id` `42`, each can get the other's tokens. Use a globally unique user ID, or prefix the partner tenant (`acme_42`). It is readable in the sub-token, so it must contain no personal data: never an email address or a name. When the partner's IDs do not fit the format the guide gives, derive a stable value from them and store the mapping.
- **Account (`account_id`)**: the Vibe account (tenant) that holds the user's data. A multi-tenant app usually maps one partner customer to one Vibe account; a single-tenant Client credentials app has exactly one account.
- **Advertisers**: every advertiser of the account, or a list of them, derived from the partner's own permissions, for example the brands a user manages.

Write this mapping down with the user before coding: which partner object is the `ext_id`, which is the account, and which rule gives the advertisers.

### Grant, update and revoke access

- Call the access routes from the partner's server with the **app token**, never from the browser.
- Call them when the partner's permissions change (user invited, role changed, user removed), or lazily before the first token, not on every token request: they are rate-limited, and batch provisioning must pace its writes to the limits of the live reference.
- These routes exist only on revision `2027-01-01`. An answer saying the route does not exist is a configuration error, not "the user has no access".
- Access changes apply to the **next** sub-token; a token already issued stays valid until it expires. When a revocation must take effect immediately, also drop the cached sub-tokens of that user on the partner's server, and accept that a token already in a browser lives until its expiry.

### Request a sub-token

Request it from the token endpoint as the guide describes, with the user's audience, and:

- always send the scopes the components need, all within the app's scopes, without `account:read` or `account:write`. Do not rely on the `scope` field of the response to know what the token allows: check the guide;
- cache it per user and account on the server, and request a new one when it nears expiry;
- map its failures to the kinds of the token endpoint below: "this user has no access to this account" is `no_access`, without retry; an audience the app cannot use at all (another environment, an OAuth Connection app) is a configuration error, so `disconnected` with an alert, never shown as "no access".

The API enforces the sub-token on every call: resources of another account or of an advertiser outside the grant answer as if they did not exist, and routes that need `account:*` scopes or every advertiser (creating an advertiser, for example) are refused.

## Server: the token endpoint

Add one route on the partner's server, for example `POST /api/vibe/token`. Follow the project's naming.

1. Authenticate the caller with the partner's existing session middleware and apply its CSRF protection. Do not open this route to other origins with CORS.
2. Resolve the `ext_id` and the Vibe account from the session. When a user can reach several accounts, the front end may name the account it wants; check it against the user's access before minting. If the user has no Vibe access, return a typed `no_access` error; if the integration is not set up for the partner tenant, return a typed `disconnected` error.
3. Return a cached sub-token when it has more than a safety margin (for example 60 seconds) before expiry. Otherwise request a new one as above. Key the cache by `ext_id`, account and scopes, and share one in-flight request per key so concurrent calls cannot trigger parallel requests.
   - **App token (single-access case only):** cache it per installation the same way. With the OAuth Connection flow, refresh with the stored refresh token and persist the rotated refresh token atomically, as `vibeco-developers-auth` describes.
4. Respond with `{ "access_token": "...", "expires_at": <epoch seconds>, "account_id": <id> }`, plus `Cache-Control: no-store`. Compute `expires_at` from `expires_in`. Never include a refresh token, the client ID or secret, or raw upstream error bodies.
5. Map **every** failure to one typed answer, in one function, and wrap the whole handler so nothing escapes as a framework error page or a bare `500`:

   | Failure | Status | Body |
   | --- | --- | --- |
   | No partner session | `401` | `{ "error": { "kind": "unauthorized" } }` |
   | `access_denied`, or the user may not reach the requested account | `403` | `{ "error": { "kind": "no_access" } }` |
   | `invalid_client`, `invalid_scope`, `invalid_request`, `invalid_grant`, missing credentials, integration not set up for the tenant | `503` | `{ "error": { "kind": "disconnected" } }` |
   | Network error or timeout towards Vibe, `429`, `5xx`, anything unexpected | `503` | `{ "error": { "kind": "transient" } }` |

   A wrong client secret is the most common case in practice: it must give `disconnected`, never a `500`. `disconnected` means the credentials or the installation need fixing, so alert on it and do not retry in a loop. Send `Cache-Control: no-store` on errors too, and log each failure with its upstream status and error type, without any token or credential.

## Browser: storing the access token

Pick storage from the codebase, with this order of preference:

| Option | When to use it | Notes |
| --- | --- | --- |
| In memory (module variable, context, store) | Default. | Lost on reload; the provider fetches a new one from the server. Smallest exposure. |
| `sessionStorage` | The app needs the token to survive a reload within the tab, and already keeps auth state there. | Readable by any script on the origin. |
| `localStorage` | Only when the codebase already stores its own bearer tokens there and the user accepts the trade-off. | Readable by any script on the origin, shared across tabs, persists after the tab closes. Say so in the handoff. |
| Cookie | Not for the Vibe token. | An `HttpOnly` cookie cannot be read to build the `Authorization` header, and a script-readable cookie adds no protection over storage while being sent to the partner's server on every request. |

Whatever the choice, store only `access_token`, `expires_at` and `account_id`, clear them on sign-out, user switch and account switch, and never log them or send them to analytics or error reporting.

## Browser: the token provider

The client layer is the only consumer of this contract. Implement it in the project's language and framework, as a `VibeTokenProvider` with two operations:

- `getAccessToken()`, asynchronous: returns a valid access token for the current account, fetching a fresh one from the partner's server when needed;
- `invalidate()`: drops the cached token, for example after a `401` from `api.vibe.co`.

Behavior:

1. Return the cached token when it is more than the safety margin away from `expires_at`.
2. Otherwise call the partner's token endpoint with the session credentials the app already uses, and store the result.
3. Deduplicate: concurrent callers share one pending request.
4. Reject with the same typed error as the client layer (see Errors below), with the `kind` from the token endpoint's body: `unauthorized`, `no_access`, `disconnected` or `transient`. Do not retry `no_access` or `disconnected`.
5. Turn every other failure of the call into a typed error too: a network error or an unreadable body gives `transient`, a status without a known `kind` gives `transient` for `5xx` and `disconnected` otherwise. Never reject with a raw `TypeError`, a JSON parse error or an `Error('Failed to fetch token')`.
6. A sub-token is bound to one account. When the user switches account, drop the token and fetch one for the new account.

## Browser: the client layer

One module, in the project's language and framework, through which every Vibe call goes: reads before display, searches, writes on user action, job polling and uploads. Build it on the host's existing HTTP client when there is one.

### Operations

- Expose one typed function per API operation the components use, named after the operation in the reference (for example list channels, search locations, create a strategy). Take the types from the OpenAPI schema when the project already generates code from schemas; otherwise write them from the live reference pages, never from memory.
- Add operations as components need them, in this module. Components never build URLs, query strings or request bodies themselves.
- Never expose the `/accounts` or `/external-identities` operations here: they need the app token and belong to the server.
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

Turn every failure into one typed error class with a stable `kind`, so components can choose a state without parsing responses. This includes the token provider's rejections, which pass through with their `kind` unchanged: a request that could not get a token is a `disconnected`, `no_access` or `transient` failure, not an unknown one. Do the mapping in one function of the client layer; no other code inspects statuses or error bodies.

| `kind` | Cause | What a component shows |
| --- | --- | --- |
| `disconnected` | The token endpoint reports the integration needs reconnecting or fixing (bad credentials, missing scope, wrong environment). | A state that says Vibe cannot be reached right now and the connection needs fixing, with a "connect Vibe" action when the host has one. Never a generic error. |
| `no_access` | The token endpoint reports the signed-in user has no Vibe access on this account. | A "no access, ask your administrator" state, without retry. |
| `unauthorized` | The partner session is gone (token endpoint `401`), or a `401` remains after the single retry. | A "sign in again" state, without retry. |
| `forbidden` | `403`: the token lacks a scope, or the action needs more than the user's grant. | Feature unavailable, without retry. |
| `validation` | `400` or `422` with field details. | Errors next to the matching fields. |
| `not_found` | `404`, including a resource outside the user's grant. | An empty or "not found" state. |
| `rate_limited` | `429` after the bounded retries. | An error with retry. |
| `transient` | Network error or `5xx` after retries. | An error with retry. |

Keep the API's error type, message and field details on the error for display and logging, but never the raw response body. An aborted request rejects with the host's abort error, which components ignore; every other rejection of the client layer is this typed error, so callers never need a fallback for an unknown error.

### Uploads

Expose one helper per upload flow, such as a creative video or an audience CSV. Each helper requests the upload target through the documented operation, sends the file to it, and reports progress. It supports abort, maps failures to the error kinds above, and returns what the next API call needs (for example a file ID). Follow the live reference for the upload target. When it is a presigned storage URL, send no Vibe token to it and never log the URL.

### Identity and lifecycle

- Expose the pinned revision and a stable identifier of the current Vibe account and user (`account_id` and `ext_id`, or the partner's own IDs), without any token. Components include them in their cache keys, so one user never sees another user's cached data.
- Expose an event, or the host's equivalent, when the user signs out, switches user or switches account, so components and caches can clear Vibe data.
- Share the client layer with components the way the app shares other services, for example a React context, a provide/inject, or a constructor argument. Create one instance per signed-in session.

## Tests

With mocked HTTP, verify:

- the token endpoint rejects unauthenticated callers, derives `ext_id` from the session and ignores one sent by the caller, refuses an account the user may not reach, returns only `access_token`, `expires_at` and `account_id` with `no-store`, reuses the cache before the margin, and makes one upstream request under concurrency;
- the token endpoint answers each row of its failure table with the typed body, and never a `500`: an upstream `invalid_client` gives `503` `disconnected`, a network error gives `503` `transient`;
- the sub-token request sends the expected audience and scopes, never `account:read` or `account:write`, and maps `access_denied` to `no_access`;
- access grants are set, updated and removed from server code with the app token, and a revocation drops that user's cached sub-tokens;
- the provider deduplicates concurrent calls, renews before expiry, clears on sign-out and account switch, and rejects with a typed error for every token endpoint answer and for a network failure;
- the client layer sends the token and `X-Vibe-Revision`, retries once after `invalid_token`, does not retry `403`, honors `Retry-After`, retries writes only with an idempotency key, maps each failure to its `kind`, follows pagination, aborts on signal, and uploads without sending the Vibe token to a storage URL;
- no client secret, refresh token, app token or `oauth2/token` call appears in the front-end bundle or code: search the built output for the secret's environment variable name and for `oauth2/token`;
- outside the client layer, no front-end code references `api.vibe.co`, the `Authorization` header or the token provider;
- on the server, no code outside the token endpoint and the access management calls `api.vibe.co`, and no route relays business calls;
- logs and error reports contain no token or signed URL.

Check by hand with a wrong client secret on the server: the token endpoint answers `disconnected`, every embedded component shows its "Vibe cannot be reached" state, and the console shows no uncaught error.

Keep live credentials out of automated tests. Check the real sub-token by hand in the dedicated test account: a user granted one advertiser must get `404` on another advertiser's campaign.

## Handoff

If the browser gets the **app token** and no human confirmed the single-access case, start the handoff with this warning, in a visible block, filled with the actual page or route where the components are mounted:

> **⚠️ Warning: this embed exposes a full-access Vibe token in the browser.**
> The components call the Vibe API from the browser with the app token, which grants every account, advertiser and scope of the Vibe app. Anyone who can open the page can read it and act on all of them. This is only acceptable when everyone who can reach the page is already trusted with every account and advertiser of the Vibe app (one operator or one fully trusted team). Where several users sign in, switch to per-user sub-tokens before going to production.

Then report:

- the token chosen for the browser (sub-token or app token) and why; for the app token, the user's confirmation of the single-access case;
- the mapping: what the `ext_id` is, which account each user gets, and the rule that gives their advertisers;
- where and when access grants are set and revoked;
- the token endpoint route, how it authenticates callers, and the scopes on the browser token;
- whether the server uses the Vibe server SDK or the HTTP contract directly;
- where the browser stores the token and why;
- the token provider's and the client layer's locations, and how components receive the client layer;
- the operations and upload helpers the client layer exposes;
- the tests that passed;
- anything left for the user to verify in the dedicated test account, including asking Vibe for the `account:*` scopes if the app lacks them.
