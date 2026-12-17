// Pure Node.js Terminal Markdown + Grid Table + Multi-Language Syntax Highlighter
// Matches OpenCode v2.5.1 syntax & markdown token rendering with zero dependencies
// and zero native tree-sitter addons (100% 32-bit Android Termux safe).

import { visWidth, wrapAnsi, truncAnsi, tint } from "./ansi.js";

const KEYWORDS = {
  js: new Set(["const", "let", "var", "function", "return", "if", "else", "for", "while", "do", "switch", "case", "break", "continue", "default", "import", "export", "from", "as", "async", "await", "try", "catch", "finally", "throw", "new", "class", "extends", "super", "this", "typeof", "instanceof", "in", "of", "void", "delete", "yield", "true", "false", "null", "undefined", "type", "interface", "implements", "enum", "public", "private", "protected", "readonly", "static", "abstract", "declare"]),
  py: new Set(["def", "class", "return", "if", "elif", "else", "for", "while", "break", "continue", "pass", "import", "from", "as", "try", "except", "finally", "raise", "with", "yield", "lambda", "and", "or", "not", "in", "is", "async", "await", "global", "nonlocal", "True", "False", "None", "self"]),
  go: new Set(["package", "import", "func", "return", "if", "else", "for", "range", "switch", "case", "default", "break", "continue", "var", "const", "type", "struct", "interface", "map", "chan", "go", "defer", "select", "nil", "true", "false", "error", "string", "int", "bool"]),
  rs: new Set(["fn", "let", "mut", "const", "pub", "use", "mod", "struct", "enum", "impl", "trait", "for", "in", "while", "loop", "if", "else", "match", "return", "break", "continue", "async", "await", "where", "type", "self", "Self", "true", "false", "Some", "None", "Ok", "Err", "move", "ref", "as", "unsafe"]),
  sh: new Set(["if", "then", "else", "elif", "fi", "for", "while", "do", "done", "case", "esac", "in", "function", "return", "exit", "export", "local", "readonly", "unset", "source", "echo", "cd", "set", "true", "false", "sudo", "npm", "node", "git", "python3", "curl", "pkg", "apt"]),
  sql: new Set(["SELECT", "FROM", "WHERE", "INSERT", "INTO", "VALUES", "UPDATE", "SET", "DELETE", "CREATE", "TABLE", "INDEX", "DROP", "ALTER", "JOIN", "LEFT", "RIGHT", "INNER", "ON", "GROUP", "BY", "ORDER", "LIMIT", "OFFSET", "AS", "AND", "OR", "NOT", "NULL", "PRIMARY", "KEY", "DEFAULT", "DISTINCT", "UNION", "COUNT"]),
};

const LANG_ALIAS = {
  javascript: "js", js: "js", mjs: "js", cjs: "js", jsx: "js",
  typescript: "js", ts: "js", tsx: "js", mts: "js",
  python: "py", py: "py",
  go: "go", golang: "go",
  rust: "rs", rs: "rs",
  bash: "sh", sh: "sh", shell: "sh", zsh: "sh",
  json: "json", jsonc: "json",
  sql: "sql",
  yaml: "yaml", yml: "yaml",
  html: "html", xml: "html", svg: "html",
  css: "css", scss: "css",
  md: "md", markdown: "md",
};

export function inferLangFromPath(filePath = "") {
  const ext = String(filePath).split(".").pop()?.toLowerCase() || "";
  return LANG_ALIAS[ext] || ext || "";
}

