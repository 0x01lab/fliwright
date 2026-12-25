import { z } from 'zod';
import { validateDecision } from './advisor.mjs';

// Only expose locations for branches actually associated with this frame.
export function sourceControls(controls, navigation, entries) {
  return controls.map(control => {
    const sources = [];
    for (const match of navigation.entries) {
      if (!control.actionId || !control.candidateId || match.actionId !== control.actionId || match.candidateId !== control.candidateId) continue;
      const entry = entries.get(match.entryId);
      if (!entry || entry.candidateId !== control.candidateId) continue;
      const { id, key, path, line, symbol, callback, conditions, destination } = entry;
      sources.push({ id, key, path, line, symbol, callback, conditions, destination });
    }
    return { ...control, sources };
  });
}

const text = z.string().trim().min(1);
const reply = z.object({
  evidenceId: text, page: text,
  features: z.array(z.object({ number: z.number().int().positive(), name: text, note: text.max(800).optional() }).strict()).max(128),
  priority: z.array(z.object({ number: z.number().int().positive(), actionId: text }).strict()).max(64),
  unmapped: z.array(text),
}).strict();

export function sourceDecision(input, frame) {
  const { evidenceId, page, features, priority, unmapped } = reply.parse(input);
  if (!frame.evidenceId || evidenceId !== frame.evidenceId) throw new Error('Stale frame.');
  const numbers = priority.map(({ number, actionId }) => {
    const control = frame.controls[number - 1];
    if (control?.number !== number || control.actionId !== actionId || !control.entryId || !control.candidateId ||
        control.sources.length !== 1 || control.sources[0].id !== control.entryId) throw new Error('Unbound action.');
    return number;
  });
  const decision = validateDecision({ page, features: features.map(({ number, name }) => ({ number, name })),
    priority: numbers, unmapped }, frame.controls);
  const declined = frame.controls.filter(control => control.eligible && !numbers.includes(control.number))
    .map(({ number, actionId }) => ({ number, actionId, reason: features.find(item => item.number === number)?.note }));
  if (declined.some(item => !item.reason)) throw new Error('Explain skipped actions in feature notes.');
  return { ...decision, features, ...(declined.length && { declined }) };
}
