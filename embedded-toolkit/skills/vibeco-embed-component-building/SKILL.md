---
name: vibeco-embed-component-building
description: Build an embeddable Vibe business UI component inside a partner's product, such as a channel selector, a location picker, an audience picker, a creative uploader or a strategy form, with its Vibe data, cache and state, with a look that follows the host's own design system. Covers the data/logic/view split, the value/onChange contract, caching, writes on user action, and the loading, empty, error and disconnected states. Use to build, generate or refactor any embedded Vibe component. Needs the client layer of vibeco-embed-auth.
license: MIT
---

# Vibe embed components: business components with a host-owned look

An embedded Vibe component is a business component that runs in the partner's front end. It fetches what it needs from the Vibe API, caches it, keeps the user's state (a selection, a draft, an upload in progress), and calls Vibe when the user acts. Only its look belongs to the host: it is drawn with the host project's own design system, so it reads as part of the partner's product.

There is no pre-built Vibe component package. Each component is built in the host codebase, in its framework and conventions, by following this file.

## Prerequisite: the Vibe client layer

Every Vibe call made by a component goes through the project's Vibe client layer. This covers reads before display, searches as the user types, writes when the user clicks a button, polling of long-running jobs, and file uploads. The client layer, built with `vibeco-embed-auth`, is the only code that knows the API base URL, attaches the Bearer token from the token provider, sends the pinned `X-Vibe-Revision`, retries, follows pagination and maps API errors.

Before writing any component code, check that the client layer exists and works:

1. Search the codebase for it: a module that calls `api.vibe.co`, sends `X-Vibe-Revision`, and reads its token from a `VibeTokenProvider` (`getAccessToken`, `invalidate`).
2. Confirm it exposes the operations the component needs as typed functions, with abort support and pagination, or that you can add them there.
3. Confirm it turns every failure, token failures included, into typed errors with a `kind` (`disconnected`, `no_access`, `unauthorized`, `forbidden`, `validation`, `not_found`, `rate_limited`, `transient`).
4. Confirm it exposes the pinned revision, an identifier of the current installation or tenant, and a sign-out or tenant-switch event.
5. For an upload component, confirm it has an upload helper for that flow.

If the client layer is missing or incomplete, stop and use `vibeco-embed-auth` to build or extend it, together with the server token endpoint and the token provider it stands on. Come back here once the client layer works.

These rules hold for every component:

- Components never call `fetch`, an HTTP library or an SDK against `api.vibe.co` directly, and never build an `Authorization` header.
- The Vibe server SDK (`VibeServerClient`) only mints tokens and manages access on the partner's server. It is never a way to fetch component data: do not import it in a component, and do not load component data through a server route, server component, server action or loader that calls Vibe. Component data comes from the client layer, in the browser.
- Components never read, store or pass tokens. They do not import the token provider. They receive the client layer the way the host shares services.
- When a component needs an operation the client layer does not have, add it to the client layer, following `vibeco-embed-auth`. Do not inline it in the component.
- Components never retry on their own what the client layer already retries (`invalid_token`, `429`, transient failures). A retry button in an error state is fine.
- A file upload goes through the client layer's upload helper, so progress, abort and errors are handled in one place.

## Read the live pages

Resolve these through `https://developers.vibe.co/llms.txt` before writing code. They win over this file if details change:

- The reference page of every operation the component calls: parameters, response shape, enum values, required scope.
- `https://developers.vibe.co/docs/api-concepts.md`
- `https://developers.vibe.co/docs/pagination-rules.md`

List the scopes the component's operations need and check that the browser token carries them (see `vibeco-embed-auth`, rule 6). If a scope is missing, tell the user instead of working around it. The browser token is usually a sub-token limited to one account and to the signed-in user's advertisers: never build a component that needs `account:read`, `account:write` or every advertiser of the account (creating an advertiser, for example) unless the user confirmed the single-access case.

If the API has no operation for something the component should do, say so and leave that part out. Do not call undocumented endpoints, and do not fake the data.

## Follow the host project's UI standards

The component must look and behave like the rest of the host product. Inspect the codebase before writing the view, and reuse what you find:

