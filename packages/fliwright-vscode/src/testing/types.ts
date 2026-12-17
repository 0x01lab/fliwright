import type * as vscode from 'vscode';

export type TestNodeStatus = 'passed' | 'failed' | 'running' | 'queued' | 'skipped' | 'interrupted' | 'unknown';

export interface TestFileNode {
  kind: 'testFile';
  uri: vscode.Uri;
  relPath: string;            // workspace-relative, used in node ids
  label: string;
  status: TestNodeStatus;
  ranAt?: number;
}

export interface TestGroupNode {
  kind: 'testGroup';
  id: string;                 // "<relPath>::<ancestor titles joined by '/'>/<title>"
  label: string;
  status: TestNodeStatus;
  /** Eagerly-built subtree (group→children are produced in one pass per file
   *  so getChildren(testGroup) can simply return this array). */
  children?: TestTreeNode[];
}

export interface TestCaseNode {
  kind: 'testCase';
  platform?: 'ios' | 'android';
  id: string;                 // "<relPath>::<ancestor titles joined by '/'>/<title>"
  label: string;
  /** Anchored Vitest full-name pattern; titles may themselves contain '/' or regexp syntax. */
  testNamePattern: string;
  status: TestNodeStatus;
  durationMs?: number;
  error?: string;
  fileUri: vscode.Uri;
}

export interface TestAssertionNode {
  kind: 'testAssertion';
  id: string;
  label: string;
  status: 'passed' | 'failed' | 'running' | 'skipped';
  fileUri: vscode.Uri;
  assertionIndex: number;
  durationMs?: number;
  error?: string;
}

export interface EmptyNode {
  kind: 'empty';
  label: string;
}

export type TestTreeNode =
  | TestFileNode | TestGroupNode | TestCaseNode | TestAssertionNode | EmptyNode;

/** Build the stable id for a test/group from its ancestor chain. */
export function testNodeId(relPath: string, ancestorTitles: string[], title: string): string {
  const chain = [...ancestorTitles, title].map((t) => t).join('/');
  return `${relPath}::${chain}`;
}

/** Status used as the aggregate of children. */
export function aggregateStatus(statuses: TestNodeStatus[]): TestNodeStatus {
  if (statuses.includes('running')) return 'running';
  if (statuses.includes('failed')) return 'failed';
  if (statuses.includes('interrupted')) return 'interrupted';
  if (statuses.includes('queued')) return 'queued';
  if (statuses.includes('passed')) return 'passed';
  if (statuses.includes('skipped')) return 'skipped';
  return 'unknown';
}
