import { stripVTControlCharacters } from 'node:util';

// Offsets count UTF-16 code units, as used by NSString. Colors are 24-bit RGB.
type Attributes = { foreground?: number; background?: number; bold?: true; underline?: true };
export type LogStyle = Attributes & { start: number; length: number };
const palette = [0x000000, 0xcd0000, 0x00cd00, 0xcdcd00, 0x0000ee, 0xcd00cd, 0x00cdcd, 0xe5e5e5,
  0x7f7f7f, 0xff0000, 0x00ff00, 0xffff00, 0x5c5cff, 0xff00ff, 0x00ffff, 0xffffff];
const cube = [0, 95, 135, 175, 215, 255];
function indexed(n: number) {
  if (n < 16) return palette[n];
  if (n >= 232) return (8 + 10 * (n - 232)) * 0x010101;
  n -= 16;
  return (cube[Math.floor(n / 36)] << 16) | (cube[Math.floor(n / 6) % 6] << 8) | cube[n % 6];
}

function apply(style: Attributes, parameters: string) {
  const codes = parameters.replace(/:2::/g, ':2:').split(/[;:]/).map(Number);
  for (let i = 0; i < codes.length; i++) {
    const code = codes[i];
    if (code === 0) style = {};
    else if (code === 1) style.bold = true;
    else if (code === 22) delete style.bold;
    else if (code === 4) style.underline = true;
    else if (code === 24) delete style.underline;
    else if (code === 39) delete style.foreground;
    else if (code === 49) delete style.background;
    else if (code >= 30 && code <= 37) style.foreground = palette[code - 30];
    else if (code >= 40 && code <= 47) style.background = palette[code - 40];
    else if (code >= 90 && code <= 97) style.foreground = palette[code - 90 + 8];
    else if (code >= 100 && code <= 107) style.background = palette[code - 100 + 8];
    else if (code === 38 || code === 48) {
      const mode = codes[++i];
      if (mode !== 2 && mode !== 5) break;
      const size = mode === 2 ? 3 : 1;
      const values = codes.slice(i + 1, i + size + 1);
      i += size;
      if (values.length !== size || values.some(value => value > 255)) continue;
      style[code === 38 ? 'foreground' : 'background'] = mode === 5 ? indexed(values[0]) :
        (values[0] << 16) | (values[1] << 8) | values[2];
    }
  }
  return style;
}

/** Parse only SGR. Never relay terminal commands, links or escape sequences to clients. */
export class LogColors {
  private readonly states = new Map<string, Attributes>();

  line(source: string, raw: string): { text: string; styles: LogStyle[] } {
    const styles: LogStyle[] = [];
    const clean = (value: string) => stripVTControlCharacters(value).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');
    if (!this.states.has(source) && !/[\x1b\x9b]/.test(raw)) return { text: clean(raw), styles };
    let style = this.states.get(source) ?? {};
    let text = '', cursor = 0;
    const append = (end: number) => {
      const part = clean(raw.slice(cursor, end));
      if (part && styles.length < 256 && Object.keys(style).length) {
        styles.push({ start: text.length, length: part.length, ...style });
      }
      text += part;
    };
    for (const match of raw.matchAll(/(?:\x1b\[|\x9b)([0-9;:]{0,96})m/g)) {
      append(match.index!);
      style = apply(style, match[1]);
      cursor = match.index! + match[0].length;
    }
    append(raw.length);
    if (Object.keys(style).length) this.states.set(source, style);
    else this.states.delete(source);
    return { text, styles };
  }
}
