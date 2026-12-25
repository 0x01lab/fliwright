import { LogColors, type LogStyle } from './log-colors.js';

export interface LaunchLogLine { seq: number; time: number; source: string; text: string; styles?: LogStyle[] }

// Redact the complete plain string so SGR cannot split a credential. Adjust spans
// after replacements without exposing the length or colors inside a masked value.
function redact(text: string, styles: LogStyle[], values: string[]) {
  function mask(pattern: RegExp | string, replacement: string) {
    let shift = 0;
    text = text.replaceAll(pattern, (match, offset: number) => {
      const delta = replacement.length - match.length;
      const start = offset + shift;
      for (const span of styles) {
        if (span.start >= start + match.length) span.start += delta;
        else if (span.start <= start && span.start + span.length >= start + match.length) span.length += delta;
        else if (span.start + span.length > start) span.length = 0;
      }
      shift += delta;
      return replacement;
    });
  }
  mask(/(?:https?|wss?):\/\/[^\s"'<>]+/gi, '[url]');
  mask(/--(?:dart-define(?:-from-file)?|dart-entrypoint-args|dart-flags|define)(?:=|\s).*/gi, '[launch arguments]');
  mask(/\b(?:authorization|cookie|set-cookie|password|passwd|[\w-]*token|[\w-]*secret|api[_-]?key)["']?\s*[:=]\s*.*/gi, '[redacted]');
  mask(/\bBearer\s+\S+/gi, '[redacted]');
  for (const value of values) mask(value, '[redacted]');
  return text;
}

function size(line: LaunchLogLine) {
  return Buffer.byteLength(line.text) + 96 + (line.styles?.length ?? 0) * 128;
}

/** Keep startup evidence when a noisy app starts printing. Tail eviction is visible as a sequence gap. */
export class LaunchLog {
  private readonly colors = new LogColors();
  private readonly lines: LaunchLogLine[] = [];
  private seq = 0;
  private bytes = 0;
  private pinned = 0;
  private pinnedBytes = 0;
  private values: string[] = [];
  constructor(private readonly budget = 1024 * 1024) {}

  protect(values: string[]) {
    this.values = [...new Set(values.filter(value => value.length >= 4))].sort((a,b) => b.length - a.length);
  }
  pinStartup() {
    this.pinned = this.lines.length;
    this.pinnedBytes = this.bytes;
  }
  append(source: string, message: unknown) {
    if (typeof message !== 'string') return;
    for (const raw of message.split(/\r\n?|\n/)) {
      const plain = this.colors.line(source, raw);
      let text = redact(plain.text, plain.styles, this.values);
      if (!text.trim()) continue;
      if (text.length > 8192) text = text.slice(0, 8192) + ' … [truncated]';
      const line: LaunchLogLine = { seq: ++this.seq, time: Date.now(), source, text };
      const styles = plain.styles.filter(span => span.length && span.start < 8192);
      if (styles.length) {
        for (const span of styles) span.length = Math.min(span.length, 8192 - span.start);
        line.styles = styles;
      }
      this.lines.push(line);
      this.bytes += size(line);
      while (this.bytes - this.pinnedBytes > this.budget && this.lines.length > this.pinned + 1) {
        const removed = this.lines.splice(this.pinned, 1)[0];
        this.bytes -= size(removed);
      }
    }
  }
  read(after = 0) {
    let start = 0, end = this.lines.length;
    while (start < end) {
      const mid = (start + end) >>> 1;
      if (this.lines[mid].seq <= after) start = mid + 1;
      else end = mid;
    }
    const items: LaunchLogLine[] = [];
    let bytes = 0;
    for (let i = start; i < this.lines.length && items.length < 256 && bytes < 192 * 1024; i++) {
      const line = this.lines[i];
      items.push(line);
      bytes += size(line);
    }
    return { items, more: start + items.length < this.lines.length };
  }
}
