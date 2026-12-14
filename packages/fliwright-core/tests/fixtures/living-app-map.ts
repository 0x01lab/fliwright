import type { AppMap, AppMapChange, AppMapContext, AppMapSurface } from '../../src/index.js';

export const mainContext: AppMapContext = {
  projectId: 'demo', worktreeId: 'checkout-main', mode: 'blackbox',
  version: { kind: 'git', ref: 'refs/heads/main', commit: '1'.repeat(40) },
};
export const featureContext: AppMapContext = {
  ...mainContext, worktreeId: 'checkout-feature', version: { kind: 'git', ref: 'refs/heads/feature', commit: '1'.repeat(40) },
};
export const localContext: AppMapContext = { ...mainContext, version: { kind: 'local' } };

export const assets: AppMapSurface = { kind: 'surface', id: 'assets', semanticKey: 'assets-page', name: 'Assets', layout: 'columns' };
export const wallet: AppMapSurface = { ...assets, name: 'Wallet', layout: 'cards' };
export const earn: AppMapSurface = { kind: 'surface', id: 'earn', semanticKey: 'earn-page', name: 'Earn' };
export const baseline: AppMap = {
  schemaVersion: 1, entities: [assets, { kind: 'surface', id: 'history', name: 'History' },
    { kind: 'state', id: 'member', surfaceId: 'assets', name: 'Member' },
    { kind: 'annotation', id: 'review', surfaceId: 'assets', note: 'Keep wallet tests linked', testIds: ['withdraw', 'deposit'] },
    { kind: 'interaction', id: 'withdraw.tap', surfaceId: 'assets', targetId: 'withdraw', action: 'tap' },
  ],
};
export const workingMap: AppMap = {
  ...baseline, entities: baseline.entities.map(entity => entity.kind === 'annotation' ? { ...entity, note: 'Local edit' } : entity),
};
export const mapChanges = {
  rename: { id: 'rename', before: assets, after: wallet, evidenceIds: ['obs-wallet'], dependsOn: [] },
  addEarn: { id: 'earn', after: earn, evidenceIds: ['obs-earn'], dependsOn: [] },
  addEntry: { id: 'entry', after: { kind: 'interaction', id: 'earn.tap', surfaceId: 'assets', targetId: 'earn-entry', action: 'tap' }, evidenceIds: ['obs-wallet'], dependsOn: [] },
  addEdge: { id: 'edge', after: { kind: 'transition', id: 'earn-edge', surfaceId: 'assets', toSurfaceId: 'earn', actionId: 'earn.tap', steps: ['prepare', 'activate'] }, evidenceIds: ['attempt-earn'], dependsOn: ['entry', 'earn'] },
  retireHistory: { id: 'retire', before: { kind: 'surface', id: 'history', name: 'History' }, after: { kind: 'surface', id: 'history', name: 'History', retired: true }, evidenceIds: ['review-history'], dependsOn: [] },
} as const satisfies Record<string, AppMapChange>;
