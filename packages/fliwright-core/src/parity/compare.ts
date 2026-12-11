import type { InputEvidence, ParityField, ParityFieldResult, ParityObservation, ParityRule, ParityStatus, ParityValue, TargetRole } from './contracts.js';

export const parityRoles = ['reference', 'candidate'] as const;
const statusOrder = ['ERROR', 'CANCELLED', 'MISMATCH', 'INCONCLUSIVE', 'PASS'] as const;

export function aggregateParityStatus(statuses: readonly ParityStatus[]): ParityStatus {
  return statusOrder.find(status => statuses.includes(status)) ?? 'PASS';
}

function decimal(value: ParityValue): { significand: bigint; scale: number } {
  const text = String(value).trim();
  if (!/^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(text) || text.replace(/\D/g, '').length > 64) {
    throw new Error('Expected a decimal with at most 64 digits and valid en-US grouping');
  }
  const [integer, fraction = ''] = text.replaceAll(',', '').split('.');
  const digits = fraction.replace(/0+$/, '');
  return { significand: BigInt(integer + digits), scale: digits.length };
}

function normalizedDecimal(value: ParityValue): string {
  const { significand, scale } = decimal(value);
  if (!scale) return String(significand);
  const digits = String(significand < 0n ? -significand : significand).padStart(scale + 1, '0');
  return `${significand < 0n ? '-' : ''}${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
}

export function validateParityRule(rule: ParityRule): void {
  switch (rule.kind) {
    case 'exact': return;
    case 'decimal':
      if (decimal(rule.tolerance ?? '0').significand < 0n) throw new Error('Decimal tolerance cannot be negative');
      return;
    case 'enumMap':
      for (const role of parityRoles) {
        const values = Object.values(rule.values[role] ?? {});
        if (!values.length || values.some(value => typeof value !== 'string')) throw new Error(`Invalid enum mapping for ${role}`);
      }
      return;
    default: throw new Error('Unknown parity comparison rule');
  }
}

function equal(rule: ParityRule, left: ParityValue, right: ParityValue): boolean {
  if (rule.kind !== 'decimal') return left === right;
  const [a, b, tolerance] = [left, right, rule.tolerance ?? '0'].map(decimal);
  const scale = Math.max(a.scale, b.scale, tolerance.scale);
  const scaled = (number: typeof a) => number.significand * 10n ** BigInt(scale - number.scale);
  const difference = scaled(a) - scaled(b);
  return (difference < 0n ? -difference : difference) <= scaled(tolerance);
}

export function compareParityField(
  field: ParityField,
  observations: Partial<Record<TargetRole, ParityObservation>>,
  inputs: Partial<Record<TargetRole, InputEvidence>>,
  failures: Partial<Record<TargetRole, string>>,
): ParityFieldResult {
  const normalized: ParityFieldResult['normalized'] = {};
  const assertions: ParityFieldResult['assertions'] = {};
  const errors = { ...failures };
  for (const role of parityRoles) {
    const observation = observations[role];
    if (!observation) continue;
    try {
      const { raw } = observation;
      const { rule } = field;
      if (rule.kind === 'decimal') normalized[role] = normalizedDecimal(raw);
      else if (rule.kind === 'exact') normalized[role] = raw;
      else if (Object.hasOwn(rule.values[role], String(raw))) normalized[role] = rule.values[role][String(raw)];

      if (field.expected === undefined) continue;
      const input = inputs[role]?.values;
      const value = normalized[role];
      const required = field.expectedInputs ?? {};
      const ready = input && inputs[role]?.stable !== false
        && field.dependsOn.every(key => Object.hasOwn(input, key))
        && Object.entries(required).every(([key, expected]) => Object.hasOwn(input, key) && input[key] === expected);
      assertions[role] = value === undefined || !ready ? 'INCONCLUSIVE'
        : equal(rule, value, field.expected) ? 'PASS' : 'MISMATCH';
    } catch (error) {
      errors[role] = error instanceof Error ? error.message : String(error);
    }
  }

  const result: ParityFieldResult = {
    fieldId: field.id, dependsOn: field.dependsOn, expected: field.expected,
    status: 'INCONCLUSIVE', comparison: 'INCONCLUSIVE', observations, normalized, assertions,
  };
  const [reference, candidate] = [inputs.reference?.values, inputs.candidate?.values];
  if (Object.keys(errors).length) {
    result.errors = errors;
    result.comparison = 'ERROR';
    result.code = 'OBSERVATION_ERROR';
  } else if (!observations.reference || !observations.candidate) result.code = 'MISSING_OBSERVATION';
  else if (inputs.reference?.stable === false || inputs.candidate?.stable === false) result.code = 'INPUT_UNSTABLE';
  else if (!reference || !candidate || field.dependsOn.some(key => !Object.hasOwn(reference, key) || !Object.hasOwn(candidate, key))) {
    result.code = 'INPUT_UNAVAILABLE';
  } else if (field.dependsOn.some(key => reference[key] !== candidate[key])) result.code = 'INPUT_MISMATCH';
  else if (normalized.reference === undefined || normalized.candidate === undefined) result.code = 'UNKNOWN_ENUM';
  else result.comparison = equal(field.rule, normalized.reference, normalized.candidate) ? 'PASS' : 'MISMATCH';

  result.status = aggregateParityStatus([result.comparison, ...Object.values(assertions)]);
  return result;
}
