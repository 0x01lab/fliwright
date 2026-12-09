import type { RunManifest } from '@fliwright/core';
import type { PlannedCheck, PlanRevision } from '../PlanScope.js';
import type { ResolvedCheck } from '../test-plan-configurations.js';

/**
 * Browser-facing DTOs. Keep these shapes aligned with the HTTP responses; the
 * web bundle must not infer them from server store classes.
 */
export interface ReportView {
  id: string;
  requestId: string;
  executionAttemptId?: string;
  manifest: RunManifest;
  report: unknown;
  tests: Array<{
    testId: string;
    attemptId: string;
    result: Record<string, any>;
    timeline: Record<string, any>;
    trace: unknown;
    issues: string[];
  }>;
  issues: string[];
  files: string[];
  expiresAt: number;
}

export interface CaseRuns {
  catalogId: string;
  items: Array<{
    id: string;
    suite: string;
    caseId: string;
    status: string;
    createdAt: number;
    scenario?: string;
  }>;
}

interface CycleCandidate {
  configurationId: string;
  catalogId?: string;
  commit: string;
  configRevision: number;
  scenarioFingerprint?: string;
  build: string;
}

export interface TestCycle {
  id: string;
  planId: string;
  revision: number;
  name: string;
  candidates: CycleCandidate[];
  resolution: ResolvedCheck[];
  author: string;
  createdAt: number;
}

type Status = 'pending' | 'running' | 'passed' | 'failed' | 'blocked' | 'skipped' | 'interrupted';

export interface PlanResult {
  kind: 'automated' | 'manual' | 'carried';
  status: Status;
  author: string;
  at: number;
  note?: string;
  evidence?: string[];
  requestId?: string;
  executionAttemptId?: string;
  replay?: { id: string; testId: string; attemptId: string };
  retried?: boolean;
  carriedFrom?: string;
}

export interface CheckResult {
  check: PlannedCheck;
  issue?: string;
  result: PlanResult;
  history: PlanResult[];
}

export interface CycleSummary {
  cycle: TestCycle;
  plan: PlanRevision;
  items: CheckResult[];
  counts: Record<Status, number> & { total: number };
  coverage: Array<{ sourceId: string; criterionId: string; checkIds: string[]; status: 'uncovered' | 'pending' | 'passed' | 'failed'; required: boolean }>;
  conclusion: 'passed' | 'failed' | 'incomplete';
}

export interface PlanReview {
  decision: 'accepted' | 'deferred' | 'rejected';
  note: string;
  author: string;
  at: number;
}

export interface PlanReport {
  id: string;
  author: string;
  createdAt: number;
  note?: string;
  summary: CycleSummary;
  reviews?: PlanReview[];
}

export interface PlanListEntry {
  id: string;
  name: string;
  kind: PlanRevision['kind'];
  branch?: string;
  revision: number;
  createdAt: number;
  checkCount: number;
}

export interface PlanReportList {
  items: Array<{
    id: string;
    projectId: string;
    planName: string;
    cycleName: string;
    conclusion: CycleSummary['conclusion'];
    counts: CycleSummary['counts'];
    builds: string[];
    createdAt: number;
  }>;
  hasMore: boolean;
}
