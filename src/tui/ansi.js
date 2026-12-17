// Pure Node.js ANSI, color-mixing, Unicode width, wrapping, and key/mouse parser
// Zero dependencies, zero native addons — runs identically on 32-bit Android Termux (armv7l)

export const ESC = "\x1b";
export const RESET = "\x1b[0m";

export function detectColorMode() {
  if (process.env.NO_COLOR) return "none";
  if (process.env.FORCE_COLOR === "0") return "none";
  if (process.env.FORCE_COLOR === "3" || process.env.FORCE_COLOR === "true") return "truecolor";
  if (!process.stdout.isTTY) return "none";
  const ct = String(process.env.COLORTERM || "").toLowerCase();
  const term = String(process.env.TERM || "").toLowerCase();
  if (ct.includes("truecolor") || ct.includes("24bit") || Boolean(process.env.TERMUX_VERSION) || term.includes("kitty") || term.includes("wezterm") || term.includes("xterm-256color")) {
    return ct.includes("truecolor") || ct.includes("24bit") || Boolean(process.env.TERMUX_VERSION) ? "truecolor" : "256";
  }
  if (term.includes("256")) return "256";
  return "256";
}

export function hexToRgb(hex) {
  const clean = String(hex || "").replace("#", "").trim();
  if (clean.length === 3) {
    return [
      parseInt(clean[0] + clean[0], 16) || 0,
      parseInt(clean[1] + clean[1], 16) || 0,
      parseInt(clean[2] + clean[2], 16) || 0,
    ];
  }
  if (clean.length !== 6) return [128, 128, 128];
  return [
    parseInt(clean.slice(0, 2), 16) || 0,
    parseInt(clean.slice(2, 4), 16) || 0,
    parseInt(clean.slice(4, 6), 16) || 0,
  ];
}

export function rgbToHex(r, g, b) {
  const clamp = (n) => Math.max(0, Math.min(255, Math.round(n)));
  return "#" + [clamp(r), clamp(g), clamp(b)].map((n) => n.toString(16).padStart(2, "0")).join("");
}

// Exact equivalent of OpenCode packages/tui/src/theme/color.ts tint(base, overlay, alpha)
export function tint(baseHex, overlayHex, alpha = 0.25) {
  const [br, bg, bb] = hexToRgb(baseHex);
  const [or, og, ob] = hexToRgb(overlayHex);
  return rgbToHex(
    br + (or - br) * alpha,
    bg + (og - bg) * alpha,
    bb + (ob - bb) * alpha,
  );
}

// OpenCode theme.decrease(color, steps) — subtly darkens on dark themes / lightens toward neutral on contrast
export function decrease(hex, factor = 0.14, isDark = true) {
  return isDark ? tint(hex, "#ffffff", factor * 0.5) : tint(hex, "#000000", factor * 0.4);
}

export function increase(hex, factor = 0.14, isDark = true) {
  return isDark ? tint(hex, "#000000", factor * 0.6) : tint(hex, "#ffffff", factor * 0.5);
}

