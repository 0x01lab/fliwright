import { z } from 'zod';
import { CloudError } from '@fliwright/cloud-protocol';
import { digest } from './CloudStore.js';
import { planCaseSchema, sourceSchema } from './test-plan-contracts.js';

const text = z.string().min(1);
const importSchema = z.object({ schemaVersion: z.literal(2), items: z.array(z.object({
  source: z.object({ id: text, title: text, url: z.string().url(), updatedAt: text, type: text,
    description: z.string(), comments: z.array(z.object({ id: text, body: z.string() })) }),
  acceptanceCriteria: z.array(z.object({ id: text, text, source: z.object({ kind: z.enum(['description', 'comment']), quote: text, commentId: text.optional() }) })),
  openQuestions: z.array(text),
  cases: z.array(z.object({ id: text, title: text, preconditions: z.array(text), expectedResult: text, acceptanceCriteria: z.array(text),
    steps: z.array(z.object({ action: text, expectedResult: text })),
    automation: z.object({ status: z.enum(['pending', 'partial', 'blocked', 'complete']) }),
    binding: z.object({ file: text, name: text }).optional(),
  })),
})).min(1).max(300) });

/** Project a versioned GitLab planning document into the Cloud plan editor. */
export function importGitLabPlan(input: unknown) {
  const document = importSchema.parse(input);
  const cases: z.infer<typeof planCaseSchema>[] = [];
  const sources = document.items.map(item => {
    const url = new URL(item.source.url);
    if (!/\/-\/(work_items|issues)\/[1-9]\d*\/?$/.test(url.pathname) || url.search || url.hash) throw new CloudError(400, 'Invalid GitLab Item URL');
    const id = digest(`${url.host}/${item.source.id}`);
    const original = new Map(item.source.comments.map(comment => [comment.id, comment.body]));
    const criteria = item.acceptanceCriteria.map(criterion => {
      const quote = criterion.source;
      const body = quote.kind === 'description' ? item.source.description : original.get(quote.commentId ?? '');
      if (!body?.includes(quote.quote)) throw new CloudError(400, 'GitLab criterion quote does not match its source');
      return { id: digest(criterion.id), text: criterion.text, quote: quote.quote, commentId: quote.commentId };
    });
    for (const entry of item.cases) {
      const complete = entry.automation.status === 'complete';
      if (complete !== Boolean(entry.binding) || entry.acceptanceCriteria.some(ref => !criteria.some(criterion => criterion.id === digest(ref)))) {
        throw new CloudError(400, 'Invalid GitLab case binding or acceptance reference');
      }
      const steps = [...entry.preconditions, ...entry.steps.map(step => `${step.action}\n${step.expectedResult}`)].join('\n');
      cases.push(planCaseSchema.parse({ caseKey: digest(`${id}/${entry.id}`), title: entry.title, steps, expected: entry.expectedResult,
        method: 'either', ...(entry.binding ? { binding: { file: entry.binding.file, title: entry.binding.name } } : {}),
        criteria: entry.acceptanceCriteria.map(ref => ({ sourceId: id, criterionId: digest(ref) })),
      }));
    }
    return sourceSchema.parse({ id, title: item.source.title, url: url.href, revision: item.source.updatedAt,
      kind: item.source.type.toLowerCase() === 'issue' ? 'defect' : 'requirement', criteria, openQuestions: item.openQuestions });
  });
  return { sources, cases };
}
