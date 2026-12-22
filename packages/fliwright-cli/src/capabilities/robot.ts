/** Shared server entry points for Robot clients. */
export { controlRobot, replayRobot, startRobot, watchRobot } from '../session/shared/robot.js';
export { type RobotSnapshot } from '../session/RobotSession.js';
export { appDiscoverCommand } from '../commands/app-discover.js';
export { planInput, planMapCommand, sourcePlanCommand } from '../commands/exploration-plan.js';
export { classifyError } from '../CommandRegistry.js';
