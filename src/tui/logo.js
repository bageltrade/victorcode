// Exact OpenCode block-shadow logo engine adapted from packages/tui/src/component/logo.tsx
// Glyph encoding:
//   '_' -> fg=color, bg=shadow, char=' '
//   '^' -> fg=color, bg=shadow, char='▀'
//   '~' -> fg=shadow, char='▀'
//   ',' -> fg=shadow, char='▄'
//   shadow = tint(theme.background, fg, 0.25)

import { tint } from "./ansi.js";

// Matches OpenCode's exact 4-row block-shadow geometry & proportions:
// Left (muted): "victor"  |  Right (bold): "code"
export const LOGO = {
  left: [
    "                              ",
    "█  █ ▀█▀ █▀▀▀ ▀▀█▀▀ █▀▀█ █▀▀█ ",
    "█__█  █  █___   █   █__█ █^^^ ",
    " ▀▀  ▀▀▀ ▀▀▀▀   ▀   ▀▀▀▀ ▀  ▀ ",
  ],
  right: [
    "             ▄     ",
    "█▀▀▀ █▀▀█ █▀▀█ █▀▀█",
    "█___ █__█ █__█ █^^^",
    "▀▀▀▀ ▀▀▀▀ ▀▀▀▀ ▀▀▀▀",
  ],
};

// Compact mark for very narrow Termux portrait panes (< 22 cols)
export const MINI_LOGO = {
  lines: [
    "█  █ █▀▀▀",
    "█__█ █___",
    " ▀▀  ▀▀▀▀",
  ],
};

// Exact OpenCode spinner frames (packages/tui/src/component/spinner-frames.ts)
export const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

// Exact OpenCode inline tool icons (packages/tui/src/routes/session/index.tsx)
export function toolIcon(name, ok = true, running = false) {
  if (running) return SPINNER_FRAMES[0];
  if (ok === false) return "✗";
  switch (name) {
    case "read":
    case "skill":
    case "question":
    case "cd":
      return "→";
    case "write":
    case "edit":
    case "patch":
      return "←";
    case "glob":
    case "grep":
      return "✱";
    case "webfetch":
      return "%";
    case "websearch":
    case "session_search":
      return "◈";
    case "shell":
    case "subagent":
    case "file_diff":
      return "⚙";
    case "todo":
    case "todowrite":
      return "✓";
    default:
      return ok ? "✓" : "✗";
  }
}

// Exact OpenCode todo markers (packages/tui/src/util/todo.ts)
export function todoMarker(status) {
  if (status === "completed" || status === "done") return "[✓]";
  if (status === "in_progress") return "[•]";
  if (status === "cancelled") return "[-]";
  return "[ ]";
}

function renderGlyphLine(line, fgHex, bold, bgHex, painter) {
  const shadow = tint(bgHex, fgHex, 0.25);
  let out = "";
  for (const ch of line) {
    if (ch === "_") {
      out += painter.paint(" ", { fg: fgHex, bg: shadow, bold });
    } else if (ch === "^") {
      out += painter.paint("▀", { fg: fgHex, bg: shadow, bold });
    } else if (ch === "~") {
      out += painter.paint("▀", { fg: shadow, bg: bgHex });
    } else if (ch === ",") {
      out += painter.paint("▄", { fg: shadow, bg: bgHex });
    } else {
      out += painter.paint(ch, { fg: fgHex, bg: bgHex, bold });
    }
  }
  return out;
}

// Exact responsive breakpoints from packages/tui/src/component/logo.tsx
// Mobile-tuned: drops to compact 3-row MINI_LOGO when Termux soft keyboard shrinks rows (< 22)
export function renderLogoLines(cols, rows, themeColors, painter) {
  const bg = themeColors.background;
  if (rows < 15) return [];
  if (cols < 22 || (cols < 54 && rows < 22)) {
    return MINI_LOGO.lines.map((l) => renderGlyphLine(l, themeColors.text, true, bg, painter));
  }
  if (cols < 54) {
    return [
      ...LOGO.left.slice(1).map((l) => renderGlyphLine(l.trimEnd(), themeColors.textMuted, false, bg, painter)),
      ...LOGO.right.map((l) => renderGlyphLine(l, themeColors.text, true, bg, painter)),
    ];
  }
  return LOGO.left.map((leftLine, idx) => {
    const rightLine = LOGO.right[idx] || "";
    return (
      renderGlyphLine(leftLine, themeColors.textMuted, false, bg, painter) +
      painter.paint(" ", { bg }) +
      renderGlyphLine(rightLine, themeColors.text, true, bg, painter)
    );
  });
}
