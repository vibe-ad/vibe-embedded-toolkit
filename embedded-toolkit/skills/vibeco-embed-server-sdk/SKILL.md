---
name: vibeco-embed-server-sdk
description: Use the Vibe server SDK (VibeServerClient, Node.js 22.12 or later) on a partner's server to mint per-user sub-tokens for embedded Vibe components and to grant or revoke the access of the partner's users to Vibe accounts and advertisers. Tokens and access only, the SDK makes no business call. Use when vibeco-embed-auth sends you here, or when code already imports VibeServerClient. NOT for the browser side (use vibeco-embed-auth), nor for server-side business calls (use vibeco-developers-api-client).
license: MIT
---

# Vibe server SDK: sub-tokens and external identities on Node.js

The Vibe server SDK wraps, for a Node.js server, what `vibeco-embed-auth` describes as an HTTP contract: requesting sub-tokens for the partner's users, caching them, and managing which Vibe accounts and advertisers each user may reach. Its entry point is `VibeServerClient`.

`vibeco-embed-auth` stays the reference for the design: which token goes to the browser, the token endpoint's contract, the browser token provider, the client layer, the error kinds and the tests. This skill only replaces its "Server: sub-tokens" part with SDK calls. Read `vibeco-embed-auth` first if it was not used in this session.

## Read the SDK's README

The SDK's README is the reference for its API: settings, methods, return values, errors and token caching. It wins over this file if details change. Read it before writing code:

- once the package is installed, in `node_modules/@vibe-ad/embedded-sdk/README.md`, which matches the installed version;
- before that, on `https://www.npmjs.com/package/@vibe-ad/embedded-sdk`.

This file only adds what the embed needs on top of it: where the SDK may run, how its errors map to the embed's error kinds, and what to test.

## What the SDK does, and what it does not

The SDK manages **tokens and access, nothing else**. It makes no business call to the Vibe API: no campaigns, strategies, audiences, creatives, reports, balance or invoices.

| Concern | Where it runs | Through what |
| --- | --- | --- |
| Minting a sub-token for the signed-in user | Partner's server, in the token endpoint | The SDK's sub-token method |
| Granting, changing and revoking a user's access; creating accounts | Partner's server, on permission changes | The SDK's access and account methods |
| **Every business call**: reads, searches, writes, polling, uploads | **Browser** | The client layer of `vibeco-embed-auth`, called by the components, with the sub-token from the token provider |

Adopting the SDK changes nothing on the browser side. In particular:

- **Do not move business calls to the server because the SDK is there.** Never use a token from the SDK, app token or sub-token, to fetch campaigns, reports or any other resource from a server route, server component, server action or loader, and never add a server route that relays business calls to `api.vibe.co`. The app token reaches every account and advertiser of the Vibe app, and a relay erases the per-user limits of the sub-token.
- **Do not build a server-side Vibe client next to the SDK.** The only server code that talks to Vibe is the shared SDK instance, called by the token endpoint and by the access management code.
- **Never import the SDK in the client layer, a component, or any module the browser bundle can reach.** The client layer knows the token provider; the token provider knows the partner's token endpoint; only that endpoint knows the SDK.
- **File uploads go from the browser to the presigned URL**, through the client layer's upload helper. They never transit the partner's server.

If the user asks for business calls on the server (a scheduled sync, a back-office job with no UI), that is a separate server-side integration, built with `vibeco-developers-api-client`, not with this SDK.

## When to use it

Use the SDK when all of these hold:

- the code that mints tokens runs on **Node.js 22.12 or later**, in JavaScript or TypeScript, and the project can load an **ES module** (the SDK is ESM only);
- the Vibe app uses **Client credentials**. The SDK does not handle the OAuth Connection flow, and OAuth apps cannot request sub-tokens;
- the browser gets **sub-tokens**, as `vibeco-embed-auth` recommends.

Otherwise, implement the HTTP contract of `vibeco-embed-auth` directly. Never run the SDK in a browser, an edge runtime exposed to users, or any bundle shipped to the client: it holds the app's client secret.

## Install and configure

