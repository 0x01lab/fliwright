import { createContext, useContext, useLayoutEffect, type MutableRefObject } from 'react';
import { useLocation } from '@tanstack/react-router';
import type { WebMcpInput } from '../webmcp-contracts.js';

const pages: Record<string, string> = {
  '/': 'execution_board',
  '/overview': 'overview',
  '/runs': 'execution_board',
  '/queue': 'execution_board',
  '/projects': 'project_directory',
  '/targets': 'project_directory',
  '/projects/$projectId': 'project',
  '/projects/$projectId/kanban': 'execution_board',
  '/projects/$projectId/testcases': 'test_case_list',
  '/projects/$projectId/scenarios': 'project',
  '/projects/$projectId/runs': 'test_run_list',
  '/run-history': 'test_run_list',
  '/projects/$projectId/run-reports': 'execution_report_list',
  '/projects/$projectId/overview': 'project_overview',
  '/projects/$projectId/regression-sets': 'regression_set_list',
  '/projects/$projectId/scans': 'project',
  '/projects/$projectId/settings': 'project',
  '/test-cases': 'test_case_list',
  '/test-plans': 'test_plan_directory',
  '/projects/$projectId/plans': 'test_plan_list',
  '/projects/$projectId/plans/$planId': 'test_plan_detail',
  '/projects/$projectId/plans/$planId/cycles/$cycleId': 'test_cycle',
  '/plan-reports': 'report_list',
  '/projects/$projectId/plan-reports': 'report_list',
  '/reports': 'report_list',
  '/projects/$projectId/reports': 'report_list',
  '/run-reports': 'execution_report_list',
  '/execution-reports': 'execution_report_list',
  '/plan-reports/$reportId': 'plan_report',
  '/run-reports/$id': 'test_replay',
  '/reports/$id': 'test_replay',
  '/requests/$id': 'test_run_detail',
  '/devices': 'device_list',
  '/devices/$id': 'device_detail',
  '/workers': 'worker_list',
  '/webmcp/confirm/$draftId': 'run_confirmation',
};

export type CloudPageDetails = {
  pageType: string;
  contextStatus: 'ready' | 'loading' | 'unavailable' | 'no_case_selected' | 'no_run';
  message?: string;
  projectId?: string;
  requestId?: string;
  executionAttemptId?: string;
  reportId?: string;
  runId?: string;
  catalogId?: string;
  caseId?: string;
  commit?: string;
  suite?: string;
  title?: string;
  runStatus?: string;
  test?: { testId: string; testAttemptId: string; title?: string; attemptOutcome?: string; testOutcome?: string };
  nextTool?: { name: 'cloud_get_failure_evidence'; arguments: WebMcpInput<'cloud_get_failure_evidence'> };
};

export type CloudPageSnapshot = { href: string; details: CloudPageDetails };
export const CloudPageSelection = createContext<MutableRefObject<CloudPageSnapshot | undefined> | null>(null);

export function useCloudPageDetails(details: CloudPageDetails | undefined) {
  const selection = useContext(CloudPageSelection);
  const href = useLocation({ select: location => location.href });
  useLayoutEffect(() => {
    if (!selection || !details) return;
    const value = { href, details };
    selection.current = value;
    return () => { if (selection.current === value) selection.current = undefined; };
  }, [selection, href, details]);
}

export function currentCloudPage(
  state: {
    location: { href: string; pathname: string };
    matches: Array<{ fullPath: string; globalNotFound?: boolean; params: object; search: object }>;
  },
  selection?: CloudPageSnapshot,
) {
  const { location, matches } = state;
  const match = matches.at(-1);
  const path = location.pathname;
  if (selection?.href === location.href) return { path, ...selection.details };
  const pageType = match && !match.globalNotFound ? pages[match.fullPath.replace(/\/$/, '') || '/'] ?? 'other' : 'unknown';
  const params = match?.params as { projectId?: string; planId?: string; cycleId?: string; reportId?: string } | undefined;
  const section = path.split('/').filter(Boolean).at(-1);
  const view = pageType === 'project'
    ? section === 'scenarios' || section === 'runs' || section === 'scans' || section === 'settings' ? section : 'tests'
    : undefined;
  return { path, pageType, contextStatus: 'no_case_selected', projectId: params?.projectId,
    planId: params?.planId, cycleId: params?.cycleId, reportId: params?.reportId,
    view,
    message: 'No test case is selected on this page. Open a case detail or a test replay to analyze its execution.' };
}
