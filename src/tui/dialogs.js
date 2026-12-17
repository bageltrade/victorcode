// Pixel-accurate OpenCode modal dialogs rendered in pure ANSI
// Mirrors ui/dialog-select.tsx, command-palette.tsx, dialog-model-free.tsx,
// dialog-theme-list.tsx, dialog-status.tsx, and routes/session/permission.tsx

import { padWidth, stringWidth, truncateWidth, wrapPlain } from "./ansi.js";

function dialogWidth(cols, desired = 68) {
  if (cols < 44) return Math.max(24, cols);
  if (cols < 64) return Math.max(28, cols - 2);
  return Math.max(28, Math.min(desired, cols - 4));
}

function makeBox(title, bodyLines, footerHint, width, c, painter, borderColor = null, mobile = false) {
  const panel = c.backgroundPanel;
  const bc = borderColor || c.border;
  const lines = [];

  if (mobile) {
    // OpenCode v2 mobile flat elevated sheet (zero wasted vertical wireframe walls!)
    const innerW = Math.max(10, width - 2);
    const barLine = painter.paint("━".repeat(width), { fg: bc, bg: panel });
    lines.push(barLine);
    const escLabel = "esc";
    const titleText = truncateWidth(title, innerW - escLabel.length - 1);
    const gap = Math.max(1, innerW - stringWidth(titleText) - escLabel.length);
    lines.push(
      painter.paint(" ", { bg: panel }) +
        painter.paint(titleText, { fg: c.text, bg: panel, bold: true }) +
        painter.paint(" ".repeat(gap), { bg: panel }) +
        painter.paint(escLabel, { fg: c.textMuted, bg: panel }) +
        painter.paint(" ", { bg: panel }),
    );
    lines.push(painter.paint("─".repeat(width), { fg: c.border, bg: panel }));
    for (const bl of bodyLines) {
      lines.push(
        painter.paint(" ", { bg: panel }) +
          padWidth(bl, innerW, "left", panel, painter) +
          painter.paint(" ", { bg: panel }),
      );
    }
    if (footerHint) {
      lines.push(painter.paint("─".repeat(width), { fg: c.border, bg: panel }));
      lines.push(
        painter.paint(" ", { bg: panel }) +
          padWidth(truncateWidth(footerHint, innerW), innerW, "left", panel, painter) +
          painter.paint(" ", { bg: panel }),
      );
    }
    lines.push(painter.paint("─".repeat(width), { fg: bc, bg: panel }));
    return lines;
  }

  const innerW = Math.max(10, width - 4);
  // Top edge (matching OpenCode flat raised card with SplitBorder feel)
  lines.push(painter.paint("╭" + "─".repeat(width - 2) + "╮", { fg: bc, bg: panel }));
  // Title row
  const titleText = truncateWidth(title, innerW - 6);
  const escLabel = "esc";
  const gap = Math.max(1, innerW - stringWidth(titleText) - escLabel.length);
  lines.push(
    painter.paint("│ ", { fg: bc, bg: panel }) +
      painter.paint(titleText, { fg: c.text, bg: panel, bold: true }) +
      painter.paint(" ".repeat(gap), { bg: panel }) +
      painter.paint(escLabel, { fg: c.textMuted, bg: panel }) +
      painter.paint(" │", { fg: bc, bg: panel }),
  );
  // Divider
  lines.push(painter.paint("├" + "─".repeat(width - 2) + "┤", { fg: c.border, bg: panel }));

  for (const bl of bodyLines) {
    lines.push(
      painter.paint("│ ", { fg: bc, bg: panel }) +
        padWidth(bl, innerW, "left", panel, painter) +
        painter.paint(" │", { fg: bc, bg: panel }),
    );
  }

  if (footerHint) {
    lines.push(painter.paint("├" + "─".repeat(width - 2) + "┤", { fg: c.border, bg: panel }));
    lines.push(
      painter.paint("│ ", { fg: bc, bg: panel }) +
        padWidth(truncateWidth(footerHint, innerW), innerW, "left", panel, painter) +
        painter.paint(" │", { fg: bc, bg: panel }),
    );
  }

  lines.push(painter.paint("╰" + "─".repeat(width - 2) + "╯", { fg: bc, bg: panel }));
  return lines;
}

