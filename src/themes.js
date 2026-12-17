import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const THEMES_PATH = path.resolve(__dirname, "../data/themes.json");

let cachedThemes = null;

export function loadThemes() {
  if (cachedThemes) return cachedThemes;
  const raw = JSON.parse(fs.readFileSync(THEMES_PATH, "utf8"));
  cachedThemes = raw;
  return raw;
}

export function listThemes() {
  return Object.keys(loadThemes()).sort((a, b) => {
    if (a === "victorcode") return -1;
    if (b === "victorcode") return 1;
    return a.localeCompare(b);
  });
}

export function getTheme(name = "victorcode", mode = "dark") {
  const themes = loadThemes();
  const resolvedName = themes[name] ? name : themes.victorcode ? "victorcode" : themes.opencode ? "opencode" : Object.keys(themes)[0];
  const entry = themes[resolvedName];
  const palette = mode === "light" ? entry.light || entry.dark : entry.dark || entry.light;
  const isDark = mode !== "light";
  return {
    name: resolvedName,
    mode: isDark ? "dark" : "light",
    colors: {
      ...palette,
      primary: palette.primary || "#22d3ee",
      secondary: palette.secondary || "#a78bfa",
      accent: palette.accent || "#f59e0b",
      error: palette.error || "#f87171",
      warning: palette.warning || "#fbbf24",
      success: palette.success || "#34d399",
      info: palette.info || "#38bdf8",
      text: palette.text || "#f1f5f9",
      textMuted: palette.textMuted || "#94a3b8",
      background: palette.background || (isDark ? "#0b1120" : "#f8fafc"),
      backgroundPanel: palette.backgroundPanel || (isDark ? "#111a2e" : "#f1f5f9"),
      backgroundElement: palette.backgroundElement || (isDark ? "#1a2540" : "#e2e8f0"),
      backgroundMenu: palette.backgroundMenu || palette.backgroundElement || (isDark ? "#1e2e4d" : "#e2e8f0"),
      border: palette.border || (isDark ? "#263452" : "#cbd5e1"),
      borderActive: palette.borderActive || palette.primary || "#22d3ee",
      borderSubtle: palette.borderSubtle || palette.border || (isDark ? "#1b2842" : "#e2e8f0"),
      scrollbar: palette.scrollbar || "#606060",
      diffAdded: palette.diffAdded || "#4fd6be",
      diffRemoved: palette.diffRemoved || "#c53b53",
      diffContext: palette.diffContext || "#828bb8",
      diffHunkHeader: palette.diffHunkHeader || "#828bb8",
      diffHighlightAdded: palette.diffHighlightAdded || "#b8db87",
      diffHighlightRemoved: palette.diffHighlightRemoved || "#e26a75",
      diffAddedBg: palette.diffAddedBg || (isDark ? "#20303b" : "#d5e5d5"),
      diffRemovedBg: palette.diffRemovedBg || (isDark ? "#37222c" : "#f7d8db"),
      diffContextBg: palette.diffContextBg || palette.backgroundPanel || (isDark ? "#141414" : "#f2f2f2"),
      diffLineNumber: palette.diffLineNumber || palette.textMuted || "#8f8f8f",
      diffAddedLineNumberBg: palette.diffAddedLineNumberBg || (isDark ? "#1b2b34" : "#c5d5c5"),
      diffRemovedLineNumberBg: palette.diffRemovedLineNumberBg || (isDark ? "#2d1f26" : "#e7c8cb"),
      markdownText: palette.markdownText || palette.text || (isDark ? "#eeeeee" : "#1a1a1a"),
      markdownHeading: palette.markdownHeading || palette.secondary || "#9d7cd8",
      markdownLink: palette.markdownLink || palette.primary || "#fab283",
      markdownLinkText: palette.markdownLinkText || palette.info || "#56b6c2",
      markdownCode: palette.markdownCode || palette.success || "#7fd88f",
      markdownBlockQuote: palette.markdownBlockQuote || palette.warning || "#e5c07b",
      markdownEmph: palette.markdownEmph || palette.warning || "#e5c07b",
      markdownStrong: palette.markdownStrong || palette.primary || "#f5a742",
      markdownHorizontalRule: palette.markdownHorizontalRule || palette.textMuted || "#808080",
      markdownListItem: palette.markdownListItem || palette.primary || "#fab283",
      markdownListEnumeration: palette.markdownListEnumeration || palette.info || "#56b6c2",
      markdownCodeBlock: palette.markdownCodeBlock || palette.text || "#eeeeee",
      syntaxComment: palette.syntaxComment || palette.textMuted || "#808080",
      syntaxKeyword: palette.syntaxKeyword || palette.secondary || "#9d7cd8",
      syntaxFunction: palette.syntaxFunction || palette.primary || "#fab283",
      syntaxVariable: palette.syntaxVariable || palette.error || "#e06c75",
      syntaxString: palette.syntaxString || palette.success || "#7fd88f",
      syntaxNumber: palette.syntaxNumber || palette.warning || "#f5a742",
      syntaxType: palette.syntaxType || palette.warning || "#e5c07b",
      syntaxOperator: palette.syntaxOperator || palette.info || "#56b6c2",
      syntaxPunctuation: palette.syntaxPunctuation || palette.text || "#eeeeee",
    },
  };
}

function hexToRgb(hex) {
  const clean = String(hex || "").replace("#", "");
  if (clean.length !== 6) return [200, 200, 200];
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

export function supportsColor() {
  if (process.env.NO_COLOR) return false;
  if (process.env.FORCE_COLOR) return true;
  return Boolean(process.stdout.isTTY);
}

export function supportsTrueColor() {
  if (!supportsColor()) return false;
  const ct = (process.env.COLORTERM || "").toLowerCase();
  return ct.includes("truecolor") || ct.includes("24bit") || Boolean(process.env.TERMUX_VERSION);
}

export function makeStyler(themeName = "victorcode", mode = "dark") {
  const theme = getTheme(themeName, mode);
  const colorOn = supportsColor();
  const trueColor = supportsTrueColor();
  const reset = "\x1b[0m";

  const fg = (hex) => {
    if (!colorOn) return () => "";
    const [r, g, b] = hexToRgb(hex);
    if (trueColor) return `\x1b[38;2;${r};${g};${b}m`;
    // 256-color approximation safe on older Termux terminals
    const ri = Math.round((r / 255) * 5);
    const gi = Math.round((g / 255) * 5);
    const bi = Math.round((b / 255) * 5);
    return `\x1b[38;5;${16 + 36 * ri + 6 * gi + bi}m`;
  };

  const paint = (hex, text, extra = "") => {
    if (!colorOn) return String(text);
    return `${extra}${fg(hex)}${text}${reset}`;
  };

  const c = theme.colors;
  return {
    theme,
    primary: (t) => paint(c.primary, t),
    secondary: (t) => paint(c.secondary, t),
    accent: (t) => paint(c.accent, t),
    error: (t) => paint(c.error, t),
    warning: (t) => paint(c.warning, t),
    success: (t) => paint(c.success, t),
    info: (t) => paint(c.info, t),
    muted: (t) => paint(c.textMuted, t),
    text: (t) => paint(c.text, t),
    bold: (t) => (colorOn ? `\x1b[1m${t}${reset}` : String(t)),
    dim: (t) => (colorOn ? `\x1b[2m${t}${reset}` : String(t)),
    diffAdd: (t) => paint(c.diffAdded, t),
    diffDel: (t) => paint(c.diffRemoved, t),
    badge: (t, hex = c.primary) => paint(hex, t, "\x1b[1m"),
  };
}
