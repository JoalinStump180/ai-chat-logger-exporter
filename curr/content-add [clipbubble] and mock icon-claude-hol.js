(function () {
  "use strict";
  
      let email = "";
    let name = "";
      let convStampList = [];
  let convStampReady = false;
  let loadedConv = "";
  let scheduled = false;
  
    const STAMP_CLASS = "ai-ts-stamp";
  let settings = { showStamps: true, logAsks: true, logSeenAsks: true, logSeenAnswers: true, showSeenDebug: true };
  
  // --------------------------------------------------
  // v1.5 state (no text polling)
  // --------------------------------------------------
  //let lastActiveComposer = null;
  //let lastComposerText = "";
  //let mousedownText = "";          // filled on mousedown, used by Send

  chrome.storage.local.get(["showStamps", "logAsks", "logSeenAsks", "logSeenAnswers", "showSeenDebug"], (bag) => {
    settings.showStamps = bag.showStamps !== false;
    settings.logAsks = bag.logAsks !== false;
    settings.logSeenAsks = bag.logSeenAsks !== false;
    settings.logSeenAnswers = bag.logSeenAnswers !== false;
    settings.showSeenDebug = bag.showSeenDebug !== false;
    if (!settings.showStamps) clearAllStamps();
    schedule();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.showStamps) {
      settings.showStamps = changes.showStamps.newValue !== false;
      if (!settings.showStamps) clearAllStamps();
      else { loadedConv = ""; schedule(); }
    }
    if (changes.logAsks) settings.logAsks = changes.logAsks.newValue !== false;
    if (changes.logSeenAsks) settings.logSeenAsks = changes.logSeenAsks.newValue !== false;
    if (changes.logSeenAnswers) settings.logSeenAnswers = changes.logSeenAnswers.newValue !== false;
    if (changes.showSeenDebug) settings.showSeenDebug = changes.showSeenDebug.newValue !== false;
  });
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === "settings-changed") {
      if (typeof msg.showStamps === "boolean") {
        settings.showStamps = msg.showStamps;
        if (!settings.showStamps) clearAllStamps();
        else { loadedConv = ""; schedule(); }
      }
      if (typeof msg.logAsks === "boolean") settings.logAsks = msg.logAsks;
      if (typeof msg.logSeenAsks === "boolean") settings.logSeenAsks = msg.logSeenAsks;
      if (typeof msg.logSeenAnswers === "boolean") settings.logSeenAnswers = msg.logSeenAnswers;
      if (typeof msg.showSeenDebug === "boolean") settings.showSeenDebug = msg.showSeenDebug;
    }
  });

  const style = document.createElement("style");
  style.textContent = `
    #ai-ts-layer {
      position: fixed !important; inset: 0;
      pointer-events: none !important; z-index: 2147483000 !important;
    }
    .${STAMP_CLASS} {
      position: absolute !important;
      font: 11px/1.2 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace !important;
      color: #e8e8e8 !important;
      background: rgba(0,0,0,.42) !important;
      padding: 1px 5px !important;
      border-radius: 4px !important;
      white-space: nowrap !important;
      pointer-events: none !important;
    }
    .${STAMP_CLASS} .ai-ts-date::after { content: "  "; }
  `;
  (document.head || document.documentElement).appendChild(style);
  
  
  
  
    const host = location.hostname;
  // Keep the provider/site identity stable even when a custom sideRoute assigns
  // a different local database platform ID below.
  const sitePlatform =
    host.includes("gemini") ? "gemini" :
    host.includes("grok") || host === "x.com" ? "grok" :
    (host.includes("chatgpt") || host.includes("openai")) ? "chatgpt" :
    null;
  let platform = sitePlatform; // local record identity; may become a custom route ID
  let hit;
  let resolveRouteReady;
  const routeReady = new Promise((resolve) => { resolveRouteReady = resolve; });
    
    
  
    const seenLogged = new Set();
  const seenLast = new Map();
  let seenLastScan = -1;
let lastActiveComposer = null;
  let lastComposerText = "";
  let mousedownText = "";          // filled on mousedown, used by Send


let flags = { flag1: false, flag2: false, flag3: false };


// --------------------------------------------------
// Attachment metadata capture for Enter and Send-click paths
// --------------------------------------------------
// Browsers intentionally do not expose the real local filesystem path.
// We retain only metadata that the page exposes: name, size, MIME type, etc.
let pendingAttachmentFiles = [];
const clipBubbles = new Map(); // canon url -> [{ text }]
const CLIP_MIN = 1000;         // set below the site's text-to-attachment threshold
const clipKey = () => location.origin + location.pathname;
const pageFiles = () => pendingAttachmentFiles.filter((f) => f.page === clipKey());
const hasPending = () => clipBubbles.has(clipKey()) || pageFiles().length > 0;

function rememberAttachmentFiles(fileList, replace = false) {
  const files = Array.from(fileList || []).filter((file) => file && typeof file.name === "string");
  if (replace) pendingAttachmentFiles = pendingAttachmentFiles.filter((f) => f.page !== clipKey());
  for (const file of files) {
    const key = [clipKey(), file.name, file.size, file.lastModified, file.type].join("|");
    if (!pendingAttachmentFiles.some((item) => item.key === key)) {
      pendingAttachmentFiles.push({
        key,
        page: clipKey(),
        name: file.name,
        size: Number(file.size) || 0,
        type: file.type || "unknown",
        lastModified: Number(file.lastModified) || 0
      });
    }
  }
}

function formatAttachmentSize(bytes) {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  if (bytes < 1024 * 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(2) + " MB";
  return (bytes / (1024 * 1024 * 1024)).toFixed(2) + " GB";
}

function takeAttachmentLogText(messageText) {
  const files = pageFiles();
  pendingAttachmentFiles = pendingAttachmentFiles.filter((f) => f.page !== clipKey());
  const clips = clipBubbles.get(clipKey()) || [];
  clipBubbles.delete(clipKey());
  renderChips();
  const text = [...clips.map((c) => "[CLIPBUBBLE]\n" + c.text), String(messageText || "").trim()]
    .filter(Boolean).join("\n\n");
  if (!files.length) return text;
  const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
  const details = files.map((file) =>
    `- ${file.name} | ${formatAttachmentSize(file.size)} | ${file.type}`
  );
  return `${text}${text ? "\n\n" : ""}[Attachments]\n${details.join("\n")}\nTotal: ${files.length} file(s) | ${formatAttachmentSize(totalBytes)}`;
}

// ---- Mock chips: what will be logged with the next send. Click x to remove. ----
let chipTray = null;
let chipSig = "";

function renderChips() {
  const items = !hit ? [] : [
    ...pageFiles().map((f) => ({
      label: "\u{1F4CE} " + f.name,
      remove: () => { pendingAttachmentFiles = pendingAttachmentFiles.filter((x) => x !== f); }
    })),
    ...(clipBubbles.get(clipKey()) || []).map((c) => ({
      label: "\u{1F4CB} " + c.text.trim().slice(0, 20),
      remove: () => {
        const rest = (clipBubbles.get(clipKey()) || []).filter((x) => x !== c);
        if (rest.length) clipBubbles.set(clipKey(), rest); else clipBubbles.delete(clipKey());
      }
    }))
  ];
  if (!items.length) {
    if (chipTray) chipTray.remove();
    chipTray = null;
    chipSig = "";
    return;
  }
  if (!chipTray || !chipTray.isConnected) {
    chipTray = document.createElement("div");
    chipTray.style.cssText = "position:fixed;z-index:2147483647;display:flex;flex-direction:column;gap:4px;width:150px;max-height:40vh;overflow:auto;font:12px sans-serif;";
    document.documentElement.appendChild(chipTray);
    chipSig = "";
  }
  const sig = clipKey() + "|" + items.map((i) => i.label).join("|");
  if (sig !== chipSig) {
    chipSig = sig;
    chipTray.textContent = "";
    for (const item of items) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = "\u00d7 " + item.label;
      
      
      b.title = item.label + " (click to remove)";
      b.style.cssText = "all:initial;cursor:pointer;font:12px sans-serif;background:#333;color:#fff;border-radius:6px;padding:4px 8px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;";
      b.addEventListener("mousedown", (e) => e.preventDefault()); // keep composer focus
      b.addEventListener("click", () => { item.remove(); renderChips(); });
      chipTray.appendChild(b);
    }
  }
  // left of the composer; if there is no room, just above it
  const composer = findComposer();
  const r = composer ? composer.getBoundingClientRect() : null;
  const fitsLeft = r && r.left >= 170;
  chipTray.style.left = (fitsLeft ? r.left - 165 : 8) + "px";
  chipTray.style.bottom = (!r ? 120 : fitsLeft ? Math.max(8, innerHeight - r.bottom) : innerHeight - r.top + 8) + "px";
}
setInterval(renderChips, 500); // follows chat switches and layout changes

// Pasted files, and long pasted text that the site turns into an attachment.
document.addEventListener("paste", (e) => {
  const el = e.target;
  if (!hit || !(el instanceof HTMLElement) || !isEditable(el)) return;
  const data = e.clipboardData;
  if (!data) return;
  if (data.files.length) {
    rememberAttachmentFiles(data.files);
    renderChips();
    return;
  }
  const clip = data.getData("text/plain");
  const canon = (t) => String(t || "").replace(/[^\p{L}\p{N}]/gu, "");
  const c = canon(clip);
  if (clip.length < CLIP_MIN || !c) return;

  const key = clipKey();
  const before = canon(getText(el)); // capture phase: not inserted yet
  const probes = [c.slice(0, 30), c.slice(-30)];
  const count = (hay, needle) => hay.split(needle).length - 1;

  setTimeout(() => {
    const now = el.isConnected ? el : findComposer();
    const after = canon(getText(now));
    if (probes.some((p) => count(after, p) > count(before, p))) return; // went inline
    clipBubbles.set(key, [...(clipBubbles.get(key) || []), { text: clip }]);
    renderChips();
  }, 600);
}, true);

// File-picker attachments (capture phase so the metadata is saved early).
document.addEventListener("change", (e) => {
  const input = e.target;
  if (input instanceof HTMLInputElement && input.type === "file") {
    // A file input's current FileList represents its current selection.
    rememberAttachmentFiles(input.files, true);
    renderChips();
  }
}, true);

