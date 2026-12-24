import { test, expect } from '@fliwright/vitest';

test('counter increments when the increment button is tapped', async ({ page, flow }) => {
  await flow.step('Tap Increment and check that the count changes from 0 to 1', async () => {
    await expect(page.getByText('Count: 0')).toBeVisible();
    await page.getByText('Increment').click();
    await expect(page.getByText('Count: 1')).toBeVisible({ timeout: 3_000 });
  });
});