export function renderSelectDialog({
  title,
  description = "",
  filter = "",
  placeholder = "Search…",
  items = [],
  selected = 0,
  cols,
  rows,
  themeColors: c,
  painter,
  actionsHint = "↑/↓ move  enter select  esc close",
}) {
  const mobile = cols < 64;
  const w = dialogWidth(cols, 78);
  const innerW = mobile ? w - 2 : w - 4;
  const maxList = Math.max(4, Math.min(mobile ? 16 : 14, rows - (mobile ? 8 : 10)));
  const body = [];

  if (description) {
    body.push(painter.paint(truncateWidth(description, innerW), { fg: c.textMuted, bg: c.backgroundPanel }));
  }

  // Search box
  const filterDisplay = filter
    ? painter.paint(truncateWidth(filter, innerW - 4), { fg: c.text, bg: c.backgroundElement }) +
      painter.paint("▌", { fg: c.primary, bg: c.backgroundElement })
    : painter.paint(truncateWidth(placeholder, innerW - 3), { fg: c.textMuted, bg: c.backgroundElement });
  body.push(padWidth(painter.paint(" ", { bg: c.backgroundElement }) + filterDisplay, innerW, "left", c.backgroundElement, painter));
  body.push(painter.paint(" ".repeat(innerW), { bg: c.backgroundPanel }));

  if (!items.length) {
    body.push(padWidth(painter.paint("No matches", { fg: c.textMuted, bg: c.backgroundPanel }), innerW, "left", c.backgroundPanel, painter));
  } else {
    const clampedSel = Math.max(0, Math.min(selected, items.length - 1));
    let start = Math.max(0, clampedSel - Math.floor(maxList / 2));
    if (start + maxList > items.length) start = Math.max(0, items.length - maxList);
    const slice = items.slice(start, start + maxList);
    let lastCat = null;

    slice.forEach((item, idx) => {
      const absIdx = start + idx;
      const isSel = absIdx === clampedSel;
      if (item.category && item.category !== lastCat && body.length < maxList + 5) {
        lastCat = item.category;
        body.push(painter.paint(truncateWidth(item.category, innerW), { fg: c.accent, bg: c.backgroundPanel, bold: true }));
      }
      const rowBg = isSel ? c.primary : c.backgroundPanel;
      const titleFg = isSel ? c.background : item.color || c.text;
      const footFg = isSel ? c.background : c.textMuted;
      // Fix: paint marker background explicitly so no black gap appears inside selected row!
      const marker = item.active
        ? painter.paint("● ", { fg: isSel ? c.background : c.success, bg: rowBg })
        : painter.paint("  ", { bg: rowBg });
      const rightText = item.footer ? String(item.footer) : "";
      const rightW = stringWidth(rightText);
      const maxTitleW = Math.max(8, innerW - 2 - (rightW ? rightW + 2 : 0));
      const t = truncateWidth(item.title, maxTitleW);
      const leftStr = marker + painter.paint(t, { fg: titleFg, bg: rowBg, bold: isSel || Boolean(item.bold) });
      const gap = Math.max(1, innerW - stringWidth(leftStr) - rightW);
      const line = leftStr + painter.paint(" ".repeat(gap), { bg: rowBg }) + (rightText ? painter.paint(rightText, { fg: footFg, bg: rowBg }) : "");
      body.push(padWidth(line, innerW, "left", rowBg, painter));
    });

    if (items.length > maxList) {
      const info = `${clampedSel + 1}/${items.length}`;
      body.push(padWidth(painter.paint(info, { fg: c.textMuted, bg: c.backgroundPanel }), innerW, "right", c.backgroundPanel, painter));
    }
  }

  return makeBox(
    title,
    body,
    painter.paint(mobile ? "↑/↓ · enter ok · esc close" : actionsHint, { fg: c.textMuted, bg: c.backgroundPanel }),
    w,
    c,
    painter,
    c.borderActive,
    mobile,
  );
}

export function renderInputDialog({
  title,
  label = "",
  value = "",
  masked = false,
  placeholder = "",
  cols,
  themeColors: c,
  painter,
  hint = "enter confirm  esc cancel",
}) {
  const mobile = cols < 64;
  const w = dialogWidth(cols, 62);
  const innerW = mobile ? w - 2 : w - 4;
  const body = [];
  if (label) {
    for (const l of wrapPlain(label, innerW).slice(0, 4)) {
      body.push(painter.paint(l, { fg: c.textMuted, bg: c.backgroundPanel }));
    }
    body.push(painter.paint("", { bg: c.backgroundPanel }));
  }
  const shown = masked ? "•".repeat(value.length) : value;
  const inputText = shown
    ? painter.paint(truncateWidth(shown, innerW - 3), { fg: c.text, bg: c.backgroundElement }) +
      painter.paint("▌", { fg: c.primary, bg: c.backgroundElement })
    : painter.paint(truncateWidth(placeholder, innerW - 3), { fg: c.textMuted, bg: c.backgroundElement });
  body.push(padWidth(painter.paint(" ", { bg: c.backgroundElement }) + inputText, innerW, "left", c.backgroundElement, painter));
  return makeBox(title, body, painter.paint(hint, { fg: c.textMuted, bg: c.backgroundPanel }), w, c, painter, c.borderActive, mobile);
}

export function renderInfoDialog({ title, lines = [], cols, rows, themeColors: c, painter, hint = "esc close" }) {
  const mobile = cols < 64;
  const w = dialogWidth(cols, 72);
  const innerW = mobile ? w - 2 : w - 4;
  const maxLines = Math.max(4, rows - (mobile ? 6 : 8));
  const body = lines.slice(0, maxLines).map((l) => padWidth(l, innerW, "left", c.backgroundPanel, painter));
  return makeBox(title, body, painter.paint(hint, { fg: c.textMuted, bg: c.backgroundPanel }), w, c, painter, c.borderActive, mobile);
}

