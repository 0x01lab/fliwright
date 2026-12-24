import { releaseInput, ReleasePages, type Publication } from './ReleasePages.js';
import { CloudError, type TestCatalog, type TestRequest } from '@fliwright/cloud-protocol';
import type { SQLOutputValue } from 'node:sqlite';
import { CloudStore, digest, identifier, terminalStates, type MergeRun } from './CloudStore.js';
import type { ReportStore } from './ReportStore.js';
import { expandScope, unique, type PlannedCheck, type PlanRevision, type RegressionRevision } from './PlanScope.js';
import { caseBindingIssue, catalogCases, cycleScope, resolvePlanCheck, type ResolvedCheck } from './test-plan-configurations.js';
import { cycleInputSchema, manualResultSchema, planExecutionSchema, publishPlanReportSchema, regressionSetSchema, reviewDecisionSchema, testPlanDefinitionSchema } from './test-plan-contracts.js';

interface Candidate {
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
  candidates: Candidate[];
  checks?: PlannedCheck[];
  resolution: ResolvedCheck[];
  author: string;
  createdAt: number;
}
type Status = 'pending' | 'running' | 'passed' | 'failed' | 'blocked' | 'skipped' | 'interrupted';
type RecordedStatus = Exclude<Status, 'pending' | 'running'>;
export interface PlanResult {
  requestState?: import('@fliwright/cloud-protocol').RequestState;
  assignedAt?: number;
  finishedAt?: number;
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
interface SubmissionResult { kind: 'request'; requestId: string; author: string; at: number }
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
export interface PlanReport {
  id: string;
  author: string;
  createdAt: number;
  note?: string;
  summary: CycleSummary;
  reviews?: PlanReview[];
  release?: Publication;
}
interface PlanReview { decision: 'accepted' | 'deferred' | 'rejected'; note: string; author: string; at: number }
const read = <T>(row: { data?: SQLOutputValue } | undefined): T => JSON.parse(String(row?.data)) as T;

export class TestPlanStore {
  constructor(private readonly store: CloudStore, private readonly reports: ReportStore, readonly releases = new ReleasePages(store)) {}

  listPlans(projectId?: string, health = false) {
    if (projectId) this.store.project(projectId);
    const entries = this.store.db.prepare(`SELECT r.data AS data, p.project_id AS projectId,
      json_extract(projects.data,'$.name') AS projectName
      FROM test_plans p JOIN test_plan_revisions r ON r.plan_id=p.id
      JOIN projects ON projects.id=p.project_id
      WHERE (? IS NULL OR p.project_id=?) AND r.revision=(SELECT max(revision) FROM test_plan_revisions WHERE plan_id=p.id)
      ORDER BY p.rowid DESC`).all(projectId ?? null, projectId ?? null).map(row => {
      const { id, name, kind, branch, revision, createdAt, checks } = read<PlanRevision>(row);
      return { id, projectId: String(row.projectId), projectName: String(row.projectName),
        name, kind, branch, revision, createdAt, checkCount: checks.length };
    });
    if (!health) return entries;
    return entries.map(entry => {
      const recentCycles = this.cycleHealth(entry.projectId, entry.id);
      return { ...entry, latestCycle: recentCycles.at(-1), recentCycles };
    });
  }

  /** The plan directory reads the last eight cycle conclusions, oldest first. */
  private cycleHealth(projectId: string, planId: string) {
    const ids = this.store.db.prepare('SELECT id FROM test_cycles WHERE plan_id=? ORDER BY rowid DESC LIMIT 8').all(planId)
      .map(row => String(row.id)).reverse();
    return ids.map(id => {
      const { conclusion, counts, cycle } = this.summary(projectId, planId, id);
      return { id, conclusion, counts, passed: counts.passed, total: counts.total, createdAt: cycle.createdAt };
    });
  }

  plan(projectId: string, id: string, revision?: number): PlanRevision {
    const row = this.store.db.prepare(`SELECT r.data FROM test_plans p JOIN test_plan_revisions r ON r.plan_id=p.id
      WHERE p.project_id=? AND p.id=? AND (? IS NULL OR r.revision=?) ORDER BY r.revision DESC LIMIT 1`)
      .get(projectId, id, revision ?? null, revision ?? null);
    if (!row) throw new CloudError(404, 'Test plan revision not found');
    return read<PlanRevision>(row);
  }

