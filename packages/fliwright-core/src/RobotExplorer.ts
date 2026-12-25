import { setTimeout as delay } from 'node:timers/promises';
import { maxImageBytes } from './ExplorationVision.js';
import { ExplorationAdvisor } from './ExplorationAdvisor.js';
import type { AiAdapter } from './ai/types.js';
import { discoveryArtifactRef, type InteractionAttempt } from './DiscoveryContracts.js';
import type { InteractionDiscovery, DiscoveredAction, DiscoveredTarget } from './DiscoverInteractions.js';
import { observationId, readDiscoveryWorkspace, saveDiscovery, type DiscoveryWorkspace } from './DiscoveryStore.js';
import { pageSurfaceIds, readSourcePlan } from './SourcePlan.js';
import { SourcePlanRun } from './SourcePlanRun.js';
import { digest } from './LivingAppMap.js';
import { PageSettleTimeoutError } from './Page.js';
import { associateSource, currentSourceRevision, indexDiscoverySource, SourceAnalysisError, type SourceIndex } from './SourceAnalysis.js';
import { restrictedNavigation, safeNavigationBlocks } from './SafeNavigation.js';
import { ScenarioPreparationError, ScenarioResolutionError } from './Scenario.js';
import { robotImpact, robotPath, saveRobotAttempt } from './RobotEvidence.js';
import { location, matches, robotBlock, robotFrame, RobotQueue, type RobotCandidate, type RobotFrame, type RobotLocation, type RobotOptions, type RobotStep } from './RobotQueue.js';

export interface RobotDevice {
  isOwned(): Promise<boolean>;
  prepare(): Promise<void>;
  observe(captureScreenshot?: boolean): Promise<InteractionDiscovery>;
  capture?(observation: InteractionDiscovery): Promise<{ viewId: string; png: Uint8Array } | undefined>;
  dispatch(target: DiscoveredTarget, action: DiscoveredAction): Promise<void>;
  settle(): Promise<void>;
}

class RobotStop extends Error {}

export class RobotExplorer {
  private source?: SourceIndex;
  private plan?: SourcePlanRun;
  private navigationBlocks?: Map<string, string>;
  private pathIndex = 0;
  private navigation?: { evidenceId: string; entries: { entryId: string; candidateId: string; actionId: string; destination?: string; reason?: string }[] };
  private previous?: { frame: RobotFrame; actionId: string };
  private readonly seenCandidates = new Set<string>();
  private readonly advisor: ExplorationAdvisor;
  private readonly queue: RobotQueue;
  private readonly attempts: Array<InteractionAttempt & { replay: boolean; evidenceId?: string }> = [];
  private readonly visited = new Set<string>();
  private readonly unresolved = new Set<string>();
  private readonly impacted = new Set<string>();
  private impact?: Awaited<ReturnType<typeof robotImpact>>;
  private readonly unobservedActions = new Set<string>();
  private readonly started = Date.now();
  private readonly controller = new AbortController();
  private readonly timer: NodeJS.Timeout;
  private paused = false;
  private generation = 0;
  private seq = 0;
  private state: 'preparing' | 'running' | 'completed' | 'failed' | 'cancelled' = 'preparing';
  private reason?: string;
  private finished?: number;
  private current?: RobotLocation;
  private lastTrusted?: RobotLocation;
  private inFlight?: string;
  private noNew = 0;
  private added = 0;
  private device!: RobotDevice;
  private progress!: () => Promise<void>;

  constructor(readonly taskId: string, private readonly workspace: DiscoveryWorkspace, private readonly options: RobotOptions, adapter?: AiAdapter) {
    this.advisor = new ExplorationAdvisor(options, adapter);
    this.queue = new RobotQueue(options);
    this.timer = setTimeout(() => this.controller.abort(new RobotStop('time-budget')), options.maxMs);
    this.timer.unref();
  }

  get signal() { return this.controller.signal; }

  control(command: 'pause' | 'resume' | 'stop') {
    if (this.finished) return;
    if (command === 'stop') this.controller.abort(new RobotStop('cancelled'));
    else if (this.paused !== (command === 'pause')) {
      this.paused = command === 'pause';
      this.generation++;
    }
    this.seq++;
  }

