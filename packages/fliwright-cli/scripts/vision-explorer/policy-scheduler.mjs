// A policy path starts at the observed scenario baseline. Only its last hop
// is new. Robot rechecks every prerequisite against the live whitebox plan.
export function policyControls(frame, navigation, entries, blocks) {
  if (!frame?.image || !frame.evidenceId || frame.evidenceId !== navigation?.evidenceId) {
    throw new Error('Missing or mismatched navigation evidence.');
  }
  const controls = [];
  for (const item of frame.controls) {
    const { actionId, candidateId, kind, widget, region, directions, availability, identityStatus,
      basis, interactions, tabSelected } = item;
    if (!region || region.width <= 0 || region.height <= 0 || !['tap', 'scroll'].includes(kind)) continue;
    const matches = navigation.entries.filter(entry => candidateId && entry.candidateId === candidateId && entry.actionId === actionId);
    const match = matches.length === 1 ? matches[0] : undefined;
    const entry = match && entries.get(match.entryId);
    const background = widget === 'GestureDetector' && !candidateId && region.width >= frame.viewport?.width &&
      region.height >= frame.viewport?.height;
    const policyReasons = new Set(matches.flatMap(m => [m.reason, blocks.get(m.entryId)]).filter(Boolean));
    const destinations = [...new Set(matches.map(m => m.destination).filter(Boolean))];
    const callbacks = [...new Set(matches.map(m => entries.get(m.entryId)?.callback?.symbol).filter(Boolean))];
    let reason;
    if (availability !== 'available') reason = item.reason ?? 'unavailable';
    else if (background) reason = 'background';
    else if (kind === 'scroll') reason = 'scroll';
    else if (tabSelected) reason = 'selected';
    else if (policyReasons.size) reason = policyReasons.has('prohibited') ? 'prohibited' : [...policyReasons][0];
    else if (!candidateId || !actionId || !matches.length) reason = 'unverified-control';
    else if (!match || frame.controls.filter(control => control.candidateId === candidateId).length !== 1) reason = 'ambiguous-identity';
    else if (entry?.candidateId !== candidateId || !match.destination || entry.destination !== match.destination) reason = 'unverified-destination';
    controls.push({ number: controls.length + 1, kind, widget, region, directions, eligible: !reason, reason,
      availability, identityStatus, tabSelected, basis, interactions, callbacks, destinations, branchCount: matches.length,
      candidateId, entryId: match?.entryId, actionId, destination: match?.destination });
  }
  for (const control of controls) {
    if (control.reason !== 'raw-gesture-only') continue;
    const overlaps = controls.filter(other => other.kind === control.kind && other.availability === 'available' &&
      ['x', 'y', 'width', 'height'].every(key => other.region[key] === control.region[key]));
    if (overlaps.length === 1) control.overlaps = overlaps[0].number;
  }
  return controls;
}

export function interactionCounts(pages) {
  const controls = pages.flatMap(page => page.controls);
  const taps = controls.filter(item => item.kind === 'tap');
  return { numbered: controls.length, named: pages.reduce((sum, page) => sum + page.features.length, 0),
    taps: taps.length, scrolls: controls.filter(item => item.kind === 'scroll').length,
    availableTaps: taps.filter(item => item.availability === 'available').length,
    stableTaps: taps.filter(item => item.availability === 'available' && item.identityStatus === 'stable').length,
    exactTaps: taps.filter(item => item.availability === 'available' && item.basis === 'key').length,
    eligible: taps.filter(item => item.eligible).length };
}

