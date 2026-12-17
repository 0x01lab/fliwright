---
package: "@fliwright/target-playwright"
path: "packages/fliwright-target-playwright"
source_fingerprint: "e3190fbc1e9401678f78cd612f0af6d15e19a8f08d9492f4297583815c4f49f0"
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