  snapshot() {
    return structuredClone({ schemaVersion: 1, taskId: this.taskId, runId: this.taskId, seq: this.seq, mode: this.workspace.mode, strategy: this.options.strategy ?? 'robot',
      decisions: this.advisor.decisions, surface: this.options.surface, target: this.options.target, branch: this.options.branch,
      ...(this.source && { sourceRevision: this.source.revision, sourceVersion: this.source.version,
        scenarioRequests: this.source.candidates.filter(candidate => !this.seenCandidates.has(candidate.id))
          .map(candidate => ({ candidateId: candidate.id, conditions: candidate.conditions, reason: 'scenario-required' })) }),
      allowAction: [...new Set(this.options.allowAction)].sort(),
      ...(this.plan && { plan: this.plan.snapshot(), allowCandidate: this.options.allowCandidate }),
      ...(this.options.policy && { policy: this.options.policy, navigation: this.navigation, pathIndex: this.pathIndex }),
      limits: { maxSteps: this.options.maxSteps, maxMs: this.options.maxMs, maxNoNew: this.options.maxNoNew,
        maxSamples: this.options.maxSamples, maxScrolls: this.options.maxScrolls, concurrency: 1, modelBudget: this.advisor.budget },
      state: this.finished ? this.state : this.signal.aborted ? 'stopping' : this.paused ? 'paused' : this.state,
      reason: this.reason, scope: this.options.scope, scenario: this.options.scenario, buildId: this.options.buildId,
      current: this.current, lastTrusted: this.lastTrusted, inFlight: this.inFlight, steps: this.attempts.length, attempts: this.attempts,
      ...(this.impact && { impactedPaths: this.impact.paths, unobservedActions: [...this.unobservedActions],
        otherScenarios: [...new Set(this.impact.paths.flatMap(path => path.scenarios))].filter(name => name !== this.options.scenario).sort() }),
      elapsedMs: (this.finished ?? Date.now()) - this.started, visited: [...this.visited], unresolved: [...this.unresolved],
      newPendingCount: this.added, noNew: this.noNew, ...this.queue.snapshot() });
  }

  async run(lease: (signal: AbortSignal, execute: (device: RobotDevice) => Promise<void>) => Promise<void>, progress: () => Promise<void>) {
    this.progress = async () => { this.seq++; await progress(); };
    try {
      const { planId, allowCandidate, scenario, scope } = this.options;
      if (this.options.policy && (!planId || !this.options.candidatePath || allowCandidate || this.options.allowAction.length ||
          this.options.policy !== 'safe-navigation' || (this.options.homeRoute && restrictedNavigation(this.options.homeRoute)))) {
        throw new RobotStop('invalid-navigation-policy');
      }
      if (allowCandidate?.length && !planId) throw new RobotStop('plan-required');
      if (planId && (this.workspace.mode !== 'whitebox' || scope !== 'app')) throw new RobotStop('invalid-plan-mode');
      if (this.workspace.mode === 'whitebox') {
        this.source = await indexDiscoverySource(this.workspace, this.options.buildId, this.signal);
        if (planId) {
          const plan = await readSourcePlan(this.workspace, planId, this.signal);
          if (this.source.version !== 'matched' || plan.revision !== this.source.revision) throw new RobotStop('plan-stale');
          this.plan = new SourcePlanRun(plan, scenario);
          const entries = this.plan.snapshot().entries;
          if (!entries.length && this.options.candidatePath?.length !== 0) throw new RobotStop('scenario-not-planned');
          if (allowCandidate?.some(id => !entries.some(entry => entry.candidateId === id))) throw new RobotStop('candidate-not-planned');
          if (this.options.policy) {
            this.navigationBlocks = safeNavigationBlocks(plan, this.source, scenario);
            for (const id of this.options.candidatePath!) {
              const selected = entries.filter(entry => entry.candidateId === id);
              if (selected.length !== 1) throw new RobotStop('candidate-not-planned');
              const reason = this.navigationBlocks.get(selected[0].entryId);
              if (reason) throw new RobotStop(reason);
            }
          }
        }
      }
      if (this.options.surface) this.unresolved.add(this.options.surface);
      if (this.options.scope === 'impacted') {
        this.impact = await robotImpact(this.workspace);
        for (const action of this.impact.actions) this.unobservedActions.add(action);
        for (const surface of this.impact.surfaces) {
          this.impacted.add(surface);
          this.unresolved.add(surface);
        }
        if (!this.unresolved.size) throw new RobotStop('no-impact-evidence');
      }
      await this.progress();
      await lease(this.signal, async device => {
        this.device = device;
        await this.checkpoint();
        await device.prepare();
        await this.settleForPlan();
        this.state = 'running';
        await this.explore();
      });
      this.state = 'completed';
    } catch (error) {
      const failure = this.signal.aborted ? this.signal.reason : error;
      this.reason = failure instanceof RobotStop ? failure.message :
        failure instanceof SourceAnalysisError ? 'analysis-unavailable' :
        failure instanceof ScenarioResolutionError ? 'scenario-unavailable' :
        failure instanceof ScenarioPreparationError ? 'scenario-blocked' :
        failure instanceof Error && /settle.*time/i.test(failure.message) ? 'settle-timeout' :
        this.state === 'preparing' ? 'preparation-failed' : 'observation-failed';
      this.state = this.reason === 'cancelled' ? 'cancelled' : failure instanceof RobotStop ? 'completed' : 'failed';
    } finally {
      clearTimeout(this.timer);
      this.inFlight = undefined;
      this.finished = Date.now();
      await this.progress();
    }
  }