  savePlan(projectId: string, input: unknown, author: string, edit?: { id: string; revision: number }) {
    const definition = testPlanDefinitionSchema.parse(input);
    return this.store.transaction(() => {
      this.store.project(projectId);
      const id = edit?.id ?? identifier();
      if (edit && this.plan(projectId, id).revision !== edit.revision) throw new CloudError(409, 'The plan has a newer revision');
      const sets = definition.regressionSets.map(ref => this.regressionSet(projectId, ref.id, ref.revision));
      const next: PlanRevision = { ...definition, id, projectId, revision: (edit?.revision ?? 0) + 1,
        author, createdAt: this.store.now(), checks: expandScope(definition, sets) };
      if (!edit) this.store.db.prepare('INSERT INTO test_plans VALUES(?,?)').run(id, projectId);
      this.store.db.prepare('INSERT INTO test_plan_revisions VALUES(?,?,?)').run(id, next.revision, JSON.stringify(next));
      return next;
    });
  }

  listRegressionSets(projectId: string) {
    this.store.project(projectId);
    return this.store.db.prepare(`SELECT r.data FROM regression_sets s JOIN regression_set_revisions r ON r.set_id=s.id
      WHERE s.project_id=? AND r.revision=(SELECT max(revision) FROM regression_set_revisions WHERE set_id=s.id)
      ORDER BY s.rowid DESC`).all(projectId).map(row => read<RegressionRevision>(row));
  }

  regressionSet(projectId: string, id: string, revision?: number) {
    const row = this.store.db.prepare(`SELECT r.data FROM regression_sets s JOIN regression_set_revisions r ON s.id=r.set_id
      WHERE s.project_id=? AND s.id=? AND (? IS NULL OR r.revision=?) ORDER BY r.revision DESC LIMIT 1`)
      .get(projectId, id, revision ?? null, revision ?? null);
    if (!row) throw new CloudError(404, 'Regression set revision not found');
    return read<RegressionRevision>(row);
  }

  saveRegressionSet(projectId: string, input: unknown, edit?: { id: string; revision: number }) {
    const definition = regressionSetSchema.parse(input);
    if (definition.cases.some(entry => entry.criteria.length)) throw new CloudError(400, 'Regression sets do not own plan criteria');
    return this.store.transaction(() => {
      this.store.project(projectId);
      const id = edit?.id ?? identifier();
      if (edit && this.regressionSet(projectId, id).revision !== edit.revision) throw new CloudError(409, 'The regression set has a newer revision');
      const next: RegressionRevision = { ...definition, id, revision: (edit?.revision ?? 0) + 1 };
      if (!edit) this.store.db.prepare('INSERT INTO regression_sets VALUES(?,?)').run(id, projectId);
      this.store.db.prepare('INSERT INTO regression_set_revisions VALUES(?,?,?)').run(id, next.revision, JSON.stringify(next));
      return next;
    });
  }

  requestOrigin(request: TestRequest) {
    const cycleId = request.planExecution?.cycleId;
    if (!cycleId) return undefined;
    const projectId = request.input.projectId;
    const row = this.store.db.prepare(`SELECT c.plan_id AS planId, c.data FROM test_cycles c
      JOIN test_plans p ON p.id=c.plan_id WHERE c.id=? AND p.project_id=?`).get(cycleId, projectId);
    if (!row) return undefined;
    const planId = String(row.planId), cycle = read<TestCycle>(row);
    const plan = this.plan(projectId, planId, cycle.revision);
    const matches = this.store.db.prepare(`SELECT DISTINCT check_id FROM test_cycle_results
      WHERE cycle_id=? AND json_extract(data,'$.kind')='request' AND json_extract(data,'$.requestId')=?`).all(cycleId, request.id);
    const ids = new Set(matches.map(item => String(item.check_id)));
    const checks = (cycle.checks ?? plan.checks).filter(check => ids.has(check.id)).map(check => ({
      id: check.id, title: check.title,
      configuration: plan.configurations.find(config => config.id === check.configurationId)?.name,
    }));
    return { planId, planName: plan.name, cycleId, cycleName: cycle.name, checks };
  }

