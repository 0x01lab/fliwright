---
package: "@fliwright/target-playwright"
path: "packages/fliwright-target-playwright"
source_fingerprint: "caec55621a31ba6bf75d29ab5338d357f8ee1e180c1893cc288b16be635044bd"
generated: true
---

# Target Playwright Capabilities

## Responsibility

Map parity actions and observations to browser sessions and provide the optional Playwright browser setup command.

## Boundary

### May Depend On

- `@fliwright/core`

### Must Not Own

- `Business fixtures`
- `Flutter lifecycle`
- `Reporting`

## Owned Capabilities

- `Chromium parity target`
- `Simulated EVM wallet identity for browser tests`
- `Local Chrome profile setup for wallet-connected browser tests`

## Package Entrypoints

- `.`

## Binary Entrypoints

- `fliwright-playwright`

## Public Exports

- `createPlaywrightTarget`
- `ManagedChromeOptions`
- `PlaywrightCdpOptions`
- `PlaywrightLocator`
- `PlaywrightMockWallet`
- `PlaywrightPage`
- `PlaywrightTargetOptions`
- `setupWalletProfile`
- `walletProfile`
- `WalletProfileSetupOptions`

## Source Anchors

- `packages/fliwright-target-playwright/src/ManagedChrome.ts`
- `packages/fliwright-target-playwright/src/MockWallet.ts`
- `packages/fliwright-target-playwright/src/NavigationDiagnostics.ts`
- `packages/fliwright-target-playwright/src/WalletProfile.ts`
- `packages/fliwright-target-playwright/src/cli.ts`
- `packages/fliwright-target-playwright/src/index.ts`