  private async checkWorkspace() {
    if (digest(await readDiscoveryWorkspace(this.workspace.projectRoot, this.signal, this.workspace)) !== digest(this.workspace)) throw new RobotStop('workspace-changed');
  }

  private async checkpoint() {
    do {
      this.signal.throwIfAborted();
      if (Date.now() - this.started >= this.options.maxMs) throw new RobotStop('time-budget');
      if (this.attempts.length >= this.options.maxSteps) throw new RobotStop('step-budget');
      await this.checkWorkspace();
      if (!await this.device.isOwned()) throw new RobotStop('lease-lost');
      this.signal.throwIfAborted();
      if (!this.paused) return;
      await delay(250, undefined, { signal: this.signal });
    } while (true);
  }

  private async observe(capture = !!this.plan || this.advisor.visual) {
    const observation = await this.device.observe(capture);
    if ((this.options.policy || observation.runtimeBuildId) && observation.runtimeBuildId !== this.options.buildId) throw new RobotStop('build-mismatch');
    if (observation.mode !== 'blackbox' || observation.source || observation.associations) throw new RobotStop('unexpected-source');
    const frame = robotFrame(this.source ? associateSource(observation, this.source) : observation, this.plan);
    if (!frame) throw new RobotStop('ambiguous-surface');
    return frame;
  }

  private async remember(frame: RobotFrame) {
    const context = { buildId: this.options.buildId, scenarioId: this.options.scenario, stateId: frame.stateId };
    frame.observation = { ...frame.observation, context };
    const capture = this.plan || this.advisor.visual ? await this.device.capture?.(frame.observation).catch(() => undefined) : undefined;
    if (this.advisor.visual && capture?.viewId === frame.view.viewId && capture.png.length <= maxImageBytes) {
      frame.png = Buffer.from(capture.png);
    }
    const saved = await saveDiscovery(this.workspace, frame.observation, { retainOnCheckout: true, capture });
    if (this.plan) {
      const evidenceId = observationId(frame.observation);
      if (saved.screenshot && (!this.options.policy || capture)) {
        frame.screenshot = { viewId: frame.view.viewId, frameId: frame.observation.frameId,
          artifact: discoveryArtifactRef(`${evidenceId}.png`) };
      }
      this.plan.frames.push({ surfaceId: frame.surfaceId, stateId: frame.stateId, evidenceId, screenshot: frame.screenshot && saved.screenshot?.path });
      if (this.navigationBlocks) {
        this.navigation = { evidenceId, entries: this.navigationEntries(frame, this.navigationBlocks) };
      }
    }
    for (const association of frame.observation.associations ?? []) {
      if (association.actionId) this.seenCandidates.add(association.candidateId);
    }
    this.added += saved.newPendingCount;
    this.current = location(frame);
    this.visited.add(frame.surfaceId);
    this.unresolved.delete(frame.surfaceId);
    for (const target of frame.view.targets) {
      if (target.identityStatus !== 'stable') continue;
      for (const action of target.actions) {
        if (action.evidence !== 'none') this.unobservedActions.delete(action.id);
      }
    }
  }

