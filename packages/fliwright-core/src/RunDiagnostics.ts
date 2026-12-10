/** Attempt-relative text artifact used by the iOS Simulator diagnostics and local viewer. */
export const IOS_SIMULATOR_LOG_PATH = 'logs/ios-simulator.log';

/** Optional live progress journal supplied by the parent runner. */
export const FLIWRIGHT_TEST_PROGRESS_FILE = 'FLIWRIGHT_TEST_PROGRESS_FILE';

export interface TestDiagnosticProgress {
  kind: 'ios-simulator';
  testName: string;
  attemptId: string;
  message: string;
}
