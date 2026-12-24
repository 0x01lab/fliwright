// Inlined in standalone HTML and emitted as a stylesheet for Cloud at build time.
export const reportSheetStyles = String.raw`
.report-sheet {
  --gutter: clamp(20px, 4.25vw, 84px);
  display: grid;
  min-width: 0;
  grid-template-columns: minmax(0, 1fr);
  gap: 24px;
  padding: 0 var(--gutter) 28px;
  background: var(--card);
  color: var(--foreground);
  font-size: 13px;
  line-height: 1.55;
  overflow-wrap: anywhere;
  font-variant-numeric: tabular-nums;
}
.report-cover {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 18px 40px;
  padding-block: clamp(28px, 3.2vw, 58px);
  border-bottom: 1px solid var(--border);
}
.report-heading h1 { font-weight: 600; font-size: clamp(25px, 2.25vw, 38px); line-height: 1.25; letter-spacing: -.035em; margin: 12px 0 16px; }
.report-heading > div:first-child > span:first-child { font-size: 14px; font-weight: 500; letter-spacing: .04em; }
.report-meta, .report-facts, .report-case-line, .report-controls, .report-footer { display: flex; align-items: center; gap: 8px 18px; flex-wrap: wrap; }
.report-meta, .report-stats, .report-context, .report-facts, .report-footer { color: var(--muted-foreground); font-size: 13px; }
.report-meta > *, .report-facts span, .report-steps button, .report-source { display: inline-flex; align-items: center; gap: 6px; }
.report-meta svg, .report-facts svg, .report-source svg, .report-steps button svg, .report-case-line > button[aria-expanded] > svg { width: 15px; height: 15px; flex: none; }
.report-notes { grid-column: 1 / -1; display: grid; gap: 8px; }
.report-notes:has(ul:empty:only-child) { display: none; }
.report-stats { display: flex; align-items: center; gap: clamp(18px, 2.5vw, 48px); }
.report-chart { position: relative; display: flex; flex-direction: column; justify-content: center; align-items: center; width: 116px; aspect-ratio: 1; gap: 2px; flex: none; }
.report-chart svg { position: absolute; inset: 0; width: 100%; transform: rotate(-90deg); fill: none; stroke-width: 7px; }
.report-chart strong { font-size: 23px; line-height: 1.2; font-weight: 650; letter-spacing: -.045em; color: var(--foreground); }
.report-chart span { font-size: 12px; }
.report-counts { display: grid; grid-template-columns: repeat(4, minmax(52px, auto)); gap: 18px clamp(12px, 1.9vw, 40px); }
.report-counts > div { display: flex; flex-direction: column-reverse; gap: 6px; }
.report-counts dt { display: flex; align-items: center; gap: 6px; }
.report-counts dd { font-size: 27px; font-weight: 600; letter-spacing: -.04em; line-height: 1; color: var(--foreground); }
.report-counts [data-result] dt::before { content: ''; width: 8px; height: 8px; border-radius: 50%; background: var(--result); }
.report-footer { font-size: 12px; padding: 4px 4.25vw 24px; }
.report-sheet [data-result] { --result: var(--idle); --ink: var(--idle-ink); --fill: var(--idle-bg); }
.report-sheet [data-result='passed'] { --result: var(--pass); --ink: var(--pass-ink); --fill: var(--pass-bg); }
.report-sheet [data-result='failed'] { --result: var(--fail); --ink: var(--fail-ink); --fill: var(--fail-bg); }
.report-sheet :is([data-result='skipped'], [data-result='blocked'], [data-result='interrupted']) { --result: var(--warn); --ink: var(--warn-ink); --fill: var(--warn-bg); }
.report-controls { padding: 0 0 18px; }
.report-controls > div[role='group'] { background: var(--muted); border-radius: 7px; padding: 3px; }
.report-controls > div[role='group'] button { padding-inline: 12px; }
.report-controls h2 { font-size: 18px; font-weight: 600; }
.report-controls [aria-pressed='true'] { background: var(--card); color: var(--foreground); box-shadow: 0 1px 3px color-mix(in srgb, var(--foreground) 15%, transparent); }
.report-case { border-top: 1px solid var(--border); }
.report-case:last-child { border-bottom: 1px solid var(--border); }
.report-case-line { padding: 0 4px; gap: 4px 16px; }
.report-case-line > button[aria-expanded] {
  display: flex;
  align-items: center;
  text-align: left;
  flex: 1 1 min(100%, 420px);
  min-width: 0;
  min-height: 62px;
  gap: 12px;
  padding-block: 10px;
  cursor: pointer;
}
.report-case-line:has(button:hover) { background: var(--muted); }
.report-case-line > button[aria-expanded] > svg { color: var(--muted-foreground); }
.report-case-title { font-weight: 600; font-size: 15px; }
.report-badge { display: inline-flex; align-items: center; justify-content: center; gap: 5px; padding: 3px 8px; border-radius: 5px; white-space: nowrap; color: var(--ink); background: var(--fill); font-size: 12px; font-weight: 600; }
.report-context { background: var(--muted); border-radius: 4px; padding: 2px 6px; }
.report-facts { margin-inline-start: auto; justify-content: end; }
.report-facts > span:last-child { min-width: 56px; justify-content: end; }
.report-case-line > div { font-size: 12px; }
.report-no-replay { width: 58px; text-align: center; color: var(--muted-foreground); font-size: 12px; }
.report-case-line > div a { color: var(--primary); text-underline-offset: 3px; }
.report-detail { display: grid; gap: 14px; padding: 4px 0 24px 30px; }
.report-detail > * { min-width: 0; }
.report-evidence { display: grid; grid-template-columns: minmax(0, 1fr); align-items: start; gap: 16px; }
.report-log { display: grid; min-width: 0; gap: 12px; }
.report-source { color: var(--muted-foreground); font-size: 12px; }
.report-failure { padding: 12px 16px; background: var(--fail-bg); color: var(--fail-ink); border-radius: 6px; white-space: pre-wrap; }
.report-failure pre { margin-top: 4px; white-space: pre-wrap; font-size: 12px; }
.report-steps { overflow-x: auto; }
.report-steps table { width: 100%; background: var(--card); font-size: 12px; }
.report-steps th, .report-steps td { text-align: left; padding: 10px; border-bottom: 1px solid var(--border); }
.report-steps th { background: var(--secondary); color: var(--muted-foreground); font-weight: 500; }
.report-steps :is(td, th):not(:nth-child(2)) { white-space: nowrap; width: 1%; }
.report-steps td:nth-child(2) { min-width: 132px; }
.report-step summary, .report-other summary { cursor: pointer; }
.report-other { margin-top: 12px; }
.report-other > summary { color: var(--muted-foreground); padding: 6px 0; }
.report-operation { display: grid; grid-template-columns: minmax(0, 1fr) auto auto auto; align-items: center; gap: 8px; margin-top: 8px; color: var(--muted-foreground); }
.report-operation > span { white-space: nowrap; }
.report-operation > div { overflow-wrap: anywhere; }
.report-step > summary { font-weight: 500; }
.report-step summary::marker { color: var(--muted-foreground); font-size: 10px; }
.report-step summary:hover { color: var(--primary); }
.report-step code { display: block; padding: 4px 0 0 12px; white-space: pre-wrap; color: var(--muted-foreground); overflow-wrap: anywhere; }
.report-steps button { color: var(--primary); cursor: pointer; }
.report-steps .report-badge { background: transparent; padding: 0; }
.report-images { display: flex; gap: 14px; overflow-x: auto; padding: 18px 16px 12px; border-radius: 10px; background: var(--muted); }
.report-images button { width: clamp(99px, 7.8vw, 142px); flex: none; cursor: zoom-in; }
.report-images img { width: 100%; aspect-ratio: 1 / 2; object-fit: contain; border-radius: 9px; box-shadow: 0 2px 7px color-mix(in srgb, var(--foreground) 9%, transparent); }
.report-images span { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-top: 6px; font-size: 12px; color: var(--muted-foreground); }
@media (min-width: 1000px) {
  .report-evidence:has(.report-images) { grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr); gap: 28px; }
}
@media (max-width: 960px) {
  .report-cover { grid-template-columns: minmax(0, 1fr); gap: 24px; }
  .report-detail { padding: 4px 0 20px; }
  .report-stats { justify-content: start; }
}
@media (max-width: 640px) {
  .report-sheet { --gutter: 16px; gap: 18px; }
  .report-chart { width: 88px; }
  .report-chart strong { font-size: 18px; }
  .report-stats { gap: 12px; }
  .report-counts { grid-template-columns: repeat(auto-fit, minmax(48px, 1fr)); gap: 12px 6px; flex: 1; font-size: 12px; }
  .report-counts dd { font-size: 21px; }
  .report-meta { font-size: 12px; gap: 8px 14px; }
  .report-controls { gap: 12px 6px; }
  .report-controls > div[role='group'] { order: 1; width: 100%; }
  .report-controls > div[role='group'] button { flex: auto; padding-inline: 6px; }
  .report-case-line { padding: 10px 0; gap: 8px; align-items: end; }
  .report-case-line > button[aria-expanded] { flex-wrap: wrap; gap: 8px; padding: 0; min-height: 36px; }
  .report-case-title { flex: 1 1 55%; }
  .report-case-line > :is([data-slot=button], .report-no-replay) { margin-left: auto; }
  .report-steps :is(th, td) { padding: 7px 5px; }
  .report-steps td:nth-child(2) { min-width: 94px; }
  .report-operation { grid-template-columns: auto auto auto; justify-content: start; gap: 4px; }
  .report-operation > div { grid-column: 1 / -1; }
}
@media (pointer: coarse) {
  .report-sheet :is(button, a) { min-height: 36px; }
}
@media print {
  .report-step summary { list-style: none; }
  .report-controls, .report-case-line > button[aria-expanded] > svg { display: none !important; }
  .report-sheet, .report-detail, .report-evidence, .report-steps { display: block; height: auto; overflow: visible; }
  .report-sheet { padding: 0 16px; print-color-adjust: exact; }
  .report-cover, .report-results, .report-sheet > section { margin-bottom: 12px; }
  .report-images { flex-wrap: wrap; overflow: visible; }
  .report-case-line, .report-failure { break-after: avoid; }
  .report-steps tr, .report-images button, .report-cover { break-inside: avoid; }
  .report-detail > *, .report-evidence > * { margin-bottom: 8px; }
}
`;
