import { createFliwrightTest, defineConfig, expect } from '@fliwright/vitest';

const test = createFliwrightTest(defineConfig({
  vmServiceUrl: process.env.FLIWRIGHT_VM_URL ?? '',
  timeout: 10_000,
  screenshot: 'file',
  log: {
    level: 'info',
    outputs: ['jsonl-file'],
  },
}));

test('user can sign in', async ({ page, flow }) => {
  await flow.step('Sign in and check that the welcome message appears', async () => {
    await page.getByKey('emailField').fill('alice@example.com');
    await page.getByKey('passwordField').fill('correct-horse-battery-staple');
    await page.dismissKeyboard();
    await page.getBySemantics({ label: 'Sign in', role: 'button' }).click();
    await expect(page.getByText('Welcome, Alice')).toBeVisible();
  });
});
