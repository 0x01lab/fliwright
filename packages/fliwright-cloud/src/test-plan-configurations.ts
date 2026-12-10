import type { TestCatalog } from '@fliwright/cloud-protocol';
import type { PlannedCheck } from './PlanScope.js';

export function configurationsWithChecks(checks: PlannedCheck[]) {
  return new Set(checks.map(check => check.configurationId));
}

export function configurationsRequiringCatalog(checks: PlannedCheck[]) {
  return new Set(checks.filter(check => check.method === 'automated' || (check.method === 'either' && check.binding))
    .map(check => check.configurationId));
}

export interface ResolvedCheck {
  id: string;
  selection?: { suite: string; caseId: string };
  issue?: string;
}

export function resolvePlanCheck(check: PlannedCheck, catalog?: TestCatalog): ResolvedCheck {
  if (check.method === 'manual') return { id: check.id };
  const binding = check.binding;
  if (!binding) return { id: check.id, issue: 'No automated test binding' };
  if (!catalog) return { id: check.id, issue: 'Candidate catalog is unavailable' };
  if ('caseId' in binding) {
    const suite = catalog.suites.find(suite => suite.cases.some(entry => entry.caseId === binding.caseId));
    return suite ? { id: check.id, selection: { suite: suite.id, caseId: binding.caseId } }
      : { id: check.id, issue: 'Test binding is absent from the candidate catalog' };
  }
  let selection: ResolvedCheck['selection'];
  for (const suite of catalog.suites) {
    for (const entry of suite.cases) {
      if (entry.file !== binding.file || entry.titlePath.join(' ') !== binding.title) continue;
      if (selection && selection.caseId !== entry.caseId) return { id: check.id, issue: 'Test binding is ambiguous' };
      selection ??= { suite: suite.id, caseId: entry.caseId };
    }
  }
  return selection ? { id: check.id, selection } : { id: check.id, issue: 'Test binding is absent from the candidate catalog' };
}
