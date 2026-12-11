# @fliwright/target-playwright

Use `createPlaywrightTarget` to map parity actions and observations to a Chromium page. By default, each attempt owns its browser and context. A CDP connection mode can attach to a dedicated Chrome process with a preconfigured wallet profile.

```sh
npm install -D @fliwright/target-playwright playwright-core@1.57.0
npx playwright-core install chromium
```

Run `fliwright doctor --playwright --strict --json` from the test project to verify browser startup and the Flutter environment. The adapter and browser probe use Chromium Headless Shell by default. Set `FLIWRIGHT_PLAYWRIGHT_CHANNEL=chrome` to use installed Google Chrome. Individual parity targets can still set their own Playwright launch options.

Pass the published page URL and bind business IDs to Playwright locators. Observations use strict, visible elements and can read text, input values and enabled state. Test-specific actions can perform ordinary browser interactions. Browser launch, navigation and cleanup happen inside the attempt. The adapter takes the page's origin from the configured URL and closes unexpected popups. SDK source changes are unnecessary.

## Mock a wallet from shared Support Settings

Set `mockWallet` on an isolated Playwright target to provide a fixed EVM account and chain. The adapter resolves the callback once per attempt and injects a provider into the DApp's top-level page before its scripts run. The wallet is discoverable through `window.ethereum` and EIP-6963. It handles `eth_accounts`, `eth_requestAccounts`, `eth_chainId`, and `net_version`. Signature and transaction requests receive EIP-1193 error `4200`. Tests for authenticated business state can seed the Web test backend or use the CDP profile below when the DApp requires genuine signatures.

In Orderly App, reuse the existing `orderly-wallet` declaration from `.fliwright/support/wallet-settings.ts`. This example belongs beside that file. It uses the project's existing `ethers` dependency to derive the address and cross-check an optional configured address. Pass the same numeric chain ID to `mockSavedWallet(chainId)` and to Flutter's wallet setup.

```ts
import { readSupportSettings } from '@fliwright/core';
import { type PlaywrightMockWallet } from '@fliwright/target-playwright';
import { Wallet } from 'ethers';
import { walletSettings } from './wallet-settings.js';

export function mockSavedWallet(chainId: number): () => Promise<PlaywrightMockWallet> {
  return async () => {
    const { address, privateKey } = await readSupportSettings(walletSettings);
    let derivedAddress: string;
    try {
      derivedAddress = new Wallet(privateKey.startsWith('0x') ? privateKey : `0x${privateKey}`).address;
    } catch {
      throw new Error('The Orderly test wallet requires an EVM private key.');
    }
    if (address && address.toLowerCase() !== derivedAddress.toLowerCase()) {
      throw new Error('The Orderly test wallet address does not match the configured key.');
    }
    return { address: derivedAddress, chainId };
  };
}
```

Use `mockWallet: mockSavedWallet(chainId)` in `createPlaywrightTarget`. The existing Support Settings precedence applies, including CI environment variables. Only the public address and chain ID are passed from the callback into the browser.

## Wallet browser over CDP

The optional Playwright package ships the setup wizard. Run it from the test project with Google Chrome installed.

```sh
pnpm exec fliwright-playwright setup-wallet https://dapp.example/trade
```

The wizard opens the DApp and Chrome Web Store in a dedicated profile. Install your test wallet in Chrome, choose the test account and network, connect to the DApp, then press Enter in the terminal. The wizard checks that the page reports a connected EIP-1193 account and chain, saves the local settings and closes its Chrome. Pass `--extension-id <id>` to open the wallet’s exact store page. Omit the URL on subsequent runs to reopen the saved DApp and profile.

Use the saved profile in the project's Web target. Fliwright starts and stops Chrome for each attempt.

```ts
import { createPlaywrightTarget, walletProfile } from '@fliwright/target-playwright';

createPlaywrightTarget({
  ...walletProfile(),
  build: 'dapp-build',
  readiness,
  actions,
  observations,
});
```

Run `fliwright doctor --playwright` from the same project to check that Chrome can start from the saved profile.

If the extension locks on Chrome restart, add its unlock step to your project’s wallet action and read the password from the runner’s secret store. Wallet secrets belong in the wallet UI or the secret store. The local setup file stores the DApp URL, Chrome path and selected extension ID.

For projects with their own browser provisioning, `cdp.launch` takes an executable path and profile directory and starts Chrome on a loopback debugging port. `cdp.endpointURL` attaches to a running profile and leaves its Chrome process active after the attempt. Both modes create a DApp tab in the existing default context and close the attempt’s tab and wallet popups during cleanup. The popup allowlist takes exact origins such as `chrome-extension://<id>`.

