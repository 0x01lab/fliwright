/** Shared in-process entry points for clients of the local session worker. */
export { controlRobot, replayRobot, startRobot, type RobotSnapshot } from '../session/RobotSession.js';
export { appDiscoverCommand } from '../commands/app-discover.js';
export { planInput, planMapCommand, sourcePlanCommand } from '../commands/exploration-plan.js';
export { classifyError } from '../CommandRegistry.js';