- **Design system:** the component library and its primitives (select, combobox, checkbox, tree, table, tabs, dialog, toast, skeleton, empty state), design tokens, spacing, typography and icons.
- **Styling:** Tailwind, CSS modules, CSS-in-JS, utility classes or plain CSS. Use the one the project uses.
- **Patterns:** how existing screens show loading, empty, error and confirmation states, and how they lay out forms and lists.
- **Text:** the i18n setup and its key naming. Every user-facing string goes through it.
- **Accessibility:** the keyboard and ARIA conventions the host primitives already provide.
- **Tooling:** the form library, the data-fetching and cache library, state management, folder structure, naming, the test runner and lint rules.

Do not add a UI library, Vibe branding, Vibe colors or a copy of the Vibe dashboard's look. Add a dependency only when the host has no equivalent capability, and only after the user agrees.

## Split every component into three parts

Keep these three parts in separate files, whatever the framework. The dependency direction is one way: view → logic → client layer.

| Part | Owns | Never contains |
| --- | --- | --- |
| **Data access** | Named Vibe operations from the client layer, wrapped as queries and mutations with their cache keys and freshness. | UI state, markup, styles. |
| **Logic** (hook, composable, service, store or controller, in the host's idiom) | Server state, local UI state (search text, expanded nodes, current step), the user's selection or draft, derived view data (grouping, filtering, counts), actions, validation, and mapping between the API shape and the component's value. | Markup, styles, host UI components, direct HTTP calls. |
| **View** | Rendering the logic's view data with the host's primitives, and calling its actions on user events. | Vibe calls, the client layer, business rules. |

This split lets the logic be tested without a DOM, lets the host change the look without touching the behavior, and lets several views share one piece of logic.

## Define the public contract

Each component exposes a small contract, expressed in the host framework's idiom (props, inputs, attributes, events or callbacks):

- **Scope:** the IDs the component works within, such as `advertiserId`, `campaignId` or `strategyId`. Never read them from global state.
- **Value:** `value` and `onChange` for a controlled component, with an optional `defaultValue` for an uncontrolled one. The value uses the shape the API expects on submit, for example the list of channel IDs a strategy takes, so the host can store it in its own form and submit it later.
- **Events, not side effects:** the component reports changes and results through callbacks or events (`onChange`, `onSuccess`, `onError`). It never writes into the host's form or store directly.
- **Submission:** a field component, such as a selector or picker, never submits on its own; the host's form does. An action component, such as a publish button, an uploader or an audience sync, performs its write itself and exposes its pending, success and error state.
- **Independence:** several instances on one page do not share selection state. Shared data, such as the channel catalog, is shared only through the cache.
- **Composition:** larger sections, such as strategy targeting, are built by composing field components through the same contract. They are not built by reaching into the internals of those components.

When the scope, the value shape or the submission owner is unclear, ask the user before writing code.

## Classify the data and cache it accordingly

Use the host's data-fetching and cache library when it has one. Otherwise keep a small cache in the data access part. Include the installation or tenant identifier and the pinned API revision, both exposed by the client layer, in every cache key, so data never leaks across tenants or revisions. Clear Vibe data from the cache on the client layer's sign-out or tenant-switch event.

| Kind | Examples | Freshness |
| --- | --- | --- |
| **Reference catalog** | channels, devices, age ranges, genders, demographic segments, interest segments, location search results | Long-lived, shared by every instance, fetched once per session; can be persisted when the host already persists cache. |
| **Account data** | advertisers, audiences, creatives, campaigns, strategies, balance, invoices | Short freshness, keyed by account and scope, invalidated after any related write, cleared on sign-out and tenant switch. |
| **Job state** | audience sync status, report status, upload progress | Polled while running, with backoff; polling stops at a terminal state or when the component is removed, and resumes from the job ID. |

For data access:

- Fetch what the view needs before showing it, and render a skeleton in the host's style meanwhile. Do not block the host's page on a component's data.
- Use the client layer's single-page calls, and load more pages on scroll or on request. Use its page-iterating helper only when the catalog is small and the docs say so.
- Search on the server when the API supports it, with a debounce and the documented minimum length. Filter on the client only for catalogs already loaded in full.
- Deduplicate identical in-flight requests, and cancel outdated ones with the client layer's abort support when the inputs change.

## Writes on user action

When a click or a submit changes something in Vibe:

1. Validate locally first, using the rules from the live docs, and show errors next to the right field.
2. Disable the trigger while the request is pending, and prevent double submission.
3. When the operation supports an `idempotency_key`, generate one per user submission, pass it to the client layer, and reuse it when the user retries that submission, so a retry cannot create duplicates.
4. Update the UI optimistically only for changes that can be reverted cleanly. Otherwise wait for the response.
5. On success, invalidate the related cache keys and report through `onSuccess`.
6. On failure, pick the state from the error's `kind`: `validation` errors go next to their fields, the other kinds follow the states below. Keep the user's input, and report through `onError`.
7. Ask for confirmation, in the host's dialog style, before a destructive or billable action such as delete, publish or archive.

## States every component handles

The client layer rejects with one typed error, whose `kind` already says what happened, including when no token could be obtained. The logic part turns it into a state:

- Map `kind` to a state in **one function** of the logic part, shared by all its queries and actions. Do not write a `try`/`catch` with its own message around each call, and do not branch on HTTP statuses or error bodies.
- Handle every rejection. Each query and action catches the client layer's errors and stores them as state, so no promise rejection goes unhandled and nothing reaches the console as an uncaught error. Ignore abort errors.
- Never fall back to a generic "Something went wrong" for a known `kind`, and never leave a loader running after a failure: every failure ends in one of the states below.

- **Loading:** a skeleton or spinner in the host's style.
- **Empty:** a message explaining what is missing, and the next step when there is one.
- **Error:** kinds `transient` and `rate_limited` get a message and a retry action; kind `unauthorized` gets a "sign in again" message without retry. Never show raw API error bodies.
- **Not found:** kind `not_found`, for example a strategy deleted elsewhere, or a resource outside the user's grant. Show it as missing, not as an error.
- **Disconnected:** kind `disconnected`, the Vibe installation needs reconnecting or fixing, for example a wrong client secret on the server. Say that Vibe cannot be reached right now, with a "connect Vibe" action or a callback the host handles. Do not retry in a loop.
- **No access:** kind `no_access`, the signed-in user has no Vibe access on this account. Show a "no access, ask your administrator" state, and do not retry.
- **Forbidden:** kind `forbidden`, the token lacks a scope or the action needs more than the user's grant. Explain that the feature is unavailable, and do not retry.
- **Partial:** some data loaded and some failed, for example one page of results. Show what loaded, and offer a retry for the rest.

## Workflow

1. Check the client layer, as described in the prerequisite.
2. Read the live pages for the operations involved, and list the scopes they need.
3. Inspect the host's UI standards and tooling.
4. Write the contract (scope, value shape, events, submission owner), and confirm it with the user when anything is ambiguous.
5. Build the data access and logic parts, with their tests.
6. Build the view with the host's primitives.
7. Wire the component into one real host screen or form, so its value flows into the host's submission.
8. Run the tests and the host's lint and type checks.

## Tests

- **Logic:** test with a mocked client layer, not mocked HTTP. Cover the mapping between the API shape and the value, selection changes, derived view data, validation, cache invalidation after writes, polling start and stop, and every state in the list above: make the mocked client layer reject with each `kind`, and check the state it gives and that no rejection is left unhandled.
- **View:** use the host's component testing tool. Check that the view renders each state and calls the right action on user events.
- **Boundary:** search the component's files for `api.vibe.co`, `Authorization`, `fetch(`, `VibeServerClient` and token provider imports. None should appear outside the client layer, and no server route should load the component's data from Vibe.
- Keep live credentials out of automated tests. Any manual check against the live API happens in the partner's dedicated test advertiser, after showing the user the operation and its request body and getting their confirmation.

## Handoff

Report:

- the component's contract (scope, value shape, events, submission owner);
- the Vibe operations and scopes it uses, and any client layer operations you added;
- how each kind of data is cached and invalidated;
- which host primitives and patterns the view reuses;
- the screen where it is wired;
- the tests that passed;
- any gap in the API that kept part of the component out.