// Parse per-sideRoute logging permissions from lines such as:
//   addlog:dragdrop link-click
// No addlog line (or no matching token) means the event is not logged.
function isRouteAddlogEnabled(flag) {
  const wanted = String(flag || "").trim().toLowerCase();
  if (!wanted || !hit || !hit.text) return false;
  for (const rawLine of String(hit.text).split(/\r?\n/)) {
    const m = rawLine.trim().match(/^addlog\s*:\s*(.*)$/i);
    if (!m) continue;
    const tokens = m[1].toLowerCase().split(/[\s,;]+/).filter(Boolean);
    if (tokens.includes(wanted)) return true;
  }
  return false;
}

// Drag-and-drop attachments. Keep these in the same pending list as picker files.
// A standalone DRAGDROP onMsg is created only for routes with addlog:dragdrop.
document.addEventListener("drop", (e) => {
  const dt = e.dataTransfer;
  if (!dt) return;
  const files = Array.from(dt.files || []).filter(Boolean);
  if (files.length) {
    rememberAttachmentFiles(files, false);
    renderChips();
  }

  if (isRouteAddlogEnabled("dragdrop")) {
    const totalBytes = files.reduce((sum, file) => sum + (Number(file.size) || 0), 0);
    logPageEvent("DRAGDROP", {
      files: files.length ? files.map((file) => `${file.name} | ${formatAttachmentSize(Number(file.size) || 0)} | ${file.type || "unknown"}`).join("; ") : "(no files)",
      fileCount: files.length,
      totalSize: files.length ? formatAttachmentSize(totalBytes) : "0 B",
      dataTransferTypes: Array.from(dt.types || []).join(", "),
      target: e.target && e.target.nodeName ? e.target.nodeName.toLowerCase() : "unknown",
      pageUrl: location.href
    });
  }
}, true);

// --------------------------------------------------
// Page link-click logging -> current conversation as an onMsg record
// --------------------------------------------------
function getPageEventContext() {
  const u = new URL(location.href);
  u.hash = "";
  const eventPlatform = platform || (hit && hit.id) ||
    (u.hostname.includes("gemini") ? "gemini" :
     (u.hostname.includes("grok") || u.hostname === "x.com") ? "grok" :
     (u.hostname.includes("chatgpt") || u.hostname.includes("openai")) ? "chatgpt" : "web");
  const conversationId = getConversationId() || u.pathname || u.host;
  return {
    platform: eventPlatform,
    conversationId,
    url: u.origin + u.pathname + u.search,
    title: document.title || u.host
  };
}

function registerCurrentPageEventContext() {
  const ctx = getPageEventContext();
  chrome.runtime.sendMessage({ type: "register-page-context", ...ctx }, () => void chrome.runtime.lastError);
}

// Register on initial load so button-triggered downloads (not just anchor
// downloads) can still be associated with this page's current conversation.
registerCurrentPageEventContext();

function logPageEvent(eventName, details) {
  const ctx = getPageEventContext();
  const ts = Date.now();
  const nonce = "page-event-" + ts + "-" + Math.random().toString(36).slice(2);
  const text = "[" + eventName + "]\n" + Object.entries(details || {})
    .filter(([, value]) => value !== undefined && value !== null && value !== "")
    .map(([key, value]) => key + ": " + String(value))
    .join("\n");
  chrome.runtime.sendMessage({
    type: "log-ask",
    ...ctx,
    text,
    source: "page-event",
    logAsks: true,
    ts,
    nonce
  }, () => void chrome.runtime.lastError);
}

document.addEventListener("click", (e) => {
  // Refresh the tab-to-chat association on every click, including buttons
  // whose page JavaScript may create a Blob/object-URL download.
  registerCurrentPageEventContext();
  const path = typeof e.composedPath === "function" ? e.composedPath() : [e.target];
  const anchor = path.find((node) => node instanceof HTMLAnchorElement && node.href);
  if (!anchor) return;

  const href = anchor.href;
  if (!href || /^javascript:/i.test(href)) return;

  // Keep ordinary navigation clicks and explicit anchor downloads separate.
  // The HTML download attribute, not the URL scheme or file extension, decides
  // which per-route addlog permission controls this click.
const isDownloadLink = anchor.hasAttribute("download");
  const canLogDownload = isDownloadLink && isRouteAddlogEnabled("downloadfile");
  const canLogLink = isRouteAddlogEnabled("link-click");
  if (!canLogDownload && !canLogLink) return;

  const text = String(anchor.innerText || anchor.textContent || anchor.getAttribute("aria-label") || anchor.title || "")
    .replace(/\s+/g, " ").trim().slice(0, 300);
  const baseDetails = {
    text: text || "(no link text)",
    href,
    downloadAttribute: isDownloadLink ? (anchor.getAttribute("download") || "(empty)") : "false",
    target: anchor.target || "(same tab)",
    pageUrl: location.href
  };

  if (canLogDownload) logPageEvent("DOWNLOADFILE", baseDetails);
  if (canLogLink) logPageEvent("LINK_CLICK", baseDetails);
}, true);

chrome.storage.local.get(["flag1", "flag2", "flag3"], (bag) => {
  flags.flag1 = !!bag.flag1;
  flags.flag2 = !!bag.flag2;
  flags.flag3 = !!bag.flag3;
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.flag1) flags.flag1 = !!changes.flag1.newValue;
  if (changes.flag2) flags.flag2 = !!changes.flag2.newValue;
  if (changes.flag3) flags.flag3 = !!changes.flag3.newValue;
});



  // --------------------------------------------------
  // mousedown: only store text, do NOT call logAsk
  // --------------------------------------------------
  if  (1) document.addEventListener("mousedown", (e) => {
    const el = (lastActiveComposer && isVisible(lastActiveComposer))
      ? lastActiveComposer
      : findComposer();

    mousedownText = el ? getComposerText(el) : "";
    // intentionally no logAsk here
  }, true);



document.addEventListener("focus", (e) => {
  const el = e.target;
  if (isEditable(el) && isVisible(el)) {
  console.log( 'in focus , (isEditable(el) && isVisible(el)) give true '  );
    lastActiveComposer = el;
     //lastComposerText = getText(el);  
  }
});

document.addEventListener("input", (e) => {
  const el = e.target;
  if (isEditable(el) && isVisible(el)) {
  //console.log( 'in input , (isEditable(el) && isVisible(el)) give true '  );
    lastActiveComposer = el;
    //lastComposerText = getText(el);   // also update text
  }
});

document.addEventListener("focusin", (e) => {
  const el = e.target;
  if (isEditable(el) && isVisible(el)) {
  //console.log( 'in focusin , (isEditable(el) && isVisible(el)) give true '  );
    lastActiveComposer = el;
     //lastComposerText = getText(el);  
  }
});

if (0)  document.addEventListener("paste", (e) => {
  const el = e.target;
  if (isEditable(el) && isVisible(el)) {
   
  if   (lastActiveComposer !== el) alert('in paste listener ,   lastActiveComposer !== el  ')    ;
    lastActiveComposer = el;
    requestAnimationFrame(() => {
      lastComposerText = getText(el);
    });
  }
});
  // ---why u do not do it like this   ?


    
    
    
    
 
    
    
//if (!platform)
   if (1) {
    chrome.storage.local.get("sideRoutes", (bag) => {
      const rules = Array.isArray(bag.sideRoutes) ? bag.sideRoutes : [];
      const findRouteHit = (routeRules) => routeRules.find((item) => String(item.text || "").split(/\r?\n/).some((line) => {
        const m = line.trim().match(/^onMsg:(\S+)/i);
        return m && location.href.startsWith(m[1]);
      }));
       hit = findRouteHit(rules);
      if (!hit) { resolveRouteReady(); return; }
        platform = hit.id;
        resolveRouteReady();
      // Optional per-route ancestor filters:
      //   wldiv:token, div.classPart, div#idPart
      //   bldiv:token, div.classPart, div#idPart
      // Case-insensitive substring matching; blacklist always overrides whitelist.
      function parseAncestorFilterTerms(prefix) {
        const terms = [];
        for (const rawLine of String(hit && hit.text || "").split(/\r?\n/)) {
          const m = rawLine.trim().match(new RegExp("^" + prefix + "\\s*:\\s*(.*)$", "i"));
          if (!m) continue;
          for (const part of m[1].split(",")) {
            const value = part.trim();
            if (value) terms.push(value);
          }
        }
        return terms;
      }

      let whiteAncestorTerms = parseAncestorFilterTerms("wldiv");
      let blackAncestorTerms = parseAncestorFilterTerms("bldiv");

      // sendbtnidentitydiv_kw_and:<kw1> <kw2> ...
      // Multiple lines allowed: AND within a line, OR across lines.
      function parseSendBtnIdentityDivKwAnd() {
        const groups = [];
        for (const rawLine of String(hit && hit.text || "").split(/\r?\n/)) {
          const m = rawLine.trim().match(/^sendbtnidentitydiv_kw_and\s*:\s*(.*)$/i);
          if (!m) continue;
          const kws = m[1].toLowerCase().split(/\s+/).filter(Boolean);
          if (kws.length) groups.push(kws);
        }
        return groups;
      }
      let sendBtnIdentityDivKwGroups = parseSendBtnIdentityDivKwAnd();

      // Keep this already-open page in sync when sideRoutes / wldiv / bldiv
      // are edited in chrome.storage.local. No page refresh is needed.
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== "local" || !changes.sideRoutes) return;
        const latestRules = Array.isArray(changes.sideRoutes.newValue)
          ? changes.sideRoutes.newValue
          : [];
        hit = findRouteHit(latestRules);
        whiteAncestorTerms = parseAncestorFilterTerms("wldiv");
        blackAncestorTerms = parseAncestorFilterTerms("bldiv");
        sendBtnIdentityDivKwGroups = parseSendBtnIdentityDivKwAnd();
      });
      
      
function nextAncestor(node) {
  if (node.parentElement) return node.parentElement;
  const root = node.getRootNode && node.getRootNode();
  if (root && root.host) return root.host;   // leave the shadow tree
  return null;
}
function chain(el) {
  const out = [];
  for (let n = el; n && n !== document.documentElement; n = nextAncestor(n)) {
    if (n instanceof Element) out.push(n.localName + (n.id ? "#" + n.id : ""));
  }
  return out.join(" > ");
}




