import { discoverInteractions, type DiscoveredAction, type DiscoveredTarget } from './DiscoverInteractions.js';
import type { FliwrightDriver } from './Driver.js';
import { digest } from './LivingAppMap.js';
import { location, matches, robotBlock, robotFrame, type RobotLocation } from './RobotQueue.js';

export async function dispatchDiscoveryAction(driver: FliwrightDriver, target: DiscoveredTarget, action: DiscoveredAction) {
  const { x, y } = target.hitPoint!;
  if (action.kind === 'tap') return driver.page.clickAt(x, y);
  const direction = action.details?.directions?.at(-1);
  if (action.kind !== 'scroll' || !direction) throw new Error('Unsupported Robot action.');
  const region = target.visibleRegion!;
  const horizontal = direction === 'left' || direction === 'right';
  const distance = Math.min(240, (horizontal ? region.width : region.height) * 0.4);
  const delta = direction === 'up' || direction === 'left' ? distance : -distance;
  await driver.page.dragFrom(x, y, horizontal ? delta : 0, horizontal ? 0 : delta);
}

/** Generated tests pin the approved action and assert the actual destination independently. */
export async function replayDiscoveryStep(driver: FliwrightDriver, from: RobotLocation, actionId: string, buildId: string) {
  async function observe() {
    const observation = await discoverInteractions((method, params) => driver.sendRequest(method, params));
    if (!buildId || observation.runtimeBuildId !== buildId) {
      throw new Error('App build unavailable or different. Launch Flutter with --dart-define=FLIWRIGHT_BUILD_ID matching the approved path.');
    }
    const frame = robotFrame(observation);
    if (!frame) throw new Error('Ambiguous surface during test replay.');
    return frame;
  }
  async function locate() {
    const frame = await observe();
    const target = frame.view.targets.find(target => target.actions.some(action => action.id === actionId));
    const action = target?.actions.find(action => action.id === actionId);
    if (!matches(frame, from) || !target || !action) throw new Error('Recorded action unavailable.');
    const reason = robotBlock(frame, target, action, { allowAction: [actionId] }, true);
    if (reason) throw new Error(reason);
    return { target, action, signature: digest([frame.view.viewId, frame.view.fingerprints.layout, target.hitPoint, action.details]) };
  }
  const settle = () => driver.page.settle({ stableFrames: 2, throwOnTimeout: true });
  await settle();
  const first = await locate();
  await settle();
  const live = await locate();
  if (live.signature !== first.signature) throw new Error('Unstable test target.');
  await dispatchDiscoveryAction(driver, live.target, live.action);
  await settle();
  return location(await observe());
}
