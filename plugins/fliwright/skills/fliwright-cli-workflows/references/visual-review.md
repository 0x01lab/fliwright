# Screenshot-based UI review during development

Review the visible result of the feature in the running app, even when there
is no design file. A passing test or a saved image alone cannot verify appearance.

## Capture and compare

1. Identify the key states affected by the change, such as the result after
   submitting a form or the error shown for invalid input. For each state with
   a Figma reference, use the available Figma tools to screenshot or export the
   exact frame or variant, or use a supplied export. Keep the frame link or ID.
2. Exercise the feature on the latest build. Use a named scenario where useful.
   Match the design's viewport, content, theme, locale and text scale when
   applicable. Wait for layout to settle and keep the keyboard visible only
   when it belongs in the state under review.
3. For Flutter, capture the current viewport with the project's installed CLI.

   ```sh
   pnpm exec fliwright app screenshot --pixel-ratio 1 --json
   ```

   Add `--session "$SESSION_ID"` for an existing connection. See the
   [screenshot command](commands/command-app.screenshot.md) for connection and
   long-image options. Open the returned `data.path` with the agent's image tool.
   For other UI surfaces, use the corresponding browser or device screenshot tool.
4. Check that the image shows the expected result. Look for clipping, overlap,
   missing content, awkward wrapping and obscured controls. When a design image
   is available, open it alongside the app screenshot and compare alignment,
   spacing, hierarchy, typography, colors, icons, images and corner radii.
   Verify exact values with Figma properties and label estimates as such.
5. Fix unintended differences within scope. Rerun the focused tests, synchronize
   the app and restore the same states. Capture fresh screenshots and reopen
   them to verify the fixes.
6. Link the final app screenshots by state and include the corresponding design
   images or frame links when available. Summarize findings and remaining
   differences. Limit conclusions to the states and viewports inspected.

If a referenced frame is inaccessible or ambiguous, continue reviewing the app
against the requirements and mark only the design comparison as pending. If the
app cannot be captured or viewed, report the blocker and which states remain
unverified. A widget snapshot alone cannot establish visual fidelity.

## Optional automated evidence

Use `flow review-*` when durable mappings between several app states and Figma
frames, saved capture manifests or CI pixel checks are useful. A Flow and Figma
REST credentials are not prerequisites for the direct agent workflow above.

Pixel differences are sensitive to fonts, antialiasing, dynamic content and
image scale. A passing ratio does not certify typography, tokens or component
mapping. The built-in `layoutPx` metric measures image dimension differences,
not individual component positions. Keep visual findings explicit; pixel
comparison and external analysis supplement each other.