function ancestorTermMatches_new(el, rawTerm) {
  const term = String(rawTerm || "").trim().toLowerCase();
  if (!term) return false;
  let mode = "tag";
  let needle = term;
  if (/^div\.id:/i.test(term)) { mode = "id"; needle = term.slice(7); }
  else if (/^div\./i.test(term)) { mode = "class"; needle = term.slice(4); }
  else if (/^div#/i.test(term)) { mode = "id"; needle = term.slice(4); }
  if (!needle) return false;

  for (let node = el; node && node !== document.documentElement; node = nextAncestor(node)) {
    if (!(node instanceof Element)) continue;
    const tag = String(node.localName || node.tagName || "").toLowerCase();
    if (mode === "class") {
      const classes = typeof node.className === "string" ? node.className : (node.getAttribute("class") || "");
      if (tag === "div" && classes.toLowerCase().includes(needle)) return true;
    } else if (mode === "id") {
      if (tag === "div" && String(node.id || "").toLowerCase().includes(needle)) return true;
    } else if (tag.includes(needle)) {
      return true;
    }
  }
  return false;
}
      function ancestorTermMatches(el, rawTerm) {
        const term = String(rawTerm || "").trim().toLowerCase();
        if (!term) return false;
        let mode = "tag";
        let needle = term;

        // div.names means class substring "names" on a DIV.
        // div#search (or div.id:search) means id substring "search" on a DIV.
        if (/^div\.id:/i.test(term)) {
          mode = "id";
          needle = term.slice(7);
        } else if (/^div\./i.test(term)) {
          mode = "class";
          needle = term.slice(4);
        } else if (/^div#/i.test(term)) {
          mode = "id";
          needle = term.slice(4);
        }
        if (!needle) return false;

        for (let node = el && el.parentElement; node && node !== document.documentElement; node = node.parentElement) {
          const tag = String(node.localName || node.tagName || "").toLowerCase();
          if (mode === "class") {
            const classes = typeof node.className === "string" ? node.className : (node.getAttribute("class") || "");
            if (tag === "div" && classes.toLowerCase().includes(needle)) return true;
          } else if (mode === "id") {
            if (tag === "div" && String(node.id || "").toLowerCase().includes(needle)) return true;
          } else if (tag.includes(needle)) {
            return true;
          }
        }
        return false;
      }

      function passesAncestorFilters(el) {
        if (!el) return false;
        if (blackAncestorTerms.some((term) => ancestorTermMatches(el, term))) return false;
       // if (whiteAncestorTerms.length && !whiteAncestorTerms.some((term) => ancestorTermMatches(el, term))) return false;
        return true;
      }

      // sendbtnidentitydiv_kw_and: the click qualifies as a "send" when ANY div on the
      // click's composed path has a className containing ALL keywords of ANY directive line.
      function matchesSendBtnIdentityDiv(e) {
        if (!sendBtnIdentityDivKwGroups.length) return false;
        const path = e.composedPath ? e.composedPath() : [e.target];
        return path.some((node) => {
          if (!(node instanceof HTMLDivElement)) return false;
          const cls = typeof node.className === "string" ? node.className.toLowerCase() : "";
          return !!cls && sendBtnIdentityDivKwGroups.some((kws) => kws.every((kw) => cls.includes(kw)));
        });
      }
    if (flags.flag1) alert("this only appears for 3rd site: hit's val is " + (hit.text || ""));
 
 
 
 

      
      document.addEventListener("keydown",   (e) => {
        if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
        if (!hit) return;
        platform = hit.id;
        const target = e.target;
        const el = target instanceof HTMLElement && isEditable(target) && isVisible(target)
          ? target
          : findComposer();
          
          //console.log("chat logger content.js chain bldiv", whiteAncestorTerms, "chain", chain(el));
          
                const text = getText(el);
          if (document.activeElement === lastActiveComposer)    if (text==="haha"||text==="") alert ('  3RD ENTER:test for text is empty or haha     ');
          
         if (flags.flag1)  if (document.activeElement !== lastActiveComposer) alert ('for curr pressed key document.activeElement  !== lastActiveComposer' );
        // if (document.activeElement !== lastActiveComposer) return;
        if (flags.flag1)  alert('enterkey path for 3rd site is ' + (text || ""));
        
        
       if (flags.flag2)   if (!el ) alert ('el fail , text:  '+getText(el) );
        if (!el ) return;
       if (flags.flag2)   if ( !passesAncestorFilters(el)) alert ('passesAncestorFilters fail (comment out this or do not check flag2 checkbox, to skip this )   , text:  '+getText(el) );
        if (!passesAncestorFilters(el)) return;

  
       
       
       
        if (!text && !hasPending()) return;
        const loggedText = takeAttachmentLogText(text);
        const u = new URL(location.href);
        const convId = getConversationId();
        //alert ( "content.js:   "+ "platform:"+hit.id+"convId:   "+convId+"url:   "+u.origin + u.pathname + u.search+"    text:    "+text);
        //console.log ( "content.js:  enterpath "+ "platform:"+hit.id+"convId:   "+convId+"url:   "+u.origin + u.pathname + u.search+"    text:    "+text);
     
        u.hash = "";
        
        //console.log( "calling logask() in enter path, text is : "    + text+'     logask enter',"enter");
        logAsk(loggedText+'     logask enter',"enter");
        //jcxn
       if (flags.flag3) console.log( `ORG enter path will be:   \nplatform ${hit.id}  conversationId: ${convId||u.pathname},  \nurl: ${u.origin + u.pathname + u.search},  \ntext: DD${text}DD`        );
        
        
        
       if (0) if (!convId) chrome.runtime.sendMessage({
          type: "log-ask",
          platform: hit.id,
          conversationId: convId||u.pathname,
          url: u.origin + u.pathname + u.search,
          title: document.title,
          text: loggedText+'other plat',
          logAsks: true,
          ts: Date.now(),
          nonce: Date.now() + "-extra"
        }, () => void chrome.runtime.lastError);
      
      
      },  true      );
      
      
      //add click listener for 3rd party site of  mouse click there .
    //document.addEventListener("mousedown",   async (e) => {   ---if i use "mouse-down"  herer it will intercept the click event , 
    document.addEventListener("click",   async (e) => {
  //console.log("[DEBUG] document click handler fired");
  //var isSend = getSendButton();
  
  

 // var sendbtn = getSendButton();
  
    //if (!sendbtn) if (bag.flag1)  alert('!sendbtn and goto eof');
   //if (!sendbtn)  return;
  
      const path = e.composedPath ? e.composedPath() : [e.target];
    //typeof e.composedPath === "function"
    //  ? e.composedPath()
    //  : [e.target];

  let isSend = false;
  let sendTrigger = "";

   isSend = path.some((el) => {
  if (!(el instanceof Element)) return false;

  const btn = el.closest("button");
  if (!(btn instanceof HTMLButtonElement)) return false;

  const testid = (btn.getAttribute("data-testid") || "").toLowerCase();
  const aria = (btn.getAttribute("aria-label") || "").toLowerCase();
  const text = (btn.textContent || "").trim().toLowerCase();




    testid.includes("send") &&console.log('   testid.includes("send")    ');
    aria.includes("send") &&console.log('    aria.includes("send")  ');
    aria.includes("submit")&&console.log('  aria.includes("submit")    ');
    testid.includes("submit") &&console.log('      testid.includes("submit")    ');
    testid.includes("chat-submit") &&console.log('  testid.includes("chat-submit")   ');
    testid.includes("groksend") &&console.log('     testid.includes("groksend")   ');
    text === "submit"&&console.log('   text === "submit"  ');
    text === "send" &&console.log('   text === "send"   ');
    (btn.type === "submit" && !!btn.closest("form"))&&console.log('   (btn.type === "submit" && !!btn.closest("form"))   ' );




  const matched =
      testid.includes("send") ||
      testid.includes("submit") ||
      aria.includes("send") ||
      aria.includes("submit") ||
      text === "send" ||
      text === "submit" 
    

  if (matched) {
    console.log("[2] MATCHED BUTTON", { btn, testid, aria, text });
  }

  return matched;
});

  if (!isSend && matchesSendBtnIdentityDiv(e)) {
    isSend = true;
    sendTrigger = "divkw";
  }
 
    //const bag = await chrome.storage.local.get(["flag1", "flag2", "flag3"]);
 

  if (!isSend)   if (flags.flag1) alert ("[DEBUG] Not a Send-button click in 3rd site");
  if (!isSend)   return;
  if (flags.flag1 && sendTrigger === "divkw") alert("[DEBUG] 3rd site: send triggered via sendbtnidentitydiv_kw_and rule");
  

  const liveComposer = findComposer();
  const liveText = liveComposer
    ? getComposerText(liveComposer)
    : "";
// for claude.ai site , liveText is just an "\n", so i just use mousedownText || lastComposerText instead .
  //const text =  liveText||mousedownText || lastComposerText;
  const text =  mousedownText || lastComposerText;
  


if (flags.flag2) {
  alert(
    "\nliveText is:" + ('prefix'+liveText+'postfix') +
    "\nmousedownText is: " + (mousedownText || "").split("\n")[0] +
    "\nlastComposerText is: " + (lastComposerText || "").split("\n")[0]+
    
    "\ngetComposerText(findComposer()); is: " +      (getComposerText(findComposer()) || "").split("\n")[0]+
    "\ngetText(findComposer()); is: " +      (getText(findComposer()) || "").split("\n")[0]
  );
}
 
  //console.log("[DEBUG] calling logAsk; text =", text);
  //logAsk(text, "send");
                  //const text = getText(el);
            if (text==="haha"||text==="") alert ('  3RD send button CLICK: test for text is empty or haha     ');
         if (!text && !hasPending()) return;
         const loggedText = takeAttachmentLogText(text);
         
          const u = new URL(location.href);
           const convId = getConversationId();
        u.hash = "";
        
          logAsk(loggedText+'     op click path',"extra");
            if (flags.flag3)   console.log ( "content.js:  op click path "+ "platform:"+hit.id+"convId:   "+convId+"url:   "+u.origin + u.pathname + u.search+"    text:    "+text);
        if (0) chrome.runtime.sendMessage({
          type: "log-ask",
          platform: hit.id,
          conversationId: convId||u.pathname,
          url: u.origin + u.pathname + u.search,
          title: document.title,
          text: loggedText+'     op click path',
          logAsks: true,
          ts: Date.now(),
          nonce: Date.now() + "-extra"
        }, () => void chrome.runtime.lastError);
  
  
  
  
  
  
}, true);
      
      
      
      
      
      
      
      
      
      
      
      
      
      
      
      
      
      
      
    });
    
  }   //---if (!platform)
