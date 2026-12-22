import type { TestCatalog } from '@fliwright/cloud-protocol';
import type { PlannedCheck, PlanRevision } from './PlanScope.js';

export function cycleScope(plan: PlanRevision, scope?: 'catalog' | 'plan') {
  const fullCatalog = Boolean(plan.branch && (scope ?? plan.scope) !== 'plan');
  const checks = fullCatalog ? plan.checks.filter(check => check.sources.some(source => source.kind !== 'regression')) : plan.checks;
  const active = configurationsWithChecks(checks);
  const configurations = fullCatalog ? plan.configurations : plan.configurations.filter(config => active.has(config.id));
  const requiredCatalogs = fullCatalog ? new Set(configurations.map(config => config.id)) : configurationsRequiringCatalog(checks);
  return { fullCatalog, checks, configurations, requiredCatalogs };
}

type CatalogCase = TestCatalog['suites'][number]['cases'][number];
type Platform = PlanRevision['configurations'][number]['platform'];

export function caseBindingIssue(entry: CatalogCase, platform?: Platform) {
  if (entry.disabled) return 'Test is disabled in the candidate catalog';
  if (entry.platform && platform && entry.platform !== platform) return `Test requires ${entry.platform}, but the plan specifies ${platform}.`;
}

export function catalogCases(catalog: TestCatalog) {
  const cases = new Map<string, { suite: string; entry: CatalogCase }>();
  for (const suite of catalog.suites) {
    for (const entry of suite.cases) {
      if (!cases.has(entry.caseId)) cases.set(entry.caseId, { suite: suite.id, entry });
    }
  }
  return cases;
}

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

export function resolvePlanCheck(check: Pick<PlannedCheck, 'id' | 'method' | 'binding'>, catalog?: TestCatalog, platform?: Platform): ResolvedCheck {
  if (check.method === 'manual') return { id: check.id };
  const binding = check.binding;
  if (!binding) return { id: check.id, issue: 'No automated test binding' };
  if (!catalog) return { id: check.id, issue: 'Candidate catalog is unavailable' };
  const resolve = (entry: CatalogCase, suite: string): ResolvedCheck => {
    const issue = caseBindingIssue(entry, platform);
    return issue ? { id: check.id, issue } : { id: check.id, selection: { suite, caseId: entry.caseId } };
  };
  if ('caseId' in binding) {
    for (const suite of catalog.suites) {
      const entry = suite.cases.find(entry => entry.caseId === binding.caseId);
      if (entry) return resolve(entry, suite.id);
    }
    return { id: check.id, issue: 'Test binding is absent from the candidate catalog' };
  }
  let match: { entry: CatalogCase; suite: string } | undefined;
  for (const suite of catalog.suites) {
    for (const entry of suite.cases) {
      if (entry.file !== binding.file || entry.titlePath.join(' ') !== binding.title) continue;
      if (match && match.entry.caseId !== entry.caseId) return { id: check.id, issue: 'Test binding is ambiguous' };
      match ??= { entry, suite: suite.id };
    }
  }
  return match ? resolve(match.entry, match.suite) : { id: check.id, issue: 'Test binding is absent from the candidate catalog' };
}