1. Check whether the project already depends on the SDK (`VibeServerClient` imported somewhere). If so, reuse its instance.
2. Otherwise install `@vibe-ad/embedded-sdk` from npmjs.org with the project's package manager. Use **exactly this name**: similar names on public registries belong to unrelated publishers, and this package receives the app's client secret. If it cannot be installed, tell the user and fall back to the HTTP contract of `vibeco-embed-auth`; do not copy the SDK's source into the project.
3. Create the instance as the README describes: one per process, in a server-only module imported only from server code, with the client secret loaded through the project's secret mechanism, never from a variable exposed to the client.
4. Configure the scopes the access management needs and the scopes the components need, and use the same base URL everywhere: sub-token audiences are built from it.

The SDK does not check the credentials when it starts. A wrong client secret only shows up on the first token request, so the token endpoint must turn it into `disconnected` (below), or every page that embeds a component breaks with a generic error.

## The token endpoint

Write the route `vibeco-embed-auth` describes (authentication, CSRF, `ext_id` and account from the session, `no-store`, typed error answers), with the SDK's sub-token method doing the Vibe part. Return the token as it comes: do not add a second cache in front of the SDK's.

**Every** failure leaves the route as one of the typed answers of `vibeco-embed-auth`; none leaves it as an unhandled exception, a framework error page or a bare `500`. Map failures in one function, `tokenErrorKind(error)`, kept next to the shared instance and unit-tested; route handlers never write their own `instanceof` chains or messages. It gives:

- `no_access` when the SDK says this user has no access to this account (`ExternalTokenDeniedError`), except when the audience itself is refused (its `cause` is a `VibeApiError` with `type` `invalid_request`: wrong base URL, OAuth app), which is `disconnected`;
- `disconnected` for bad credentials or configuration (`VibeApiError` with `type` `invalid_client`, `invalid_scope`, `invalid_request` or `invalid_grant`);
- `transient` for anything else: rate limits, Vibe outages, network failures, timeouts, unexpected errors. An input error thrown before any call (a malformed `ext_id`, scopes outside the config) also answers `transient`, so the page keeps a usable state, but log it as an error: it is a bug in the partner's mapping.

Log the error's `name`, `status` and `type`, never a token or the client secret, and alert on `disconnected` with the project's alerting, once per incident.

Never send the app token to a browser, except in the single-access case confirmed as `vibeco-embed-auth` requires, and never use it for business calls on the server (see the first section).

## Managing access

Call the SDK's access methods from server code that reacts to changes in the partner's permissions (user invited, role changed, user removed, new partner customer), never from a route that passes user input straight through. The README gives the method for each change.

- A failed access change must reach whoever triggered it (the admin screen that changed a role, the provisioning job's report). Never swallow it: the user would keep, or never get, the access the partner believes they have.
- Batch provisioning jobs pace their writes to the rate limits of the live reference.
- The SDK's token cache lives in each process. With several processes, a revoked user may keep a token until it expires, on top of the delay `vibeco-embed-auth` describes. Tell the user when revocations must be faster than that.

## Tests

- Unit-test `tokenErrorKind`: one case per rule above, including a wrong client secret that gives `disconnected` and an unknown `Error` that gives `transient`.
- Unit-test the token endpoint with a mocked SDK instance: it passes the session's `ext_id` and account, answers with `no-store`, and answers `no_access`, `disconnected` and `transient` with the statuses `vibeco-embed-auth` gives, never a `500` or an HTML error page.
- Unit-test access management: permission changes call the right access method, and a failed access change is reported, not swallowed.
- Run every test listed in `vibeco-embed-auth`, especially that the SDK, the client secret and `oauth2/token` are absent from the front-end bundle, and that no server route calls a business endpoint of `api.vibe.co`.
- Check by hand with a wrong client secret: the token endpoint answers `disconnected`, and every embedded component shows its "Vibe cannot be reached" state, not a generic error or an endless loader.
- Check by hand in the dedicated test account: a user granted one advertiser gets a token limited to it, and cannot reach another advertiser's resources.

## Handoff

Add to the `vibeco-embed-auth` handoff:

- the SDK version installed, and the module that creates the shared instance;
- the configured scopes and the scopes given to browser sub-tokens;
- where `tokenErrorKind` lives, and how a `disconnected` answer is alerted;
- the code paths that call each access method, and when;
- the revocation delay accepted by the user;
- a confirmation that no server code makes business calls to Vibe: every business call goes through the browser client layer.