// --------------------------------------------------
  // Manual sync: list / fetch sessions (restored from 0.3.7)
  // --------------------------------------------------
  function grokRoleOf(sender) {
    const s = String(sender || "").toLowerCase();
    if (s === "human" || s === "user") return "user";
    if (s === "assistant" || s === "bot" || s === "grok") return "assistant";
    return s || "unknown";
  }

  async function listGrokSessions(limit, range) {
    const out = [];
    let pageToken;
    while (out.length < limit) {
      const url = new URL("https://grok.com/rest/app-chat/conversations");
      url.searchParams.set("pageSize", String(Math.min(30, limit - out.length)));
      if (pageToken) url.searchParams.set("pageToken", pageToken);
      const res = await fetch(url, { credentials: "include", headers: { accept: "application/json" } });
      if (!res.ok) throw new Error("grok list " + res.status);
      const data = await res.json();
      let reachedOlderThanRange = false;
      for (const c of data.conversations || []) {
        if (!c.conversationId) continue;
        const updatedAt = c.modifyTime || "";
        if (range && range.from && parseSessionTimestamp(updatedAt) > 0 && parseSessionTimestamp(updatedAt) < range.from) {
          reachedOlderThanRange = true;
          break;
        }
        out.push({
          id: c.conversationId,
          title: c.title || "(untitled)",
          createdAt: c.createTime || "",
          updatedAt,
          url: "https://grok.com/c/" + c.conversationId
        });
        if (out.length >= limit) break;
      }
      if (reachedOlderThanRange) break;
      pageToken = data.nextPageToken || undefined;
      if (!pageToken) break;
    }
    return out;
  }

  async function fetchGrokTurns(id) {
    const enc = encodeURIComponent(id);
    const opt = { credentials: "include", headers: { accept: "application/json" } };
    const detailRes = await fetch("https://grok.com/rest/app-chat/conversations_v2/" + enc, opt);
    if (!detailRes.ok) throw new Error("conversations_v2 " + detailRes.status);
    const detail = await detailRes.json();
    const nodeRes = await fetch("https://grok.com/rest/app-chat/conversations/" + enc + "/response-node", opt);
    if (!nodeRes.ok) throw new Error("response-node " + nodeRes.status);
    const nodes = ((await nodeRes.json()).responseNodes || []);
    const responseIds = [...new Set(nodes.map((n) => n.responseId).filter(Boolean))];
    const loadRes = await fetch("https://grok.com/rest/app-chat/conversations/" + enc + "/load-responses", {
      method: "POST",
      credentials: "include",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({ responseIds })
    });
    if (!loadRes.ok) throw new Error("load-responses " + loadRes.status);
    const loaded = await loadRes.json();
    const byId = new Map((loaded.responses || []).map((r) => [r.responseId, r]));
    const turns = [];
    for (const rid of responseIds) {
      const r = byId.get(rid);
      if (!r) continue;
      const text = String(r.message || "").trim();
      if (!text) continue;
      const created = r.createTime ? Date.parse(r.createTime) : Date.now();
      turns.push({
        role: grokRoleOf(r.sender),
        text,
        responseId: rid,
        ts: Number.isFinite(created) ? created : Date.now()
      });
    }
    const conv = detail.conversation || detail || {};
    return {
      title: conv.title || document.title,
      url: "https://grok.com/c/" + id,
      turns
    };
  }

  async function listChatGPTSessions(limit, range) {
    const sess = await fetch("https://chatgpt.com/api/auth/session", {
      credentials: "include",
      headers: { accept: "application/json" }
    }).then((r) => r.json());
    const token = sess && sess.accessToken;
    if (!token) throw new Error("chatgpt no session token");
    const out = [];
    let offset = 0;
    while (out.length < limit) {
      const url = new URL("https://chatgpt.com/backend-api/conversations");
      url.searchParams.set("offset", String(offset));
      url.searchParams.set("limit", String(Math.min(28, limit - out.length)));
      url.searchParams.set("order", "updated");
      const res = await fetch(url, {
        credentials: "include",
        headers: { accept: "application/json", authorization: "Bearer " + token }
      });
      if (!res.ok) throw new Error("chatgpt list " + res.status);
      const data = await res.json();
      const items = data.items || [];
      let reachedOlderThanRange = false;
      for (const it of items) {
        if (!it.id) continue;
        const updatedAt = it.update_time || "";
        if (range && range.from && parseSessionTimestamp(updatedAt) > 0 && parseSessionTimestamp(updatedAt) < range.from) {
          reachedOlderThanRange = true;
          break;
        }
        out.push({
          id: it.id,
          title: it.title || "(untitled)",
          createdAt: it.create_time || "",
          updatedAt,
          url: "https://chatgpt.com/c/" + it.id
        });
        if (out.length >= limit) break;
      }
      if (reachedOlderThanRange) break;
      if (!items.length) break;
      offset += items.length;
    }
    return { token, out };
  }

  function chatgptMessageText(msg) {
    const content = msg && msg.content;
    if (!content) return "";
    if (typeof content === "string") return content;
    const parts = content.parts || [];
    return parts.map((p) => (typeof p === "string" ? p : (p && p.text) || "")).join("\n");
  }

  async function fetchChatGPTTurns(id, token) {
    const res = await fetch("https://chatgpt.com/backend-api/conversation/" + encodeURIComponent(id), {
      credentials: "include",
      headers: { accept: "application/json", authorization: "Bearer " + token }
    });
    if (!res.ok) throw new Error("chatgpt conversation " + res.status);
    const data = await res.json();
    const mapping = data.mapping || {};
    const turns = [];
    const nodes = Object.values(mapping);
    nodes.sort((a, b) => {
      const ta = (a.message && a.message.create_time) || 0;
      const tb = (b.message && b.message.create_time) || 0;
      return ta - tb;
    });
    for (const node of nodes) {
      const msg = node && node.message;
      if (!msg) continue;
      const role = msg.author && msg.author.role;
      if (role !== "user" && role !== "assistant") continue;
      const text = chatgptMessageText(msg).trim();
      if (!text) continue;
      turns.push({
        role,
        text,
        responseId: msg.id || node.id || "",
        ts: msg.create_time ? Math.round(msg.create_time * 1000) : Date.now()
      });
    }
    return { title: data.title || document.title, url: "https://chatgpt.com/c/" + id, turns };
  }

  // Registry of manual-sync fetching ways. Sync UI can ask for the list and pick one.
  const FETCHERS = {
    grok: {
      label: "Grok (listGrokSessions / fetchGrokTurns)",
      list: listGrokSessions,
      fetch: fetchGrokTurns
    },
    chatgpt: {
      label: "ChatGPT (listChatGPTSessions / fetchChatGPTTurns)",
      list: listChatGPTSessions,
      fetch: async function (id, token) {
        if (!token) {
          const sess = await fetch("https://chatgpt.com/api/auth/session", { credentials: "include", headers: { accept: "application/json" } }).then((r) => r.json());
          token = sess && sess.accessToken;
        }
        return fetchChatGPTTurns(id, token);
      }
    }
  };

  function resolveFetcher(requested) {
    if (requested && FETCHERS[requested]) return requested;
    // fallback: auto-detect from current platform or URL
    if (FETCHERS[platform]) return platform;
    const href = (location.href || "").toLowerCase();
    if (href.includes("grok") && FETCHERS.grok) return "grok";
    if ((href.includes("chatgpt") || href.includes("openai.com")) && FETCHERS.chatgpt) return "chatgpt";
    return null;
  }

  function parseSessionTimestamp(value) {
    if (value == null || value === "") return 0;
    if (typeof value === "number" || /^\d+(?:\.\d+)?$/.test(String(value))) {
      const n = Number(value);
      return n < 1e12 ? n * 1000 : n;
    }
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  function collectDomConversationLinks() {
    const found = new Map();
    const anchors = Array.from(document.querySelectorAll("a[href]"));
    for (const a of anchors) {
      let u;
      try { u = new URL(a.href, location.href); } catch (_) { continue; }
      const path = u.pathname;
      let id = "";
      if (sitePlatform === "chatgpt") {
        const m = path.match(/^\/(?:g\/[^/]+\/)?c\/([^/?#]+)/i);
        if (m) id = m[1];
      } else if (sitePlatform === "gemini") {
        const m = path.match(/^\/app\/([^/?#]+)/i);
        if (m) id = m[1];
      } else if (sitePlatform === "grok") {
        const m = path.match(/^\/(?:c|chat|conversation)\/([^/?#]+)/i);
        if (m) id = m[1];
      }
      if (!id) continue;
      const title = String(a.innerText || a.getAttribute("aria-label") || a.getAttribute("title") || "").trim();
      const key = platform + "|" + id;
      const old = found.get(key);
      if (!old || (title && (!old.title || title.length > old.title.length))) {
        found.set(key, {
          id,
          platform,
          title: title || id,
          createdAt: "",
          updatedAt: "",
          url: u.origin + u.pathname,
          source: "dom"
        });
      }
    }
    return found;
  }

  async function discoverDomConversations(simulateScroll) {
    if (!sitePlatform) throw new Error("Cannot determine the AI provider from this tab's hostname");
    const original = collectDomConversationLinks();
    if (!simulateScroll) return Array.from(original.values());

    // Find the most useful scrollable ancestor containing a conversation link.
    const firstLink = Array.from(document.querySelectorAll("a[href]")).find((a) => {
      try {
        const u = new URL(a.href, location.href);
        return sitePlatform === "chatgpt" ? /\/c\//.test(u.pathname) :
          sitePlatform === "gemini" ? /\/app\//.test(u.pathname) : /\/(?:c|chat|conversation)\//.test(u.pathname);
      } catch (_) { return false; }
    });
    let scroller = null;
    for (let el = firstLink; el && el !== document.body; el = el.parentElement) {
      if (el.scrollHeight > el.clientHeight + 80 && /(auto|scroll)/.test(getComputedStyle(el).overflowY)) {
        if (!scroller || el.scrollHeight > scroller.scrollHeight) scroller = el;
      }
    }
    if (!scroller) {
      scroller = Array.from(document.querySelectorAll("body *"))
        .filter((el) => el.scrollHeight > el.clientHeight + 120 && /(auto|scroll)/.test(getComputedStyle(el).overflowY))
        .sort((a, b) => b.scrollHeight - a.scrollHeight)[0] || null;
    }
    if (!scroller) return Array.from(original.values());

    const originalTop = scroller.scrollTop;
    let stableRounds = 0;
    let previousCount = original.size;
    try {
      for (let i = 0; i < 40; i++) {
        scroller.scrollTop = Math.min(scroller.scrollTop + Math.max(300, Math.floor(scroller.clientHeight * 0.8)), scroller.scrollHeight);
        await new Promise((resolve) => setTimeout(resolve, 300));
        for (const [key, row] of collectDomConversationLinks()) original.set(key, row);
        if (original.size === previousCount) stableRounds++; else stableRounds = 0;
        previousCount = original.size;
        if (stableRounds >= 4 || scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2) break;
      }
    } finally {
      scroller.scrollTop = originalTop;
    }
    return Array.from(original.values());
  }

  async function discoverTitleCandidates(msg) {
    // The custom route lookup is asynchronous; wait so local DB matching always
    // uses the same route ID that normal logging uses.
    await routeReady;
    if (msg.mode === "dom") return discoverDomConversations(!!msg.simulateScroll);
    const fid = resolveFetcher(msg.fetcher);
    if (sitePlatform && fid && sitePlatform !== fid) {
      throw new Error("The selected API fetcher (" + fid + ") does not match the active provider (" + sitePlatform + "). Switch to the matching AI account tab, or use DOM discovery on this page.");
    }
    const f = fid && FETCHERS[fid];
    if (!f || !f.list) {
      throw new Error("No API listing fetcher for this platform. Gemini currently supports DOM discovery; use Approach 2.");
    }
    const from = new Date(String(msg.dateFrom || "").slice(0, 10) + "T00:00:00").getTime();
    const to = new Date(String(msg.dateTo || "").slice(0, 10) + "T23:59:59.999").getTime();
    if (!Number.isFinite(from) || !Number.isFinite(to) || from > to) throw new Error("Invalid last-activity date range");
    const result = await f.list(10000, { from, to });
    const rows = Array.isArray(result) ? result : (result && result.out) || [];
    return rows.filter((row) => {
      const updated = parseSessionTimestamp(row.updatedAt);
      return updated > 0 && updated >= from && updated <= to;
    }).map((row) => ({ ...row, platform, source: "api" }));
  }

  chrome.runtime.onMessage.addListener((msg, _s, sendResponse) => {
    if (!msg || !msg.type) return;

    if (msg.type === "discover-title-candidates") {
      discoverTitleCandidates(msg)
        .then((rows) => sendResponse({ ok: true, rows, platform, sitePlatform, account: detectAccount() }))
        .catch((err) => sendResponse({ ok: false, error: String(err && err.message || err) }));
      return true;
    }

    if (msg.type === "get-fetchers") {
      routeReady.then(() => {
        const list = Object.keys(FETCHERS).map(function (id) {
          return { id: id, label: FETCHERS[id].label || id };
        });
        const suggested = resolveFetcher(null);
        sendResponse({ ok: true, fetchers: list, suggested: suggested, platform: platform, sitePlatform: sitePlatform });
      });
      return true;
    }

    if (msg.type === "list-sessions") {
      (async () => {
        const to = msg.to || 10;
        const fid = resolveFetcher(msg.fetcher);
        const f = fid && FETCHERS[fid];
        if (!f || !f.list) {
          sendResponse({ ok: false, error: "no list fetcher for " + (msg.fetcher || platform || "unknown") });
          return;
        }
        const result = await f.list(to);
        // listChatGPTSessions returns { token, out }; others return the array directly
        const rows = Array.isArray(result) ? result : (result && result.out) || [];
        const token = (result && result.token) || "";
        sendResponse({ ok: true, platform: fid, rows: rows, token: token, account: detectAccount() });
      })().catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }

    if (msg.type === "fetch-session") {
      (async () => {
        const fid = resolveFetcher(msg.fetcher);
        const f = fid && FETCHERS[fid];
        if (!f || !f.fetch) {
          sendResponse({ ok: false, error: "no fetch fetcher for " + (msg.fetcher || platform || "unknown") });
          return;
        }
        const pack = await f.fetch(msg.id, msg.token);
        sendResponse({ ok: true, platform: fid, ...pack });
      })().catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }
  });






  //const STAMP_CLASS = "ai-ts-stamp";
  //let settings = { showStamps: true, logAsks: true, logSeenAsks: true, logSeenAnswers: true, showSeenDebug: true };






  // --------------------------------------------------
  // Hold asks until a real conversation id appears (from content-1.3 bindHeld)
  // --------------------------------------------------
  let lastSavedText = "";
  let lastSavedAt = 0;
  const heldAsks = [];
  const settledPending = new Set(); // texts committed as pending after 20s; never rebind
  let knownId = "";
  let lastSyncedTitle = "";
  const BIND_MS = 11000;


  setInterval(() => {
     
    logSeenBubbles();
  }, 800);




  if (1)  window.addEventListener("message", (e) => {
  if (1) return;
  //if (!flags.flag3) return;

 //e.data.source !== "ai-chat-logger"
  if (e.source !== window || !e.data || e.data.source !== "ai-chat-logger") return;

  const id = e.data.id || getConversationId() || knownId;

  if (e.data.id && !getConversationId()) bindHeld(e.data.id, e.data.title);
  else if (e.data.id) knownId = e.data.id;

  if (e.data.title) syncTitle(id, e.data.title);
     if (0) console.log(
    " [acl38A    ]:    from addEventListener message (),   and e.data.title,  e.data.source is : ",
    
    e.data.title
  );
  
    console.log(
    " [acl38B    ]:    from addEventListener message (), id and e.data.title,  e.data.source is : ",
    id,
    e.data.title, e.data.source
  );

});

    if (0) window.addEventListener("pagehide", () => {
    const id = getConversationId();
    if (id) {
      bindHeld(id);
      return;
    }
    for (const ask of heldAsks.splice(0, heldAsks.length)) settlePending(ask);
  });

  setInterval(() => {
    const id = getConversationId();
    if (id && heldAsks.length) bindHeld(id);
    else if (id && id !== knownId) {
      knownId = id;
      //syncTitle(id, document.title);
      // console.log ("syncTitle(id, document.title); called from setInterval(), id and document.title is : " , id, document.title);
      
      
      // Only still-held asks (under 20s) may move. Timed-out pending stay pending.
    }
    heldAsks.slice().forEach((ask) => {
      if (Date.now() - ask.at > BIND_MS && !getConversationId()) {
        const i = heldAsks.indexOf(ask);
        if (i >= 0) heldAsks.splice(i, 1);
        settlePending(ask);
      }
    });
    //logSeenBubbles();
  }, 800);



  return;




  function pad(n) { return String(n).padStart(2, "0"); }
  function formatStamp(d) {
    d = d instanceof Date ? d : new Date(d);
    return {
      date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
      time: `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
    };
  }
  function normalizeAsk2(text) {
    return String(text || "").replace(/\s+/g, " ").trim();
  }
  function normalizeAsk(text) {
    return String(text || "").replace(/\n+/g, "\n").trim();
  }



//    const href = location.href;

//    /gemini\.google\.com/i.test(href)

//     /chatgpt\.com|openai\.com/i.test(href)

 //       /grok\.com|x\.com/i.test(href)
function getConversationId() {
  const href = location.href;
  const u = new URL(href);
  const hostname = (u.hostname || "").toLowerCase();

  // User can add more
  const specialSites = ["chatgpt.com", "notebook.google.com", "kimi.", "gemini", "grok", "qwen", "claude"];
  const isSpecial = specialSites.some(tok => hostname.includes(tok));

  // Find the 3rd "/"
  let count = 0;
  let start = -1;
  for (let i = 0; i < href.length; i++) {
    if (href[i] === "/") {
      count++;
      if (count === 3) {
        start = i + 1;   // start after the 3rd "/"
        break;
      }
    }
  }

  if (start === -1) {
    // fewer than 3 slashes
    return isSpecial ? "" : (u.host || "");
  }

  // Cut at first "?" or end of string
  let end = href.indexOf("?", start);
  if (end === -1) end = href.length;

  const part = href.substring(start, end);

  if (isSpecial) {
    //return part || "";
            if (part.includes('local-chatgpt'))  return "";
            if (part.includes('chat/p'))  return "";
            if (part.length <= 5) return "";
    return part;
  } else {
    // other sites: same extraction, fallback to host if empty
    return part || u.host || "";
  }
}



function getConversationId_part() {
  const href = location.href;
  const u = new URL(href);
  const hostname = (u.hostname || "").toLowerCase();

  const specialSites = ["chatgpt.com", "notebook.google.com", "gemini", "grok", "qwen", "claude"];
  const isSpecial = specialSites.some(tok => hostname.includes(tok));

  // Match: after the 3rd "/" up to the first "?" or end of string
  // ^(?:[^/]*/){3}   → skip the first 3 slashes
  // ([^?]*)          → capture everything until ? or end
  const match = href.match(/^(?:[^/]*\/){3}([^?]*)/);
  const part = match ? match[1] : "";

  if (isSpecial) {
    //return part || "";
        if (part.length <= 5) return "";
    return part;
  } else {
    return part || u.host || "";
  }
}

function getConversationId_lastpart() {
  const href = location.href;
  const u = new URL(href);
  const hostname = (u.hostname || "").toLowerCase();

  const specialSites = ["chatgpt.com", "notebook.google.com", "gemini", "grok", "qwen", "claude"];
  const isSpecial = specialSites.some(tok => hostname.includes(tok));

  const m = href.split(/[?#]/)[0].match(/\/([^\/]+)\/?$/);
  const part = m ? m[1] : "";

  if (isSpecial) {
    // special sites: ignore very short segments
    if (part.length <= 5) return "";
    return part;
  } else {
    // other sites: same extraction, fallback to host if empty
    return part || u.host || "";
  }
}



  function getConversationId_original1() {
    const path = location.pathname || "";
    const u = new URL(location.href);
    const href = location.href;
    u.searchParams.delete("rid");
    u.searchParams.delete("ridx");
    let m;
    if (/chatgpt\.com|openai\.com/i.test(href)) {
      m = path.match(/^\/c\/([^/?#]+)/i) || path.match(/^\/g\/[^/]+\/c\/([^/?#]+)/i);
      if (m) return m[1];
    } else if (/gemini\.google\.com/i.test(href)) {
      m = path.match(/^\/app\/([^/?#]+)/i) || path.match(/^\/u\/\d+\/app\/([^/?#]+)/i);
      if (m) return m[1];
    } else if (/grok\.com|x\.com/i.test(href)) {
      m = path.match(/^\/(?:chat|c|conversation)\/([^/?#]+)/i);
      if (m) return m[1];
      m = path.match(/^\/i\/grok\/([^/?#]+)/i);
      if (m) return m[1];
      m = path.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
      if (m) return m[1];
    }
    //if (/google\.com/i.test(href)) return u.host
    
    
    for (const key of ["chat", "cid", "conversation", "conversationId", "c"]) {
      if (u.searchParams.get(key)) return u.searchParams.get(key);
    }
    //return "";
    return u.search? u.host+"search":u.host;
  }

  function looksLikeEmail(s) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(s || "").trim());
  }

  function detectAccount() {
    const candidates = [];
    const push = (s) => {
      s = String(s || "").replace(/\s+/g, " ").trim();
      if (!s || s.length > 80) return;
      candidates.push(s);
    };

    if (platform === "chatgpt") {
      document.querySelectorAll("[data-testid='accounts-profile-button'], button[aria-label*='@'], img[alt*='@']").forEach((el) => {
        push(el.getAttribute("aria-label"));
        push(el.getAttribute("alt"));
      });
      document.querySelectorAll("nav button, header button, [data-testid*='account'], [data-testid*='profile']").forEach((el) => {
        push(el.getAttribute("aria-label"));
        const t = (el.innerText || "").trim();
        if (looksLikeEmail(t) || /^@/.test(t)) push(t);
      });
    } else if (platform === "gemini") {
      document.querySelectorAll("img[alt], a[aria-label], button[aria-label]").forEach((el) => {
        const a = el.getAttribute("aria-label") || el.getAttribute("alt") || "";
        if (/google account|@/i.test(a)) push(a);
      });
      document.querySelectorAll("[data-email], [data-user-email]").forEach((el) => {
        push(el.getAttribute("data-email") || el.getAttribute("data-user-email"));
      });
    } else if (platform === "grok") {
      document.querySelectorAll('a[href^="/"], [data-testid="SideNav_AccountSwitcher_Button"], [data-testid="DashButton_ProfileIcon_Link"]').forEach((el) => {
        push(el.getAttribute("aria-label"));
        const href = el.getAttribute("href") || "";
        const m = href.match(/^\/([A-Za-z0-9_]{1,30})$/);
        if (m && !/^(home|explore|search|i|notifications|messages|compose|settings|grok|chat)$/i.test(m[1])) {
          push("@" + m[1]);
        }
      });
    }

   // let email = "";

    for (const c of candidates) {
      const em = c.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
      if (em && !email) email = em[0];
      const cleaned = c.replace(/google account[:\s]*/i, "").replace(/\s*\(.*@.*\).*/, "").trim();
      if (!name && cleaned && !looksLikeEmail(cleaned) && cleaned.length >= 2 && cleaned.length < 48) {
        if (!/^(menu|settings|profile|account|open|close|send|new chat)$/i.test(cleaned)) name = cleaned;
      }
    }
    if (email && name) return `${name} / ${email}`;
    return email || name || "";
  }

  function titledWithAccount(title, account) {
    title = String(title || "").trim();
    account = String(account || "").trim();
    if (!account) return title;
    const prefix = `[${account}] `;
    if (title.startsWith(prefix)) return title;
    if (title.includes(account)) return title;
    return prefix + (title || "");
  }

  function queryUserMessages() {
    const found = [];
    const add = (list) => { for (const el of list) found.push(el); };
    if (platform === "chatgpt") {
      add(document.querySelectorAll('[data-message-author-role="user"]'));
      add(document.querySelectorAll(".user-message-bubble-color"));
    } else if (platform === "gemini") {
      add(document.querySelectorAll("user-query, .query-text, .user-query"));
    } else {
      add(document.querySelectorAll('[data-message-author-role="user"]'));
      document.querySelectorAll("div.message-bubble, [class*='message-bubble']").forEach((b) => {
        const parent = b.parentElement;
        const cls = String((parent && parent.className) || "") + " " + String(b.className || "");
        if (/items-end|justify-end|self-end/.test(cls)) found.push(b);
      });
    }
    const seen = new Set();
    return found.filter((el) => { if (seen.has(el)) return false; seen.add(el); return true; });
  }

  function messageText(el) {
    return normalizeAsk(el.innerText || el.textContent || "");
  }

  function pickHost(el) {
    const candidates = [];
    let n = el;
    for (let i = 0; i < 8 && n; i++) { candidates.push(n); n = n.parentElement; }
    let painted = null;
    let scoreBest = -1;
    for (const c of candidates) {
      if (!(c instanceof HTMLElement)) continue;
      const r = c.getBoundingClientRect();
      if (r.width < 40 || r.height < 12) continue;
      const cs = getComputedStyle(c);
      const bg = cs.backgroundColor || "";
      const opaque = /rgba?\(/.test(bg) && !/,\s*0(?:\.0+)?\s*\)$/.test(bg);
      const cls = String(c.className || "");
      if (!(opaque || /bubble|query-text|user-message/i.test(cls))) continue;
      const score = (opaque ? 1000 : 0) + Math.max(0, 800 - r.width);
      if (score > scoreBest) { painted = c; scoreBest = score; }
    }
    return painted || el;
  }

  function getLayer() {
    let layer = document.getElementById("ai-ts-layer");
    if (!layer) {
      layer = document.createElement("div");
      layer.id = "ai-ts-layer";
      (document.body || document.documentElement).appendChild(layer);
    }
    return layer;
  }

  let nidSeq = 1;
  const stampBoxes = new Map();

  function clearAllStamps() {
    stampBoxes.clear();
    const layer = document.getElementById("ai-ts-layer");
    if (layer) layer.replaceChildren();
    document.querySelectorAll("[data-ai-ts-nid]").forEach((el) => el.removeAttribute("data-ai-ts-nid"));
  }

  function ensureNid(el) {
    let id = el.getAttribute("data-ai-ts-nid");
    if (!id) {
      id = String(nidSeq++);
      el.setAttribute("data-ai-ts-nid", id);
    }
    return id;
  }

  function writeStampBox(box, when) {
    const { date, time } = formatStamp(when);
    box.innerHTML = `<span class="ai-ts-date">${date}</span><span class="ai-ts-time">${time}</span>`;
    box.dataset.ts = String(when);
  }

  function placeBox(box, hostEl) {
    const r = hostEl.getBoundingClientRect();
    if (r.width < 8 || r.height < 8) { box.style.display = "none"; return; }
    box.style.display = "block";
    const w = box.offsetWidth || 110;
    if (r.left - w - 8 < 8) {
      box.style.transform = "none";
      box.style.left = Math.round(r.left + 4) + "px";
      box.style.top = Math.round(r.top + 4) + "px";
    } else {
      box.style.transform = "translate(-100%, 0)";
      box.style.left = Math.round(r.left - 6) + "px";
      box.style.top = Math.round(r.top) + "px";
    }
  }

  function attachStamp(el, when) {
    const hostEl = pickHost(el);
    const nid = ensureNid(el);
    let box = stampBoxes.get(nid);
    if (!box || !box.isConnected) {
      box = document.createElement("div");
      box.className = STAMP_CLASS;
      getLayer().appendChild(box);
      stampBoxes.set(nid, box);
    }
    writeStampBox(box, when);
    placeBox(box, hostEl);
  }


  function loadConvAsks(convId) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage({ type: "get-asks", platform, conversationId: convId }, (res) => {
        if (chrome.runtime.lastError) { resolve([]); return; }
        const rows = (res && res.rows) || [];
        resolve(
          rows
            .filter((r) => r.platform === platform && r.conversationId === convId)
            .sort((a, b) => a.ts - b.ts)
        );
      });
    });
  }

  function stampAll() {
    if (!settings.showStamps) {
      clearAllStamps();
      return;
    }
    const conv = getConversationId();
    if (conv !== loadedConv) {
      loadedConv = conv;
      convStampReady = false;
      convStampList = [];
      clearAllStamps();
      if (conv) {
        loadConvAsks(conv).then((rows) => {
          if (loadedConv !== conv) return;
          convStampList = rows;
          convStampReady = true;
          stampAll();
        });
      } else {
        convStampReady = true;
      }
      if (conv) return;
    }
    const used = new Set();
    const liveNids = new Set();
    for (const el of queryUserMessages()) {
      const text = messageText(el);
      if (!text) continue;
      let when = null;
      for (let i = 0; i < convStampList.length; i++) {
        if (used.has(i)) continue;
        if (normalizeAsk(convStampList[i].text) === text) {
          when = convStampList[i].ts;
          used.add(i);
          break;
        }
      }
      const nid = el.getAttribute("data-ai-ts-nid");
      const existing = nid ? stampBoxes.get(nid) : null;
      if (existing && existing.isConnected) {
        if (when) writeStampBox(existing, when);
        placeBox(existing, pickHost(el));
        liveNids.add(nid);
        continue;
      }
      if (!when) {
        if (!convStampReady && conv) continue;
        when = Date.now();
      }
      attachStamp(el, when);
      liveNids.add(el.getAttribute("data-ai-ts-nid"));
    }
    for (const [nid, box] of [...stampBoxes.entries()]) {
      if (!liveNids.has(nid)) {
        box.remove();
        stampBoxes.delete(nid);
      }
    }
  }

  // --------------------------------------------------
  // Composer helpers (v1.5 style)
  // --------------------------------------------------
  function isVisible(el) {
    if (!(el instanceof HTMLElement)) return false;
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.display !== "none" && s.visibility !== "hidden";
  }

  function isEditable(el) {
    return el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement || el.isContentEditable;
  }

  function getSendButton() {
    const selectors = [
      'button[data-testid*="send"]',
      'button[aria-label*="Send" i]',
      'button[aria-label="Submit"]',
      'button[aria-label="Send"]',
            'button[aria-label="Search"]',
      'button[aria-label="search"]',
      'button[data-testid="chat-submit"]',
      'button[data-testid="grokSendButton"]',
      'button[data-testid*="submit"]',
      'button[type="submit"]'
    ];
    for (const sel of selectors) {
      const candidates = [...document.querySelectorAll(sel)];
      const found = candidates.find((el) => {
        const btn = el.closest("button") || el;
        return btn instanceof HTMLElement && isVisible(btn) && !btn.disabled;
      });
      if (found) return found.closest("button") || found;
    }
    return null;
  }

  function findComposer() {
    if (lastActiveComposer && isVisible(lastActiveComposer) && isEditable(lastActiveComposer)) {
      return lastActiveComposer;
    }

    const sendButton = getSendButton();
    if (sendButton) {
      let node = sendButton.parentElement;
      while (node && node !== document.body && node !== document.documentElement) {
        const candidates = [
          ...node.querySelectorAll('[contenteditable="true"], textarea, input, .tiptap.ProseMirror')
        ].filter((el) => isEditable(el) && isVisible(el) && !el.closest("#peek-box"));

        if (candidates.length) {
          const b = sendButton.getBoundingClientRect();
          const bx = b.left + b.width / 2;
          const by = b.top + b.height / 2;
          candidates.sort((a, b) => {
            const ra = a.getBoundingClientRect();
            const rb = b.getBoundingClientRect();
            const da = (bx - Math.max(ra.left, Math.min(bx, ra.right))) ** 2 +
                       (by - Math.max(ra.top, Math.min(by, ra.bottom))) ** 2;
            const db = (bx - Math.max(rb.left, Math.min(bx, rb.right))) ** 2 +
                       (by - Math.max(rb.top, Math.min(by, rb.bottom))) ** 2;
            return da - db;
          });
          return candidates[0];
        }
        node = node.parentElement;
      }
    }

    const selectors = {
      chatgpt: ["#prompt-textarea", '[data-testid="composer-text-input"]', 'textarea[placeholder*="Ask"]'],
      gemini: ["rich-textarea .ql-editor", '[aria-label="Enter a prompt here"]', '[contenteditable="true"]'],
      grok: [
        '[data-testid="grokInput"]',
        'textarea[aria-label="Ask Grok anything"]',
        'textarea[placeholder="Ask anything"]',
        ".tiptap.ProseMirror[contenteditable='true']",
        '[contenteditable="true"][role="textbox"]'
      ]
    };
    for (const sel of selectors[platform] || []) {
      const el = document.querySelector(sel);
      if (el && isVisible(el)) return el;
    }
    const a = document.activeElement;
    if (a && isEditable(a) && isVisible(a)) return a;
    return null;
  }

  function getComposerText(el) {
    if (!el) return "";
    if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) return el.value || "";
    return (el.innerText || el.textContent || "").replace(/\u00a0/g, " ");
  }

  function attachComposerListeners(el) {
    if (!el || el._dbgAttached) return;
    el._dbgAttached = true;

    el.addEventListener("focus", () => {
      lastActiveComposer = el;
    });

    el.addEventListener("input", () => {
      lastActiveComposer = el;
      lastComposerText = getComposerText(el);
    });

    // Re-read after paste
    el.addEventListener("paste", () => {
      lastActiveComposer = el;
      setTimeout(() => {
        lastComposerText = getComposerText(el);
      }, 0);
    });
  }

  function ensureComposerAttached() {
    const el = findComposer();
    if (el) attachComposerListeners(el);
  }
 // ensureComposerAttached();
 // setInterval(ensureComposerAttached, 1000);




  function getText(el) {
    if (!el) return "";
    if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
      return el.value || "";
    }
    return (el.innerText || el.textContent || "").replace(/\u00a0/g, " ");
  }







  function settlePending(ask) {
    settledPending.add(String(ask.text || "").replace(/\s+/g, " ").trim());
    postLog("pending:" + ask.at, ask.text, ask.ts, ask.account, ask.source);
  }

  function isGenericTitle(raw) {
    const bare = cleanTitle(raw).replace(/^\[[^\]]+\]\s*/, "").toLowerCase();
    return !bare || /^(grok|chatgpt|gemini|google gemini|new chat|untitled)$/.test(bare);
  }

  function postLog(conversationId, raw, ts, account, source) {
    const title = titledWithAccount(cleanTitle(document.title), account);
    if (settings.logAsks && raw) convStampList.push({ text: raw, ts, conversationId });
    chrome.runtime.sendMessage({
      type: "log-ask",
      platform,
      conversationId,
      url: sessionUrl(conversationId),
      title,
      account,
      text: settings.logAsks ? raw : "",
      source: source || "unknown",
      logAsks: settings.logAsks,
      ts,
      nonce: ts + "-" + (source || "x")
    }, () => void chrome.runtime.lastError);
  }

  function syncTitle(conversationId, rawTitle) {
    if (!conversationId || String(conversationId).startsWith("pending:")) return;
    const title = cleanTitle(rawTitle || document.title);
    if (!title || isGenericTitle(title)) return;
    const key = conversationId + "\n" + title;
    if (key === lastSyncedTitle) return;
    lastSyncedTitle = key;
    chrome.runtime.sendMessage({
      type: "sync-title",
      platform,
      conversationId,
      url: sessionUrl(conversationId),
      title: titledWithAccount(title, detectAccount()),
      account: detectAccount(),
      titleSync: true,
      ts: Date.now()
    }, () => void chrome.runtime.lastError);
  }

  function rebindPending(conversationId, texts) {
    const live = (texts || []).filter((t) => !settledPending.has(String(t || "").replace(/\s+/g, " ").trim()));
    if (!live.length) return;
    chrome.runtime.sendMessage({
      type: "rebind-pending",
      platform,
      conversationId,
      url: sessionUrl(conversationId),
      title: titledWithAccount(cleanTitle(document.title), detectAccount()),
      account: detectAccount(),
      texts: live,
      ts: Date.now()
    }, () => void chrome.runtime.lastError);
  }

  function bindHeld(id, title) {
    if (!id || String(id).startsWith("pending:")) return;
    knownId = id;
    const batch = heldAsks.splice(0, heldAsks.length);
    for (const ask of batch) postLog(id, ask.text, ask.ts, ask.account, ask.source);
    rebindPending(id, batch.map((ask) => ask.text));
    syncTitle(id, title || document.title);
    console.log ("syncTitle(id, title || document.title) called from bindHeld (), id and title is : " , id , title);
    loadedConv = "";
  }

  // --------------------------------------------------
  // logAsk (called only from Enter and Send)
  // --------------------------------------------------
  function logAsk(text, source) {
    //console.log ("in logAsk() entrance"  )
    text = normalizeAsk(text);
    if (!text) return;
    const now = Date.now();
    //if (text === lastSavedText && now - lastSavedAt < 800) return;
    //if (text === lastSavedText && now - lastSavedAt < 0) return;
    if (text === lastSavedText && now - lastSavedAt < 0) return;
    lastSavedText = text;
    lastSavedAt = now;
    const account = detectAccount();
    const id = getConversationId();
    if (id) {
      knownId = id;
      postLog(id, text, now, account, source);
      return;
    }
    //if (flags.flag3) console.log ("in logAsk() line before heldAsks.push  , " ,text,  now, account,  now,  source || "unknown")
    heldAsks.push({ text, ts: now, account, at: now, source: source || "unknown" });
  }



  // --------------------------------------------------
  // Enter key → logAsk
  // --------------------------------------------------
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    const el = lastActiveComposer || findComposer();
    if (!el) return;
    const target = e.target;
//    if (!(target instanceof Node)) return;
   // if (target !== el && !el.contains(target)) return;

    const text =   getComposerText(el);
    logAsk(text, "enter");
  }, true);

  // --------------------------------------------------
  // Send / Submit click → logAsk (prefers mousedownText)
  // --------------------------------------------------
  document.addEventListener("click", async (e) => {
    const path = e.composedPath ? e.composedPath() : [e.target];
    const isSend = path.some((el) => {
      if (!(el instanceof Element)) return false;
      const btn = el.closest("button") || el;
      if (!(btn instanceof HTMLElement)) return false;
      const testid = (btn.getAttribute("data-testid") || "").toLowerCase();
      const aria = (btn.getAttribute("aria-label") || "").toLowerCase();
      const text = (btn.textContent || "").trim().toLowerCase();
      return (
        testid.includes("send") ||
        aria.includes("send") ||
        aria.includes("submit") || aria.includes("Submit") ||
                aria.includes("Search") ||
        aria.includes("search") ||
        testid.includes("submit") || testid.includes("Submit") ||
        testid.includes("chat-submit") ||
        testid.includes("groksend") ||
        text === "submit" ||
        text === "send" ||
        (btn.type === "submit" && btn.closest("form"))
      );
    });
    
     //  const bag = await chrome.storage.local.get(["flag1", "flag2", "flag3"]);
     //caution: keep in mind , we can in this listener write :  if we do not use 'await' syntax , we can use either"async (e) or (e)"  ; but if we use "const bag = await chrome.storage.local.get(" in side this listener, 
     //   then in case in the text input bar there is non empty user input ,  the  clause below the   "const bag = await chrome.storage.local.get",   say  , "getComposerText(findComposer()"  will return just an empty string due to the async operation, only the mousedownText will not be empty ---or u solve that by first save that result in a buffer ,and then use "const bag = await chrome.storage.local.get(" in side this listener, and then 'alert (buffer)'
     
     
     
     const bag = await chrome.storage.local.get(["flag1", "flag2", "flag3"]);
    if (!isSend)     if (bag.flag1) alert ("[DEBUG] Not a Send-button click ");
    if (!isSend) return;

    //const text =mousedownText || lastComposerText;
    const text = mousedownText || lastComposerText || getComposerText(findComposer());
            if (flags.flag2)   alert(
        "\nmousedownText is: " + (mousedownText || "").split("\n")[0] +
        "\nlastComposerText is: " + (lastComposerText || "").split("\n")[0]+
        " \nText is: " + (text || "").split("\n")[0]+
        " \n getComposerText(findComposer()) is: " + ( getComposerText(findComposer()) || "").split("\n")[0]
      );
    logAsk(text, "send");
    
    
    
    
    
  }, true);

  // --------------------------------------------------
  // Restored from v0.3.7: stamps schedule + SEEN_ONLINE (ask/ans) path
  // --------------------------------------------------
  //let scheduled = false;
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      stampAll();
    });
  }
  new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });
  schedule();
  setInterval(schedule, 1500);
  window.addEventListener("resize", schedule);

  function sessionUrl(id) {
    if (id && location.pathname.includes(id)) return location.href;
    if (platform === "grok") return location.origin + "/c/" + id;
    if (platform === "chatgpt") return location.origin + "/c/" + id;
    if (platform === "gemini") return location.origin + "/app/" + id;
    return location.href;
  }

  function cleanTitle(raw) {
    return String(raw || "")
      .replace(/\s+[-|–—]\s+(Grok|ChatGPT|Gemini|Google Gemini)\s*$/i, "")
      .trim();
  }

  //const seenLogged = new Set();
  //const seenLast = new Map();
  //let seenLastScan = -1;

  function bubbleBody(el, role) {
    if (role !== "user") {
      const md = el.querySelector(".response-content-markdown, .markdown");
      if (md) return messageText(md);
    }
    return messageText(el).replace(/^worked for \d+s\s*/i, "");
  }

  function geminiTurnId(el) {
    const marked = el.querySelector("[id^='message-content-id-r_'], [id^='model-response-message-contentr_']");
    const markedId = marked && marked.id || "";
    const fromMark = markedId.match(/r_([0-9a-f]{8,})/i);
    if (fromMark) return "r_" + fromMark[1];
    let n = el;
    for (let i = 0; i < 12 && n; i++) {
      if (/^[0-9a-f]{8,}$/i.test(n.id || "") && n.id !== "chat-history") return "r_" + n.id;
      const inner = n.querySelector && n.querySelector("[id^='message-content-id-r_']");
      if (inner) {
        const m = inner.id.match(/r_([0-9a-f]{8,})/i);
        if (m) return "r_" + m[1];
      }
      n = n.parentElement;
    }
    return "";
  }

  function domTurnId(el) {
    const wrap = el.closest && el.closest("[id^='response-']");
    if (wrap && /^response-[0-9a-f-]{8,}$/i.test(wrap.id || "")) return wrap.id.slice("response-".length);
    let n = el;
    for (let i = 0; i < 12 && n; i++) {
      const raw = n.id || "";
      if (/^response-[0-9a-f-]{8,}$/i.test(raw)) return raw.slice("response-".length);
      const mid = n.getAttribute && n.getAttribute("data-message-id") || "";
      if (mid.length > 4) return mid;
      n = n.parentElement;
    }
    return "";
  }

  function firstWalkBubbles() {
    const out = [];
    const href = location.href;
    const push = (el, role) => {
      const text = bubbleBody(el, role);
      if (!text) return;
      out.push({ role, uid: domTurnId(el), text });
    };
    const take = (userSel, ansSel) => {
      document.querySelectorAll(userSel).forEach((el) => push(el, "user"));
      document.querySelectorAll(ansSel).forEach((el) => push(el, "assistant"));
    };
    
    
    
    
    if (/grok\.com|x\.com/i.test(href)) {
      document.querySelectorAll("[data-testid='chat-transcript-scroller'] div[id^='response-']").forEach((wrap) => {
        if (!/^response-[0-9a-f-]{8,}$/i.test(wrap.id || "")) return;
        const uid = wrap.id.slice("response-".length);
        const user = wrap.querySelector("[data-testid='user-message']");
        const ans = wrap.querySelector("[data-testid='assistant-message']");
        const el = user || ans;
        if (!el) return;
        const md = el.querySelector(".response-content-markdown, .markdown, p");
        const text = messageText(md || el).replace(/^worked for \d+s\s*/i, "");
        if (!text) return;
        out.push({ role: user ? "user" : "assistant", uid, text });
      });
      // fallback if the scroller structure is missing
      if (!out.length) take('[data-message-author-role="user"]', '[data-message-author-role="assistant"]');
    } else if (/chatgpt\.com|openai\.com/i.test(href)) {
      take('[data-message-author-role="user"]', '[data-message-author-role="assistant"]');
    } else if (/gemini\.google\.com/i.test(href)) {
      document.querySelectorAll("user-query").forEach((el) => {
        const uid = geminiTurnId(el);
        const text = messageText(el);
        if (uid && text) out.push({ role: "user", uid, text });
      });
      document.querySelectorAll("model-response").forEach((el) => {
        const body = el.querySelector("message-content, model-response-content, .model-response-text") || el;
        const uid = geminiTurnId(el);
        const text = messageText(body);
        if (uid && text) out.push({ role: "assistant", uid, text });
      });
    }
    return out;
  }

  function seenPrefix(ts) {
    const d = new Date(ts);
    const z = (n) => String(n).padStart(2, "0");
    if (!Number.isFinite(ts) || Number.isNaN(d.getTime())) return "SEEN_ONLINE: ";
    return "SEEN_ONLINE: " + d.getFullYear() + "-" + z(d.getMonth() + 1) + "-" + z(d.getDate()) + " " + z(d.getHours()) + ":" + z(d.getMinutes()) + ":" + z(d.getSeconds()) + " ";
  }

  function seenDebug(line) {
    let box = document.getElementById("ai-seen-debug");
    if (!settings.showSeenDebug) {
      if (box) box.remove();
      return;
    }
    if (!box) {
      box = document.createElement("div");
      box.id = "ai-seen-debug";
      box.style.cssText = "position:fixed;top:72px;right:12px;z-index:2147483646;width:460px;max-height:46vh;overflow:auto;background:rgba(12,16,24,.62);color:#f2f2f2;font:12px/1.45 Consolas,monospace;padding:8px 10px;border:1px solid rgba(255,255,255,.25);border-radius:8px;";
      const bar = document.createElement("div");
      bar.textContent = "seen debug (drag)";
      bar.style.cssText = "cursor:move;font-weight:600;margin-bottom:6px;";
      const pre = document.createElement("pre");
      pre.id = "ai-seen-debug-log";
      pre.style.cssText = "margin:0;white-space:pre-wrap;";
      box.appendChild(bar);
      box.appendChild(pre);
      document.documentElement.appendChild(box);
      let drag = false, dx = 0, dy = 0;
      bar.addEventListener("mousedown", (e) => { drag = true; dx = e.clientX - box.offsetLeft; dy = e.clientY - box.offsetTop; });
      window.addEventListener("mousemove", (e) => {
        if (!drag) return;
        box.style.left = (e.clientX - dx) + "px";
        box.style.top = (e.clientY - dy) + "px";
        box.style.right = "auto";
      });
      window.addEventListener("mouseup", () => { drag = false; });
    }
    const pre = document.getElementById("ai-seen-debug-log");
    if (pre) pre.textContent = (line + "\n" + pre.textContent).slice(0, 5000);
  }

  function postSeen(convId, role, responseId, text, ts, ask) {
    chrome.runtime.sendMessage({
      type: "log-seen",
      platform,
      conversationId: convId,
      responseId,
      role,
      text,
      ts,
      url: sessionUrl(convId),
      title: titledWithAccount(cleanTitle(document.title), detectAccount()),
      account: detectAccount(),
      askResponseId: ask && ask.responseId || "",
      askText: ask ? (seenPrefix(ask.ts) + (ask.text || "")) : "",
      askTs: ask && ask.ts || 0
    }, (res) => {
      if (chrome.runtime.lastError) {
        seenDebug("error " + role + " " + responseId + " " + chrome.runtime.lastError.message);
        return;
      }
      const added = res && res.added;
      seenDebug((added ? "recorded " : "skipped existing ") + role + " " + responseId + " " + String(text || "").slice(0, 80));
    });
  }

  async function logSeenBubbles() {
    if (!settings.logSeenAsks && !settings.logSeenAnswers) {
      seenDebug("seen checkboxes off");
      return;
    }
    const convId = getConversationId();
    if (!convId) {
      seenDebug("no conversation id " + location.pathname);
      return;
    }
    const bubbles = firstWalkBubbles();
    if (seenLastScan !== bubbles.length) {
      seenLastScan = bubbles.length;
      seenDebug("scan " + platform + " bubbles=" + bubbles.length + " " + location.pathname);
    }
    if (!bubbles.length) return;
    // Pure DOM path used by the three main platforms in 0.3.7
    let lastAsk = null;
    for (const b of bubbles) {
      if (b.role === "user") lastAsk = b;
      const key = convId + "|" + b.role + "|" + b.uid;
      if (!b.uid || seenLogged.has(key)) continue;
      const wantAsk = b.role === "user" && settings.logSeenAsks;
      const wantAns = b.role !== "user" && settings.logSeenAnswers;
      if (!wantAsk && !wantAns) continue;
      if (b.role !== "user") {
        const prev = seenLast.get(key);
        seenLast.set(key, b.text);
        if (prev == null) continue;
        const ts = Date.now();
        const prefix = seenPrefix(ts) + (prev !== b.text ? "MAY_INCOMPLETE " : "");
        seenLogged.add(key);
        postSeen(convId, b.role, b.uid, prefix + b.text, ts, lastAsk && { responseId: lastAsk.uid, text: lastAsk.text, ts });
        continue;
      }
      const ts = Date.now();
      seenLogged.add(key);
      postSeen(convId, "user", b.uid, seenPrefix(ts) + b.text, ts, null);
    }
  }


  // Initial attach
  ensureComposerAttached();
})();

