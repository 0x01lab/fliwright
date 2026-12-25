import { z } from 'zod/v4';
import type { RequestState, TestRequest } from '@fliwright/cloud-protocol';

const id = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$/);
const commit = z.string().regex(/^(?!0{40}$)[a-f0-9]{40}$/);
const name = z.string().min(1).max(100);
const project = { projectId: id };
const run = { ...project, requestId: id };
const cycle = { ...project, planId: id, cycleId: id };
const page = { offset: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(), limit: z.number().int().min(1).max(25).optional() };
const query = z.string().trim().max(200).optional();
const state = z.enum([
  'queued', 'assigned', 'preparing', 'running', 'finalizing', 'cancel_requested',
  'completed', 'cancelled', 'superseded', 'infrastructure_failed',
] satisfies RequestState[]);
const verdict = z.enum(['passed', 'failed', 'skipped', 'interrupted', 'unknown'] satisfies TestRequest['verdict'][]);
const selection = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('suite'), suite: name }),
  z.strictObject({ mode: z.literal('case'), suite: name, caseId: z.string().regex(/^[a-zA-Z0-9._:/-]{1,300}$/) }),
]);

export const webMcpTools = {
  cloud_find_projects: {
    description: 'Find Fliwright Cloud projects by name or ID.',
    input: z.strictObject({ query, ...page }),
  },
  cloud_find_test_cases: {
    description: 'Find test cases and named scenarios in a scanned catalog. A branch selects its latest ready scanned snapshot.',
    input: z.strictObject({ ...project, ref: z.union([
      z.strictObject({ branch: z.string().trim().min(1).max(200) }),
      z.strictObject({ commit }),
      z.strictObject({ catalogId: id }),
    ]), query, suite: name.optional(), scenarioOffset: page.offset, ...page }),
  },
  cloud_list_test_runs: {
    description: 'List project test runs. Use verdict for test results and state for execution lifecycle.',
    input: z.strictObject({ ...project, state: state.optional(), verdict: verdict.optional(), query, ...page }),
  },
  cloud_get_test_run: {
    description: 'Get the current state, verdict, queue position, execution attempts and report availability of a test run.',
    input: z.strictObject(run),
  },
  cloud_get_failure_evidence: {
    description: 'Find failure stages and replay evidence. Pass testId and testAttemptId together to inspect the exact replay selection.',
    input: z.strictObject({ ...run, executionAttemptId: id.optional(), testId: z.string().min(1).max(500).optional(),
      testAttemptId: z.string().min(1).max(500).optional(), limit: page.limit })
      .refine(input => Boolean(input.testId) === Boolean(input.testAttemptId), 'Supply both test attempt identifiers'),
  },
  cloud_list_test_plans: {
    description: 'List project test plans with their latest revision and recent cycle and report IDs.',
    input: z.strictObject({ ...project, planId: id.optional(), ...page }),
  },
  cloud_get_cycle_progress: {
    description: 'Read live test-cycle progress, candidate builds, failed or pending checks and uncovered acceptance criteria.',
    input: z.strictObject({ ...cycle, status: z.enum(['pending', 'running', 'passed', 'failed', 'blocked', 'skipped', 'interrupted']).optional(), ...page }),
  },
  cloud_get_plan_report: {
    description: 'Read the published test-plan snapshot, recent review decisions and verified release Pages URL when available.',
    input: z.strictObject({ ...project, reportId: id, ...page }),
  },
  cloud_prepare_test_run: {
    description: 'Prepare a test suite or case run at a pinned commit and return a Cloud confirmation page for the user.',
    input: z.strictObject({ ...project, catalogId: id, commit, selection, scenario: name.optional() }),
    confirmation: true,
  },
  cloud_prepare_cycle_run: {
    description: 'Prepare explicitly selected test-cycle checks and return a Cloud confirmation page for the user.',
    input: z.strictObject({ ...cycle, checkIds: z.array(id).min(1).max(25) }),
    confirmation: true,
  },
};

export const webMcpPageTool = {
  name: 'cloud_get_page_context',
  description: 'Start here for questions about the current Cloud page or selected test case. Returns the page type, selection state and exact arguments for a follow-up tool when available.',
  input: z.strictObject({}),
};

export type WebMcpToolName = keyof typeof webMcpTools;
export type WebMcpInput<Name extends WebMcpToolName> = z.infer<(typeof webMcpTools)[Name]['input']>;
export type WebMcpConfirmation = {
  projectId: string;
  projectName: string;
  expiresAt: number;
  result?: WebMcpSubmission;
} & ({
  kind: 'test-run';
  commit: string;
  suite: string;
  scenario?: string;
  caseTitle?: string;
} | {
  kind: 'cycle-run';
  planName: string;
  cycleName: string;
  checks: Array<{ checkId: string; title: string; build: string; commit: string; platform: 'ios' | 'android'; scenario?: string }>;
});

export type WebMcpSubmission = { requestId: string; url: string } | {
  requests: Array<{ checkId: string; requestId: string; url: string }>;
  url: string;
};
