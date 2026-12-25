# Virtual users for deterministic tests

A project gives each reusable identity a stable ID in the `users` registry in
`fliwright.config.ts`. Each user has one starting identity. Named scenarios own
its setup data and readiness checks. The optional description is for people.
Test scripts own actions and expected outcomes.

```ts
import { defineConfig } from '@fliwright/cli';

export default defineConfig({
  scenarios: {
    guest: { name: 'guest', layers: [{ kind: 'auth', state: 'guest' }] },
    registered: { name: 'registered', layers: [
      { kind: 'auth', state: 'authenticated', preset: 'registered-without-kyc' },
    ] },
    home: { name: 'home', layers: [{ kind: 'navigation', route: '/' }] },
    offline: { name: 'offline', layers: [
      { kind: 'app', capability: 'network', method: 'simulateOffline' },
    ] },
  },
  users: {
    alice: { name: 'Alice', avatar: '👩🏻‍🚀', description: 'First visit', scenarios: ['guest', 'home'] },
    bob: { name: 'Bob', avatar: '👨🏽‍💻', description: 'Registered, KYC pending', scenarios: ['registered', 'home'] },
  },
});
```

The example assumes application-owned auth presets, a network simulation
capability and matching UI labels. Include the normal network reset in the
project baseline when a simulated outage can outlive a test.

```ts
import { expect, test } from '@fliwright/vitest';

test.as('alice')('guest sees registration', async ({ page }) => {
  await expect(page.getByText('Register')).toBeVisible();
});

test.as('bob').scenario('offline')('offline message', async ({ page }) => {
  await expect(page.getByText('Offline')).toBeVisible();
});
```

## Execution contract

- Every attempt, including a retry, applies the composed scenario once. Only
  declared layers are prepared. A project must declare any storage resets,
  mock routes, auth seeding and navigation needed for isolation.
- The optional condition follows the user's ordered baseline. The default
  scenario (including CLI `--scenario`) supplies that condition when present.
  An explicit condition must then agree with it. A condition already listed
  directly in the baseline is applied once.
- Ordinary scenario inheritance, startup isolation, resource conflicts and
  readiness checks apply. A second auth layer fails during collection.
  A condition may select an earlier mock source using `sources: []` and a
  source-qualified rule. Replacing a selection requires `replace: true`.
- Managed launchers reconstruct the composed scenario from the project
  registry before comparing the fingerprint. The existing managed limit of
  256 characters applies to the encoded scenario name.
- Attempt results and recorded scenario steps carry `virtualUser` with the
  registry ID and display name. Mock bodies and user descriptions stay out
  of that field. Regular `test` and `test.scenario` need no user registry.

## Studio

Open **Resources → Virtual Users** (⌘0) or choose **Virtual Users** in Tests.
Studio collects `test.as()` bindings in trusted projects and groups cases by
registry ID. Unassigned cases appear separately. Choose a case title to read
its source, press its play button for one run, or choose **Run All** to run all
enabled cases for the user across files. Search only filters the displayed list.
The summary uses the most recent result per case in the current window.
Select a result to inspect the run in History.

Set `avatar` to a single emoji in project configuration for a shared default.
Studio uses the first initial when the field is omitted. Click the portrait to
choose a workspace override or restore the default. Overrides are keyed by user
ID in `.fliwright/local/workspace.json`. Display changes leave case identity
and scenario preparation unchanged. Rebinding a test to a different user
invalidates previous case selections.