  private navigationEntries(frame: RobotFrame, blocks: Map<string, string>) {
    const entries = [];
    for (const association of frame.observation.associations ?? []) {
      const { actionId, targetId, candidateId } = association;
      if (!actionId || (association.basis !== 'key' && association.basis !== 'key-template')) continue;
      const target = frame.view.targets.find(item => item.id === targetId);
      const action = target?.actions.find(item => item.id === actionId);
      if (!target || !action) continue;
      const reason = robotBlock(frame, target, action, this.options) ?? this.queue.limit(target, action);
      for (const branch of association.branches) {
        const step = this.plan?.plan.review.steps.find(item => item.entryId === branch.id && item.scenario === this.options.scenario);
        const wrongSurface = step?.from && this.plan && !pageSurfaceIds(this.plan.plan, step.from).includes(frame.surfaceId);
        entries.push({ entryId: branch.id, candidateId, actionId, destination: branch.destinationHint,
          reason: blocks.get(branch.id) ?? reason ?? (wrongSurface ? 'target-not-observed' : !frame.screenshot ? 'frame-unavailable' : undefined) });
      }
    }
    return entries;
  }

  private async settleForPlan() {
    try {
      await this.device.settle();
    } catch (error) {
      if (!this.plan || !(error instanceof PageSettleTimeoutError)) throw error;
      await this.stableFrame(error);
    }
  }

  private async stableFrame(error: PageSettleTimeoutError, before?: RobotFrame) {
    this.signal.throwIfAborted();
    if (!await this.device.isOwned()) throw error;
    const first = await this.observe(false);
    if (first.popup || (before && (before.popup || first.surfaceId === before.surfaceId ||
      first.view.viewId !== before.view.viewId || first.environmentId !== before.environmentId))) throw error;
    await delay(200, undefined, { signal: this.signal });
    if (!await this.device.isOwned()) throw error;
    const second = await this.observe(!!before && (!!this.plan || this.advisor.visual));
    if (!matches(first, second) || first.view.viewId !== second.view.viewId ||
      first.view.fingerprints.layout !== second.view.fingerprints.layout) throw error;
    return second;
  }

  private async observeAfterDispatch(before: RobotFrame) {
    try {
      await this.device.settle();
    } catch (error) {
      // A continuously animating screen can keep scheduling frames. Only a
      // stable new page after an acknowledged dispatch can confirm navigation.
      if (!(error instanceof PageSettleTimeoutError)) throw error;
      return this.stableFrame(error, before);
    }
    return this.observe();
  }

