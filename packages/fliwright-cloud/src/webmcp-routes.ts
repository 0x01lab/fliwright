import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod/v4';
import { CloudError, idSchema, projectSubmissionSchema, redactDiagnostic, type TestRequest } from '@fliwright/cloud-protocol';
import { identifier, terminalStates, type CloudStore } from './CloudStore.js';
import type { ReportStore } from './ReportStore.js';
import type { CycleSummary, TestPlanStore } from './TestPlanStore.js';
import { webMcpTools, type WebMcpConfirmation, type WebMcpInput, type WebMcpSubmission, type WebMcpToolName } from './webmcp-contracts.js';

const toolsPath = '/api/webmcp/tools';
const draftPath = '/api/webmcp/drafts/:id';
const draftTtl = 10 * 60_000;
const requestUrl = (id: string) => `/requests/${encodeURIComponent(id)}`;
const projectUrl = (id: string) => `/projects/${encodeURIComponent(id)}`;
const planUrl = (projectId: string, planId: string) => `${projectUrl(projectId)}/plans/${encodeURIComponent(planId)}`;
const cycleUrl = (projectId: string, planId: string, cycleId: string) => `${planUrl(projectId, planId)}/cycles/${encodeURIComponent(cycleId)}`;
const reportUrl = (id: string) => `/plan-reports/${encodeURIComponent(id)}`;
const replayUrl = (id: string, testId: string, attemptId: string) =>
  `/reports/${encodeURIComponent(id)}?${new URLSearchParams({ testId, attemptId })}`;

type Draft = { actor: string; preview: WebMcpConfirmation; submit: () => WebMcpSubmission };
type Page = { offset?: number; limit?: number };
type Context = {
  store: CloudStore;
  reports: ReportStore;
  plans: TestPlanStore;
  authenticate: (request: FastifyRequest) => string;
  secrets: string[];
};

const pageOf = <T>(items: T[], { offset = 0, limit = 10 }: Page) => ({
  items: items.slice(offset, offset + limit), total: items.length,
  nextOffset: offset + limit < items.length ? offset + limit : null,
});
const statusCodes: Record<number, string> = {
  400: 'INVALID_INPUT', 401: 'AUTH_REQUIRED', 403: 'FORBIDDEN', 404: 'NOT_FOUND',
  409: 'CONFLICT', 410: 'EXPIRED', 429: 'TOO_MANY_REQUESTS',
};
class WebMcpError extends CloudError {
  constructor(status: number, readonly code: string, message: string) { super(status, message); }
}