Actions can inspect `page.context().pages()` to find an allowed wallet popup and automate its approval UI. The adapter closes unexpected popups opened by the DApp and constrains top-level navigation for pages it owns. A popup origin must be explicitly allowlisted before its page can remain open.

Use the public address supplied by the App test fixture as the expected Web wallet account. A readiness probe can verify the connected EIP-1193 account and chain without writing the address into parity evidence.

```ts
const expectedAddress = process.env.FLIWRIGHT_TEST_WALLET_ADDRESS!.toLowerCase();
const expectedChainId = process.env.FLIWRIGHT_TEST_CHAIN_ID!.toLowerCase();

async function walletReadiness(page: PlaywrightPage, { stepId }: { stepId?: string }) {
  const state = await page.evaluate(async () => {
    const provider = (window as Window & { ethereum?: { request(input: { method: string }): Promise<unknown> } }).ethereum;
    if (!provider) return undefined;
    const [accounts, chainId] = await Promise.all([
      provider.request({ method: 'eth_accounts' }),
      provider.request({ method: 'eth_chainId' }),
    ]);
    return { account: Array.isArray(accounts) ? accounts[0] : undefined, chainId };
  });
  const accountMatches = typeof state?.account === 'string'
    && state.account.toLowerCase() === expectedAddress;
  const chainMatches = typeof state?.chainId === 'string'
    && state.chainId.toLowerCase() === expectedChainId;
  return {
    ready: stepId !== 'wallet-connected' || accountMatches && chainMatches,
    source: 'EIP-1193 wallet provider',
    evidence: { accountMatches, chainMatches, chainId: String(state?.chainId ?? 'unavailable') },
  };
}
```

Bind a project action to the DApp's Connect control, wait for a page from the allowlisted wallet extension, and approve the expected connection request there. Keep signature approval actions explicit so a position test cannot authorize unrelated transactions.

The CDP endpoint grants control over the authenticated browser. Keep it on loopback or behind an authenticated tunnel. Provision the wallet profile and test-wallet material through the runner's secret store. The initialized profile must be available before a run and must not be open in another Chrome process. Use a dedicated test wallet and chain for automated signing.

## App-to-Web position check

Use ordered parity steps when one side changes shared account state and the other side observes its propagation. Here `candidate` is Flutter and `reference` is the wallet-connected Web target. The final checkpoint still reads both targets, so it can compare the App position with the Web position after Web readiness confirms the row appeared.

```ts
const positionCase = defineParityCase({
  id: 'perp-position-propagation',
  version: '1',
  execution: 'ordered',
  steps: [
    {
      kind: 'action',
      id: 'connect-test-wallet',
      target: 'reference',
      action: 'connectWallet',
      args: {},
    },
    { kind: 'wait', id: 'wallet-connected', target: 'reference', timeoutMs: 30_000 },
    {
      kind: 'action',
      id: 'open-position-in-app',
      target: 'candidate',
      action: 'openPosition',
      args: { symbol: 'PERP_ETH_USDC', side: 'long', quantity: '0.01' },
    },
    {
      kind: 'action',
      id: 'show-web-positions',
      target: 'reference',
      action: 'showPositions',
      args: {},
    },
    { kind: 'wait', id: 'web-position-visible', target: 'reference', timeoutMs: 60_000 },
    {
      kind: 'checkpoint',
      id: 'position-values',
      screenshot: true,
      fields: [{
        id: 'quantity',
        observation: 'positionQuantity',
        dependsOn: ['symbol', 'side'],
        expectedInputs: { symbol: 'PERP_ETH_USDC', side: 'long' },
        rule: { kind: 'decimal', tolerance: '0.0001' },
        expected: '0.01',
      }],
    },
  ],
});
```

The Web readiness callback should use the `stepId` `web-position-visible` to poll for the matching position. The Flutter action should return only after its order is confirmed filled. The fixture must provide the same symbol and side inputs to both targets. Wallet readiness should independently verify that the EIP-1193 address matches the App fixture's expected public address.

Each target supplies a read-only readiness probe. Provide observable business signals such as loaded form data or resolved market state. For a published site, these can come from the rendered page. The parity runner checks both targets before the first business action, rechecks the active target before each step, and verifies readiness after capturing each checkpoint. The report includes probe counts, timestamps, and the last observed signals.