export function highlightCodeLine(line, lang, colors, paint, opts = {}) {
  const s = String(line ?? "");
  if (!s) return "";
  const dimBg = opts.bg || undefined;
  const mutedOverride = opts.overrideFg || null;
  const col = (key, fallback) => mutedOverride || colors[key] || fallback;
  const p = (txt, fg, extra = {}) => paint(txt, { fg, bg: dimBg, ...extra });

  const normalized = LANG_ALIAS[String(lang || "").toLowerCase()] || "";
  if (!normalized || normalized === "text" || normalized === "txt") {
    return p(s, mutedOverride || colors.markdownCodeBlock || colors.text);
  }

  // Comment-first fast paths
  const trimmed = s.trimStart();
  if ((normalized === "py" || normalized === "sh" || normalized === "yaml") && trimmed.startsWith("#")) {
    return p(s, col("syntaxComment", colors.textMuted), { italic: true });
  }
  if ((normalized === "js" || normalized === "go" || normalized === "rs" || normalized === "css") && (trimmed.startsWith("//") || trimmed.startsWith("/*") || trimmed.startsWith("*"))) {
    return p(s, col("syntaxComment", colors.textMuted), { italic: true });
  }
  if (normalized === "sql" && trimmed.startsWith("--")) {
    return p(s, col("syntaxComment", colors.textMuted), { italic: true });
  }

  if (normalized === "json") {
    const out = [];
    const re = /("(?:\\.|[^"\\])*")\s*:|("(?:\\.|[^"\\])*")|(-?\d+(?:\.\d+)?)|\b(true|false|null)\b|([{}\[\],:])/g;
    let last = 0;
    for (const m of s.matchAll(re)) {
      if (m.index > last) out.push(p(s.slice(last, m.index), col("text", "#eeeeee")));
      if (m[1]) {
        out.push(p(m[1], col("syntaxVariable", colors.info)));
        out.push(p(s.slice(m.index + m[1].length, m.index + m[0].length), col("syntaxPunctuation", colors.textMuted)));
      } else if (m[2]) {
        out.push(p(m[2], col("syntaxString", colors.success)));
      } else if (m[3]) {
        out.push(p(m[3], col("syntaxNumber", colors.warning)));
      } else if (m[4]) {
        out.push(p(m[4], col("syntaxKeyword", colors.secondary)));
      } else {
        out.push(p(m[5], col("syntaxPunctuation", colors.textMuted)));
      }
      last = m.index + m[0].length;
    }
    if (last < s.length) out.push(p(s.slice(last), col("text", "#eeeeee")));
    return out.join("");
  }

  const kwSet = KEYWORDS[normalized] || KEYWORDS.js;
  const tokenRe = /(\/\/.*$|#.*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b|=>|===|!==|==|!=|<=|>=|&&|\|\||[+\-*/%=<>!&|^~?:;.,()[\]{}])/g;
  const out = [];
  let last = 0;
  for (const m of s.matchAll(tokenRe)) {
    const tok = m[0];
    if (m.index > last) out.push(p(s.slice(last, m.index), col("text", "#eeeeee")));
    const after = s.slice(m.index + tok.length);
    if ((tok.startsWith("//") && (normalized === "js" || normalized === "go" || normalized === "rs")) || (tok.startsWith("#") && (normalized === "py" || normalized === "sh" || normalized === "yaml"))) {
      out.push(p(tok, col("syntaxComment", colors.textMuted), { italic: true }));
    } else if (tok.startsWith('"') || tok.startsWith("'") || tok.startsWith("`")) {
      out.push(p(tok, col("syntaxString", colors.success)));
    } else if (/^\d/.test(tok)) {
      out.push(p(tok, col("syntaxNumber", colors.warning)));
    } else if (kwSet.has(tok) || (normalized === "sql" && kwSet.has(tok.toUpperCase()))) {
      out.push(p(tok, col("syntaxKeyword", colors.secondary)));
    } else if (/^[A-Z][A-Za-z0-9_]*$/.test(tok)) {
      out.push(p(tok, col("syntaxType", colors.warning)));
    } else if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(tok) && after.startsWith("(")) {
      out.push(p(tok, col("syntaxFunction", colors.primary)));
    } else if (/^[+\-*/%=<>!&|^~]+$/.test(tok) || tok === "=>") {
      out.push(p(tok, col("syntaxOperator", colors.info)));
    } else if (/^[:;.,()[\]{}?]$/.test(tok)) {
      out.push(p(tok, col("syntaxPunctuation", colors.text)));
    } else {
      out.push(p(tok, col("syntaxVariable", colors.text)));
    }
    last = m.index + tok.length;
  }
  if (last < s.length) out.push(p(s.slice(last), col("text", "#eeeeee")));
  return out.join("");
}