export function renderPermissionDialog({ request, selected = 0, cols, rows, themeColors: c, painter }) {
  const mobile = cols < 64;
  const w = dialogWidth(cols, 74);
  const innerW = mobile ? w - 2 : w - 4;
  const body = [];
  body.push(
    painter.paint("△ ", { fg: c.warning, bg: c.backgroundPanel, bold: true }) +
      painter.paint(`${request.action}`, { fg: c.text, bg: c.backgroundPanel, bold: true }) +
      painter.paint(` · ${truncateWidth(request.resource || "", innerW - request.action.length - 6)}`, { fg: c.textMuted, bg: c.backgroundPanel }),
  );
  body.push(painter.paint("", { bg: c.backgroundPanel }));

  const detailLines = wrapPlain(String(request.detail || ""), innerW).slice(0, Math.max(3, Math.min(10, rows - 13)));
  for (const dl of detailLines) {
    if (dl.startsWith("+")) {
      body.push(padWidth(painter.paint(dl, { fg: c.diffAdded, bg: c.diffAddedBg }), innerW, "left", c.diffAddedBg, painter));
    } else if (dl.startsWith("-")) {
      body.push(padWidth(painter.paint(dl, { fg: c.diffRemoved, bg: c.diffRemovedBg }), innerW, "left", c.diffRemovedBg, painter));
    } else {
      body.push(padWidth(painter.paint(dl, { fg: c.textMuted, bg: c.backgroundElement }), innerW, "left", c.backgroundElement, painter));
    }
  }

  body.push(painter.paint("", { bg: c.backgroundPanel }));
  const opts = [
    { key: "y", label: "Allow once" },
    { key: "a", label: "Allow always (session)" },
    { key: "n", label: "Reject" },
  ];
  opts.forEach((o, i) => {
    const active = i === selected;
    const bg = active ? (o.key === "n" ? c.error : c.primary) : c.backgroundElement;
    const fg = active ? c.background : o.key === "n" ? c.error : c.text;
    const text = ` [${o.key}] ${o.label}`;
    body.push(padWidth(painter.paint(text, { fg, bg, bold: active }), innerW, "left", bg, painter));
  });

  return makeBox(
    "Permission required",
    body,
    painter.paint(mobile ? "y allow · a always · n deny" : "←/→ or ↑/↓ choose  enter confirm  y/a/n quick key", { fg: c.textMuted, bg: c.backgroundPanel }),
    w,
    c,
    painter,
    c.warning,
    mobile,
  );
}

export function renderWhichKey({ cols, themeColors: c, painter }) {
  const mobile = cols < 58;
  const entries = [
    ["n", "New session"],
    ["l", "Sessions list"],
    ["m", "Models picker"],
    ["a", "Agents picker"],
    ["t", "Themes (36)"],
    ["b", mobile ? "Info / sidebar sheet" : "Toggle sidebar"],
    ["s", "Status & MCP"],
    ["c", "Compact session"],
    ["u", "Undo last edit"],
    ["r", "Redo edit"],
    ["f", "Find in session"],
    ["g", "Timeline"],
    ["x", "Export markdown"],
    ["e", "Open $EDITOR"],
    ["q", "Quit"],
  ];
  const w = dialogWidth(cols, 78);
  const innerW = mobile ? w - 2 : w - 4;
  const body = [];
  if (mobile) {
    for (const e of entries) {
      body.push(
        padWidth(
          painter.paint(`^X ${e[0]}`, { fg: c.primary, bg: c.backgroundPanel, bold: true }) +
            painter.paint(`  ${e[1]}`, { fg: c.textMuted, bg: c.backgroundPanel }),
          innerW,
          "left",
          c.backgroundPanel,
          painter,
        ),
      );
    }
  } else {
    const colW = Math.floor(innerW / 2);
    for (let i = 0; i < entries.length; i += 2) {
      const a = entries[i];
      const b = entries[i + 1];
      const cell = (e) =>
        e
          ? padWidth(
              painter.paint(`ctrl+x ${e[0]}`, { fg: c.primary, bg: c.backgroundPanel, bold: true }) +
                painter.paint(` ${e[1]}`, { fg: c.textMuted, bg: c.backgroundPanel }),
              colW,
              "left",
              c.backgroundPanel,
              painter,
            )
          : painter.paint(" ".repeat(colW), { bg: c.backgroundPanel });
      body.push(cell(a) + cell(b));
    }
  }
  return makeBox("Leader (ctrl+x)", body, painter.paint("press key or esc to cancel", { fg: c.textMuted, bg: c.backgroundPanel }), w, c, painter, c.secondary, mobile);
}