// Fill a single line to exact terminal width with background color, re-applying bg after any inner RESET
export function fillBg(content, width, bgHex, painter) {
  const str = String(content ?? "");
  if (!bgHex || painter?.mode === "none") {
    const w = visWidth(str);
    return w >= width ? truncAnsi(str, width) : str + " ".repeat(width - w);
  }
  const bg = painter.bgCode(bgHex);
  const w = visWidth(str);
  const fitted = w > width ? truncAnsi(str, width) : str;
  const pad = w < width ? " ".repeat(width - w) : "";
  // Re-emit background after every SGR reset so inner painted spans never punch black gaps
  const patched = fitted.replace(/\x1b\[0m/g, `\x1b[0m${bg}`);
  return `${bg}${patched}${pad}${RESET}`;
}

function rgbTo256(r, g, b) {
  if (r === g && g === b) {
    if (r < 8) return 16;
    if (r > 248) return 231;
    return Math.round(((r - 8) / 247) * 24) + 232;
  }
  return 16 + 36 * Math.round((r / 255) * 5) + 6 * Math.round((g / 255) * 5) + Math.round((b / 255) * 5);
}

export function makePainter(mode = detectColorMode()) {
  const fgCode = (hex) => {
    if (mode === "none" || !hex) return "";
    const [r, g, b] = hexToRgb(hex);
    return mode === "truecolor" ? `\x1b[38;2;${r};${g};${b}m` : `\x1b[38;5;${rgbTo256(r, g, b)}m`;
  };
  const bgCode = (hex) => {
    if (mode === "none" || !hex) return "";
    const [r, g, b] = hexToRgb(hex);
    return mode === "truecolor" ? `\x1b[48;2;${r};${g};${b}m` : `\x1b[48;5;${rgbTo256(r, g, b)}m`;
  };

  function paint(text, opts = {}) {
    const s = String(text ?? "");
    if (mode === "none") return s;
    let prefix = "";
    if (opts.bold) prefix += "\x1b[1m";
    if (opts.dim) prefix += "\x1b[2m";
    if (opts.italic) prefix += "\x1b[3m";
    if (opts.underline) prefix += "\x1b[4m";
    if (opts.strike) prefix += "\x1b[9m";
    if (opts.inverse) prefix += "\x1b[7m";
    if (opts.fg) prefix += fgCode(opts.fg);
    if (opts.bg) prefix += bgCode(opts.bg);
    return prefix ? `${prefix}${s}${RESET}` : s;
  }

  return { mode, fgCode, bgCode, paint };
}

const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;

export function stripAnsi(str) {
  return String(str ?? "").replace(ANSI_RE, "");
}

// Fast pure-JS terminal display width (handles ASCII, combining marks, box/braille/arrows, CJK & emoji)
function charWidth(cp) {
  if (cp === 0 || cp < 32 || (cp >= 0x7f && cp < 0xa0)) return 0;
  // Combining diacritical marks & variation selectors
  if ((cp >= 0x0300 && cp <= 0x036f) || (cp >= 0xfe00 && cp <= 0xfe0f) || (cp >= 0x200b && cp <= 0x200f)) return 0;
  // Wide CJK & common fullwidth emoji ranges
  if (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe6f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1f9ff) ||
    (cp >= 0x20000 && cp <= 0x3fffd)
  ) {
    return 2;
  }
  return 1;
}

export function stringWidth(str) {
  const plain = stripAnsi(str);
  let w = 0;
  for (const ch of plain) {
    w += charWidth(ch.codePointAt(0));
  }
  return w;
}