export function renderInlineMarkdown(text, colors, paint, opts = {}) {
  const s = String(text ?? "");
  const baseFg = opts.baseFg || colors.markdownText || colors.text;
  const italicBase = Boolean(opts.italic);
  const inlineCodeBg = opts.bg ? tint(opts.bg, colors.text, 0.08) : tint(colors.background, colors.text, 0.09);
  const re = /(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|\[([^\]]+)\]\(([^)]+)\)|(?<![\w*])\*[^*\n]+\*(?![\w*])|(?<![\w_])_[^_\n]+_(?![\w_]))/g;
  const out = [];
  let last = 0;
  for (const m of s.matchAll(re)) {
    if (m.index > last) {
      out.push(paint(s.slice(last, m.index), { fg: baseFg, italic: italicBase, bg: opts.bg }));
    }
    const tok = m[0];
    if (tok.startsWith("`")) {
      const code = tok.slice(1, -1);
      out.push(paint(` ${code} `, { fg: opts.muted ? colors.textMuted : (colors.markdownCode || colors.success), bg: opts.muted ? opts.bg : inlineCodeBg }));
    } else if (tok.startsWith("**") || tok.startsWith("__")) {
      out.push(paint(tok.slice(2, -2), { fg: opts.muted ? colors.textMuted : (colors.markdownStrong || colors.text), bold: true, italic: italicBase, bg: opts.bg }));
    } else if (tok.startsWith("~~")) {
      out.push(paint(tok.slice(2, -2), { fg: colors.textMuted, strike: true, bg: opts.bg }));
    } else if (tok.startsWith("[")) {
      const label = m[2];
      const url = m[3];
      out.push(paint(label, { fg: opts.muted ? colors.textMuted : (colors.markdownLinkText || colors.info), underline: true, bg: opts.bg }));
      if (url && url !== label) {
        out.push(paint(` (${url})`, { fg: opts.muted ? colors.textMuted : (colors.markdownLink || colors.textMuted), bg: opts.bg }));
      }
    } else if (tok.startsWith("*") || tok.startsWith("_")) {
      out.push(paint(tok.slice(1, -1), { fg: opts.muted ? colors.textMuted : (colors.markdownEmph || colors.warning), italic: true, bg: opts.bg }));
    }
    last = m.index + tok.length;
  }
  if (last < s.length) {
    out.push(paint(s.slice(last), { fg: baseFg, italic: italicBase, bg: opts.bg }));
  }
  return out.join("");
}

function renderGridTable(tableLines, maxW, colors, paint, opts = {}) {
  const rows = tableLines
    .filter((l) => !/^\s*\|?\s*:?-{2,}:?(\s*\|\s*:?-{2,}:?)*\s*\|?\s*$/.test(l))
    .map((l) => l.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim()));
  if (!rows.length) return [];
  const cols = Math.max(...rows.map((r) => r.length));
  // Render cells first so widths account for inline-code pill padding & avoid slicing open backticks
  const renderedRows = rows.map((r, ri) => {
    const out = [];
    for (let c = 0; c < cols; c++) {
      const raw = r[c] || "";
      out.push(
        ri === 0
          ? paint(raw, { fg: colors.text, bold: true })
          : renderInlineMarkdown(raw, colors, paint, opts)
      );
    }
    return out;
  });
  const widths = new Array(cols).fill(3);
  for (const r of renderedRows) {
    for (let c = 0; c < cols; c++) {
      const w = visWidth(r[c]);
      if (w > widths[c]) widths[c] = w;
    }
  }
  // Shrink columns proportionally only if wider than maxW
  const chrome = cols * 3 + 1;
  const avail = Math.max(cols * 3, maxW - chrome);
  const sum = widths.reduce((a, b) => a + b, 0);
  // Mobile stacked-card fallback when a grid table cannot fit comfortably on narrow Termux phones
  if (sum > avail && (maxW < 38 || Math.floor(avail / cols) < 6)) {
    const headers = rows[0] || [];
    const bc = colors.border;
    const cards = [];
    for (let ri = 1; ri < rows.length; ri++) {
      const r = rows[ri];
      if (ri > 1) cards.push(paint("─".repeat(Math.min(maxW, 28)), { fg: bc }));
      for (let c = 0; c < cols; c++) {
        const k = paint(`${headers[c] || `Col ${c + 1}`}: `, { fg: colors.textMuted, bold: true });
        const v = renderInlineMarkdown(r[c] || "", colors, paint, opts);
        for (const wl of wrapAnsi(k + v, Math.max(12, maxW))) cards.push(wl);
      }
    }
    return cards;
  }
  if (sum > avail) {
    for (let c = 0; c < cols; c++) {
      widths[c] = Math.max(3, Math.floor((widths[c] / sum) * avail));
    }
  }
  const bc = colors.border;
  const top = paint("┌" + widths.map((w) => "─".repeat(w + 2)).join("┬") + "┐", { fg: bc });
  const mid = paint("├" + widths.map((w) => "─".repeat(w + 2)).join("┼") + "┤", { fg: bc });
  const bot = paint("└" + widths.map((w) => "─".repeat(w + 2)).join("┴") + "┘", { fg: bc });
  const lines = [top];
  renderedRows.forEach((r, ri) => {
    const cells = [];
    for (let c = 0; c < cols; c++) {
      const fitted = visWidth(r[c]) > widths[c] ? truncAnsi(r[c], widths[c]) : r[c];
      const pad = Math.max(0, widths[c] - visWidth(fitted));
      cells.push(` ${fitted}${" ".repeat(pad)} `);
    }
    lines.push(paint("│", { fg: bc }) + cells.join(paint("│", { fg: bc })) + paint("│", { fg: bc }));
    if (ri === 0 && renderedRows.length > 1) lines.push(mid);
  });
  lines.push(bot);
  return lines;
}

