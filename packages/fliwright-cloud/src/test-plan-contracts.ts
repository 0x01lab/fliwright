import { z } from 'zod';
import { catalogCommitSchema, idSchema } from '@fliwright/cloud-protocol';

const text = z.string().trim().min(1).max(500);
const detail = z.string().trim().max(8000);
const httpsLink = z.string().url().max(2000).refine(value => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch {
    return false;
  }
}, 'Expected an HTTPS evidence or source link');
const version = z.number().int().positive();
const criteriaRef = z.object({ sourceId: idSchema, criterionId: idSchema }).strict();
const automatedBinding = z.union([
  z.object({ caseId: z.string().regex(/^[a-f0-9]{64}$/) }).strict(),
  z.object({ file: text, title: text }).strict(),
]);
export const planCaseSchema = z.object({
  caseKey: idSchema,
  version: text.default('1'),
  title: text,
  module: text.optional(),
  steps: detail.optional(),
  expected: detail.optional(),
  required: z.boolean().default(true),
  method: z.enum(['automated', 'manual', 'either']).default('automated'),
  binding: automatedBinding.optional(),
  configurations: z.array(idSchema).min(1).max(20).optional(),
  criteria: z.array(criteriaRef).max(100).default([]),
}).strict();
export const configurationSchema = z.object({
  id: idSchema,
  name: text,
  platform: z.enum(['ios', 'android']),
  environment: text,
  scenario: text.optional(),
}).strict();
export const sourceSchema = z.object({
  id: idSchema,
  kind: z.enum(['requirement', 'defect', 'additional']),
  title: text,
  url: httpsLink.optional(),
  revision: text.optional(),
  openQuestions: z.array(detail).max(100).default([]),
  criteria: z.array(z.object({ id: idSchema, text: detail.min(1), quote: detail.optional(), commentId: text.optional(), required: z.boolean().default(true) }).strict()).max(200).default([]),
}).strict();
export const regressionSetSchema = z.object({ name: text, cases: z.array(planCaseSchema).min(1).max(1000) }).strict();
export const testPlanDefinitionSchema = z.object({
  name: text,
  kind: z.enum(['sprint', 'release', 'regression']),
  scope: z.enum(['catalog', 'plan']).optional(),
  branch: z.string().trim().min(1).max(200).optional(),
  configurations: z.array(configurationSchema).min(1).max(20),
  sources: z.array(sourceSchema).max(300).default([]),
  cases: z.array(planCaseSchema).max(2000).default([]),
  regressionSets: z.array(z.object({ id: idSchema, revision: version }).strict()).max(100).default([]),
}).strict();
const candidate = z.object({ configurationId: idSchema, build: text });
export const cycleInputSchema = z.object({
  name: text,
  revision: version,
  scope: z.enum(['catalog', 'plan']).optional(),
  candidates: z.array(z.union([
    candidate.extend({ catalogId: idSchema }).strict(),
    candidate.extend({ commit: catalogCommitSchema }).strict(),
  ])).min(1).max(20),
  carryFrom: idSchema.optional(),
  execute: z.boolean().default(false),
}).strict();
export const planExecutionSchema = z.object({ checkIds: z.array(idSchema).min(1).max(205_000).optional() }).strict();
export const manualResultSchema = z.object({
  checkId: idSchema,
  build: text,
  status: z.enum(['passed', 'failed', 'blocked', 'skipped', 'interrupted']),
  note: detail.trim().min(1),
  evidence: z.array(httpsLink).max(20).default([]),
}).strict();
export const publishPlanReportSchema = z.object({ note: detail.optional() }).strict();
export const reviewDecisionSchema = z.object({ decision: z.enum(['accepted', 'deferred', 'rejected']), note: detail.min(1) }).strict();

export type PlanCase = z.infer<typeof planCaseSchema>;
export type TestPlanDefinition = z.infer<typeof testPlanDefinitionSchema>;
export type RegressionSetDefinition = z.infer<typeof regressionSetSchema>;
export type PlanConfiguration = z.infer<typeof configurationSchema>;
export type PlanSource = z.infer<typeof sourceSchema>;
