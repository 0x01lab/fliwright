import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { CloudError } from '@fliwright/cloud-protocol';
import { z } from 'zod';
import { digest, type CloudStore } from './CloudStore.js';
import { credential, releasePagesSchema, type ReleasePagesConfig } from './config.js';
import type { CycleSummary, PlanReport } from './TestPlanStore.js';

type Binding = ReleasePagesConfig[string];
const destination = (binding: Binding) => JSON.stringify([binding.repository, binding.pages]);
const version = z.string().trim().regex(/^[a-zA-Z0-9][a-zA-Z0-9._+-]{0,99}$/);
export const releaseInput = z.object({ version, fingerprint: z.string().length(64), confirmed: z.literal(true),
  note: z.string().trim().max(8000).optional() }).strict();
export type Publication = { version: string; status: 'queued' | 'deploying' | 'verifying' | 'failed' | 'published';
  url?: string; error?: string };
type Job = Publication & { report_id: string; project_id: string; destination: string; pipeline?: number; sequence?: string };
const build = z.object({ configuration: z.string(), build: z.string(), commit: z.string() }).strict();
const archivedReport = z.object({ project: z.string(), id: z.string(), version, title: z.string(), confirmed: z.literal(true),
  conclusion: z.literal('passed'), builds: z.array(build).min(1),
  items: z.array(z.object({ title: z.string(), status: z.literal('passed') }).strict()).min(1) }).strict();
const sequence = z.string().regex(/^\d{12}$/);
const site = z.object({ project: z.string(), name: z.string(), version: sequence, reports: z.array(archivedReport) }).strict();
class PublishError extends Error {}

function exportedReport(report: PlanReport, job: Job) {
  const { plan, cycle, items, conclusion } = report.summary;
  if (plan.projectId !== job.project_id) throw new PublishError('报告项目不匹配');
  const names = new Map(plan.configurations.map(c => [c.id, c.name]));
  return archivedReport.parse({ project: plan.projectId, id: report.id, version: job.version, title: plan.name,
    confirmed: true, conclusion, builds: cycle.candidates.map(c => ({ configuration: names.get(c.configurationId), build: c.build, commit: c.commit })),
    items: items.map(({ check, result }) => ({ title: `${names.get(check.configurationId)} · ${check.title}`, status: result.status })) });
}