  cycles(projectId: string, planId: string, health = false) {
    this.plan(projectId, planId);
    const cycles = this.store.db.prepare("SELECT json_remove(data,'$.resolution','$.checks') AS data FROM test_cycles WHERE plan_id=? ORDER BY rowid DESC").all(planId)
      .map(row => read<Omit<TestCycle, 'resolution' | 'checks'>>(row));
    if (!health) return cycles;
    return cycles.map(cycle => {
      const { counts, conclusion } = this.summary(projectId, planId, cycle.id);
      return { ...cycle, counts, conclusion, reports: this.cycleReports(cycle.id) };
    });
  }

  mergePlan(projectId: string, planId: string, branch: string) {
    const plan = this.plan(projectId, planId);
    if (plan.branch && plan.branch !== branch) throw new CloudError(409, `测试计划绑定的分支为 ${plan.branch}，请检查目标分支`);
    const { fullCatalog, checks } = cycleScope(plan);
    if (!fullCatalog && !checks.some(check => check.method !== 'manual' && check.binding))
      throw new CloudError(409, '请选择包含已绑定自动化用例的测试计划');
    return plan;
  }

  runMergePlan(catalog: TestCatalog, merge: MergeRun) {
    const { projectId, commit, catalogId } = catalog;
    const plan = this.plan(projectId, merge.planId, merge.planRevision);
    const { configurations, requiredCatalogs } = cycleScope(plan);
    const cycle = this.createCycle(projectId, plan.id, {
      name: `GitLab MR !${merge.iid} · ${merge.branch} · ${commit.slice(0, 10)}`,
      revision: plan.revision, execute: true,
      candidates: configurations.map(({ id }) => ({ configurationId: id, build: commit,
        ...(requiredCatalogs.has(id) ? { catalogId } : { commit }) })),
    }, `webhook:${projectId}`, `merge:${merge.iid}:${commit}`, false, merge);
    this.store.event(null, 'gitlab-merge-cycle-created', { projectId, ...merge, catalogId, cycleId: cycle.id });
  }

  scanRegressionCandidate(projectId: string, planId: string, commit: string) {
    return this.store.transaction(() => {
      const plan = this.plan(projectId, planId);
      if (plan.kind !== 'regression') throw new CloudError(403, 'Candidate scans are available for regression plans');
      const project = this.store.activeProject(projectId);
      const ready = this.store.catalogs(projectId).find(catalog => catalog.status === 'ready'
        && catalog.commit === commit && catalog.configRevision === project.configRevision
        && (!plan.branch || catalog.branch === plan.branch));
      return ready ? this.store.catalogScan(projectId, ready.catalogId) : this.store.createCatalogScan(projectId, commit, undefined, plan.branch);
    });
  }

  cycle(projectId: string, planId: string, cycleId: string): TestCycle {
    const row = this.store.db.prepare(`SELECT c.data FROM test_cycles c JOIN test_plans p ON p.id=c.plan_id
      WHERE p.project_id=? AND p.id=? AND c.id=?`).get(projectId, planId, cycleId);
    if (!row) throw new CloudError(404, 'Test cycle not found');
    return read<TestCycle>(row);
  }