export function registerWebMcpRoutes(app: FastifyInstance, { store, reports, plans, authenticate, secrets }: Context) {
  const drafts = new Map<string, Draft>();
  const text = (value: unknown, limit = 160) => typeof value === 'string'
    ? redactDiagnostic(value, secrets).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, limit)
    : undefined;

  function respond(reply: FastifyReply, run: () => unknown) {
    try { return run(); }
    catch (error) {
      if (error instanceof z.ZodError) return reply.code(400).send({ code: 'INVALID_INPUT', error: 'Tool input does not match its schema' });
      if (error instanceof CloudError && error.statusCode < 500) {
        const code = error instanceof WebMcpError ? error.code : statusCodes[error.statusCode] ?? 'REQUEST_FAILED';
        return reply.code(error.statusCode).send({ code, error: text(error.message) });
      }
      throw error;
    }
  }

  function scopedRun(projectId: string, requestId: string) {
    const request = store.getRequest(requestId);
    if ((request.projectId ?? request.input.projectId) !== projectId) throw new CloudError(404, 'Test request not found');
    store.project(projectId);
    return request;
  }

  function runSummary(request: TestRequest) {
    return {
      requestId: request.id, state: request.state, verdict: request.verdict, createdAt: request.createdAt,
      commit: request.input.commit, suite: text(request.input.suite), scenario: text(request.input.scenario),
      caseId: request.selection?.caseId, caseTitle: text(request.selection?.titlePath?.join(' › ')),
      branch: text(request.source?.branch ?? request.input.source?.branch), url: requestUrl(request.id),
    };
  }

  function runReports(requestId: string) {
    return reports.list(requestId).map(report => {
      const state = report.expiresAt <= store.now() ? 'expired' : report.state;
      return { reportId: report.id, executionAttemptId: report.attemptId, state,
        url: state === 'published' ? `/reports/${encodeURIComponent(report.id)}` : undefined };
    });
  }

  function checkSummary(summary: CycleSummary, filter: WebMcpInput<'cloud_get_cycle_progress'>) {
    const { cycle, plan } = summary;
    const checks = pageOf(summary.items.filter(item => !filter.status || item.result.status === filter.status), filter);
    const criteria = new Map(plan.sources.flatMap(source => source.criteria.map(criterion => [
      `${source.id}/${criterion.id}`, { sourceTitle: text(source.title), criterion: text(criterion.text) },
    ] as const)));
    return {
      projectId: filter.projectId, planId: plan.id, cycleId: cycle.id, planRevision: plan.revision,
      name: text(cycle.name), counts: summary.counts, conclusion: summary.conclusion,
      candidates: cycle.candidates.map(candidate => {
        const config = plan.configurations.find(item => item.id === candidate.configurationId);
        return { configurationId: candidate.configurationId, build: text(candidate.build), commit: candidate.commit,
          catalogId: candidate.catalogId, platform: config?.platform, scenario: text(config?.scenario) };
      }),
      uncoveredCriteria: pageOf(summary.coverage.filter(item => item.status === 'uncovered').map(item => ({
        sourceId: item.sourceId, criterionId: item.criterionId, required: item.required,
        ...criteria.get(`${item.sourceId}/${item.criterionId}`),
      })), filter),
      ...checks,
      items: checks.items.map(({ check, result, issue }) => ({
        checkId: check.id, title: text(check.title), configurationId: check.configurationId, required: check.required,
        status: result.status, requestState: result.requestState, method: check.method, issue: text(issue), requestId: result.requestId,
        replayUrl: result.replay && replayUrl(result.replay.id, result.replay.testId, result.replay.attemptId),
      })),
      url: cycleUrl(filter.projectId, plan.id, cycle.id),
    };
  }

  function requireReady(projectId: string) {
    store.activeProject(projectId);
    const { ready, blockers } = store.projectStatus(projectId);
    if (!ready) throw new WebMcpError(409, 'PROJECT_NOT_READY', blockers.join('。'));
  }

  function saveDraft(actor: string, preview: WebMcpConfirmation, submit: Draft['submit'], draftId: string) {
    for (const [id, draft] of drafts) if (draft.preview.expiresAt <= store.now()) drafts.delete(id);
    if (drafts.size >= 500 || [...drafts.values()].filter(draft => draft.actor === actor).length >= 50)
      throw new CloudError(429, 'Too many test run confirmations');
    drafts.set(draftId, { actor, preview, submit });
    return { draftId, confirmationUrl: `/webmcp/confirm/${draftId}`, expiresAt: preview.expiresAt };
  }

  const handlers: { [Name in WebMcpToolName]: (input: WebMcpInput<Name>, actor: string) => unknown } = {
    cloud_find_projects(input) {
      const term = input.query?.toLowerCase();
      return pageOf(store.projects().filter(project => !term || [project.id, project.name].some(value => value.toLowerCase().includes(term)))
        .map(project => ({ projectId: project.id, name: text(project.name), defaultBranch: text(project.defaultBranch), archived: project.archivedAt !== undefined, url: `${projectUrl(project.id)}/testcases` })), input);
    },
    cloud_find_test_cases(input) {
      const project = store.project(input.projectId);
      const catalog = 'catalogId' in input.ref ? store.catalog(project.id, input.ref.catalogId) : store.findReadyCatalog(project.id, input.ref);
      if (!catalog || catalog.status !== 'ready') throw new WebMcpError(404, 'CATALOG_UNAVAILABLE', 'No ready scan matches this version');
      const term = input.query?.toLowerCase();
      const matched = catalog.suites.filter(suite => !input.suite || input.suite === suite.id)
        .flatMap(suite => suite.cases.filter(item => !term || [suite.id, item.titlePath.join(' '), item.file, item.caseId].some(value => value.toLowerCase().includes(term)))
          .map(item => ({ suite: suite.id, caseId: item.caseId, platform: item.platform, title: text(item.titlePath.join(' › ')), file: text(item.file) })));
      const currentConfig = catalog.configRevision === project.configRevision;
      const scenarioPage = pageOf(catalog.scenarios.map(scenario => scenario.name), { offset: input.scenarioOffset, limit: 25 });
      return {
        projectId: project.id, catalogId: catalog.catalogId, branch: text(catalog.branch), commit: catalog.commit,
        scannedAt: catalog.createdAt, configRevision: catalog.configRevision, currentConfig,
        scenarios: scenarioPage.items, scenarioCount: scenarioPage.total, nextScenarioOffset: scenarioPage.nextOffset,
        ...pageOf(matched, input), url: `${projectUrl(project.id)}/testcases`,
      };
    },
    cloud_list_test_runs({ projectId, state, verdict, query, offset = 0, limit = 10 }) {
      store.project(projectId);
      const result = store.listRequests({ projectId, state, verdict, selectionQuery: query, offset, limit });
      return { items: result.items.map(runSummary), total: result.total, nextOffset: offset + limit < result.total ? offset + limit : null };
    },
    cloud_get_test_run({ projectId, requestId }) {
      const request = scopedRun(projectId, requestId);
      const attempts = store.attempts(requestId).slice(-10);
      return { ...runSummary(request), planOrigin: plans.requestOrigin(request), trigger: request.trigger, stage: attempts.at(-1)?.stage,
        queuePosition: request.state === 'queued' ? store.queue().findIndex(item => item.id === requestId) + 1 || null : null,
        attempts: attempts.map(attempt => ({ executionAttemptId: attempt.attemptId, number: attempt.number, stage: attempt.stage,
          assignedAt: attempt.assignedAt, finishedAt: attempt.finishedAt, verdict: attempt.outcome?.verdict ?? attempt.result?.verdict,
          cleanup: attempt.outcome?.cleanup, publication: attempt.outcome?.publication })),
        reports: runReports(requestId).slice(-10),
      };
    },
    cloud_get_failure_evidence({ projectId, requestId, executionAttemptId, testId, testAttemptId, limit = 5 }) {
      const request = scopedRun(projectId, requestId);
      const attempts = store.attempts(requestId);
      const attempt = executionAttemptId ? attempts.find(item => item.attemptId === executionAttemptId) : attempts.at(-1);
      if (executionAttemptId && !attempt) throw new CloudError(404, 'Execution attempt not found');
      const available = runReports(requestId).filter(report => report.executionAttemptId === attempt?.attemptId);
      const published = available.filter(report => report.state === 'published').at(-1);
      const failedStages = attempt ? store.workerTimelines.view(requestId, attempt.attemptId).spans
        .filter(span => span.status === 'failed').slice(-5).map(span => ({ phase: span.phase, message: text(span.error?.message) })) : [];
      let evidenceStatus = available.some(report => report.state === 'expired') ? 'expired'
        : terminalStates.includes(request.state) ? 'unavailable' : 'pending';
      const verdict = attempt?.outcome?.verdict ?? attempt?.result?.verdict ?? request.verdict;
      let reportEvidence;
      if (published) {
        try {
          const selection = testId && testAttemptId ? { testId, testAttemptId } : undefined;
          const evidence = reports.failureEvidence(published.reportId, limit, selection);
          evidenceStatus = evidence.partial ? 'partial' : 'available';
          const selected = evidence.selectedTest;
          reportEvidence = { reportId: published.reportId, selectedTest: selected && {
            testId: selected.testId, testAttemptId: selected.testAttemptId, title: text(selected.testName),
            attemptOutcome: text(selected.attemptOutcome), testOutcome: text(selected.testOutcome),
            replayUrl: replayUrl(published.reportId, selected.testId, selected.testAttemptId),
          }, runnerErrors: evidence.runnerErrors.map(error => ({
            phase: text(error.phase), message: text(error.message),
          })), failures: evidence.failures.map(test => ({
            testId: test.testId, testAttemptId: test.testAttemptId, title: text(test.testName),
            replayUrl: replayUrl(published.reportId, test.testId, test.testAttemptId),
            steps: test.failedSteps.map(step => ({ kind: text(step.kind), title: text(step.title), message: text(step.message) })),
          })) };
        } catch (error) {
          if (!(error instanceof CloudError) || (testId && error.statusCode === 404)) throw error;
          evidenceStatus = error.statusCode === 410 ? 'expired' : 'unavailable';
        }
      }
      const failureKind = attempt?.outcome?.infrastructure || attempt?.result?.infrastructure ||
        (!executionAttemptId && request.state === 'infrastructure_failed') ? 'infrastructure'
        : request.state === 'cancelled' && attempt === attempts.at(-1) ? 'cancelled'
        : verdict === 'failed' ? 'test_failure' : 'unknown';
      return { ...runSummary(request), executionAttemptId: attempt?.attemptId, attemptVerdict: verdict, failureKind,
        evidenceStatus, stage: attempt?.stage, failedStages, message: text(attempt?.outcome?.error ?? attempt?.result?.error), ...reportEvidence };
    },
    cloud_list_test_plans(input) {
      const listed = plans.listPlans(input.projectId).filter(plan => !input.planId || plan.id === input.planId);
      const page = pageOf(listed, input);
      return { ...page, items: page.items.map(plan => ({ planId: plan.id, name: text(plan.name), kind: plan.kind,
        revision: plan.revision, branch: text(plan.branch), checkCount: plan.checkCount, url: planUrl(input.projectId, plan.id),
        recentCycles: plans.cycles(input.projectId, plan.id).slice(0, 3).map(cycle => ({ cycleId: cycle.id,
          name: text(cycle.name), revision: cycle.revision, url: cycleUrl(input.projectId, plan.id, cycle.id) })),
        recentReports: plans.listReports(input.projectId, 0, plan.id).items.slice(0, 3).map(report => ({
          reportId: report.id, cycleName: text(report.cycleName), conclusion: report.conclusion, url: reportUrl(report.id),
        })),
      })) };
    },
    cloud_get_cycle_progress(input) {
      return checkSummary(plans.summary(input.projectId, input.planId, input.cycleId), input);
    },
    cloud_get_plan_report(input) {
      const report = plans.report(input.reportId, input.projectId);
      const { plan, cycle } = report.summary;
      const snapshot = checkSummary(report.summary, { ...input, planId: plan.id, cycleId: cycle.id });
      return { ...snapshot, cycleUrl: snapshot.url, reportId: report.id, publishedAt: report.createdAt, url: reportUrl(report.id),
        release: report.release,
        reviews: report.reviews?.slice(-10).map(review => ({ decision: review.decision, note: text(review.note), at: review.at })) ?? [],
      };
    },
    cloud_prepare_test_run({ selection, ...input }, actor) {
      requireReady(input.projectId);
      const submission = projectSubmissionSchema.parse({ ...input, ...selection });
      const { project, selectedCase } = store.resolveProjectSubmission(submission);
      const draftId = identifier();
      return saveDraft(actor, { projectId: project.id, projectName: project.name, expiresAt: store.now() + draftTtl,
        kind: 'test-run', commit: input.commit, suite: selection.suite, scenario: input.scenario,
        caseTitle: selectedCase?.titlePath.join(' › '),
      }, () => {
        requireReady(project.id);
        const request = store.submitProject(submission, actor, `webmcp:${draftId}`);
        return { requestId: request.id, url: requestUrl(request.id) };
      }, draftId);
    },
    cloud_prepare_cycle_run(input, actor) {
      const { projectId, planId, cycleId, checkIds } = input;
      if (new Set(checkIds).size !== checkIds.length) throw new CloudError(400, 'Duplicate check ID');
      const project = store.activeProject(projectId);
      const cycle = plans.cycle(projectId, planId, cycleId);
      const plan = plans.plan(projectId, planId, cycle.revision);
      const checks = checkIds.map(checkId => {
        const check = (cycle.checks ?? plan.checks).find(item => item.id === checkId);
        if (!check) throw new CloudError(404, 'Planned check not found');
        const selection = cycle.resolution.find(item => item.id === checkId)?.selection;
        const candidate = cycle.candidates.find(item => item.configurationId === check.configurationId);
        const config = plan.configurations.find(item => item.id === check.configurationId);
        if (!selection || !candidate?.catalogId || !config) throw new CloudError(409, 'Selected check has no executable binding');
        store.resolveProjectSubmission(projectSubmissionSchema.parse({ projectId, ...selection, mode: 'case',
          commit: candidate.commit, catalogId: candidate.catalogId, scenario: config.scenario }));
        return { checkId, title: check.title, platform: config.platform, build: candidate.build, commit: candidate.commit, scenario: config.scenario };
      });
      const draftId = identifier();
      return saveDraft(actor, { projectId, projectName: project.name, expiresAt: store.now() + draftTtl,
        kind: 'cycle-run', planName: plan.name, cycleName: cycle.name, checks,
      }, () => {
        const { requests } = plans.execute(projectId, planId, cycleId, { checkIds }, actor, `webmcp:${draftId}`);
        return { requests: requests.map(item => ({ ...item, url: requestUrl(item.requestId) })), url: cycleUrl(projectId, planId, cycleId) };
      }, draftId);
    },
  };

  function invoke<Name extends WebMcpToolName>(name: Name, value: unknown, actor: string) {
    const input = webMcpTools[name].input.parse(value) as WebMcpInput<Name>;
    return handlers[name](input, actor);
  }
  app.post<{ Params: { tool: string } }>(`${toolsPath}/:tool`, { bodyLimit: 16_384 }, (request, reply) => respond(reply, () => {
    const actor = authenticate(request);
    const name = request.params.tool;
    if (!Object.hasOwn(webMcpTools, name)) throw new CloudError(404, 'Tool not found');
    return invoke(name as WebMcpToolName, request.body, actor);
  }));
  function readDraft(request: FastifyRequest<{ Params: { id: string } }>) {
    const actor = authenticate(request);
    const id = request.params.id;
    if (!idSchema.safeParse(id).success) throw new CloudError(404, 'Confirmation not found');
    const draft = drafts.get(id);
    if (!draft || draft.actor !== actor) throw new CloudError(404, 'Confirmation not found');
    if (draft.preview.expiresAt <= store.now()) {
      drafts.delete(id);
      throw new CloudError(410, 'Confirmation expired');
    }
    return draft;
  }
  app.get<{ Params: { id: string } }>(draftPath, (request, reply) => respond(reply, () => readDraft(request).preview));
  app.post<{ Params: { id: string } }>(draftPath, (request, reply) => respond(reply, () => {
    const draft = readDraft(request);
    draft.preview.result ??= draft.submit();
    return draft.preview.result;
  }));
}