  private async perform(expected: RobotLocation, actionId: string, item?: RobotCandidate): Promise<RobotFrame | undefined> {
    await this.checkpoint();
    const generation = this.generation;
    const before = await this.observe();
    if (!matches(before, expected)) throw new RobotStop('location-changed');
    const find = (frame: RobotFrame) => frame.view.targets.find(target => target.actions.some(action => action.id === actionId));
    const first = find(before);
    if (this.plan || this.advisor.visual) await this.remember(before);
    if (this.options.policy) {
      if (!before.screenshot) throw new RobotStop('frame-unavailable');
      const selected = this.navigation?.entries.find(entry => entry.actionId === actionId && entry.candidateId === item?.candidateId);
      if (!selected || selected.reason) throw new RobotStop(selected?.reason ?? 'plan-target-changed');
      if (await currentSourceRevision(this.workspace, this.signal) !== this.options.buildId) throw new RobotStop('plan-stale');
    }
    await this.settleForPlan();
    await this.checkpoint();
    this.inFlight = actionId;
    await this.progress();
    const live = await this.observe(false);
    const target = find(live);
    const action = target?.actions.find(value => value.id === actionId);
    if (generation !== this.generation || this.paused) return this.perform(expected, actionId, item);
    if (!matches(live, before) || !first || !target || !action || live.view.viewId !== before.view.viewId ||
      (this.options.policy && before.view.fingerprints.structure !== live.view.fingerprints.structure) ||
      before.view.fingerprints.layout !== live.view.fingerprints.layout || digest(first.hitPoint ?? null) !== digest(target.hitPoint ?? null)) {
      throw new RobotStop('unstable-target');
    }
    if (item && action.kind === 'scroll' && item.parameter !== action.details?.directions?.at(-1)) throw new RobotStop('unstable-target');
    const expectedCandidate = this.options.candidatePath?.[this.attempts.length];
    if (expectedCandidate && !live.observation.associations?.some(association =>
      association.actionId === actionId && association.candidateId === expectedCandidate && association.status === 'matched')) {
      throw new RobotStop('plan-target-changed');
    }
    const reason = robotBlock(live, target, action, this.options, !item) ?? this.queue.limit(target, action);
    if (this.plan && this.plan.priority(live, actionId, !item) === undefined) {
      if (!item) throw new RobotStop('plan-target-changed');
      this.inFlight = undefined;
      item.reason = 'already-covered';
      return;
    }
    if (reason) {
      this.inFlight = undefined;
      if (!item) throw new RobotStop(reason);
      item.reason = reason;
      return;
    }
    await this.checkWorkspace();
    if (!await this.device.isOwned()) throw new RobotStop('lease-lost');
    this.signal.throwIfAborted();
    if (Date.now() - this.started >= this.options.maxMs) throw new RobotStop('time-budget');
    if (generation !== this.generation || this.paused) {
      this.inFlight = undefined;
      return this.perform(expected, actionId, item);
    }
    this.queue.consume(item, target, action);
    const id = `${this.taskId}-${this.attempts.length + 1}`;
    const attempt: InteractionAttempt & { replay: boolean; evidenceId?: string } = {
      id, replay: !item, beforeId: `${id}-before`, actionId, outcome: 'unknown',
    };
    this.attempts.push(attempt);
    let after: RobotFrame | undefined;
    try {
      await this.device.dispatch(target, action);
      after = await this.observeAfterDispatch(live);
      if (after.environmentId === live.environmentId && after.view.viewId === live.view.viewId) {
        attempt.outcome = live.popup !== after.popup ? 'popup' : live.surfaceId !== after.surfaceId ? 'transition' :
          live.stateId !== after.stateId ? 'state-change' : 'no-change';
      }
    } catch {
      if (!this.signal.aborted) after = await this.observe().catch(() => undefined);
    }
    if (after) {
      this.previous = this.advisor.visual ? { frame: before, actionId } : undefined;
      attempt.afterId = `${id}-after`;
      await this.remember(after);
    }
    const saved = await saveRobotAttempt(this.workspace, this.options, this.taskId, attempt, this.plan || this.advisor.visual ? before : live, after);
    if (saved.matchedBranchId) attempt.matchedBranchId = saved.matchedBranchId;
    attempt.evidenceId = saved.evidenceId;
    if (this.plan && !attempt.replay) {
      this.plan.record(before, attempt, saved.evidenceId, after);
      this.queue.removeCompleted(this.plan);
    }
    this.added += saved.newPendingCount;
    this.inFlight = undefined;
    await this.progress();
    this.signal.throwIfAborted();
    if (saved.workspaceChanged) throw new RobotStop('workspace-changed');
    if (!after || attempt.outcome === 'unknown') throw new RobotStop('unknown-outcome');
    if (this.options.policy && !after.screenshot) throw new RobotStop('frame-unavailable');
    if (this.options.policy && item?.candidateId && !this.plan?.completed(item.candidateId)) throw new RobotStop('destination-diverged');
    return after;
  }