  createCycle(projectId: string, planId: string, input: unknown, actor: string, key: string, ci = false, merge?: MergeRun) {
    const value = cycleInputSchema.parse(input);
    return this.command(actor, `${projectId}:plan:${planId}:cycle`, key, value, () => {
      this.store.activeProject(projectId);
      const plan = this.plan(projectId, planId, value.revision);
      if (ci && plan.kind !== 'regression') throw new CloudError(403, 'CI can trigger regression plans');
      if (value.scope === 'catalog' && !plan.branch) throw new CloudError(400, 'Bind a plan branch to run its full catalog');
      const { fullCatalog, checks, configurations, requiredCatalogs } = cycleScope(plan, value.scope);
      unique(value.candidates.map(candidate => candidate.configurationId), 'candidate configuration');
      const provided = new Set(value.candidates.map(candidate => candidate.configurationId));
      if (configurations.some(config => !provided.has(config.id))) {
        throw new CloudError(400, 'Provide a candidate for every configuration in the cycle scope');
      }
      const catalogs = new Map<string, TestCatalog>();
      const { configRevision } = this.store.project(projectId);
      const candidates: Candidate[] = value.candidates.map(candidate => {
        const config = plan.configurations.find(item => item.id === candidate.configurationId);
        if (!config) throw new CloudError(400, 'Unknown candidate configuration');
        if ('commit' in candidate) {
          if (requiredCatalogs.has(config.id)) throw new CloudError(409, `A ready catalog is required for automation on ${config.name}`);
          return { ...candidate, configRevision };
        }
        const catalog = this.store.catalog(projectId, candidate.catalogId);
        if (catalog.status !== 'ready' || catalog.configRevision !== configRevision) {
          throw new CloudError(409, 'Scan the candidate using the current project configuration');
        }
        if (plan.branch && catalog.branch !== plan.branch) {
          throw new CloudError(409, `Select a candidate scanned from plan branch ${plan.branch}`);
        }
        const scenario = catalog.scenarios.find(item => item.name === config.scenario);
        if (config.scenario && !scenario) throw new CloudError(409, `Scenario not in the selected catalog: ${config.scenario}`);
        catalogs.set(config.id, catalog);
        return { ...candidate, commit: catalog.commit, configRevision: catalog.configRevision, scenarioFingerprint: scenario?.fingerprint };
      });
      const platforms = new Map(configurations.map(config => [config.id, config.platform]));
      const resolution = checks.map(check => resolvePlanCheck(check, catalogs.get(check.configurationId), platforms.get(check.configurationId)));
      const cycle: TestCycle = { id: identifier(), planId, revision: value.revision, name: value.name,
        candidates, resolution, author: actor, createdAt: this.store.now() };
      if (fullCatalog) {
        const [catalog] = catalogs.values();
        if (!catalog || candidates.some(candidate => candidate.catalogId !== catalog.catalogId)) {
          throw new CloudError(409, 'Select one scanned version for the full-catalog cycle');
        }
        cycle.checks = [...checks];
        const linked = new Map<string, Set<string>>();
        checks.forEach((check, index) => {
          const caseId = resolution[index].selection?.caseId;
          if (!caseId) return;
          const ids = linked.get(check.configurationId) ?? new Set<string>();
          ids.add(caseId);
          linked.set(check.configurationId, ids);
        });
        const cases = catalogCases(catalog);
        for (const { id: configurationId, platform } of configurations) {
          for (const [caseId, { suite, entry }] of cases) {
            if (caseBindingIssue(entry, platform) || linked.get(configurationId)?.has(caseId)) continue;
            const id = digest(JSON.stringify(['catalog', configurationId, caseId]));
            cycle.checks.push({ id, configurationId, caseKey: caseId, version: '1',
              title: entry.titlePath.join(' › '), module: suite, method: 'automated', required: true,
              binding: { caseId }, criteria: [], sources: [{ kind: 'additional', id: 'branch-catalog', title: '分支目录' }] });
            resolution.push({ id, selection: { suite, caseId } });
          }
        }
      }
      this.store.db.prepare('INSERT INTO test_cycles VALUES(?,?,?,?)').run(cycle.id, planId, value.revision, JSON.stringify(cycle));
      const carried = value.carryFrom ? this.carry(projectId, plan, cycle, value.carryFrom, actor) : new Set<string>();
      if (value.execute) {
        const ids = resolution.filter(item => item.selection && !carried.has(item.id)).map(item => item.id);
        this.queueChecks(projectId, plan, cycle, actor, ids, ci, merge);
      }
      return cycle;
    });
  }

  execute(projectId: string, planId: string, cycleId: string, input: unknown, actor: string, key: string, ci = false) {
    const value = planExecutionSchema.parse(input);
    return this.command(actor, `${projectId}:${planId}:${cycleId}:execute`, key, value, () => {
      this.store.activeProject(projectId);
      const cycle = this.cycle(projectId, planId, cycleId);
      if (ci && cycle.author !== actor) throw new CloudError(403, 'Cycle outside CI scope');
      return this.queueChecks(projectId, this.plan(projectId, planId, cycle.revision), cycle, actor, value.checkIds, ci);
    });
  }

