import type { SourceIndex } from './SourceAnalysis.js';
import type { SourcePlan } from './SourcePlan.js';

export function prohibitedAction(identity: string) {
  return /pay|purchase|buy|sell|send|transfer|withdraw|delete|submit|publish|trade|checkout|confirm|external|upload|order|remove|支付|付款|交易|购买|发送|转账|提现|删除|提交|发布|下单|确认/i.test(identity);
}

export function restrictedNavigation(value: string) {
  const normalized = value.replace(/[-_.\s]/g, '');
  return prohibitedAction(normalized) || /trading|deposit|redeem|refund|subscribe|logout|signout|login|signin|register|password|passkey|verification|authorize|webview|launchurl|debug|develop|export|approve|commit|save|clearcache|注销|退出登录|登录|注册|充值|授权|保存|导出|清除缓存/i.test(normalized);
}

export function safeNavigationBlocks(plan: SourcePlan, source: SourceIndex, scenario: string) {
  const blocks = new Map<string, string>();
  const candidates = new Map(source.candidates.map(candidate => [candidate.id, candidate]));
  const excluded = new Set(plan.review.excluded.map(item => item.entryId));
  const reviewed = new Map(plan.review.steps.filter(step => step.scenario === scenario).map(step => [step.entryId, step]));
  const assigned = new Set(plan.review.steps.map(step => step.entryId));
  const pages = new Map(plan.pages.map(page => [page.id, page]));
  const errors = new Set(plan.diagnostics.issues.filter(issue => issue.severity === 'ERROR').map(issue => issue.path));
  for (const entry of plan.entries) {
    const candidate = candidates.get(entry.candidateId);
    const step = reviewed.get(entry.id);
    const page = pages.get(entry.to[0]);
    const branch = candidate?.branches[0];
    if (source.version !== 'matched' || source.revision !== plan.revision) blocks.set(entry.id, 'version-uncertain');
    else if (excluded.has(entry.id)) blocks.set(entry.id, 'excluded');
    else if (!step && assigned.has(entry.id)) blocks.set(entry.id, 'scenario-required');
    else if (!candidate?.key || candidate.key.includes('*') || candidate.key !== entry.key) blocks.set(entry.id, 'no-exact-key');
    else if ([candidate.key, branch?.callback?.symbol, branch?.destinationName, entry.destination, page?.location]
      .some(value => value && restrictedNavigation(value))) blocks.set(entry.id, 'prohibited');
    else if (candidate.action !== 'tap' || candidate.branches.length !== 1 || branch?.id !== entry.id || !branch.callback ||
      branch.kind !== 'navigation' || !branch.directNavigation || branch.conditions.length || errors.has(branch.callback.path) ||
      candidate.bindings.some(binding => errors.has(binding.path))) blocks.set(entry.id, 'unverified-callback');
    else if (!page || entry.to.length !== 1 || page.registrations.length > 1 || (step?.to && step.to !== page.id) ||
      page.registrations.some(route => errors.has(route.path)) ||
      !entry.destination || !/^\/(?:[\w-]+\/)*[\w-]*$/.test(entry.destination) || branch.destinationHint !== entry.destination ||
      page.location !== entry.destination || plan.redirects.some(route => route.location === entry.destination)) blocks.set(entry.id, 'unverified-destination');
  }
  return blocks;
}
