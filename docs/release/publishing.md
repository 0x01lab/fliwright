# Publishing Fliwright

This guide covers the public release paths for the Fliwright npm packages,
Flutter/Dart packages, VS Code extension, and Codex plugin.

## Required release gate

All four tag workflows call `release-gate.yml`, which requires the tagged commit
in `main` history and reruns the complete CI on that exact commit before allowing
publication. CI includes Harness checks, Node 26 public-package and extension build/lint/tests,
public-package compatibility on Node 22/24, Flutter tests and Android compilation.
Run the separate `Apple platform validation` workflow manually for unsigned iOS
compilation, XCTest and generated Flutter E2E.
The Node 26 gate includes Cloud, Worker and their shared protocol. The CLI installs the matching service version on demand.
Package suites run sequentially with at most two Vitest workers to avoid CPU/filesystem contention in timing tests.

The aggregate `CI quality gate` fails if any required job fails, is cancelled or
is skipped. Apply the reviewed main protection configuration with:

```sh
gh api --method PUT repos/0x01lab/fliwright/branches/main/protection \
  --input .github/branch-protection.json
```

This requires an up-to-date passing gate through a PR, also for administrators,
and blocks force pushes and branch deletion. No human approval count is imposed.
Changing these repository settings requires repository admin access.

Use the pinned Flutter version from CI and Node 26 for release builds. The
reviewed Android generated-host AGP/Kotlin versions live in
`harness/stack/framework.json` under `ciToolchains`; update them together with
mobile compilation validation.

## One-command project setup

The main community onboarding command is:

```sh
npx --yes --package=@fliwright/cli@latest fliwright init --agent codex --yes
```

Publish the complete CLI runtime dependency graph, including
`@fliwright/protocol`, `@fliwright/client` and `@fliwright/server`, plus the
matching Vitest package and Flutter bridge before advertising it as available. Build the CLI with its
bundled Skills (`dist/skills`); do not publish a TypeScript-only build without
these resources. Regenerate command references before the final package build.
Verify `tests/init-package.test.ts` against an extracted tarball, then verify an
actual clean npm install after publication. The local package test supplies
runtime dependencies and stubs dependency installers; it proves packaged Skill
availability and the JSON contract, not public registry availability or App
build success. The command installs project-local Skills; it does not depend on
Codex being separately installed or register a marketplace on the user's behalf.

## Codex community plugin

The community plugin is distributed from the public GitHub repository at
`https://github.com/0x01lab/fliwright.git`. The marketplace is named `fliwright`;
its plugin entry uses `git-subdir` to fetch `./plugins/fliwright` from `main`.
Users register the Git URL and install `fliwright@fliwright`, without a local
Fliwright checkout. See the [integration guide](../codex-integration.md).

Before publishing an update:

1. Update the source Skills under `.agents/skills/`, then run `pnpm plugin:sync`.
2. Bump `plugins/fliwright/.codex-plugin/plugin.json` to a new plugin version.
3. Run `node --test scripts/tests/release-codex-plugin.test.mjs` and
   `node scripts/check-codex-plugin.mjs --strict-plugin --skip-cli`, then check the bundled
   [smoke prompts](../../plugins/fliwright/test-cases.md) for affected workflows.
4. Include `.agents/plugins/marketplace.json`, the plugin manifest, and all
   referenced plugin Skills/resources in the reviewed change published to
   public `main`. Unpublished workspace edits are not remotely installable.
5. After the change reaches `main`, push a tag whose suffix exactly matches the
   plugin manifest version. The `release-codex-plugin.yml` workflow reruns the
   release gate, validates the plugin bundle and tag/version match, then creates
   a GitHub Release with generated notes, a plugin `.tar.gz` bundle and its
   `.sha256` checksum. Versions such as `1.2.3-rc.1` create a prerelease;
   build metadata such as `+codex.20261105` does not:

   ```bash
   version=$(node -p "require('./plugins/fliwright/.codex-plugin/plugin.json').version")
   git tag "codex-v${version}"
   git push origin "codex-v${version}"
   ```

6. From a clean Codex environment, register and install the public source:

   ```sh
   codex plugin marketplace add https://github.com/0x01lab/fliwright.git --ref main
   codex plugin add fliwright@fliwright
   ```

The marketplace source currently points to `main`, so users receive updates
from reviewed changes on `main`; the release tag records and gates a versioned
release but does not pin marketplace installs to that tag. To install a fixed
version, pin the marketplace source and plugin entry to the intended tag or
commit SHA.

The Codex release workflow uses Node 26 and the repository's built-in plugin
checks, including bundled Skill/source consistency. It needs no npm token or
Marketplace publishing secret: GitHub Release creation uses the automatic
`GITHUB_TOKEN` with `contents: write` scoped to the publish job. Install the
workflow on `main` before pushing the first `codex-v*` tag.