  recordManual(projectId: string, planId: string, cycleId: string, input: unknown, actor: string, key: string) {
    const value = manualResultSchema.parse(input);
    return this.command(actor, `${projectId}:${planId}:${cycleId}:manual`, key, value, () => {
      const cycle = this.cycle(projectId, planId, cycleId);
      const check = (cycle.checks ?? this.plan(projectId, planId, cycle.revision).checks).find(item => item.id === value.checkId);
      if (!check) throw new CloudError(404, 'Planned check not found');
      if (check.method === 'automated') throw new CloudError(409, 'This check requires automated execution');
      if (cycle.candidates.find(item => item.configurationId === check.configurationId)?.build !== value.build) {
        throw new CloudError(409, 'Manual result does not match the candidate build');
      }
      const result: PlanResult = { kind: 'manual', status: value.status, author: actor, at: this.store.now(), note: value.note, evidence: value.evidence };
      this.append(cycleId, check.id, result);
      return result;
    });
  }

  summary(projectId: string, planId: string, cycleId: string, ciActor?: string): CycleSummary {
    const cycle = this.cycle(projectId, planId, cycleId);
    if (ciActor && cycle.author !== ciActor) throw new CloudError(403, 'Cycle outside CI scope');
    const plan = this.plan(projectId, planId, cycle.revision);
    const resolutions = new Map(cycle.resolution.map(entry => [entry.id, entry]));
    const history = new Map<string, PlanResult[]>();
    for (const row of this.store.db.prepare('SELECT check_id,data FROM test_cycle_results WHERE cycle_id=? ORDER BY seq').all(cycleId)) {
      const id = String(row.check_id);
      const saved = read<PlanResult | SubmissionResult>(row);
      const entries = history.get(id) ?? [];
      entries.push(this.refreshEvidence(saved.kind === 'request' ? this.automatedResult(saved) : saved));
      history.set(id, entries);
    }
    const checks = cycle.checks ?? plan.checks;
    const counts = { total: checks.length, pending: 0, running: 0, passed: 0, failed: 0, blocked: 0, skipped: 0, interrupted: 0 };
    const coverageItems = new Map<string, CheckResult[]>();
    const items: CheckResult[] = checks.map(check => {
      const results = history.get(check.id) ?? [];
      const issue = resolutions.get(check.id)?.issue;
      const result: PlanResult = results.at(-1) ?? { kind: check.method === 'manual' ? 'manual' : 'automated',
        status: issue && check.method === 'automated' ? 'blocked' : 'pending', author: cycle.author, at: cycle.createdAt };
      counts[result.status]++;
      const item = { check, issue, result, history: results };
      for (const ref of check.criteria) {
        const key = `${ref.sourceId}/${ref.criterionId}`;
        const covered = coverageItems.get(key) ?? [];
        covered.push(item);
        coverageItems.set(key, covered);
      }
      return item;
    });
    const coverage: CycleSummary['coverage'] = plan.sources.flatMap(source => source.criteria.map(criterion => {
      const linked = coverageItems.get(`${source.id}/${criterion.id}`) ?? [];
      const requiredChecks = linked.filter(item => item.check.required);
      const relevant = requiredChecks.length ? requiredChecks : linked;
      const status = !relevant.length ? 'uncovered' : relevant.some(item => item.result.status === 'failed') ? 'failed'
        : relevant.every(item => item.result.status === 'passed') ? 'passed' : 'pending';
      return { sourceId: source.id, criterionId: criterion.id, checkIds: linked.map(item => item.check.id), status, required: criterion.required };
    }));
    const failed = items.some(item => item.check.required && item.result.status === 'failed') || coverage.some(item => item.required && item.status === 'failed');
    const incomplete = !counts.total || plan.sources.some(source => source.openQuestions.length) ||
      items.some(item => item.check.required && item.result.status !== 'passed') || coverage.some(item => item.required && item.status !== 'passed');
    const { checks: _checks, ...cycleSummary } = cycle;
    return { cycle: cycleSummary, plan, items, counts, coverage, conclusion: failed ? 'failed' : incomplete ? 'incomplete' : 'passed' };
  }

