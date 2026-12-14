---
package: "@fliwright/target-playwright"
path: "packages/fliwright-target-playwright"
source_fingerprint: "fe50a5192a61f155260efc149dc1f9e26f2268bfed6f3790b21e8e304ad1383b"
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
