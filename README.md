# Vibe Embedded Toolkit

Claude Code plugin marketplace for the Vibe Developer Platform embedded toolkit: skills to embed Vibe UI components in a partner's own product.

## Installation

Installation is a two-step process: first register the marketplace, then install the plugin.

### Step 1: Register the marketplace

This downloads the plugin catalog but does not activate any plugin yet.

```bash
/plugin marketplace add vibe-ad/vibe-embedded-toolkit
```

### Step 2: Install the plugin

```bash
/plugin install vibe-embedded-toolkit@vibe-embedded-toolkit
```

This also installs its dependency, the `vibe-developers-toolkit` plugin, which brings the `vibeco-developers-*` Vibe Developer Platform skills from [vibe-ad/skills](https://github.com/vibe-ad/skills). It tracks the latest release of that repository, with no version pin. Auto-update is off by default for this marketplace: turn it on under `/plugin` → **Marketplaces**, or run `claude plugin update vibe-developers-toolkit@vibe-embedded-toolkit`.

You can also browse and install plugins interactively with `/plugin` and navigating to the **Discover** tab.

Plugins install to **user scope** (`~/.claude/`) by default, so they are available across all your projects.

### Alternative: npx add-skill

```bash
npx add-skill vibe-ad/vibe-embedded-toolkit
```

## Usage

Once installed, Claude triggers the skills from context, or you invoke them as slash commands:

```
/vibeco-embed-auth
/vibeco-embed-component-building
/vibeco-embed-reporting-dashboard
```

## Repository Layout

The marketplace lists two plugins. Only `vibe-embedded-toolkit` lives in this repository; `vibe-developers-toolkit` is fetched from [vibe-ad/skills](https://github.com/vibe-ad/skills) and installed as its dependency.

```mermaid
flowchart LR
    M["Marketplace<br/><b>vibe-embedded-toolkit</b><br/><code>.claude-plugin/marketplace.json</code>"]
    E["Plugin<br/><b>vibe-embedded-toolkit</b><br/><code>./embedded-toolkit</code>"]
    D["Plugin<br/><b>vibe-developers-toolkit</b><br/><code>github: vibe-ad/skills</code>"]
    M --> E
    M --> D
    E -. depends on .-> D
```

```
vibe-embedded-toolkit/
├── .claude-plugin/
│   └── marketplace.json             # Marketplace registry: every plugin must be listed here
├── .github/
│   └── workflows/
│       └── validate-release.yml     # Validates on every push, publishes a GitHub release on version tags
├── embedded-toolkit/                # The vibe-embedded-toolkit plugin
│   ├── .claude-plugin/
│   │   └── plugin.json              # Plugin manifest: holds the plugin version
│   └── skills/                      # One directory per skill, discovered automatically
│       ├── vibeco-embed-auth/
│       │   └── SKILL.md
│       ├── vibeco-embed-component-building/
│       │   └── SKILL.md
│       └── vibeco-embed-reporting-dashboard/
│           └── SKILL.md
├── LICENSE
└── README.md
```

## Plugins

### vibe-embedded-toolkit

| Skill | Description |
|---|---|
| `vibeco-embed-auth` | Set up the token bridge (server-side token minting and refresh) and the browser client layer (token provider, typed Vibe client) that embedded Vibe UI components depend on. Run it first. |
| `vibeco-embed-component-building` | Build an embeddable Vibe business UI component (channel selector, location picker, audience picker, creative uploader, strategy form…) that owns its Vibe data and follows the host project's look. |
| `vibeco-embed-reporting-dashboard` | Build a reporting dashboard (KPI totals, chart with a user-chosen granularity, breakdowns, filters, freshness, insights, export) on top of the Vibe reporting API. Use with `vibeco-embed-component-building`. |

### vibe-developers-toolkit (dependency)

The `vibeco-developers-*` skills (app setup, auth, API client, CLI, audiences, schema mapping, API key migration). See [vibe-ad/skills](https://github.com/vibe-ad/skills).

## Releasing

The plugin version lives only in `embedded-toolkit/.claude-plugin/plugin.json` (semver). Users receive a change only when this version changes.

1. Bump `version` in `embedded-toolkit/.claude-plugin/plugin.json` in the pull request that changes the plugin. The `version-bump` CI job fails a pull request that changes `embedded-toolkit/` without raising this version.
2. Merge the pull request. On `main`, the `validate` job runs `claude plugin validate`, then the `release` job creates the `v<version>` tag and its GitHub release. Nothing to tag by hand.