/**
 * Render Markdown text into an array of ANSI-formatted terminal lines,
 * matching OpenCode v2.5.1's native <markdown> tableOptions={style:"grid"} & syntax palette.
 */
export function renderMarkdown(text, maxW, colors, paint, opts = {}) {
  const width = Math.max(16, maxW);
  const rawLines = String(text ?? "").replace(/\r\n/g, "\n").split("\n");
  const out = [];
  let inFence = false;
  let fenceLang = "";
  let fenceBuf = [];
  let tableBuf = [];

  const flushTable = () => {
    if (!tableBuf.length) return;
    out.push(...renderGridTable(tableBuf, width, colors, paint, opts));
    tableBuf = [];
  };

  const flushFence = () => {
    const innerW = Math.max(12, width - 2);
    const panelBg = tint(colors.background, colors.text, 0.05);
    const label = fenceLang ? ` ${fenceLang} ` : "";
    const barLen = Math.max(2, innerW - visWidth(label));
    const fenceBc = colors.borderSubtle || colors.border;
    out.push(
      paint("┌", { fg: fenceBc }) +
      paint(label, { fg: colors.textMuted, bold: true }) +
      paint("─".repeat(barLen) + "┐", { fg: fenceBc })
    );
    const numW = Math.max(width < 52 ? 1 : 2, String(fenceBuf.length).length);
    const softWrap = width < 72;
    const maxCodeW = Math.max(8, innerW - numW - 2);
    fenceBuf.forEach((line, idx) => {
      const codeChunks = [];
      if (softWrap && visWidth(line) > maxCodeW) {
        for (let pos = 0; pos < line.length; pos += maxCodeW) {
          codeChunks.push(line.slice(pos, pos + maxCodeW));
        }
      } else {
        codeChunks.push(line);
      }
      codeChunks.forEach((chunk, ci) => {
        const lnLabel = ci === 0 ? String(idx + 1).padStart(numW) + " " : " ".repeat(numW + 1);
        const ln = paint(lnLabel, { fg: colors.diffLineNumber || colors.textMuted, bg: panelBg });
        const rendered = highlightCodeLine(
          softWrap ? chunk : truncAnsi(chunk, maxCodeW),
          fenceLang,
          colors,
          paint,
          { bg: panelBg, overrideFg: opts.muted ? colors.textMuted : null },
        );
        const used = numW + 1 + visWidth(rendered);
        const pad = paint(" ".repeat(Math.max(0, innerW - used - 1)), { bg: panelBg });
        out.push(
          paint("│", { fg: fenceBc }) +
          paint(" ", { bg: panelBg }) +
          ln +
          rendered +
          pad +
          paint("│", { fg: fenceBc })
        );
      });
    });
    out.push(paint("└" + "─".repeat(innerW) + "┘", { fg: colors.borderSubtle || colors.border }));
    fenceBuf = [];
    fenceLang = "";
  };

  for (const raw of rawLines) {
    const fenceMatch = raw.match(/^\s*```([\w+-]*)\s*$/);
    if (fenceMatch) {
      flushTable();
      if (!inFence) {
        inFence = true;
        fenceLang = fenceMatch[1] || "";
        fenceBuf = [];
      } else {
        inFence = false;
        flushFence();
      }
      continue;
    }
    if (inFence) {
      fenceBuf.push(raw);
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(raw)) {
      tableBuf.push(raw);
      continue;
    }
    flushTable();

    if (!raw.trim()) {
      out.push("");
      continue;
    }
    // Horizontal rule
    if (/^\s*([-*_])\1{2,}\s*$/.test(raw)) {
      out.push(paint("─".repeat(Math.min(width, 60)), { fg: colors.markdownHorizontalRule || colors.border }));
      continue;
    }
    // Headings
    const hm = raw.match(/^(#{1,6})\s+(.+)$/);
    if (hm) {
      const level = hm[1].length;
      const content = hm[2].trim();
      const fg = opts.muted ? colors.textMuted : (colors.markdownHeading || colors.secondary);
      const prefix = level <= 2 ? "" : `${"#".repeat(level)} `;
      for (const wl of wrapAnsi(prefix + content, width)) {
        out.push(paint(wl, { fg, bold: true, underline: level === 1 }));
      }
      continue;
    }
    // Blockquote
    const bq = raw.match(/^\s*>\s?(.*)$/);
    if (bq) {
      const bqBar = paint("┃ ", { fg: opts.muted ? colors.textMuted : (colors.markdownBlockQuote || colors.warning) });
      const rendered = renderInlineMarkdown(bq[1], colors, paint, {
        ...opts,
        baseFg: opts.muted ? colors.textMuted : (colors.markdownBlockQuote || colors.textMuted),
        italic: true,
      });
      for (const wl of wrapAnsi(rendered, Math.max(8, width - 2))) {
        out.push(bqBar + wl);
      }
      continue;
    }
    // Task list
    const task = raw.match(/^(\s*)[-*+]\s+\[([ xX])\]\s+(.+)$/);
    if (task) {
      const indent = task[1] || "";
      const done = task[2].toLowerCase() === "x";
      const marker = done ? paint("[✓] ", { fg: colors.success }) : paint("[ ] ", { fg: colors.textMuted });
      const body = renderInlineMarkdown(task[3], colors, paint, { ...opts, baseFg: done ? colors.textMuted : (opts.baseFg || colors.markdownText) });
      const wrapped = wrapAnsi(body, Math.max(8, width - indent.length - 4));
      wrapped.forEach((wl, i) => out.push(indent + (i === 0 ? marker : "    ") + wl));
      continue;
    }
    // Bullet list
    const ul = raw.match(/^(\s*)[-*+]\s+(.+)$/);
    if (ul) {
      const indent = ul[1] || "";
      const bullet = paint("• ", { fg: opts.muted ? colors.textMuted : (colors.markdownListItem || colors.primary) });
      const body = renderInlineMarkdown(ul[2], colors, paint, opts);
      const wrapped = wrapAnsi(body, Math.max(8, width - indent.length - 2));
      wrapped.forEach((wl, i) => out.push(indent + (i === 0 ? bullet : "  ") + wl));
      continue;
    }
    // Numbered list
    const ol = raw.match(/^(\s*)(\d+\.)\s+(.+)$/);
    if (ol) {
      const indent = ol[1] || "";
      const num = paint(ol[2] + " ", { fg: opts.muted ? colors.textMuted : (colors.markdownListEnumeration || colors.info) });
      const numW = ol[2].length + 1;
      const body = renderInlineMarkdown(ol[3], colors, paint, opts);
      const wrapped = wrapAnsi(body, Math.max(8, width - indent.length - numW));
      wrapped.forEach((wl, i) => out.push(indent + (i === 0 ? num : " ".repeat(numW)) + wl));
      continue;
    }
    // Normal paragraph
    const rendered = renderInlineMarkdown(raw, colors, paint, opts);
    out.push(...wrapAnsi(rendered, width));
  }

  flushTable();
  if (inFence && fenceBuf.length) flushFence();
  return out;
}