  publish(projectId: string, planId: string, cycleId: string, input: unknown, actor: string, key: string, ci = false) {
    const release = this.releases.binding(projectId) ? releaseInput.parse(input) : undefined;
    if (ci && release) throw new CloudError(403, '发版需要人工确认');
    const { note } = release ?? publishPlanReportSchema.parse(input);
    return this.command(actor, `${projectId}:${planId}:${cycleId}:publish`, key, release ?? { note }, () => {
      const summary = this.summary(projectId, planId, cycleId, ci ? actor : undefined);
      if (ci && summary.counts.running > 0) throw new CloudError(409, 'Wait for submitted automation before publishing');
      const report: PlanReport = { id: identifier(), author: actor, createdAt: this.store.now(), note, summary };
      this.store.db.prepare('INSERT INTO test_plan_reports VALUES(?,?,?)').run(report.id, cycleId, JSON.stringify(report));
      if (release) this.releases.enqueue(report, release);
      return report;
    });
  }

  recordReview(id: string, input: unknown, author: string, key: string) {
    const value = reviewDecisionSchema.parse(input);
    return this.command(author, `plan-report:${id}:review`, key, value, () => {
      if (!this.store.db.prepare('SELECT 1 FROM test_plan_reports WHERE id=?').get(id)) {
        throw new CloudError(404, 'Published plan report not found');
      }
      const review: PlanReview = { ...value, author, at: this.store.now() };
      this.store.db.prepare('INSERT INTO test_plan_reviews(report_id,data) VALUES(?,?)').run(id, JSON.stringify(review));
      return review;
    });
  }

  report(id: string, projectId?: string) {
    const row = this.store.db.prepare(`SELECT r.data FROM test_plan_reports r JOIN test_cycles c ON r.cycle_id=c.id
      JOIN test_plans p ON p.id=c.plan_id WHERE r.id=? AND (? IS NULL OR p.project_id=?)`)
      .get(id, projectId ?? null, projectId ?? null);
    if (!row) throw new CloudError(404, 'Published plan report not found');
    const report = read<PlanReport>(row);
    report.release = this.releases.status(id);
    // Update evidence availability independently of the frozen verdict.
    for (const item of report.summary.items) {
      item.result = this.refreshEvidence(item.result);
      item.history = item.history.map(result => this.refreshEvidence(result));
    }
    report.reviews = this.store.db.prepare('SELECT data FROM test_plan_reviews WHERE report_id=? ORDER BY seq').all(id)
      .map(row => read<PlanReview>(row));
    return report;
  }

  cycleReports(cycleId: string) {
    return this.store.db.prepare(`SELECT id, json_extract(data,'$.createdAt') AS createdAt
      FROM test_plan_reports WHERE cycle_id=? ORDER BY rowid DESC`).all(cycleId)
      .map(row => ({ id: String(row.id), createdAt: Number(row.createdAt), release: this.releases.status(String(row.id)) }));
  }

  listReports(projectId?: string, offset = 0, planId?: string, filter: {
    conclusion?: CycleSummary['conclusion']; review?: PlanReview['decision'] | 'pending'; since?: number; until?: number;
  } = {}) {
    const rows = this.store.db.prepare(`WITH published AS (SELECT r.id,p.project_id AS projectId, p.id AS planId, r.rowid AS position,
      json_extract(projects.data,'$.name') AS projectName,
      json_extract(r.data,'$.summary.plan.name') AS planName,json_extract(r.data,'$.summary.cycle.name') AS cycleName,
      json_extract(r.data,'$.summary.conclusion') AS conclusion,json_extract(r.data,'$.summary.counts') AS counts,
      json_extract(r.data,'$.summary.cycle.candidates') AS candidates,
      json_extract(r.data,'$.createdAt') AS createdAt,
      coalesce((SELECT json_extract(v.data,'$.decision') FROM test_plan_reviews v WHERE v.report_id=r.id ORDER BY v.seq DESC LIMIT 1),'pending') AS review
      FROM test_plan_reports r JOIN test_cycles c ON r.cycle_id=c.id JOIN test_plans p ON p.id=c.plan_id
      JOIN projects ON projects.id=p.project_id
      WHERE (:projectId IS NULL OR p.project_id=:projectId) AND (:planId IS NULL OR p.id=:planId))
      SELECT * FROM published WHERE (:conclusion IS NULL OR conclusion=:conclusion)
        AND (:review IS NULL OR review=:review) AND (:since IS NULL OR createdAt>=:since)
        AND (:until IS NULL OR createdAt<:until) ORDER BY position DESC LIMIT 26 OFFSET :offset`)
      .all({ projectId: projectId ?? null, planId: planId ?? null, offset, conclusion: filter.conclusion ?? null,
        review: filter.review ?? null, since: filter.since ?? null, until: filter.until ?? null });
    return { items: rows.slice(0, 25).map(row => ({ id: String(row.id), projectId: String(row.projectId),
      projectName: String(row.projectName), release: this.releases.status(String(row.id)),
      planId: String(row.planId), review: row.review as PlanReview['decision'] | 'pending',
      planName: String(row.planName), cycleName: String(row.cycleName), conclusion: row.conclusion as CycleSummary['conclusion'],
      counts: JSON.parse(String(row.counts)) as CycleSummary['counts'],
      builds: (JSON.parse(String(row.candidates)) as Candidate[]).map(candidate => candidate.build),
      createdAt: Number(row.createdAt) })), hasMore: rows.length > 25 };
  }

