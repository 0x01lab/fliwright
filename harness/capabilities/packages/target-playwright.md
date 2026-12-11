---
package: "@fliwright/target-playwright"
path: "packages/fliwright-target-playwright"
source_fingerprint: "c2867977147b44b27f70d9fb699bf794f1dd13e068cdfe1f1890379cd9b86e2a"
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
