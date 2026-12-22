import type { BoardItem } from '../request-board.js';

export const sourceLabels = { plan: '测试计划', push: 'GitLab Push', ci: 'GitLab CI', manual: '直接提交' };

export function runSourceLabel(run: Pick<BoardItem, 'planExecution' | 'source' | 'trigger'>) {
  if (run.planExecution && run.trigger === 'merge_request') return '测试计划 · GitLab MR 合并';
  if (run.planExecution) return `测试计划${run.trigger === 'ci' ? ' · GitLab CI' : run.trigger === 'manual' ? ' · 手动触发' : ''}`;
  return sourceLabels[run.source?.kind === 'push' ? 'push' : run.trigger === 'ci' ? 'ci' : 'manual'];
}

