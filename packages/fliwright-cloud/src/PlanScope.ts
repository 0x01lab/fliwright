import { CloudError } from '@fliwright/cloud-protocol';
import { digest } from './CloudStore.js';
import type { PlanCase, TestPlanDefinition, RegressionSetDefinition } from './test-plan-contracts.js';

export interface RegressionRevision extends RegressionSetDefinition { id: string; revision: number }
export interface PlannedCheck extends Omit<PlanCase, 'configurations'> {
  id: string;
  configurationId: string;
  sources: Array<{ kind: 'criterion' | 'regression' | 'additional'; id: string; title: string; criterionId?: string; revision?: number }>;
}
export interface PlanRevision extends TestPlanDefinition {
  id: string;
  projectId: string;
  revision: number;
  author: string;
  createdAt: number;
  checks: PlannedCheck[];
}

export function unique(values: string[], label: string) {
  if (new Set(values).size !== values.length) throw new CloudError(400, `Duplicate ${label}`);
}

export function expandScope(definition: TestPlanDefinition, sets: RegressionRevision[]): PlannedCheck[] {
  const configs = definition.configurations.map(config => config.id);
  unique(configs, 'configuration');
  unique(definition.sources.map(source => source.id), 'source');
  unique(sets.map(set => set.id), 'regression set');
  for (const source of definition.sources) unique(source.criteria.map(criterion => criterion.id), 'criterion');
  const sources = new Map(definition.sources.map(source => [source.id, source]));
  const checks = new Map<string, PlannedCheck>();
  const add = (entry: PlanCase, set?: RegressionRevision) => {
    const { configurations = configs, criteria, ...caseDefinition } = entry;
    unique(configurations, 'case configuration');
    const links: PlannedCheck['sources'] = criteria.map(ref => {
      const source = sources.get(ref.sourceId);
      if (!source?.criteria.some(criterion => criterion.id === ref.criterionId)) throw new CloudError(400, 'Unknown acceptance criterion');
      return { kind: 'criterion', id: source.id, title: source.title, criterionId: ref.criterionId };
    });
    if (set) links.push({ kind: 'regression', id: set.id, title: set.name, revision: set.revision });
    if (!links.length) links.push({ kind: 'additional', id: entry.caseKey, title: 'Additional verification' });
    for (const configurationId of configurations) {
      if (!configs.includes(configurationId)) throw new CloudError(400, `Unknown configuration: ${configurationId}`);
      const id = digest(JSON.stringify([entry.caseKey, entry.version, configurationId, entry.method]));
      const previous = checks.get(id);
      if (!previous) {
        checks.set(id, { ...caseDefinition, id, configurationId, criteria, sources: links });
        continue;
      }
      if (previous.steps !== entry.steps || previous.expected !== entry.expected || JSON.stringify(previous.binding) !== JSON.stringify(entry.binding)) {
        throw new CloudError(409, `Conflicting definitions for ${entry.caseKey}; review its version and binding`);
      }
      previous.required ||= entry.required;
      for (const link of links) {
        if (!previous.sources.some(other => other.kind === link.kind && other.id === link.id && other.criterionId === link.criterionId)) previous.sources.push(link);
      }
      previous.criteria = previous.sources.flatMap(link => link.criterionId ? [{ sourceId: link.id, criterionId: link.criterionId }] : []);
    }
  };
  for (const entry of definition.cases) add(entry);
  for (const set of sets) for (const entry of set.cases) add(entry, set);
  if (checks.size > 5000) throw new CloudError(400, 'A plan revision can contain up to 5000 planned checks');
  return [...checks.values()];
}