export async function scheduleNavigation(exploration, budget, inspect, restore) {
  const entries = new Map(exploration.entries.map(entry => [entry.id, entry]));
  const queue = [{ path: [] }];
  const seen = new Set();
  const pages = [];
  const runs = [];
  const before = exploration.report.map;
  let spent = 0;
  let reason;
  while (queue.length) {
    const branch = queue[0];
    const cost = Math.max(1, branch.path.length);
    if (spent + cost > budget) {
      reason = 'step-budget';
      break;
    }
    queue.shift();
    spent += cost;
    const start = performance.now();
    const result = await exploration.run(branch.path, 120000);
    const { frames, navigation, ...run } = result;
    const last = frames.at(-1);
    const record = { ...run, ...branch, ms: Math.round(performance.now() - start),
      frames: frames.map(({ screenshot, ...frame }) => frame), evidenceId: last?.evidenceId,
      blockedEntries: navigation?.entries.filter(entry => entry.reason) };
    runs.push(record);
    if (branch.path.length && run.policy === 'safe-navigation' && !run.steps && !run.attempts.length &&
        ['unstable-target', 'target-not-observed', 'ambiguous-identity', 'not-hittable'].includes(run.reason)) {
      // A carousel can change the layout fingerprint between observation and
      // dispatch. Retry the entire verified path only if no action was sent.
      const retries = branch.retries ?? 0;
      if (run.reason === 'unstable-target' && retries < 2 && spent + cost <= budget) {
        record.retrying = true;
        queue.push({ ...branch, retries: retries + 1 });
      } else {
        record.skipped = true;
      }
      continue;
    }
    if (run.policy !== 'safe-navigation' || run.state !== 'completed' || run.reason !== 'path-complete' ||
        run.steps !== branch.path.length || run.attempts.length !== run.steps ||
        run.attempts.some(attempt => !attempt.evidenceId) || !last?.screenshot || last.evidenceId !== navigation?.evidenceId) {
      reason = run.reason === 'path-complete' ? 'invalid-evidence' : run.reason ?? 'path-failed';
      break;
    }
    if (branch.actionId && branch.actionId !== run.attempts.at(-1)?.actionId) {
      reason = 'action-diverged';
      break;
    }
    const page = await inspect(last, navigation, entries, exploration.blocks, pages, exploration.planId);
    page.path = branch.path;
    page.evidenceId = last.evidenceId;
    page.surfaceId = last.surfaceId;
    page.stateId = last.stateId;
    page.entries = navigation.entries.map(item => ({ ...item, key: entries.get(item.entryId)?.key,
      reason: item.reason ?? exploration.blocks.get(item.entryId) }));
    pages.push(page);
    for (const number of page.priority) {
      const control = page.controls[number - 1];
      if (!control?.eligible) throw new Error('Unapproved navigation choice.');
      const key = JSON.stringify([last.surfaceId, last.stateId, control.actionId]);
      if (seen.has(key)) continue;
      seen.add(key);
      queue.push({ path: [...branch.path, control.entryId], actionId: control.actionId,
        from: pages.length, number, name: page.features.find(feature => feature.number === number)?.name });
    }
    if (pages.length === 1 && queue.length && spent < budget) exploration = await restore(exploration, last);
  }
  const map = exploration.report.map;
  const coverage = ({ coverage, visited, reached, unmapped }) => ({ ...coverage, visited, reached,
    unmapped: new Set(unmapped.map(item => item.surfaceId)).size });
  const blocked = {};
  for (const value of exploration.blocks.values()) blocked[value] = (blocked[value] ?? 0) + 1;
  const selected = new Set(runs.map(run => run.taskId));
  return { policy: 'safe-navigation', planId: exploration.planId, revision: exploration.report.revision,
    before: coverage(before), after: coverage(map), blocked, budget, spent, remaining: queue,
    reason: reason ?? (runs.some(run => run.skipped) || pages.some(page => page.declined?.length) ? 'frontier-blocked' : 'frontier-exhausted'), pages, runs,
    interactions: interactionCounts(pages),
    observed: map.pages.filter(group => group.observations.some(item => selected.has(item.taskId))).map(group => group.name),
    staticCandidates: new Set([...entries.values()].map(entry => entry.candidateId)).size,
    eligible: [...entries.values()].filter(entry => !exploration.blocks.has(entry.id)).map(({ id, key, destination }) => ({ id, key, destination })) };
}
