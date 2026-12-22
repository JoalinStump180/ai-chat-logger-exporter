// ==UserScript==
// @name         Pointer Watch DOM Parent-Child Navigator 1.8.0
// @namespace    ai-chat-logger-debug
// @version      1.8.0
// @match        *://*/*
// @run-at       document-idle
// @grant        GM_getValue
// @grant        GM_setValue
// ==/UserScript==

(function () {
  "use strict";

  const KEY = "pointer-watch-props-v1";
  const POS_KEY = "pointer-watch-pos-v1";
  const MIN_KEY = "pointer-watch-min-v1";
  const WIDTH_KEY = "pointer-watch-width-v1";
  let wrapWidth = 72;
  try { wrapWidth = parseInt(GM_getValue(WIDTH_KEY, "72"), 10) || 72; } catch (_) {}
  const DEFAULT_WATCH = [
    ".value",
    "text",
    "chain",
    "somefunc1",
    "aria-label",
    "testid",
    "type",
    'closest("form")',
    'closest("button")',
    "isContentEditable"
  ].join("; ");

  function isVisible(el) {
    if (!(el instanceof HTMLElement)) return false;
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.display !== "none" && s.visibility !== "hidden";
  }
  function isEditable(el) {
    return el instanceof HTMLTextAreaElement
      || el instanceof HTMLInputElement
      || !!el.isContentEditable;
  }
  function nextAncestor(node) {
    if (!node) return null;
    if (node.parentElement) return node.parentElement;
    const root = node.getRootNode && node.getRootNode();
    if (root && root.host) return root.host;
    return null;
  }

  // --- UPDATED CHAIN FUNCTION TO TREE INDENT FORMAT ---
  function chain(el) {
    const ancestors = [];
    for (let n = el; n && n !== document.documentElement; n = nextAncestor(n)) {
      if (!(n instanceof Element)) continue;
      
      let part = n.localName;
      if (n.id) {
        part += "#" + n.id;
      }
      const tid = n.getAttribute && n.getAttribute("data-testid");
      if (tid) part += '[data-testid="' + tid + '"]';
      if (n.className && typeof n.className === "string") {
        const classes = n.className.trim().split(/\s+/).filter(Boolean);
        if (classes.length > 0) {
          part += "." + classes.join(".");
        }
      }
      ancestors.push(part);
    }
    // Reverse so root is at the top, indented hierarchically
    ancestors.reverse();
    const MAX = wrapWidth; // soft wrap width (user adjustable)
    return ancestors.map((item, idx) => {
      const indent = "  ".repeat(idx);
      const prefix = indent + "└─ ";
      const hang = " ".repeat(prefix.length); // hanging indent matches depth
      if (prefix.length + item.length <= MAX) {
        return prefix + item;
      }
      // wrap the item part with hanging indent
      const lines = [];
      let rest = item;
      let first = true;
      while (rest.length) {
        const limit = first ? Math.max(20, MAX - prefix.length) : Math.max(20, MAX - hang.length);
        let chunk = rest.slice(0, limit);
        // try to break at a reasonable char if possible
        if (rest.length > limit) {
          const br = Math.max(chunk.lastIndexOf("."), chunk.lastIndexOf("-"), chunk.lastIndexOf("_"), chunk.lastIndexOf("["));
          if (br > 10) chunk = rest.slice(0, br + 1);
        }
        lines.push((first ? prefix : hang) + chunk);
        rest = rest.slice(chunk.length);
        first = false;
      }
      return lines.join("\n");
    }).join("\n");
  }

  function liveText(el) {
    if (!el) return "";
    if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) return el.value || "";
    return (el.innerText || el.textContent || "").replace(/\u00a0/g, " ").trim();
  }
  function somefunc1(el) {
    return chain(el);
  }
  const extraFns = { somefunc1: somefunc1, chain: chain };

function matchGlob(val, pat) {
  if (!val || !pat) return false;
  if (pat.startsWith("*") && pat.endsWith("*") && pat.length > 1) {
    return val.includes(pat.slice(1, -1));
  }
  if (pat.endsWith("*")) return val.startsWith(pat.slice(0, -1));
  if (pat.startsWith("*")) return val.endsWith(pat.slice(1));
  return val === pat;
}



  function buildSelector(el) {
    if (!el || !(el instanceof Element)) return "";
    let sel = el.localName;
    if (el.id) sel += "#" + CSS.escape(el.id);
    const cls = (el.getAttribute("class") || "").trim().split(/\s+/).filter(Boolean);
    if (cls.length) sel += "." + cls.map(c => CSS.escape(c)).join(".");
    const tid = el.getAttribute("data-testid");
    if (tid) sel += `[data-testid="${CSS.escape(tid)}"]`;
    return sel;
  }

  // Build a direct-child selector path from the document/shadow root to el.
  // nth-of-type keeps repeated sibling tags distinguishable where possible.
  function buildAncestorSelector(el) {
    if (!el || !(el instanceof Element)) return "";
    const parts = [];
    for (let n = el; n && n instanceof Element; n = nextAncestor(n)) {
      let part = buildSelector(n);
      const parent = n.parentElement;
      if (parent) {
        const sameTag = Array.from(parent.children).filter(c => c.localName === n.localName);
        if (sameTag.length > 1) {
          part += `:nth-of-type(${sameTag.indexOf(n) + 1})`;
        }
      }
      parts.unshift(part);
      if (n === document.documentElement) break;
    }
    return parts.join(" > ");
  }

  function selectorDisplay(el) {
    if (!el) return "";

    const simple = buildSelector(el);
    const path = buildAncestorSelector(el);
    const quote = value => JSON.stringify(value);

    const nodes = [];
    for (let n = el; n && n instanceof Element; n = nextAncestor(n)) {
      let part = buildSelector(n);
      const parent = n.parentElement;
      if (parent) {
        const sameTag = Array.from(parent.children).filter(c => c.localName === n.localName);
        if (sameTag.length > 1) part += `:nth-of-type(${sameTag.indexOf(n) + 1})`;
      }
      nodes.unshift(part);
      if (n === document.documentElement) break;
    }

    const tree = nodes.map((part, index) =>
      "  ".repeat(index) + "└─ " + part
    ).join("\n");

    return [
      "CSS selector:",
      "└─ " + simple,
      "",
      "Ancestor path:",
      tree,
      "",
      "document.querySelector(...):",
      "└─ document.querySelector(",
      "     " + quote(path || simple),
      "   )",
      "",
      "document.querySelectorAll(...):",
      "└─ document.querySelectorAll(",
      "     " + quote(simple),
      "   )"
    ].join("\n");
  }

  function richMatch(el, kind, name, value) {
    // Collect interesting text (prefer attachment-like filenames)
    const texts = [];
    const seen = new Set();
    const add = (t) => {
      t = (t || "").replace(/\s+/g, " ").trim();
      if (t && t.length < 200 && !seen.has(t)) { seen.add(t); texts.push(t); }
    };
    add(liveText(el));
    // also look inside for typical attachment chip texts
    el.querySelectorAll && el.querySelectorAll("[data-testid*='chip'], [class*='chip'], [class*='attachment']").forEach(c => add(liveText(c)));
    const textPart = texts.length ? " | text: " + texts.slice(0, 3).map(t => JSON.stringify(t)).join(", ") : "";
    const sel = buildSelector(el);
    return `${kind}=${JSON.stringify(name)} value=${JSON.stringify(value)}${textPart} | qs: ${sel}`;
  }

  function evalTerm(el, raw) {
    const term = String(raw || "").trim();
    if (!term || !el) return "";
    
    // ---- #attr or #*glob* or #attr:valueGlob ----
    if (term.startsWith("#")) {
      let rest = term.slice(1).trim();
      let attrGlob = rest, valGlob = "";
      const colon = rest.indexOf(":");
      if (colon !== -1) {
        attrGlob = rest.slice(0, colon).trim();
        valGlob = rest.slice(colon + 1).trim();
      }
      if (!attrGlob) return "";
      for (let n = el; n && n !== document.documentElement; n = nextAncestor(n)) {
        if (!(n instanceof Element)) continue;
        const attrs = n.getAttributeNames ? n.getAttributeNames() : [];
        for (const a of attrs) {
          if (!matchGlob(a, attrGlob)) continue;
          const val = n.getAttribute(a) || "";
          if (valGlob && !matchGlob(val, valGlob)) continue;
          return richMatch(n, "attr", a, val);
        }
      }
      return "";
    }

    // ---- .class or .*glob* ----
    if (term.startsWith(".")) {
      const glob = term.slice(1).trim();
      if (!glob) return "";
      for (let n = el; n && n !== document.documentElement; n = nextAncestor(n)) {
        if (!(n instanceof Element)) continue;
        const rawCls = n.getAttribute("class") || "";
        const hits = rawCls.trim().split(/\s+/).filter(c => matchGlob(c, glob));
        if (hits.length) {
          return richMatch(n, "class", hits.join(" "), hits.join(" "));
        }
      }
      return "";
    }
    
    
    
    
    
    
    
    
    
    
    const fnName = term.replace(/\(\)\s*$/, "");
    if (extraFns[fnName]) {
      try { return extraFns[fnName](el); }
      catch (err) { return "ERR " + err.message; }
    }
    if (typeof window[fnName] === "function") {
      try { return window[fnName](el); }
      catch (err) { return "ERR " + err.message; }
    }
    const btn = el.closest ? (el.closest("button") || el) : el;
    const closest = term.match(/^closest\((["'])(.+)\1\)$/i);
    if (closest) return !!el.closest(closest[2]);
    const includes = term.match(/^(\w+)\.includes\((["'])(.+)\2\)$/i);
    if (includes) {
      const v = String(evalTerm(el, includes[1]) || "");
      return v.toLowerCase().includes(includes[3].toLowerCase());
    }
    const key = term.toLowerCase();
    if (key === "text") return liveText(el) || (btn.textContent || "").trim();
    if (key === "type") return btn.type || el.getAttribute("type") || "";
    if (key === "testid" || key === "data-testid") return evalTerm(el, "#data-testid") || evalTerm(el, "#*testid*") || "";
    if (key === "aria-label" || key === "aria") return btn.getAttribute("aria-label") || "";
    if (key === "iscontenteditable") return !!el.isContentEditable;
    if (key === "iseditable") return isEditable(el);
    if (key === "isvisible") return isVisible(el);
    if (key === "value" || key === ".value") return ("value" in el) ? el.value : "";
    if (key === "tag") return el.tagName.toLowerCase();
    if (key === "id") return el.id || "";
    if (key === "class") return el.className || "";
    if (el.hasAttribute && el.hasAttribute(term)) return el.getAttribute(term);
    if (term in el) return el[term];
    return "";
  }

  let minimized = false;
  try { minimized = !!GM_getValue(MIN_KEY, false); } catch (_) {}

  let isPaused = true;
  let lastElementInfo = "(none)";

  const panel = document.createElement("div");
  Object.assign(panel.style, {
    position: "fixed",
    zIndex: "2147483647",
    left: "8px",
    top: "8px",
    width: "360px",
    height: "420px",
    display: "flex",
    flexDirection: "column",
    boxSizing: "border-box",
    background: "rgba(0,0,0,.8)",
    color: "#fff",
    font: "12px/1.4 Consolas, monospace",
    borderRadius: "6px",
    padding: "0",
    resize: "both",
    overflow: "hidden",
    minHeight: "150px",
    maxHeight: "90vh"
  });
  try {
    const pos = JSON.parse(GM_getValue(POS_KEY, "") || "null");
    if (pos && Number.isFinite(pos.left) && Number.isFinite(pos.top)) {
      panel.style.left = pos.left + "px";
      panel.style.top = pos.top + "px";
    }
  } catch (_) {}

  const bar = document.createElement("div");
  Object.assign(bar.style, {
    display: "flex",
    flex: "0 0 auto",
    alignItems: "center",
    justifyContent: "space-between",
    padding: "4px 6px",
    cursor: "move",
    userSelect: "none",
    background: "rgba(255,255,255,.12)"
  });
  const title = document.createElement("span");
  
  function updateTitleBar() {
    if (isPaused) {
      title.textContent = `pointer watch [pause: ${lastElementInfo}]`;
      bar.style.background = "rgba(180,50,50,.3)";
    } else {
      title.textContent = "pointer watch [working]";
      bar.style.background = "rgba(255,255,255,.12)";
    }
  }
  updateTitleBar();

  const minBtn = document.createElement("button");
  minBtn.type = "button";
  minBtn.textContent = minimized ? "+" : "–";
  Object.assign(minBtn.style, {
    color: "#fff",
    background: "transparent",
    border: "1px solid rgba(255,255,255,.4)",
    borderRadius: "3px",
    cursor: "pointer",
    width: "22px",
    height: "18px",
    lineHeight: "14px"
  });
  bar.append(title, minBtn);
const body = document.createElement("div");
  body.style.padding = "6px";
  body.style.boxSizing = "border-box";
  body.style.display = minimized ? "none" : "flex";
  body.style.flexDirection = "column";
  body.style.flex = "1 1 auto";
  body.style.minHeight = "0";
  body.style.overflow = "hidden";
  body.style.boxSizing = "border-box";

  const input = document.createElement("textarea");
  input.placeholder = "aria-label; testid; text; type; closest(\"form\")";
  input.spellcheck = false;
  try { input.value = GM_getValue(KEY, DEFAULT_WATCH) || DEFAULT_WATCH; }
  catch (_) { input.value = DEFAULT_WATCH; }
  Object.assign(input.style, {
    display: "block",
    flex: "0 0 auto",
    boxSizing: "border-box",
    width: "100%",
    height: "120px",
    resize: "vertical",
    color: "#fff",
    background: "rgba(255,255,255,.08)",
    border: "1px solid rgba(255,255,255,.3)",
    borderRadius: "4px",
    font: "12px/1.4 Consolas, monospace"
  });
  input.addEventListener("input", () => {
    try { GM_setValue(KEY, input.value); } catch (_) {}
  });
  input.addEventListener("mousedown", (e) => e.stopPropagation());

  // QS Syntax / Properties tabs share the single output pane (`out`).
  const qsBox = document.createElement("div");
  Object.assign(qsBox.style, {
    display: "flex",
    flex: "0 0 auto",
    alignItems: "center",
    gap: "4px",
    width: "100%",
    margin: "0 0 2px",
    userSelect: "none"
  });

  let activeDisplayTab = "qs";
  let qsOutputText = "";
  let propertyOutputText = "(none)";
  let doWrap = true;

  function makeDisplayTab(label, tabName) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    Object.assign(button.style, {
      color: "#fff",
      background: "rgba(255,255,255,.10)",
      border: "1px solid rgba(255,255,255,.35)",
      borderRadius: "3px",
      padding: "3px 10px",
      cursor: "pointer",
      font: "11px Consolas, monospace"
    });
    button.addEventListener("mousedown", e => e.stopPropagation());
    button.addEventListener("click", () => {
      activeDisplayTab = tabName;
      updateDisplayTabs();
      renderDisplayPane();
    });
    return button;
  }

  const qsTabBtn = makeDisplayTab("QS Syntax", "qs");
  const propertiesTabBtn = makeDisplayTab("Properties", "properties");
  qsBox.append(qsTabBtn, propertiesTabBtn);

  function updateDisplayTabs() {
    for (const [button, name] of [
      [qsTabBtn, "qs"],
      [propertiesTabBtn, "properties"]
    ]) {
      const active = activeDisplayTab === name;
      button.style.background = active
        ? "rgba(35,115,165,.65)"
        : "rgba(255,255,255,.10)";
      button.style.borderColor = active
        ? "rgba(130,205,255,.9)"
        : "rgba(255,255,255,.35)";
      button.style.fontWeight = active ? "bold" : "normal";
    }
  }

  function renderDisplayPane() {
    out.textContent = activeDisplayTab === "qs"
      ? qsOutputText
      : propertyOutputText;
    out.style.whiteSpace = doWrap ? "pre-wrap" : "pre";
    out.style.overflowWrap = doWrap ? "anywhere" : "normal";
    out.style.wordBreak = doWrap ? "break-all" : "normal";
    if (scrollCb.checked) {
      out.scrollTop = Math.max(0, out.scrollHeight - out.clientHeight);
      if (!doWrap) out.scrollLeft = 0;
    }
  }

  const navRow = document.createElement("div");
  Object.assign(navRow.style, {
    display: "flex",
    alignItems: "center",
    gap: "6px",
    flex: "0 0 auto",
    margin: "2px 0 5px",
    userSelect: "none"
  });

  function makeNavButton(label) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    Object.assign(b.style, {
      color: "#fff",
      background: "rgba(255,255,255,.12)",
      border: "1px solid rgba(255,255,255,.35)",
      borderRadius: "3px",
      padding: "2px 9px",
      cursor: "pointer",
      font: "11px Consolas, monospace"
    });
    b.addEventListener("mousedown", e => e.stopPropagation());
    return b;
  }
  const parentBtn = makeNavButton("▲ Parent");
  const childBtn = makeNavButton("▼ Child");
  const navHint = document.createElement("span");
  navHint.textContent = "Child returns toward the original hovered element";
  navHint.style.opacity = ".7";
  navHint.style.fontSize = "10px";
  navRow.append(parentBtn, childBtn, navHint);
  updateDisplayTabs();

const out = document.createElement("div");
out.style.marginTop = "0";
out.style.pointerEvents = "auto";
out.style.userSelect = "text";
out.style.webkitUserSelect = "text";
out.style.maxHeight = "none";
out.style.whiteSpace = "pre-wrap";
out.style.overflowWrap = "anywhere";
out.style.flex = "1 1 0";
out.style.minHeight = "0";
out.style.overflowY = "auto";
out.style.overflowX = "auto";
out.style.boxSizing = "border-box";
out.addEventListener("mousedown", (e) => e.stopPropagation());
const ctrl = document.createElement("div");
Object.assign(ctrl.style, {
  display: "flex",
  gap: "12px",
  margin: "4px 0 2px",
  fontSize: "11px",
  userSelect: "none"
});
const wrapLbl = document.createElement("label");
const wrapCb = document.createElement("input");
wrapCb.type = "checkbox";
wrapCb.checked = true;
wrapLbl.append(wrapCb, document.createTextNode(" wrap"));
const scrollLbl = document.createElement("label");
const scrollCb = document.createElement("input");
scrollCb.type = "checkbox";
scrollCb.checked = true;
scrollLbl.append(scrollCb, document.createTextNode(" auto-scroll"));
const widthLbl = document.createElement("label");
const widthInput = document.createElement("input");
widthInput.type = "number";
widthInput.min = "30";
widthInput.max = "200";
widthInput.value = wrapWidth;
widthInput.style.width = "52px";
widthInput.style.marginLeft = "4px";
widthInput.style.background = "rgba(255,255,255,.1)";
widthInput.style.color = "#fff";
widthInput.style.border = "1px solid rgba(255,255,255,.3)";
widthInput.style.borderRadius = "3px";
widthInput.addEventListener("input", () => {
  const v = parseInt(widthInput.value, 10);
  if (Number.isFinite(v) && v >= 30) {
    wrapWidth = v;
    try { GM_setValue(WIDTH_KEY, String(v)); } catch (_) {}
  }
});
widthInput.addEventListener("mousedown", (e) => e.stopPropagation());
widthLbl.append(document.createTextNode("width"), widthInput);
ctrl.append(wrapLbl, scrollLbl, widthLbl);
body.append(input, qsBox, navRow, ctrl, out);
  
const SIZE_KEY = "pointer-watch-size-v1";
let savedSize = null;
try { savedSize = JSON.parse(GM_getValue(SIZE_KEY, "") || "null"); } catch (_) {}

function saveExpandedSize() {
  if (minimized) return;
  const r = panel.getBoundingClientRect();
  savedSize = { width: Math.round(r.width), height: Math.round(r.height) };
  try { GM_setValue(SIZE_KEY, JSON.stringify(savedSize)); } catch (_) {}
}

function applyMin() {
  body.style.display = minimized ? "none" : "flex";
  minBtn.textContent = minimized ? "+" : "–";
  if (minimized) {
    // Let the panel shrink to the title bar; remove the expanded-mode floor.
    panel.style.minHeight = "0";
    panel.style.width = "auto";
    panel.style.height = "auto";
  } else {
    // Restore the expanded-mode minimum and the last saved dimensions.
    panel.style.minHeight = "150px";
    if (savedSize && Number.isFinite(savedSize.width) && Number.isFinite(savedSize.height)) {
      panel.style.width = savedSize.width + "px";
      panel.style.height = savedSize.height + "px";
    } else {
      panel.style.width = "360px";
      panel.style.height = "420px";
    }
  }
  try { GM_setValue(MIN_KEY, minimized); } catch (_) {}
}
  function applyMin2() {
    body.style.display = minimized ? "none" : "flex";
    minBtn.textContent = minimized ? "+" : "–";
    if (minimized) {
      panel.style.width = "auto";
      panel.style.height = "auto";
    } else if (!panel.style.width) {
      panel.style.width = "360px";
    }
    try { GM_setValue(MIN_KEY, minimized); } catch (_) {}
  }
  
  
  
  minBtn.addEventListener("click", (e) => {
    e.stopPropagation();

    // Save the expanded dimensions BEFORE changing minimized to true.
    // saveExpandedSize() intentionally ignores calls made while minimized.
    if (!minimized) saveExpandedSize();

    minimized = !minimized;
    applyMin();
  });
  applyMin();

  let dragging = false, sx = 0, sy = 0, sl = 0, st = 0;
  bar.addEventListener("pointerdown", (e) => {
    if (e.target === minBtn) return;
    dragging = true;
    const r = panel.getBoundingClientRect();
    sx = e.clientX; sy = e.clientY; sl = r.left; st = r.top;
    bar.setPointerCapture(e.pointerId);
  });
  bar.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const left = Math.max(0, sl + e.clientX - sx);
    const top = Math.max(0, st + e.clientY - sy);
    panel.style.left = left + "px";
    panel.style.top = top + "px";
  });
  function endDrag() {
    if (!dragging) return;
    dragging = false;
    try {
      GM_setValue(POS_KEY, JSON.stringify({
        left: parseInt(panel.style.left, 10) || 0,
        top: parseInt(panel.style.top, 10) || 0
      }));
    } catch (_) {}
  }
  bar.addEventListener("pointerup", endDrag);
  bar.addEventListener("pointercancel", endDrag);

  panel.append(bar, body);
  document.documentElement.appendChild(panel);

  // ===== One reusable bounding-box overlay (never create one per element) =====
  const hoverBox = document.createElement("div");
  Object.assign(hoverBox.style, {
    position: "fixed",
    zIndex: "2147483646",
    pointerEvents: "none",
    boxSizing: "border-box",
    border: "2px solid #ff3030",
    background: "rgba(255, 48, 48, 0.08)",
    display: "none"
  });
  document.documentElement.appendChild(hoverBox);

  // currentHoverElement is the element shown by the inspector.
  // originalHoverElement is the mouse-picked anchor; Child walks back toward it.
  let currentHoverElement = null;
  let originalHoverElement = null;

  function hideHoverBox() {
    // Hiding the overlay must NOT clear the current selection.
    hoverBox.style.display = "none";
  }

  function updateHoverBox() {
    const el = currentHoverElement;
    if (!el || !el.isConnected || !(el instanceof Element)) {
      hoverBox.style.display = "none";
      return;
    }
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) {
      hoverBox.style.display = "none";
      return;
    }
    // This is the only bounding-box node. Its geometry is updated in place.
    Object.assign(hoverBox.style, {
      display: "block",
      left: r.left + "px",
      top: r.top + "px",
      width: r.width + "px",
      height: r.height + "px"
    });
  }

  function updateNavButtons() {
    const valid = !!(currentHoverElement && currentHoverElement.isConnected);
    parentBtn.disabled = !valid || !nextAncestor(currentHoverElement);
    childBtn.disabled = !valid
      || !originalHoverElement
      || currentHoverElement === originalHoverElement;

    for (const b of [parentBtn, childBtn]) {
      b.style.opacity = b.disabled ? ".4" : "1";
      b.style.cursor = b.disabled ? "default" : "pointer";
    }
  }

  function renderSelectedElement() {
    const el = currentHoverElement;
    if (!el || !el.isConnected || !(el instanceof Element)) {
      qsOutputText = "";
      propertyOutputText = "(none)";
      renderDisplayPane();
      lastElementInfo = "(none)";
      updateTitleBar();
      updateNavButtons();
      hideHoverBox();
      return;
    }

    const tag = el.tagName.toLowerCase();
    const id = el.id ? "#" + el.id : "";
    lastElementInfo = tag + id;
    qsOutputText = selectorDisplay(el);

    const lines = [
      tag + id,
      "isEditable=" + isEditable(el) + "  isVisible=" + isVisible(el)
    ];
    for (const term of input.value.split(";")) {
      const name = term.trim();
      if (!name) continue;
      let val;
      try { val = evalTerm(el, name); }
      catch (err) { val = "ERR " + err.message; }
      lines.push(name + " = " + val);
    }

    propertyOutputText = lines.join("\n");
    doWrap = wrapCb.checked;
    out.style.overflow = "auto";
    renderDisplayPane();

    panel.style.background = isEditable(el) && isVisible(el)
      ? "rgba(0,90,0,.88)" : "rgba(0,0,0,.8)";
    updateTitleBar();
    updateNavButtons();
    updateHoverBox();
  }

  function selectFromMouse(el) {
    if (!(el instanceof Element)) return;
    originalHoverElement = el;
    currentHoverElement = el;
    renderSelectedElement();
  }

  function moveToParent() {
    if (!currentHoverElement) return;
    const parent = nextAncestor(currentHoverElement);
    if (!parent) return;
    currentHoverElement = parent;
    renderSelectedElement();
  }

  function moveToChildTowardOriginal() {
    if (!currentHoverElement || !originalHoverElement
        || currentHoverElement === originalHoverElement) return;

    // Find the direct child of the current node that lies on the path
    // back down to the original mouse-picked element.
    let child = originalHoverElement;
    while (child) {
      const parent = nextAncestor(child);
      if (parent === currentHoverElement) {
        currentHoverElement = child;
        renderSelectedElement();
        return;
      }
      child = parent;
    }
  }

  parentBtn.addEventListener("click", moveToParent);
  childBtn.addEventListener("click", moveToChildTowardOriginal);

  // Re-render when the editable watch expressions change.
  input.addEventListener("input", () => {
    if (currentHoverElement) renderSelectedElement();
  });

  // Re-render layout-dependent output when these display options change.
  wrapCb.addEventListener("change", () => {
    doWrap = wrapCb.checked;
    if (currentHoverElement) renderSelectedElement();
    else renderDisplayPane();
  });
  scrollCb.addEventListener("change", () => {
    if (currentHoverElement) renderSelectedElement();
    else renderDisplayPane();
  });

  // Ctrl+8 toggles pause. Pausing freezes selection and keeps its single box.
  document.addEventListener("keydown", function (e) {
    if (e.ctrlKey && e.key === "8" && !e.altKey && !e.metaKey) {
      e.preventDefault();
      isPaused = !isPaused;
      updateTitleBar();
      // Do not clear currentHoverElement or hide its bounding box on pause.
    }
  });

  document.addEventListener("mousemove", (e) => {
    // Do not let movement over the inspector panel clear or replace selection.
    if (panel.contains(e.target)) return;
    if (isPaused) return;

    const el = document.elementFromPoint(e.clientX, e.clientY);
    if (!el || panel.contains(el)) return;
    selectFromMouse(el);
  }, true);

  // Keep the one box aligned when the page or viewport moves.
  window.addEventListener("scroll", updateHoverBox, true);
  window.addEventListener("resize", updateHoverBox);
})();