/** Durable per-project queue. All network operations occur after the snapshot transaction commits. */
export class ReleasePages {
  private readonly bindings: ReleasePagesConfig;
  private readonly active = new Map<string, Promise<void>>();
  private readonly stopping = new AbortController();
  constructor(private readonly store: CloudStore, bindings?: ReleasePagesConfig) {
    this.bindings = releasePagesSchema.parse(bindings ?? {});
  }
  binding(id: string) { return Object.hasOwn(this.bindings, id) ? this.bindings[id] : undefined; }
  preview(summary: CycleSummary) {
    const { plan, cycle, counts, items, conclusion } = summary;
    const target = this.binding(plan.projectId);
    if (!target) return;
    const latest = this.store.db.prepare('SELECT id FROM test_cycles WHERE plan_id=? ORDER BY rowid DESC LIMIT 1').get(plan.id);
    const revision = this.store.db.prepare('SELECT max(revision) AS n FROM test_plan_revisions WHERE plan_id=?').get(plan.id);
    const reason = latest?.id !== cycle.id || revision?.n !== plan.revision ? '请选择最新计划修订的最新轮次'
      : !items.length || counts.total !== items.length || counts.passed !== counts.total || items.some(i => i.result.status !== 'passed')
        ? '发版前所有验证项均须通过，包括选测项'
        : conclusion !== 'passed' ? '请先完成验收覆盖并解决待澄清问题'
          : (process.env[target.tokenEnv]?.length ?? 0) < 16 ? '请管理员配置 GitLab 发布凭据' : undefined;
    return { reason, pages: target.pages, fingerprint: digest(JSON.stringify([destination(target), summary])) };
  }
  enqueue(report: PlanReport, input: z.infer<typeof releaseInput>) {
    const project = report.summary.plan.projectId;
    this.store.activeProject(project);
    const current = this.preview(report.summary);
    if (!current || current.reason || current.fingerprint !== input.fingerprint)
      throw new CloudError(409, current?.reason ?? '构建、范围或结果已更新，请重新确认');
    const inserted = this.store.db.prepare(`INSERT INTO release_publications(report_id,project_id,version,destination,status)
      VALUES(?,?,?,?,'queued') ON CONFLICT(project_id,version) DO NOTHING`)
      .run(report.id, project, input.version, destination(this.bindings[project]));
    if (!inserted.changes) throw new CloudError(409, '该版本已创建报告，请查看原报告或重试发布');
  }
  status(id: string): Publication | undefined {
    const row = this.store.db.prepare('SELECT version,status,url,error FROM release_publications WHERE report_id=?').get(id);
    if (!row) return;
    return { version: String(row.version), status: row.status as Publication['status'],
      ...(row.url ? { url: String(row.url) } : {}), ...(row.error ? { error: String(row.error) } : {}) };
  }
  retry(id: string) {
    const row = this.store.db.prepare('SELECT * FROM release_publications WHERE report_id=?').get(id) as Job | undefined;
    if (!row) throw new CloudError(404, '未找到发版报告');
    this.store.activeProject(row.project_id);
    if (row.status !== 'failed') throw new CloudError(409, '仅可重试失败的发布');
    this.store.db.prepare("UPDATE release_publications SET status='queued',pipeline=NULL,error=NULL WHERE report_id=?").run(id);
    this.tick();
  }
  tick() {
    if (this.stopping.signal.aborted) return;
    const jobs = this.store.db.prepare(`SELECT * FROM release_publications WHERE status IN ('queued','deploying','verifying') ORDER BY rowid`).all();
    for (const row of jobs) {
      const job = row as Job;
      const project = job.project_id;
      if (this.active.has(project)) continue;
      const work = this.run(job).catch(error => {
        if (!this.stopping.signal.aborted) this.store.db.prepare("UPDATE release_publications SET status='failed',error=? WHERE report_id=?")
          .run(error instanceof PublishError ? error.message : '发布失败，请检查 GitLab 配置、网络和归档内容', job.report_id);
      }).finally(() => this.active.delete(project));
      this.active.set(project, work);
    }
  }
  async close() { this.stopping.abort(); await Promise.all(this.active.values()); }
  async check(projectId: string) {
    const target = this.binding(projectId);
    if (!target) throw new CloudError(409, '请先配置该项目的报告仓库');
    try {
      await this.connect(projectId, target);
      return { ok: true };
    } catch (err) {
      throw new CloudError(409, err instanceof PublishError ? err.message : '请检查 GitLab 访问凭据和网络');
    }
  }
  private async connect(projectId: string, target: Binding) {
    const token = credential(target.tokenEnv);
    const root = `https://gitlab.com/api/v4/projects/${target.repository}`;
    const request = async (path: string, method = 'GET', data?: unknown) => {
      const response = await fetch(root + path, { method, redirect: 'error',
        signal: AbortSignal.any([this.stopping.signal, AbortSignal.timeout(30000)]),
        headers: { 'PRIVATE-TOKEN': token, 'Content-Type': method === 'PUT' ? 'application/octet-stream' : 'application/json' },
        body: data ? JSON.stringify(data) : undefined });
      if (!response.ok) throw new PublishError(`GitLab 请求失败（HTTP ${response.status}）`);
      if (method !== 'PUT') return response.json();
    };
    const [repo, binding, pages] = await Promise.all([request(''), request('/variables/CLOUD_PROJECT_ID'), request('/pages')]);
    if (repo.id !== target.repository || !binding.protected || binding.value !== projectId || pages.url !== target.pages ||
        repo.ci_pipeline_variables_minimum_override_role !== 'no_one_allowed' ||
        [repo.visibility,repo.pages_access_level,repo.builds_access_level,repo.package_registry_access_level].some(level => level !== 'private'))
      throw new PublishError('请检查报告仓库项目绑定及成员访问限制');
    return { token, request, repo };
  }
  private async run(job: Job) {
    const target = this.binding(job.project_id);
    if (!target || destination(target) !== job.destination) throw new PublishError('项目绑定已更改，已停止发布');
    const project = this.store.activeProject(job.project_id);
    const { token, request, repo } = await this.connect(project.id, target);
    const path = `releases/${job.version}/`;
    if (!job.pipeline) {
      const row = this.store.db.prepare('SELECT data FROM test_plan_reports WHERE id=?').get(job.report_id);
      if (!row) throw new PublishError('报告已清理');
      const current = exportedReport(JSON.parse(String(row.data)), job);
      const [pkg] = await request('/packages?package_type=generic&package_name=release-site&status=default&order_by=version&sort=desc&per_page=1');
      const file = (v: string) => `/packages/generic/release-site/${v}/site.json`;
      let history: z.infer<typeof archivedReport>[] = [];
      let previous = 0;
      if (pkg) {
        if (pkg.name !== 'release-site') throw new PublishError('归档包名称不匹配');
        const latest = site.parse(await request(file(sequence.parse(pkg.version))));
        if (latest.version !== pkg.version || latest.project !== project.id || latest.reports.some(r => r.project !== project.id))
          throw new PublishError('历史报告归属或版本不匹配');
        history = latest.reports;
        previous = Number(latest.version);
      }
      const existing = history.find(r => r.version === job.version || r.id === job.report_id);
      if (existing && !isDeepStrictEqual(existing, current)) throw new PublishError('该发版版本已有其他报告，禁止覆盖');
      job.sequence = sequence.parse(String(previous + (existing ? 0 : 1)).padStart(12, '0'));
      if (!existing) await request(file(job.sequence), 'PUT', { project: project.id, name: project.name, version: job.sequence, reports: [current, ...history] });
      const pipeline = await request('/pipeline', 'POST', { ref: repo.default_branch });
      job.pipeline = z.number().int().positive().parse(pipeline.id);
      this.store.db.prepare("UPDATE release_publications SET status='deploying',pipeline=?,sequence=? WHERE report_id=?")
        .run(job.pipeline, job.sequence, job.report_id);
    }
    const signal = this.stopping.signal;
    const wait = (ms: number) => delay(ms, undefined, { signal });
    const deadline = Date.now() + 15 * 60_000;
    for (;;) {
      const { status } = await request('/pipelines/' + job.pipeline);
      if (status === 'success') break;
      if (['failed','canceled','skipped','manual'].includes(status) || Date.now() >= deadline) throw new PublishError('GitLab 流水线未成功完成');
      await wait(3000);
    }
    this.store.db.prepare("UPDATE release_publications SET status='verifying' WHERE report_id=?").run(job.report_id);
    const page = (suffix: string) => fetch(target.pages + '/' + suffix, { redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]), headers: { Authorization: 'Bearer ' + token } });
    for (let i = 0; i < 40; i++) {
      try {
        const response = await page('version.json');
        const live = response.ok && await response.json();
        if (live.project === project.id && live.version === job.sequence && Array.isArray(live.paths) && live.paths.includes(path)) {
          const detail = await page(path);
          if (detail.ok && detail.headers.get('content-type')?.includes('text/html') && (await detail.text()).includes(job.version)) {
            this.store.db.prepare("UPDATE release_publications SET status='published',url=? WHERE report_id=?")
              .run(target.pages + '/' + path, job.report_id);
            return;
          }
        }
      } catch { signal.throwIfAborted(); }
      await wait(2000);
    }
    throw new PublishError('无法验证 Pages 线上版本，请检查部署状态和访问权限');
  }
}