The archive contains the plugin root, including `.codex-plugin/plugin.json`,
Skills and resources. The same files are retained as a workflow artifact before
Release creation, so a failed Release upload can be retried by rerunning the
workflow. To verify a downloaded bundle, run `shasum -a 256 -c <bundle>.sha256`
in the download directory. Git marketplace installation continues to use the
repository ref; the downloadable archive does not change that installation path.

Existing users refresh the source with `codex plugin marketplace upgrade fliwright`
and reinstall with `codex plugin add fliwright@fliwright`, then start a new chat.
Keep the plugin version distinct for each published change so installations can
pick up the new bundle. For a versioned distribution, pin both the marketplace
source and its plugin entry to the intended published ref or SHA.

Publish the Node and Dart dependencies separately using the procedures below;
the plugin bundles instructions and resources, not the target App's runtime.
Distribution from a GitHub marketplace is separate from listing in the universal
OpenAI plugin directory. To offer public-directory discovery, follow the
[official submission process](https://developers.openai.com/plugins/deploy/submission).

## Release assets

- VS Code Marketplace icon: `packages/fliwright-vscode/media/fliwright-marketplace.png`
- VS Code activity bar icon: `packages/fliwright-vscode/media/fliwright.svg`
- Regenerate the PNG icon with:

```bash
node packages/fliwright-vscode/scripts/generate-marketplace-icon.mjs
```

## VS Code Marketplace

The extension is published from `packages/fliwright-vscode`.

Before the first release:

1. Create or choose a Visual Studio Marketplace publisher named `fliwright`.
2. In the publisher's Marketplace management page, add a Trusted Publishing
   policy for GitHub owner `0x01lab`, repository `fliwright`, and workflow
   `release-vscode.yml` (with no GitHub environment).
3. Confirm `packages/fliwright-vscode/package.json` has the intended
   `publisher`, `displayName`, `description`, `categories`, `keywords`, `icon`,
   `repository`, `bugs`, and `homepage`.

The GitHub Actions workflow expects the repository to be hosted at
`0x01lab/fliwright` and the Marketplace publisher to be `fliwright`. Its publish
job requests a GitHub OIDC token with `id-token: write`, which Marketplace
exchanges under that Trusted Publishing policy. No `VSCE_PAT` secret is needed.
The workflow publishes only after the release tag exactly matches the manifest
version. Configure the Marketplace policy before pushing the first tag.

Manual release verification:

```bash
pnpm --filter fliwright-vscode... build
pnpm --filter fliwright-vscode run lint
pnpm --filter fliwright-vscode run test
pnpm --filter fliwright-vscode run package
pnpm --filter fliwright-vscode run test:vsix
```

After merging the workflow, manifest version, and changelog into `main`, create
the tag on that reviewed commit to publish through GitHub Actions:

```bash
git tag vscode-v0.2.0
git push origin vscode-v0.2.0
```

The `release-vscode.yml` workflow validates the tag/version match, builds the
extension and its workspace dependencies, runs lint and unit tests, then tests
both the development extension and the installed VSIX under VS Code. It publishes
with `vsce --oidc` and uploads the VSIX to the matching GitHub release. It checks
whether the exact version already exists in Marketplace, so retrying a failed
GitHub asset upload does not republish that version. Both VS Code tests use
`xvfb` on the Linux runner. After the first tag run, verify the Marketplace
listing and the GitHub release asset.

## pub.dev

| Package | Directory | pub.dev tag pattern |
| --- | --- | --- |
| `fliwright_bridge` | `packages/fliwright-bridge` | `fliwright_bridge-v{{version}}` |
| `fliwright_bridge_riverpod` | `packages/fliwright-bridge-riverpod` | `fliwright_bridge_riverpod-v{{version}}` |
| `fliwright_design_qa` (Labs) | `packages/fliwright-design-qa` | `fliwright_design_qa-v{{version}}` |

Publish `fliwright_bridge` first. Both optional packages require a hosted bridge
version satisfying their `pubspec.yaml` constraint (currently `^0.1.0`). Their
local `pubspec_overrides.yaml` files are development conveniences and do not
make the dependency available to pub.dev consumers.

### First publication and authentication

[pub.dev requires the first version of each package to be published manually](https://dart.dev/tools/pub/automated-publishing).
Use a clean checkout of the intended main commit. For each package, run
`flutter pub get`, `flutter analyze .`, `flutter test`, and
`flutter pub publish --dry-run` before publishing. From the repository root:

```bash
(cd packages/fliwright-bridge && flutter pub publish)
```

Complete the browser authentication with the Google account that will own the
package. Wait for the bridge to be available, then check the dependent packages
against pub.dev without local path overrides before publishing them:

```bash
GITHUB_REF_NAME=fliwright_bridge_riverpod-v0.1.0 node scripts/pub-release.mjs check-dependencies
(cd packages/fliwright-bridge-riverpod && flutter pub publish)

GITHUB_REF_NAME=fliwright_design_qa-v0.1.0 node scripts/pub-release.mjs check-dependencies
(cd packages/fliwright-design-qa && flutter pub publish)
```

In **each package's Admin → Automated publishing** settings, enable GitHub
Actions publishing, set the repository to `0x01lab/fliwright`, and enter its
exact tag pattern from the table above. This requires uploader access to the
package or admin access to its verified publisher. No long-lived GitHub secret
is needed: `.github/workflows/publish-pub.yml` uses `dart-lang/setup-dart@v1`
and `id-token: write` to provision temporary OIDC credentials. `NPM_TOKEN`
does not authenticate pub.dev. If requiring a GitHub deployment environment
on pub.dev, configure the same `environment` on the publish job first.

### Subsequent releases and reruns

Update the package version and changelog, merge to main after CI passes, then
push its matching tag. For example, after changing the bridge to `0.1.1`:

```bash
git tag fliwright_bridge-v0.1.1 <merged-main-commit>
git push origin fliwright_bridge-v0.1.1
```

The workflow requires the tagged commit to belong to main history and reruns
the complete reusable release gate, including Flutter analysis/tests, package
dry runs and the Flutter E2E smoke. Only then can the publish job run. It:

1. Checks that tag, package name and manifest version agree, then queries the
   exact pub.dev version. Registry errors fail the job; only 404 means missing.
   A package that has never been published produces first-publication guidance.
2. For a missing version of an existing package, resolves the release manifest
   in a temporary directory with an isolated cache and no local overrides or
   lockfile. This blocks dependent releases until a compatible hosted bridge
   version exists. It then runs a dry run and `flutter pub publish --force`.
3. Installs the exact released version in a fresh Flutter consumer from
   `https://pub.dev`, using an isolated cache, analyzes the consumer, and runs
   a test importing the public entry point and referencing its public API.
   Installation retries up to ten times with fifteen-second delays to tolerate
   registry propagation. API analysis/test failures fail immediately.

Push dependent tags only after a required bridge release succeeds. Each tag is
an independent workflow run; pushing all tags together does not establish a
dependency order. Repeated runs of the same tag are serialized. An already
published exact version skips upload but still runs the full release gate and
consumer verification, so a run that failed after upload can be retried safely.
The same applies to tags for manually published first versions.

To rerun the public consumer check locally, without publishing anything:

```bash
GITHUB_REF_NAME=fliwright_bridge-v0.1.0 node scripts/pub-release.mjs verify
```

Release-tooling regression tests run in CI and can be run without Flutter:

```bash
node --test scripts/pub-release.test.mjs
```

## npm

Push `npm-v<version>` only after the release changes are merged to main. The npm
workflow verifies main ancestry and reruns all CI jobs through the reusable
release gate. It builds packages before lint/tests, checks tarballs, publishes
in dependency order, then installs the exact versions in a clean npm consumer.
The `CI quality gate` aggregates every required job and rejects failures or
skipped jobs. Package tests run sequentially with two workers for stable timing.


The public TypeScript packages are published by `.github/workflows/publish-npm.yml`
from a matching `npm-v<version>` tag. Public scoped packages are discovered from manifests and ordered by workspace runtime and peer dependencies. Verify `@fliwright/cloud`, `@fliwright/cloud-worker` and `@fliwright/cloud-protocol` are in `node scripts/release-packages.mjs list` before tagging. Announce the CLI release after all service packages are available. The workflow verifies that all public
package versions match, builds workspace dependencies before lint and tests, runs tarball checks and clean npm/pnpm
consumer imports, publishes in dependency order with npm provenance, and then
installs the exact published versions from the npm registry in a retrying clean
consumer smoke test. The publish step skips an exact package/version that is
already present, so rerunning a failed tag workflow is safe after a partial
publish.

Configure npm publishing before the first tag: either add this repository and
`publish-npm.yml` as a Trusted Publisher for every public package on npm, or
provide the repository Actions secret `NPM_TOKEN` with publication access to the
complete package graph. Package versions already on the registry are immutable.
The initial pub.dev publication and OIDC configuration are described above;
VS Code requires the separate Marketplace Trusted Publishing policy.

Before tagging, run:

```bash
pnpm build
pnpm lint
pnpm --workspace-concurrency=1 --filter './packages/*' -r run test --maxWorkers=2
pnpm package:check
```

The CLI and bundled Skills are the agent and CI install surface. The MCP package is no longer built or published.

## Release copy

Short VS Code Marketplace description:

> Flutter automation, recording, mocks, traces, and Riverpod state tools for
> Fliwright.

Long introduction:

> Fliwright brings Flutter app automation into VS Code. Connect to a running
> Flutter VM Service, inspect devices, run TypeScript automation scripts and
> Vitest E2E tests, record interactions into editable tests, apply local API
> mock rules, preview failure context, browse traces, and inspect or override
> Riverpod providers through the Fliwright bridge.

pub.dev `fliwright_bridge` summary:

> Flutter VM Service bridge for Fliwright automation, widget inspection,
> gestures, screenshots, recording, and network mocks.

pub.dev `fliwright_bridge_riverpod` summary:

> Riverpod observer adapter for Fliwright state inspection, watching,
> serialization, and writable provider overrides.