  private async replay(home: RobotFrame, route: RobotStep[], reset: boolean) {
    let frame = home;
    if (reset) {
      await this.checkpoint();
      await this.device.prepare();
      await this.settleForPlan();
      frame = await this.observe();
      if (!matches(frame, home)) throw new RobotStop('scenario-diverged');
      this.lastTrusted = location(frame);
    }
    for (const step of route) {
      const result = await this.perform(step.from, step.actionId);
      if (!result || !matches(result, step.to)) throw new RobotStop('replay-diverged');
      this.lastTrusted = location(result);
      frame = result;
    }
    return frame;
  }

  private async explore() {
    const { options, queue } = this;
    const home = await this.observe();
    await this.remember(home);
    if (options.policy && !home.screenshot) throw new RobotStop('frame-unavailable');
    this.lastTrusted = location(home);
    let frame = home;
    // An Agent-selected path must stop at the first missing prerequisite, even
    // when another approved action is already visible on the same screen.
    if (options.candidatePath) {
      if (options.homeRoute && this.plan) {
        const plan = this.plan.plan;
        const expected = plan.pages.filter(page => page.location === options.homeRoute);
        if (!expected.some(page => pageSurfaceIds(plan, page.id).includes(home.surfaceId))) {
          throw new RobotStop('scenario-diverged');
        }
      }
      for (const candidate of options.candidatePath) {
        const blockedEntry = this.navigation?.entries.find(entry => entry.candidateId === candidate && entry.reason);
        if (blockedEntry) throw new RobotStop(blockedEntry.reason);
        queue.collect(frame, [], this.plan);
        const choices = queue.available(frame).filter(item => item.candidateId === candidate && matches(frame, item));
        if (choices.length !== 1) {
          const blocked = queue.blocked().find(item => item.candidateId === candidate && matches(frame, item));
          throw new RobotStop(choices.length ? 'ambiguous-identity' : blocked?.reason ?? 'target-not-observed');
        }
        const [item] = choices;
        const after = await this.perform(item, item.actionId, item);
        if (!after) throw new RobotStop(item.reason ?? 'target-not-observed');
        frame = after;
        this.lastTrusted = location(after);
        this.pathIndex++;
      }
      this.reason = 'path-complete';
      return;
    }
    const destinations = options.scope === 'impacted' ? [...this.unresolved] : options.surface ? [options.surface] : [];
    if (options.scope !== 'replay' && (!options.surface || options.surface === home.surfaceId) &&
      (options.scope !== 'impacted' || this.impacted.has(home.surfaceId))) queue.collect(home, [], this.plan);
    for (const destination of destinations) {
      if (destination === home.surfaceId) continue;
      const route = await robotPath(this.workspace, options, home, destination);
      if (!route) {
        if (options.scope !== 'impacted') throw new RobotStop('record-path-required');
        continue;
      }
      frame = await this.replay(home, route, !matches(frame, home));
      if (options.scope !== 'replay') queue.collect(frame, route);
    }
    if (options.scope === 'replay') { this.reason = 'replayed'; return; }
    while (true) {
      await this.progress();
      await this.checkpoint();
      const item = await this.advisor.choose(queue.available(this.plan || this.advisor.visual ? frame : undefined),
        queue.blocked(), this.signal, this.attempts.at(-1), frame, this.previous);
      this.signal.throwIfAborted();
      if (!item) {
        const { pending, blocked } = queue.snapshot();
        const absent = (options.target || options.branch) && !this.attempts.some(attempt => !attempt.replay) && !blocked.length && !pending.length;
        this.reason = this.unresolved.size ? 'record-path-required' : absent || this.unobservedActions.size ? 'target-not-observed' :
          pending.length ? 'confirmation-required' : 'no-executable-items';
        return;
      }
      if (!matches(frame, item)) frame = await this.replay(home, item.route, true);
      const after = await this.perform(item, item.actionId, item);
      if (!after) continue;
      const step = { actionId: item.actionId, from: location(frame), to: location(after) };
      frame = after;
      this.lastTrusted = location(after);
      const collect = options.scope === 'app' || this.impacted.has(frame.surfaceId) || frame.surfaceId === options.surface;
      const added = collect && queue.collect(after, [...item.route, step], this.plan);
      this.noNew = added ? 0 : this.noNew + 1;
      if (this.noNew >= options.maxNoNew) throw new RobotStop('no-new-items');
    }
  }
}
