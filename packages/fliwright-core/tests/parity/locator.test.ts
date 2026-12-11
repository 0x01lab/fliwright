import { expect, it } from 'vitest';
import { Locator } from '../../src/index.js';

it('preserves an empty value and surfaces a missing widget independently of bridge failure or ambiguity', async () => {
  const value = { type: 'EditableText', text: '' };
  const locator = (response: unknown) => new Locator({ key: 'price' }, async () => response);
  await expect(locator({ success: true, count: 1, matches: [value] }).readUnique()).resolves.toEqual(value);
  await expect(locator({ success: true, count: 0, matches: [] }).readUnique()).resolves.toBeUndefined();
  await expect(locator({ error: 'No widget tree', matches: [] }).readUnique()).rejects.toThrow('No widget tree');
  await expect(locator({ success: true, count: 2, matches: [value, value] }).readUnique()).rejects.toThrow('matched 2');
});