  private queueChecks(projectId: string, plan: PlanRevision, cycle: TestCycle, actor: string, ids?: string[], ci = false, merge?: MergeRun) {
    if (ids) unique(ids, 'check ID');
    const resolved = new Map(cycle.resolution.map(entry => [entry.id, entry.selection]));
    const checks = cycle.checks ?? plan.checks;
    const byId = new Map(checks.map(check => [check.id, check]));
    const selected = ids ? ids.map(id => {
      const check = byId.get(id);
      if (!check) throw new CloudError(404, 'Planned check not found');
      if (!resolved.get(id)) throw new CloudError(409, 'Selected check has no executable binding');
      return check;
    }) : checks.filter(check => resolved.get(check.id));
    const groups = new Map(plan.configurations.map(configuration => [configuration.id, identifier()]));
    const submissions = new Map<string, string>();
    const catalogs = new Map<string, TestCatalog>();
    const requests = selected.map(check => {
      const candidate = cycle.candidates.find(item => item.configurationId === check.configurationId)!;
      const configuration = plan.configurations.find(item => item.id === check.configurationId)!;
      const selection = resolved.get(check.id)!;
      const key = JSON.stringify([check.configurationId, selection.caseId]);
      let requestId = cycle.checks ? submissions.get(key) : undefined;
      if (!requestId) {
        const catalogId = candidate.catalogId!;
        const catalog = catalogs.get(catalogId) ?? this.store.catalog(projectId, catalogId);
        catalogs.set(catalogId, catalog);
        requestId = this.store.submitProject({ projectId, mode: 'case', ...selection,
          commit: candidate.commit, catalogId, scenario: configuration.scenario,
          ...(merge && { source: { kind: 'merge_request', deliveryId: merge.deliveryId }, autoPolicyRevision: merge.policyRevision }) }, actor,
        `plan:${identifier()}`, { cycleId: cycle.id, platform: configuration.platform, groupId: groups.get(configuration.id)! }, catalog, merge ? 'merge_request' : ci ? 'ci' : 'manual').id;
        submissions.set(key, requestId);
      }
      this.append(cycle.id, check.id, { kind: 'request', requestId, author: actor, at: this.store.now() });
      return { checkId: check.id, requestId };
    });
    return { requests };
  }

  /** Freeze the verdict of any plan check whose execution is about to be deleted. */
  preserveClearedRunResults(requestIds: string[]): void {
    const rows = this.store.db.prepare(`SELECT seq,data FROM test_cycle_results
      WHERE json_extract(data,'$.kind')='request' AND json_extract(data,'$.requestId') IN (SELECT value FROM json_each(?))
    `).all(JSON.stringify(requestIds));
    const update = this.store.db.prepare('UPDATE test_cycle_results SET data=? WHERE seq=?');
    for (const row of rows) {
      const result = this.automatedResult(read<SubmissionResult>(row));
      update.run(JSON.stringify({ ...result, requestId: undefined, executionAttemptId: undefined }), row.seq!);
    }
  }

