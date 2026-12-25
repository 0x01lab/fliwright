import { recall } from './memory.mjs';

const state = place => JSON.stringify([place.environmentId, place.surfaceId, place.stateId]);
const edgeKey = step => state(step.from) + step.actionId;

// Only follow witnessed transitions. The first hop must also bind on the live
// frame. Recompute the route after every dispatch, including list changes.
function shortestRoute(firstHops, records, goals, used) {
  const queue = firstHops.map(step => [step]);
  const seen = new Set();
  for (const path of queue) {
    const last = path.at(-1);
    const key = state(last.to);
    if (seen.has(key)) continue;
    seen.add(key);
    if (goals.has(key)) return path;
    for (const edge of records) {
      if (edge.outcome === 'transition' && state(edge.from) === key && !used.has(edgeKey(edge))) queue.push([...path, edge]);
    }
  }
}

export class FrontierScheduler {
  constructor(allowed, routes, budget) {
    this.allowed = new Set(allowed);
    this.history = routes.flat().filter(step => this.allowed.has(step.actionId));
    this.budget = budget;
    this.verified = [];
    this.done = new Set();
    this.seen = new Set();
    this.locations = new Map();
    this.used = new Set();
    this.attempts = 0;
  }

  record(actionId, observed) {
    this.attempts++;
    if (!observed) return 'unverified-action';
    this.verified.push(observed);
    this.seen.add(observed.to.surfaceId);
    if (!this.done.has(actionId)) this.used.clear();
    this.done.add(actionId);
  }

  summary() {
    return { budget: this.budget, attempts: this.attempts, authorized: this.allowed.size,
      historical: new Set(this.history.map(item => item.actionId)).size, verified: [...this.done],
      remaining: [...this.allowed].filter(id => !this.done.has(id)) };
  }

  plan({ location, controls, viewport, afterScroll, replan }) {
    if (this.done.size === this.allowed.size) return { stop: 'frontier-exhausted' };
    if (this.attempts >= this.budget) return { stop: 'step-budget' };
    const previous = this.verified.at(-1);
    if (previous && previous.to.environmentId !== location.environmentId) return { stop: 'environment-changed' };
    if (previous && previous.to.surfaceId !== location.surfaceId) return { stop: 'location-changed' };
    if (previous && previous.to.stateId !== location.stateId) replan = true;
    this.seen.add(location.surfaceId);
    const records = [...this.verified].reverse().concat(this.history);
    const here = state(location);
    const pending = new Set();
    const known = new Map();
    for (const control of controls) {
      if (!control.eligible || !this.allowed.has(control.actionId)) {
        control.eligible = false;
        continue;
      }
      if (!this.done.has(control.actionId)) pending.add(control.actionId);
    }
    this.locations.set(here, pending);
    for (const record of records) {
      if (known.has(record.actionId)) continue;
      const decision = recall(record, location, controls, viewport, afterScroll, true);
      if (decision) known.set(record.actionId, { record, decision });
    }

    const goals = new Set();
    for (const [key, ids] of this.locations) {
      if (key !== here && [...ids].some(id => !this.done.has(id))) goals.add(key);
    }
    for (const step of records) {
      if (!this.locations.has(state(step.from)) && !pending.has(step.actionId) && !this.done.has(step.actionId)) goals.add(state(step.from));
    }
    const firstHops = [...known.values()].map(item => item.record).filter(step =>
      step.outcome === 'transition' && !this.used.has(edgeKey(step)));
    const route = shortestRoute(firstHops, records, goals, this.used);
    const nextHop = route?.[0].actionId;
    for (const control of controls) {
      if (this.done.has(control.actionId) && control.actionId !== nextHop) control.eligible = false;
    }
    // A verified scroll can come before a fixed tab that was only used at
    // the end of the list. Rebind that tab on the next frame, never early.
    const scroll = controls.find(control => control.eligible && control.kind === 'scroll' && known.has(control.actionId));
    if (scroll && !replan) {
      const labels = known.get(scroll.actionId).decision.features;
      for (const control of controls) {
        if (control.widget === 'NavigationDestination' && !known.has(control.actionId) &&
            labels.some(feature => feature.number === control.number)) control.eligible = false;
      }
    }
    const choices = controls.filter(control => control.eligible);
    if (!choices.length) return { stop: 'frontier-blocked' };

    // A new binding requires a visual decision. A model may omit any choice,
    // including a return edge. Never add it back while ranking the response.
    let cached;
    if (!replan && choices.every(control => known.has(control.actionId))) {
      const decisions = choices.map(control => known.get(control.actionId).decision);
      const labels = new Map(decisions.flatMap(item => item.features.map(feature => [feature.number, feature])));
      cached = { page: decisions[0].page, features: [...labels.values()], unmapped: [],
        priority: decisions.flatMap(item => item.priority) };
    }
    const rank = control => {
      const { actionId, widget, kind } = control;
      const step = known.get(actionId)?.record;
      if (!step && widget !== 'NavigationDestination') return 0;
      if (step && step.outcome !== 'transition') return kind === 'scroll' ? 2 : 1;
      if (!step) return 3;
      if (!this.seen.has(step.to.surfaceId)) return 4;
      return actionId === nextHop ? 5 : 6;
    };
    return { cached, select: decision => {
      const priority = [...decision.priority].sort((a, b) => {
        const left = controls[a - 1];
        const right = controls[b - 1];
        return rank(left) - rank(right) || (cached ? left.actionId.localeCompare(right.actionId) : 0);
      });
      if (!priority.length) return { stop: 'model-abstained' };
      const control = controls[priority[0] - 1];
      const expected = known.get(control.actionId)?.record;
      const backtrack = control.actionId === nextHop && this.seen.has(expected?.to.surfaceId);
      if (this.done.has(control.actionId)) this.used.add(edgeKey(expected));
      const reason = ['new-control', 'local', 'scroll', 'new-navigation', 'visit', 'backtrack', 'return'][rank(control)];
      return { priority, expected, reason, route: backtrack ? route.map(edge => edge.actionId) : undefined,
        remaining: this.allowed.size - this.done.size };
    } };
  }
}