export function truncateWidth(str, maxW, ellipsis = "…") {
  const s = String(str ?? "");
  if (maxW <= 0) return "";
  if (stringWidth(s) <= maxW) return s;
  const eW = stringWidth(ellipsis);
  const limit = Math.max(0, maxW - eW);
  let out = "";
  let w = 0;
  let i = 0;
  let hasAnsi = false;
  while (i < s.length) {
    if (s[i] === "\x1b") {
      const m = s.slice(i).match(/^\x1b\[[0-9;?]*[ -/]*[@-~]/);
      if (m) {
        out += m[0];
        i += m[0].length;
        hasAnsi = true;
        continue;
      }
    }
    const cp = s.codePointAt(i);
    const ch = String.fromCodePoint(cp);
    const cw = charWidth(cp);
    if (w + cw > limit) break;
    out += ch;
    w += cw;
    i += ch.length;
  }
  return out + ellipsis + (hasAnsi ? RESET : "");
}

export function sliceAnsiCols(str, targetWidth) {
  const s = String(str ?? "");
  if (targetWidth <= 0) return "";
  let out = "";
  let w = 0;
  let i = 0;
  let hasAnsi = false;
  while (i < s.length) {
    if (s[i] === "\x1b") {
      const m = s.slice(i).match(/^\x1b\[[0-9;?]*[ -/]*[@-~]/);
      if (m) {
        out += m[0];
        i += m[0].length;
        hasAnsi = true;
        continue;
      }
    }
    const cp = s.codePointAt(i);
    const ch = String.fromCodePoint(cp);
    const cw = charWidth(cp);
    if (w + cw > targetWidth) break;
    out += ch;
    w += cw;
    i += ch.length;
  }
  return out + (hasAnsi ? RESET : "");
}

export function padWidth(str, targetWidth, align = "left", bg = null, painter = null) {
  const w = stringWidth(str);
  if (w > targetWidth) return sliceAnsiCols(str, targetWidth);
  const diff = Math.max(0, targetWidth - w);
  const space = (n) => {
    const sp = " ".repeat(n);
    return bg && painter ? painter.paint(sp, { bg }) : sp;
  };
  if (align === "right") return space(diff) + str;
  if (align === "center") {
    const l = Math.floor(diff / 2);
    return space(l) + str + space(diff - l);
  }
  return str + space(diff);
}

export function wrapPlain(text, width) {
  const w = Math.max(8, width);
  const out = [];
  for (const rawLine of String(text ?? "").split(/\r?\n/)) {
    if (rawLine.length === 0) {
      out.push("");
      continue;
    }
    let line = "";
    let lw = 0;
    const words = rawLine.split(/(\s+)/);
    for (const part of words) {
      const pw = stringWidth(part);
      if (lw + pw <= w) {
        line += part;
        lw += pw;
        continue;
      }
      if (line.trim().length > 0) {
        out.push(line.replace(/\s+$/, ""));
        line = "";
        lw = 0;
      }
      if (/^\s+$/.test(part)) continue;
      // Word longer than width — hard wrap by codepoint
      for (const ch of part) {
        const cw = charWidth(ch.codePointAt(0));
        if (lw + cw > w && lw > 0) {
          out.push(line);
          line = "";
          lw = 0;
        }
        line += ch;
        lw += cw;
      }
    }
    out.push(line.replace(/\s+$/, ""));
  }
  return out;
}

// Pure-JS fuzzy matcher replacing fuzzysort (zero dependencies)
export function fuzzyScore(needle, haystack) {
  const n = String(needle || "").toLowerCase().trim();
  const h = String(haystack || "").toLowerCase();
  if (!n) return 1;
  if (h === n) return 1000;
  if (h.startsWith(n)) return 500 - h.length * 0.1;
  const idx = h.indexOf(n);
  if (idx !== -1) return 250 - idx - h.length * 0.05;
  let score = 0;
  let hi = 0;
  let streak = 0;
  for (let ni = 0; ni < n.length; ni++) {
    const ch = n[ni];
    const found = h.indexOf(ch, hi);
    if (found === -1) return -1;
    if (found === hi) {
      streak++;
      score += 8 + streak * 4;
    } else {
      streak = 0;
      score += found === 0 || /[\s/_.:-]/.test(h[found - 1]) ? 6 : 2;
    }
    hi = found + 1;
  }
  return score - h.length * 0.02;
}

export function enterAltScreen() {
  return "\x1b[?1049h\x1b[?25l\x1b[?2004h\x1b[?1000h\x1b[?1006h\x1b[2J\x1b[H";
}

export function exitAltScreen() {
  return "\x1b[?1006l\x1b[?1000l\x1b[?2004l\x1b[?25h\x1b[?1049l\x1b[0m";
}

// Robust raw-stdin parser yielding structured key, paste, and mouse events
export function parseInputChunk(buf) {
  const events = [];
  const str = buf.toString("utf8");
  let i = 0;

  while (i < str.length) {
    // Bracketed paste
    if (str.startsWith("\x1b[200~", i)) {
      const end = str.indexOf("\x1b[201~", i + 6);
      if (end !== -1) {
        events.push({ type: "paste", text: str.slice(i + 6, end) });
        i = end + 6;
        continue;
      }
      events.push({ type: "paste", text: str.slice(i + 6) });
      break;
    }

    // SGR mouse wheel / click
    if (str.startsWith("\x1b[<", i)) {
      const m = str.slice(i).match(/^\x1b\[<(\d+);(\d+);(\d+)([Mm])/);
      if (m) {
        const code = parseInt(m[1], 10);
        const x = parseInt(m[2], 10);
        const y = parseInt(m[3], 10);
        const press = m[4] === "M";
        if (code === 64) events.push({ type: "mouse", action: "wheel_up", x, y });
        else if (code === 65) events.push({ type: "mouse", action: "wheel_down", x, y });
        else if (press && code === 0) events.push({ type: "mouse", action: "click", x, y });
        i += m[0].length;
        continue;
      }
    }

    // CSI escape sequences
    if (str[i] === "\x1b" && str[i + 1] === "[") {
      const rest = str.slice(i);
      const csi = rest.match(/^\x1b\[([0-9;]*)([A-Za-z~])/);
      if (csi) {
        const params = csi[1];
        const final = csi[2];
        const mod = params.includes(";") ? parseInt(params.split(";")[1], 10) : 1;
        const shift = mod === 2 || mod === 4 || mod === 6 || mod === 8;
        const alt = mod === 3 || mod === 4 || mod === 7 || mod === 8;
        const ctrl = mod === 5 || mod === 6 || mod === 7 || mod === 8;
        let name = "";
        if (final === "A") name = "up";
        else if (final === "B") name = "down";
        else if (final === "C") name = "right";
        else if (final === "D") name = "left";
        else if (final === "H") name = "home";
        else if (final === "F") name = "end";
        else if (final === "Z") { events.push({ type: "key", name: "tab", shift: true, ctrl: false, alt: false }); i += csi[0].length; continue; }
        else if (final === "~") {
          const code = params.split(";")[0];
          if (code === "1" || code === "7") name = "home";
          else if (code === "4" || code === "8") name = "end";
          else if (code === "3") name = "delete";
          else if (code === "5") name = "pageup";
          else if (code === "6") name = "pagedown";
        } else if (final === "Q") name = "f2";
        if (name) {
          events.push({ type: "key", name, shift, ctrl, alt });
          i += csi[0].length;
          continue;
        }
      }
      i += 2;
      continue;
    }

    // SS3 (F2, Home, End on some Termux/xterm setups)
    if (str[i] === "\x1b" && str[i + 1] === "O") {
      const ch = str[i + 2];
      const map = { Q: "f2", H: "home", F: "end", A: "up", B: "down", C: "right", D: "left" };
      if (map[ch]) {
        events.push({ type: "key", name: map[ch], shift: false, ctrl: false, alt: false });
        i += 3;
        continue;
      }
    }

    // Alt + char or bare Escape
    if (str[i] === "\x1b") {
      if (i + 1 < str.length && str[i + 1] !== "\x1b") {
        const ch = str[i + 1];
        events.push({ type: "key", name: ch.toLowerCase(), char: ch, shift: ch !== ch.toLowerCase(), ctrl: false, alt: true });
        i += 2;
        continue;
      }
      events.push({ type: "key", name: "escape", shift: false, ctrl: false, alt: false });
      i += 1;
      continue;
    }

    const code = str.charCodeAt(i);
    if (code === 13 || code === 10) {
      events.push({ type: "key", name: code === 10 ? "return" : "return", ctrl: false, alt: false, shift: false });
      i++;
    } else if (code === 9) {
      events.push({ type: "key", name: "tab", ctrl: false, alt: false, shift: false });
      i++;
    } else if (code === 127 || code === 8) {
      events.push({ type: "key", name: "backspace", ctrl: false, alt: false, shift: false });
      i++;
    } else if (code >= 1 && code <= 26) {
      events.push({ type: "key", name: String.fromCharCode(code + 96), ctrl: true, alt: false, shift: false });
      i++;
    } else if (code === 32) {
      events.push({ type: "key", name: "space", char: " ", ctrl: false, alt: false, shift: false });
      i++;
    } else {
      const cp = str.codePointAt(i);
      const ch = String.fromCodePoint(cp);
      events.push({ type: "key", name: ch, char: ch, ctrl: false, alt: false, shift: false });
      i += ch.length;
    }
  }

  return events;
}

// Formats a duration matching OpenCode's Locale.duration()
export function formatDuration(ms) {
  const n = Math.max(0, Math.round(Number(ms || 0)));
  if (n < 1000) return `${n}ms`;
  const s = n / 1000;
  if (s < 60) return `${s.toFixed(1)}s`;
  const m = Math.floor(s / 60);
  const rem = Math.round(s % 60);
  return `${m}m ${rem}s`;
}

// Composite a centered dialog overlay cleanly on top of a rendered frame
// Aliases & ANSI-preserving word-wrap for markdown/tool renderers
export const visWidth = stringWidth;
export const truncAnsi = truncateWidth;

export function wrapAnsi(text, width) {
  const maxW = Math.max(4, width);
  const src = String(text ?? "");
  if (!src) return [""];
  if (stringWidth(src) <= maxW) return [src];
  // Wrap plain segments while preserving active SGR color state across line breaks
  const out = [];
  let line = "";
  let lineW = 0;
  let activeSgr = "";
  const tokens = src.split(/(\x1b\[[0-9;]*m|\s+)/);
  for (const tok of tokens) {
    if (!tok) continue;
    if (tok.startsWith("\x1b[")) {
      line += tok;
      activeSgr = tok === RESET ? "" : activeSgr + tok;
      continue;
    }
    const tw = stringWidth(tok);
    if (lineW > 0 && lineW + tw > maxW) {
      if (tok.trim() === "") continue;
      out.push(line + (activeSgr ? RESET : ""));
      line = activeSgr + tok;
      lineW = tw;
    } else {
      line += tok;
      lineW += tw;
    }
  }
  if (line || !out.length) out.push(line + (activeSgr ? RESET : ""));
  return out;
}

export function overlayCenter(baseLines, modalLines, cols, rows, dimBg = null, painter = null) {
  const out = baseLines.slice(0, rows);
  while (out.length < rows) out.push(" ".repeat(cols));
  const mh = modalLines.length;
  const mw = modalLines.reduce((m, l) => Math.max(m, stringWidth(l)), 0);
  const top = Math.max(1, Math.floor((rows - mh) / 2));
  const left = Math.max(0, Math.floor((cols - mw) / 2));

  // Slightly dim background rows for focus (OpenTUI backdrop)
  if (painter && painter.mode !== "none") {
    for (let r = 0; r < rows; r++) {
      if (r >= top && r < top + mh) continue;
      const plain = stripAnsi(out[r]);
      out[r] = painter.paint(plain.padEnd(cols).slice(0, cols), { dim: true, bg: dimBg });
    }
  }

  for (let i = 0; i < mh; i++) {
    const r = top + i;
    if (r < 0 || r >= rows) continue;
    const basePlain = stripAnsi(out[r]).padEnd(cols);
    const leftPart = sliceAnsiCols(basePlain, left);
    const rightStart = left + stringWidth(modalLines[i]);
    const rightPart = rightStart < cols ? basePlain.slice(rightStart, cols) : "";
    const dimL = painter && painter.mode !== "none" ? painter.paint(leftPart, { dim: true, bg: dimBg }) : leftPart;
    const dimR = painter && painter.mode !== "none" ? painter.paint(rightPart, { dim: true, bg: dimBg }) : rightPart;
    out[r] = dimL + modalLines[i] + dimR;
  }
  return out;
}