  private automatedResult(saved: SubmissionResult): PlanResult {
    const request = this.store.getRequest(saved.requestId);
    const attempt = this.store.attempts(request.id).at(-1);
    const outcome = attempt?.outcome;
    const statusByVerdict: Partial<Record<typeof request.verdict, RecordedStatus>> = {
      passed: 'passed', failed: 'failed', skipped: 'skipped', interrupted: 'interrupted',
    };
    const status = !terminalStates.includes(request.state) ? 'running'
      : request.state === 'cancelled' ? 'interrupted'
      : request.state !== 'completed' ? 'blocked'
      : statusByVerdict[request.verdict] ?? 'blocked';
    const note = outcome?.error ?? (request.state === 'cancelled' ? 'Execution cancelled'
      : request.state === 'infrastructure_failed' ? 'Execution infrastructure failed' : undefined);
    return { kind: 'automated', author: saved.author, at: attempt?.finishedAt ?? saved.at,
      status, requestState: request.state, assignedAt: attempt?.assignedAt, finishedAt: attempt?.finishedAt, requestId: request.id, executionAttemptId: attempt?.attemptId, note,
      retried: request.attempts > 1 };
  }

  private refreshEvidence(result: PlanResult): PlanResult {
    if (result.requestId && !this.store.db.prepare('SELECT 1 FROM requests WHERE id=?').get(result.requestId)) {
      return { ...result, requestId: undefined, executionAttemptId: undefined, replay: undefined };
    }
    if (!result.executionAttemptId) return result;
    const attempt = this.store.attempt(result.executionAttemptId);
    const replay = attempt.bundleId ? this.reports.singleCaseReplay(attempt.bundleId) : undefined;
    return { ...result, replay, retried: result.retried || replay?.retried };
  }

  private carry(projectId: string, plan: PlanRevision, cycle: TestCycle, from: string, actor: string) {
    const carried = new Set<string>();
    const previous = this.summary(projectId, plan.id, from);
    const oldItems = new Map(previous.items.map(item => [item.check.id, item]));
    const effectiveDefinition = (definition: PlanRevision, check: PlannedCheck) => {
      const criteria = check.criteria.map(ref => definition.sources.find(source => source.id === ref.sourceId)?.criteria.find(criterion => criterion.id === ref.criterionId));
      return JSON.stringify([check.version, check.steps, check.expected, check.binding, criteria,
        definition.configurations.find(config => config.id === check.configurationId)]);
    };
    for (const check of cycle.checks ?? plan.checks) {
      const old = oldItems.get(check.id);
      if (old?.result.status !== 'passed') continue;
      const candidate = cycle.candidates.find(item => item.configurationId === check.configurationId);
      const oldCandidate = previous.cycle.candidates.find(item => item.configurationId === check.configurationId);
      if (JSON.stringify(candidate) !== JSON.stringify(oldCandidate) || effectiveDefinition(plan, check) !== effectiveDefinition(previous.plan, old.check)) continue;
      this.append(cycle.id, check.id, { ...old.result, kind: 'carried', author: actor, at: this.store.now(), carriedFrom: from });
      carried.add(check.id);
    }
    return carried;
  }

  private append(cycleId: string, checkId: string, value: PlanResult | SubmissionResult) {
    this.store.db.prepare('INSERT INTO test_cycle_results(cycle_id,check_id,data) VALUES(?,?,?)').run(cycleId, checkId, JSON.stringify(value));
  }

  private command<T>(actor: string, scope: string, key: string, input: unknown, run: () => T): T {
    if (!key || key.length > 200) throw new CloudError(400, 'Idempotency-Key required (max 200 characters)');
    return this.store.transaction(() => {
      const fingerprint = digest(JSON.stringify(input));
      const old = this.store.db.prepare('SELECT data,fingerprint FROM test_plan_commands WHERE actor=? AND scope=? AND idem=?').get(actor, scope, key);
      if (old) {
        if (old.fingerprint !== fingerprint) throw new CloudError(409, 'Idempotency conflict');
        return read<T>(old);
      }
      const result = run();
      this.store.db.prepare('INSERT INTO test_plan_commands VALUES(?,?,?,?,?)').run(actor, scope, key, fingerprint, JSON.stringify(result));
      return result;
    });
  }
}
