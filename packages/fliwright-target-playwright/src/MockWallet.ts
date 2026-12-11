import { randomUUID } from 'node:crypto';
import type { Page } from 'playwright-core';

export interface PlaywrightMockWallet {
  address: string;
  chainId: number;
}

export function validateMockWallet(wallet: PlaywrightMockWallet): PlaywrightMockWallet {
  if (typeof wallet?.address !== 'string' || !/^0x[\da-f]{40}$/i.test(wallet.address)) {
    throw new Error('Mock wallet requires a valid EVM address.');
  }
  if (!Number.isSafeInteger(wallet.chainId) || wallet.chainId < 1) {
    throw new Error('Mock wallet requires a positive integer chain ID.');
  }
  return wallet;
}

export function installMockWallet(page: Page, origin: string, { address, chainId }: PlaywrightMockWallet): Promise<void> {
  return page.addInitScript(({ origin, address, chainId, uuid }) => {
    if (window.top !== window || window.location.origin !== origin) return;

    const networkVersion = String(chainId);
    const chainHex = `0x${chainId.toString(16)}`;
    const provider = {
      isConnected: () => true,
      async request({ method }: { method: string }): Promise<string[] | string> {
        switch (method) {
          case 'eth_accounts':
          case 'eth_requestAccounts':
            return [address];
          case 'eth_chainId':
            return chainHex;
          case 'net_version':
            return networkVersion;
          default:
            throw Object.assign(new Error('Method is not supported by the test wallet.'), { code: 4200 });
        }
      },
      // The mock starts connected and its account and chain stay fixed.
      on() { return this; },
      removeListener() { return this; },
    };
    Object.defineProperty(window, 'ethereum', { value: provider, configurable: true });
    const info = Object.freeze({
      uuid,
      name: 'Fliwright Test Wallet',
      rdns: 'network.fliwright.test-wallet',
      icon: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jvb0AAAAASUVORK5CYII=',
    });
    const detail = Object.freeze({ info, provider });
    const announce = () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail }));
    window.addEventListener('eip6963:requestProvider', announce);
    announce();
  }, { origin, address, chainId, uuid: randomUUID() });
}
