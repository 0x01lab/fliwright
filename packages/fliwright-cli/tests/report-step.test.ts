import { expect, it } from 'vitest';
import { groupReportSteps, recordedTitle } from '../src/ReportSheet.js';

it('uses only authored groups, associates descendants by depth and keeps other records in order', () => {
  const start = { title: 'screenshot', kind: 'step', metadata: { lifecycle: 'start' }, depth: 0 };
  const scenario = { title: 'setup', kind: 'step', metadata: { scenarioName: 'fixture' }, depth: 0 };
  const page = { title: '订单', kind: 'page', depth: 0 };
  const first = { title: '按编号查找订单', kind: 'step', depth: 1 };
  const nested = { title: '输入编号', kind: 'step', depth: 2 };
  const fill = { title: 'fill key=query', kind: 'action', depth: 3 };
  const second = { title: '检查结果', kind: 'step', depth: 1 };
  const teardown = { title: 'cleanup', kind: 'action', depth: 0 };
  expect(groupReportSteps([start, scenario, page, first, nested, fill, second, teardown])).toEqual({
    groups: [{ step: first, children: [nested, fill] }, { step: second, children: [] }],
    other: [start, scenario, page, teardown],
  });
});

it('keeps recorded titles, including custom instructions, without inferring business terms from keys', () => {
  expect(recordedTitle({ title: 'tap key=main_nav_markets' })).toBe('tap key=main_nav_markets');
  expect(recordedTitle({ title: '确认没有待付款订单', metadata: { negated: true } })).toBe('确认没有待付款订单');
  expect(recordedTitle({ title: 'toBeVisible key=summary', metadata: { negated: true } })).toBe('not.toBeVisible key=summary');
});
