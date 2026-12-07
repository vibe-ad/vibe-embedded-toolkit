# Vibe Embedded Toolkit

Embed Vibe in your app. This toolkit gives you two things to bring Vibe's CTV advertising into your own product:

| | What it does |
| --- | --- |
| [Claude Code plugin](#claude-code-plugin) | AI agent skills that build the integration with you: authentication, Vibe features as components of your app, reporting dashboards. |
| [Server SDK](#server-sdk) | [`@vibe-ad/embedded-sdk`](sdk/), a Node.js SDK that mints your users' Vibe tokens and manages their access to Vibe accounts. |

## How this repository is organized

```
vibe-embedded-toolkit/
├── .claude-plugin/
│   └── marketplace.json    # Marketplace: lists the plugins Claude Code can install
├── embedded-toolkit/       # Plugin vibe-embedded-toolkit
│   └── skills/             # The vibeco-embed-* skills
└── sdk/                    # npm package @vibe-ad/embedded-sdk
```

- **Marketplace** (`.claude-plugin/marketplace.json`): the catalog Claude Code reads when you add this repository with `/plugin marketplace add`. It lists both plugins.
- **Plugin** (`embedded-toolkit/`): the `vibeco-embed-*` skills. It installs the Vibe Developer Platform skills of [vibe-ad/skills](https://github.com/vibe-ad/skills) as a dependency.
- **SDK** (`sdk/`): the server-side Node.js package, published to npm on its own and usable without Claude Code.

## Claude Code plugin

### Installation

Installation is a two-step process: first register the marketplace, then install the plugin.

#### Step 1: Register the marketplace

This downloads the plugin catalog but does not activate any plugin yet.

```bash
/plugin marketplace add vibe-ad/vibe-embedded-toolkit
```

#### Step 2: Install the plugin

```bash
/plugin install vibe-embedded-toolkit@vibe-embedded-toolkit
```

This also installs its dependency, the `vibe-developers-toolkit` plugin, which brings the `vibeco-developers-*` Vibe Developer Platform skills from [vibe-ad/skills](https://github.com/vibe-ad/skills). It tracks the latest release of that repository, with no version pin. Auto-update is off by default for this marketplace: turn it on under `/plugin` → **Marketplaces**, or run `claude plugin update vibe-developers-toolkit@vibe-embedded-toolkit`.

You can also browse and install plugins interactively with `/plugin` and navigating to the **Discover** tab.

Plugins install to **user scope** (`~/.claude/`) by default, so they are available across all your projects.

#### Alternative: npx add-skill

```bash
npx add-skill vibe-ad/vibe-embedded-toolkit
```

### Usage

Once installed, Claude triggers the skills from context, or you invoke them as slash commands:

```
/vibeco-embed-auth
/vibeco-embed-server-sdk
/vibeco-embed-component-building
/vibeco-embed-reporting-dashboard
```

### Skills

| Skill | Description |
|---|---|
| `vibeco-embed-auth` | Set up the token bridge (per-user sub-tokens minted on the server, access grants for your users) and the browser client layer (token provider, typed Vibe client) that everything Vibe embedded in your app depends on. Run it first. |
| `vibeco-embed-server-sdk` | Use the [server SDK](#server-sdk) (`VibeServerClient`, Node.js) to mint sub-tokens and manage your users' access, instead of the raw HTTP contract. Tokens and access only: business calls stay in the browser client layer. Chosen from `vibeco-embed-auth`. |
| `vibeco-embed-component-building` | Build a Vibe feature into your app as a UI component (channel selector, location picker, audience picker, creative uploader, strategy form…) that owns its Vibe data and follows your app's look. |
| `vibeco-embed-reporting-dashboard` | Build a reporting dashboard (KPI totals, chart with a user-chosen granularity, breakdowns, filters, freshness, insights, export) on top of the Vibe reporting API. Use with `vibeco-embed-component-building`. |

#### Vibe Developer Platform skills (installed as a dependency)

The `vibeco-developers-*` skills (app setup, auth, API client, CLI, audiences, schema mapping, API key migration). See [vibe-ad/skills](https://github.com/vibe-ad/skills).

## Server SDK

```bash
npm install @vibe-ad/embedded-sdk
```

```ts
import { VibeServerClient } from '@vibe-ad/embedded-sdk';

const vibe = new VibeServerClient({
  clientId: process.env.VIBE_CLIENT_ID!,
  clientSecret: process.env.VIBE_CLIENT_SECRET!,
  baseUrl: 'https://api.vibe.co',
  scopes: ['account:read', 'account:write' /* , the scopes your app needs */],
});

const token = await vibe.getExternalToken(userId, accountId);
```

It runs on your server only, with Node.js 22.12 or later. See the [SDK README](sdk/README.md) for its full API, errors and caching, and the [sub-tokens guide](https://developers.vibe.co/v2027-01-01/docs/give-your-users-their-own-token-sub-tokens) of the developer docs for the HTTP flow it wraps.

## Contributing

To work on the toolkit itself (repository layout, checks, releases), see [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
