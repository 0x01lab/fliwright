interface RecordedStep {
  title: string;
  metadata?: unknown;
}

function fields(metadata: unknown): Record<string, unknown> {
  return metadata && typeof metadata === 'object' ? metadata as Record<string, unknown> : {};
}

/** Preserve script titles. Generated assertion titles omit the negation stored in metadata. */
export function recordedTitle({ title, metadata }: RecordedStep): string {
  const { negated, expected } = fields(metadata);
  if ((negated === true || expected === 'not visible') && /^to[A-Z]\w* \w+=/.test(title)) return `not.${title}`;
  return title;
}

/** Consume the timeline in parent-first order, keeping every record in exactly one group. */
export function groupReportSteps<T extends RecordedStep & { kind: string; depth: number }>(steps: T[]) {
  const groups: Array<{ step: T; children: T[] }> = [];
  const other: T[] = [];
  let current: typeof groups[number] | undefined;
  for (const step of steps) {
    if (current && step.depth > current.step.depth) {
      current.children.push(step);
      continue;
    }
    current = undefined;
    const { lifecycle, scenarioName } = fields(step.metadata);
    if (step.kind === 'step' && !lifecycle && !scenarioName) {
      current = { step, children: [] };
      groups.push(current);
    } else other.push(step);
  }
  return { groups, other };
}

export function reportImageTitle(title: string | undefined, row: number, index: number, count: number): string {
  const number = count > 1 ? `${row}.${index + 1}` : String(row);
  return title === undefined ? `其他记录 ${number}` : `${number} · ${title}`;
}
