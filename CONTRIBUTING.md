# Contributing

This guide is for the maintainers of the Vibe Embedded Toolkit: how the repository is organized, how changes are checked, and how the plugin and the SDK are released. To use the toolkit, see the [README](README.md).

## Repository layout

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
│       ├── validate-release.yml     # Validates on every push, publishes a GitHub release on version tags
│       ├── sdk.yaml                 # Lints, tests and builds the SDK on pull requests
│       └── sdk-release.yaml         # Release pull request, tag and npm publication of the SDK
├── embedded-toolkit/                # The vibe-embedded-toolkit plugin
│   ├── .claude-plugin/
│   │   └── plugin.json              # Plugin manifest: holds the plugin version
│   └── skills/                      # One directory per skill, discovered automatically
│       ├── vibeco-embed-auth/
│       │   └── SKILL.md
│       ├── vibeco-embed-component-building/
│       │   └── SKILL.md
│       ├── vibeco-embed-server-sdk/
│       │   └── SKILL.md
│       └── vibeco-embed-reporting-dashboard/
│           └── SKILL.md
├── sdk/                             # The @vibe-ad/embedded-sdk npm package
│   ├── src/
│   ├── CHANGELOG.md                 # Written by release-please
│   └── package.json                 # Holds the SDK version
├── release-please-config.json       # Release settings of the SDK
├── .release-please-manifest.json    # Current SDK version, updated by release-please
├── CONTRIBUTING.md
├── LICENSE
└── README.md
```

## Checks

CI runs these on every pull request; run them locally before pushing.

```bash
# Plugin and marketplace
claude plugin validate . --strict
claude plugin validate embedded-toolkit --strict

# SDK
cd sdk
npm ci
npm run format:check && npm run lint && npm run typecheck && npm test && npm run build && npm run check:package
```

Pull requests are squash-merged and their title becomes the commit on `main`, so give them a [Conventional Commits](https://www.conventionalcommits.org/) title, such as `feat(sdk): …` or `fix: …`. For the SDK, that title decides the next version (see [Releasing the SDK](#releasing-the-sdk)).

## Releasing the plugin

The plugin version lives only in `embedded-toolkit/.claude-plugin/plugin.json` (semver). Users receive a change only when this version changes.

1. Bump `version` in `embedded-toolkit/.claude-plugin/plugin.json` in the pull request that changes the plugin. The `version-bump` CI job fails a pull request that changes `embedded-toolkit/` without raising this version.
2. Merge the pull request. On `main`, the `validate` job runs `claude plugin validate`, then the `release` job creates the `v<version>` tag and its GitHub release. Nothing to tag by hand.

## Releasing the SDK

The SDK is published to npm as [`@vibe-ad/embedded-sdk`](https://www.npmjs.com/package/@vibe-ad/embedded-sdk). Its version lives in `sdk/package.json` and follows [semver](https://semver.org/); it is never bumped by hand. [release-please](https://github.com/googleapis/release-please) computes it from the [Conventional Commits](https://www.conventionalcommits.org/) that touch `sdk/`. Pull requests are squash-merged, so their **title** is the commit that counts.

| Pull request title | Before 1.0.0 | From 1.0.0 |
| --- | --- | --- |
| `fix(sdk): …` | patch (0.1.0 → 0.1.1) | patch (1.2.0 → 1.2.1) |
| `feat(sdk): …` | minor (0.1.0 → 0.2.0) | minor (1.2.0 → 1.3.0) |
| `feat(sdk)!: …`, or a `BREAKING CHANGE:` footer | minor (0.1.0 → 0.2.0) | major (1.2.0 → 2.0.0) |
| `docs`, `test`, `chore`, `ci`, `refactor` | no release | no release |

1. Merge pull requests into `main` as usual. The `SDK release` workflow keeps one pull request open, titled `chore(main): release embedded-sdk <version>`, with the next version and the changelog entries.
2. When the release is ready, merge that pull request. The workflow tags `embedded-sdk-v<version>`, creates its GitHub release, checks the SDK again and publishes it to npm. Nothing to tag or publish by hand.

To force a version, for example `1.0.0`, add a `Release-As: 1.0.0` footer to a commit message.

Publication uses [npm trusted publishing](https://docs.npmjs.com/trusted-publishers): npm accepts the package from the `sdk-release.yaml` workflow of this repository, in its `npm` environment, without any token.
