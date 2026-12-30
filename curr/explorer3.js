

const nidToConvKey = new Map(); // Maps every node ID directly to its exact convKey

const $ = (id) => document.getElementById(id);


document.getElementById('toggleStatusBar').addEventListener('change', function () {
    document.getElementById('status').style.display =
        this.checked ? '' : 'none';
});


// Keep the user-adjustable head-alignment offset across explorer reloads.
(function initHeadOffsetControl() {
  const key = "aiChatExplorerHeadOffsetPx";
  const input = $("headOffsetPx");
  if (!input) return;
  try {
    const saved = localStorage.getItem(key);
    if (saved !== null && /^[-+]?\d+$/.test(saved)) input.value = saved;
  } catch (_) {}
  input.addEventListener("change", function () {
    const value = Number.parseInt(input.value, 10);
    if (!Number.isFinite(value)) return;
    input.value = String(value);
    try { localStorage.setItem(key, String(value)); } catch (_) {}
  });
})();

let isLastActionPhysical = false;
let lastPhysicalWheelDirection = 0;
let lastPhysicalWheelTime = 0;

const listwrap = document.querySelector(".listwrap");

listwrap.addEventListener("wheel", function (e) {
    isLastActionPhysical = true;
    lastPhysicalWheelDirection = Math.sign(e.deltaY);
    lastPhysicalWheelTime = Date.now();
}, { passive: true });

let lasttotal=10000;
let lastsorteditems=[];
let rows = [];
let filter = "all";
let selectedId = null;
let showOnMsg = false;
let dirtyflag1 = false;
let showSei = false;
let showSeo = false;
let showAsk = false;
let showAns = false;
let includeComments = false; // alias of showOnMsg, kept for older call sites
let includeImpAsks = false;  // alias: sei or manual-sync asks
let includeImpAns = false;   // alias: seo or manual-sync answers
let liveSort = "ts-asc";
let middleMode = "ptt"; // sort: "ptt" = session/title order, "item" = date-time item order
let dispStyle = "ptt"; // display: "ptt" (default multi-line tree) or "flat"
let selectedNid = null; // persistent selected item identity (nid) across sort modes
// Debounced live navigation for the PT/NT existing-items slider.
let existingTimeSliderTimer = null;
let existingTimeSliderNavigating = false;
const EXISTING_TIME_SLIDER_DEBOUNCE_MS = 0;



let globalIndexByNid = new Map();
let globalNidByIndex = new Map();
let timeIndex = [];   // [{ nid, ts }], oldest first

function cancelPendingExistingTimeSliderNavigation() {
  if (existingTimeSliderTimer !== null) {
    clearTimeout(existingTimeSliderTimer);
    existingTimeSliderTimer = null;
  }
}
 
// Per-conversation chronological navigation index; reused until the global item index changes.
const currentChatNavIndexCache = new Map();
// Per-active-bag chronological navigation index for U/V controls.
const currentBagNavIndexCache = new Map();
let globalChronologicalIndexGeneration = 0;
let hitNavFresh = 0; // 1 = next prev/next hit should find the neighbor of the selection
let hitNavNid = null; // last item jumped to, so later clicks step one item not one line
const openChats = new Set();
const openAns = new Set();
const renderedCks = new Set(); // global anti-dup for chat bars; cleared only by Clear all
const forceOpenAsk = new Set();
// Runtime-only UI state survives DOM removal/recreation by the datetime sliding window.
const expandedMessageNids = new Set();
// Explicit per-message choices override the current chat-wide search unfolding policy.
const messageFoldOverrides = new Map();
// Per-chat search unfolding policy: "hit" (default) or "all".
const chatUnfoldModes = new Map();
// Item identities that contain at least one hit in the current search session.
const searchHitNids = new Set();
// NIDs materialized by m/n/p/q. Kept until the next search or a cleared search.
const navigationPinnedNids = new Set();
const chatItemOrderCache = new Map(); // convKey -> ordered NID records for this search/render pass
let lastUnfoldQuery = null;

// UI-only preferences live in a separate IndexedDB database to avoid changing
// the schema used by the logger's message records.
const UI_STATE_DB_NAME = "aiChatLoggerExplorerUiState";
const UI_STATE_STORE = "uiState";
let uiStateDbPromise = null;

let isScrollFetching = false;
let isScrollFetching2 = false;
let isScrollFetching3 = false;
let isScrollFetching4 = false;
let scrollFetchGuardDepth = 0;

function beginScrollFetchGuard() {
  scrollFetchGuardDepth++;
  isScrollFetching = true;
  let released = false;
  return function releaseScrollFetchGuard() {
    if (released) return;
    released = true;
    // Keep the guard through layout and any scroll event queued by DOM/scrollTop changes.
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        setTimeout(function () {
          scrollFetchGuardDepth = Math.max(0, scrollFetchGuardDepth - 1);
          if (scrollFetchGuardDepth === 0) isScrollFetching = false;
        }, 0);
      });
    });
  };
}
function openUiStateDb() {
  if (uiStateDbPromise) return uiStateDbPromise;
  uiStateDbPromise = new Promise(function (resolve, reject) {
    if (!window.indexedDB) { reject(new Error("IndexedDB is unavailable")); return; }
    const request = indexedDB.open(UI_STATE_DB_NAME, 2);
    request.onupgradeneeded = function () {
      const db = request.result;
      if (!db.objectStoreNames.contains(UI_STATE_STORE)) {
        db.createObjectStore(UI_STATE_STORE, { keyPath: "key" });
      }
    };
    request.onsuccess = function () { resolve(request.result); };
    request.onerror = function () { reject(request.error || new Error("Could not open UI state database")); };
    request.onblocked = function () { reject(new Error("UI state database upgrade is blocked")); };
  }).catch(function (error) {
    uiStateDbPromise = null;
    throw error;
  });
  return uiStateDbPromise;
}
function readAllUiState() {
  return openUiStateDb().then(function (db) {
    return new Promise(function (resolve, reject) {
      const request = db.transaction(UI_STATE_STORE, "readonly").objectStore(UI_STATE_STORE).getAll();
      request.onsuccess = function () { resolve(request.result || []); };
      request.onerror = function () { reject(request.error || new Error("Could not read UI state")); };
    });
  });
}
function saveUiState(key, value) {
  openUiStateDb().then(function (db) {
    return new Promise(function (resolve, reject) {
      const tx = db.transaction(UI_STATE_STORE, "readwrite");
      tx.objectStore(UI_STATE_STORE).put({ key: String(key), value: value });
      tx.oncomplete = resolve;
      tx.onerror = function () { reject(tx.error || new Error("Could not save UI state")); };
      tx.onabort = function () { reject(tx.error || new Error("UI state save was aborted")); };
    });
  }).catch(function (error) { console.warn("AI Chat Explorer: UI state was not saved", error); });
}
async function restoreUiState() {
  try {
    const saved = await readAllUiState();
    expandedMessageNids.clear();
    messageFoldOverrides.clear();
    for (const entry of saved) {
      // An expanded:<nid> record exists only after an explicit user toggle.
      // Restore BOTH true and false: false is a meaningful explicit choice.
      if (typeof entry.key === "string" && entry.key.indexOf("expanded:") === 0 && typeof entry.value === "boolean") {
        const nid = entry.key.slice("expanded:".length);
        messageFoldOverrides.set(nid, entry.value);
        if (entry.value) expandedMessageNids.add(nid);
        else expandedMessageNids.delete(nid);
      }
      if (["rawSearch", "searchAnd", "searchOr"].includes(entry.key) && $(entry.key)) {
        $(entry.key).checked = entry.value === true;
      }
    }
    // An older save holds only RAW: keep And/Or off when RAW is on.
    if ($("rawSearch") && $("rawSearch").checked) {
      ["searchAnd", "searchOr"].forEach((id) => { if ($(id)) $(id).checked = false; });
    }
  } catch (error) {
    // The Explorer remains usable in memory-only mode if IndexedDB is blocked.
    console.warn("AI Chat Explorer: could not restore UI state", error);
  }
}
function initializeUiStateAndLoad() {
  return Promise.all([
    restoreUiState(),
    loadSettings()
  ]).finally(function () { return loadLazy(); });
}
const asksByConv = new Map();
// Direct NID -> record lookup used by title-pane materialization.
// Each value is { node, kind, convKey }; kind is ask/onMsg/sei/ans/seo.
const nodeByNid = new Map();
let recycleItems = [];
const recycleAsks = new Map();
let recycleChats = [];
let delSort = "";
const TOKEN_COLORS = ["#e53935", "#1e88e5", "#fb8c00", "#43a047", "#8e24aa", "#00897b"];
let tokenOn = [];
let foldM = 3;
let foldN = 3;

function pad(n) { return String(n).padStart(2, "0"); }
function fmtTs(ts) {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds());
}

// The status bar keeps its existing count/message and appends metadata for the
// most recently selected search hit or main-pane item on the same line.
let selectionStatusKind = "";
let selectionStatusNid = "";
let selectionStatusConvKey = "";
function findStatusSession(convKey) {
  if (!convKey) return null;
  const key = String(convKey);
  const pools = [matched, rows, recycleChats];
  for (const pool of pools) {
    const found = (pool || []).find(function (r) { return String(r.convKey) === key; });
    if (found) return found;
  }
  return null;
}
function updateSelectionStatus(kind, nid, convKey) {
  selectionStatusKind = kind || selectionStatusKind;
  selectionStatusNid = String(nid || selectionStatusNid || "");
  selectionStatusConvKey = String(convKey || findConvForNid(selectionStatusNid) || selectionStatusConvKey || "");
  const status = $("status");
  if (!status || !selectionStatusKind) return;
  const session = findStatusSession(selectionStatusConvKey);
  if (!session) {
    status.dataset.selectionStatus = selectionStatusKind === "hit"
      ? "Last hit: " + (selectionStatusNid || "(unknown item)")
      : "Last selected: " + (selectionStatusNid || "(unknown item)");
    status.title = status.dataset.selectionStatus;
    return;
  }
  const label = selectionStatusKind === "hit" ? "Last hit" : "Last selected";
  const updated = rowTs(session) ? fmtTs(rowTs(session)) : "unknown update time";
  const site = String(session.platform || "unknown site");
  const title = String(session.title || "(untitled chat)");
  const url = String(session.url || session.conversationId || "(no chat URL)");
  const detail = label + ": " + updated + " | " + site + " | " + title + " | " + url;
  status.dataset.selectionStatus = detail;
  status.title = detail + " | Item: " + selectionStatusNid;
}
function isTyped(c) {
  if (!c) return false;
  const k = String(c.recordKey || "");
  return c.source === "onMsg" || c.source === "seen" || c.source === "seen-dummy"
    || c.source === "import"
    || /\|(?:onMsg|ask|ans|sei|seo)\|/.test(k);
}
function isOnMsg(c) {
  // Untyped old rows (source "live", no marker in the key) are grouped as onMsg.
  return !!(c && (c.source === "onMsg" || String(c.recordKey || "").includes("|onMsg|") || !isTyped(c)));
}
function isSeenRecord(c) {
  return !!(c && (c.source === "seen" || c.source === "seen-dummy"));
}
function askNidPrefix(c) { return isSeenRecord(c) ? "sei" : (isOnMsg(c) ? "onMsg" : "ask"); }
function answerNidPrefix(a) { return isSeenRecord(a) ? "seo" : "ans"; }
function isImp(c) {
  if (!c) return false;
  if (isOnMsg(c)) return false;
  if (c.source === "import" || c.source === "seen" || c.source === "seen-dummy") return true;
  if (c.source === "live") return false;
  return !!(c.responseId);
}
function isLive(c) { return isOnMsg(c) || !isImp(c); }
function isSeenAsk(c) { return isSeenRecord(c) && !isOnMsg(c); }
function isSyncAsk(c) { return !!(c && c.source === "import" && !isOnMsg(c)); }
function isSeenAns(a) { return !!(a && (a.source === "seen" || a.source === "seen-dummy")); }
function isSyncAns(a) { return !!(a && a.source === "import"); }
function showAskNode(c) {
  if (!c) return false;
  if (isOnMsg(c)) return showOnMsg;
  if (isSeenAsk(c)) return showSei;
  if (isSyncAsk(c)) return showAsk;
  return false;
}
function showAnsNode(a) {
  if (!a) return false;
  if (isSeenAns(a)) return showSeo;
  if (isSyncAns(a)) return showAns;
  return false;
}
function syncSourceFlags() {
  includeComments = showOnMsg;
  includeImpAsks = showSei || showAsk;
  includeImpAns = showSeo || showAns;
}

function calendarRange() {
  return {
    minTs: parseBound($("fromBox") && $("fromBox").value, false),
    maxTs: parseBound($("toBox") && $("toBox").value, true)
  };
}
function inCalendarRange(ts, range) {
  const n = Number(ts) || 0;
  if (range.minTs != null && n < range.minTs) return false;
  if (range.maxTs != null && n > range.maxTs) return false;
  return true;
}
function calendarKeyRange(range) {
  const hasMin = range.minTs != null;
  const hasMax = range.maxTs != null;
  if (!hasMin && !hasMax) return { active: false, empty: false, keyRange: null };
  if (hasMin && hasMax && range.minTs > range.maxTs) {
    return { active: true, empty: true, keyRange: null };
  }
  let keyRange;
  if (hasMin && hasMax) keyRange = IDBKeyRange.bound(range.minTs, range.maxTs);
  else if (hasMin) keyRange = IDBKeyRange.lowerBound(range.minTs);
  else keyRange = IDBKeyRange.upperBound(range.maxTs);
  return { active: true, empty: false, keyRange: keyRange };
}
async function readCalendarIndexedStore(storeName, indexName, range) {
  const query = calendarKeyRange(range);
  if (query.empty) return [];
  const db = await openDb();
  return await new Promise((resolve, reject) => {
    try {
      const store = db.transaction(storeName, "readonly").objectStore(storeName);
      let source = store;
      if (query.active) {
        if (!store.indexNames.contains(indexName)) {
          reject(new Error('Date-range query requires the "' + storeName + '.' + indexName + '" index.'));
          return;
        }
        source = store.index(indexName);
      }
      const req = query.active ? source.getAll(query.keyRange) : source.getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    } catch (err) {
      reject(err);
    }
  });
}
async function loadSettings() {
  const bag = await chrome.storage.local.get({
    explorerFromValue: "", explorerToValue: "", explorerTimePointValue: "",
    showOnMsg: false, showSei: false, showSeo: false, showAsk: false, showAns: false
  });
  showOnMsg = !!bag.showOnMsg;
  showSei = !!bag.showSei;
  showSeo = !!bag.showSeo;
  showAsk = !!bag.showAsk;
  showAns = !!bag.showAns;
  syncSourceFlags();
  if ($("fromBox")) $("fromBox").value = bag.explorerFromValue || "";
  if ($("toBox")) $("toBox").value = bag.explorerToValue || "";
  if ($("timePointInput")) $("timePointInput").value = bag.explorerTimePointValue || "";
  return bag;
}
async function getAll() {
  const range = calendarRange();
  const query = calendarKeyRange(range);
  try {
    //const fromIdb = await readCalendarIndexedStore(STORE, "byCreatedAt", range);
    const fromIdb = await readCalendarIndexedStore(STORE, "byCreatedAt", { minTs: null, maxTs: null });
    // A range query is authoritative even when it returns zero rows. Never
    // replace that empty result with an unfiltered cache/background response.
    if (query.active) {
      return fromIdb.sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
    }
    if (fromIdb.length) {
      return fromIdb.sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
    }
  } catch (err) {
    if (query.active) throw err;
  }
  try {
    const bag = await chrome.storage.local.get("recordsCache");
    if (Array.isArray(bag.recordsCache) && bag.recordsCache.length) {
      return bag.recordsCache.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    }
  } catch (_) {}
  try {
    const res = await chrome.runtime.sendMessage({ type: "get-records" });
    return Array.isArray(res && res.rows) ? res.rows : [];
  } catch (_) {
    return [];
  }
}

// Reads asks/answers inside the From/To range. A store that is not wanted is not read.
async function readItems(range, wantAsks, wantAns) {
  const query = calendarKeyRange(range);
  let all = [];
  if (wantAsks) {
    try {
      all = await readCalendarIndexedStore(ASK_STORE, "byTs", { minTs: null, maxTs: null });
    } catch (err) {
      if (query.active) throw err;
    }
    if (!all.length && !query.active) {
      try { all = (await chrome.storage.local.get("asksCache")).asksCache || []; } catch (_) {}
    }
    if (!all.length && !query.active) {
      try { all = ((await chrome.runtime.sendMessage({ type: "get-asks" })) || {}).rows || []; } catch (_) {}
    }
    all = all.filter(function (a) { return inCalendarRange(a.ts, range); });
  }
  let ans = [];
  if (wantAns) {
    try {
      ans = await readCalendarIndexedStore(ANSWER_STORE, "byTs", range);
    } catch (err) {
      if (query.active) throw err;
    }
    if (!ans.length && !query.active) {
      try { ans = (await chrome.storage.local.get("answersCache")).answersCache || []; } catch (_) {}
    }
    ans = ans.filter(function (a) { return inCalendarRange(a.ts, range); });
  }
  return { asks: all, answers: ans };
}

// Loads only the item types ticked in showOnMsg/showSei/showSeo/showAsk/showAns.
// With none ticked, no asks or answers are read: only the chat info bars show.
async function loadAsksIndex() {
  asksByConv.clear();
  const wantAsks = showOnMsg || showSei || showAsk;
  const wantAns = showSeo || showAns;
  if (!wantAsks && !wantAns) return;

  // Answers hang under asks, so asks are read whenever answers are wanted.
  const items = await readItems(calendarRange(), true, wantAns);
  for (const a of items.asks) {
    a.answers = [];
    const list = asksByConv.get(a.convKey) || [];
    list.push(a);
    asksByConv.set(a.convKey, list);
  }
  // Number the asks before filtering, so item IDs don't depend on the boxes.
  for (const list of asksByConv.values()) {
    list.sort((a, b) => (a.ts || 0) - (b.ts || 0));
    list.forEach((c, i) => { if (!c.localIndex) c.localIndex = i + 1; });
  }
  const ans = items.answers.filter(showAnsNode);
  ans.sort((a, b) => (a.ts || 0) - (b.ts || 0));
  for (const a of ans) {
    const list = asksByConv.get(a.convKey) || [];
    let parent = list.find((ask) => a.askKey && ask.recordKey === a.askKey);
    if (!parent && a.askLocalIndex) parent = list.find((ask) => ask.localIndex === a.askLocalIndex);
    if (!parent) parent = list.filter((ask) => isImp(ask) && (ask.ts || 0) <= (a.ts || 0)).pop()
      || list.filter((ask) => (ask.ts || 0) <= (a.ts || 0)).pop()
      || list[list.length - 1];
    if (parent) {
      parent.answers = parent.answers || [];
      parent.answers.push(a);
    }
  }
  // Drop unticked asks, keeping those that carry a loaded answer.
  asksByConv.forEach(function (list, convKey) {
    const kept = list.filter(function (ask) { return showAskNode(ask) || ask.answers.length > 0; });
    if (kept.length) asksByConv.set(convKey, kept);
    else asksByConv.delete(convKey);
  });
}

const PAGE = 30;
const DT_BATCH = 120; // items loaded per chronological scroll batch
let datetimeItems = [];
let dtStart = 0;
let dtEnd = 0;
let matched = [];
let shown = 0;
let hitList = [];
let forceAll = false;
let forceAllActive = false;
let hitSort = "";
let lastLoggedQ = "";
let searchHist = [];
let batchAskOpen = false;
let batchAnsOpen = false;

function setSeek(pct, label) { $("seek").textContent = label || ("Seek " + pct + "%"); }

function parseIdList(raw) {
  const ids = new Set();
  String(raw || "").split(/[\s,]+/).filter(Boolean).forEach((part) => {
    const m = part.match(/^(\d+)-(\d+)$/);
    if (m) {
      let a = parseInt(m[1], 10), b = parseInt(m[2], 10);
      if (a > b) { const t = a; a = b; b = t; }
      for (let i = a; i <= b; i++) ids.add(i);
    } else if (/^\d+$/.test(part)) ids.add(parseInt(part, 10));
  });
  return ids;
}

let fromHist = [];
let toHist = [];

function parseBound(raw, endOfDay) {
  const s = String(raw || "").trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const t = Date.parse(s + (endOfDay ? "T23:59:59" : "T00:00:00"));
    return Number.isFinite(t) ? t : null;
  }
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : null;
}
function rowTs(r) {
  if (r.updatedAt) return r.updatedAt;
  if (r.createdAt) return r.createdAt;
  const t = Date.parse(String(r.date || "") + " " + String(r.time || ""));
  return Number.isFinite(t) ? t : 0;
}
function inTime(ts) {
  const from = parseBound($("fromBox") && $("fromBox").value, false);
  const to = parseBound($("toBox") && $("toBox").value, true);
  const n = Number(ts) || 0;
  if (from != null && n < from) return false;
  if (to != null && n > to) return false;
  return true;
}
// A chat is in range when the span from its creation to its last update
// overlaps From-To. Uses only the chat's own dates, so it works with no items loaded.
function chatInTime(r) {
  const range = calendarRange();
  if (range.minTs == null && range.maxTs == null) return true;
  const last = Number(rowTs(r)) || 0;
  const first = Number(r.createdAt) || last;
  if (range.minTs != null && Math.max(first, last) < range.minTs) return false;
  if (range.maxTs != null && Math.min(first, last) > range.maxTs) return false;
  return true;
}

function parseSearch(q) {
  let s = String(q == null ? "" : q);
  if ($("rawSearch") && $("rawSearch").checked) {
    return { tokens: s.length ? [{ raw: s, low: s.toLowerCase() }] : [], urlIds: null, raw: true };
  }
  let urlIds = null;
  const quoted = [];
  s = s.replace(/"([^"]*)"/g, (_, inner) => {
    const m = String(inner).trim().match(/^urlid\s+([\s\S]+)$/i);
    if (m) {
      urlIds = parseIdList(m[1]);
      return " ";
    }
    quoted.push(inner);
    return " ";
  });
  const um = s.match(/(^|\s)urlid:(\S+)/i);
  if (um) {
    urlIds = parseIdList(um[2]);
    s = s.replace(/(^|\s)urlid:\S+/ig, " ");
  }
  const tokens = [];
  quoted.forEach((raw) => {
    raw = raw.trim();
    if (raw) tokens.push({ raw: raw, low: raw.toLowerCase() });
  });
  s.trim().split(/\s+/).filter(Boolean).forEach((raw) => {
    tokens.push({ raw: raw, low: raw.toLowerCase() });
  });
  return { tokens, urlIds };
}

function tokLow(t) { return typeof t === "string" ? t : t.low; }
function hayHasAll(hay, tokens) {
  if (!tokens.length) return true;
  const h = String(hay || "").toLowerCase();
  return tokens.every((t) => h.includes(tokLow(t)));
}
function hayHasAny(hay, tokens) {
  if (!tokens.length) return false;
  const h = String(hay || "").toLowerCase();
  return tokens.some((t) => h.includes(tokLow(t)));
}
function searchIsAnd() {
  const andBox = $("searchAnd");
  return !!(andBox && andBox.checked);
}
function hayHasTokens(hay, tokens) {
  return searchIsAnd() ? hayHasAll(hay, tokens) : hayHasAny(hay, tokens);
}
function lineFilterValue(id) {
  const el = $(id);
  if (!el || String(el.value).trim() === "") return null;
  const n = Number(el.value);
  return Number.isInteger(n) && n >= 0 ? n : null;
}
function messageLineCount(text) { return String(text == null ? "" : text).split(/\r\n|\n|\r/).length; }
function messagePassesLineCount(text) {
  const count = messageLineCount(text);
  const min = lineFilterValue("minLines");
  const max = lineFilterValue("maxLines");
  if (min !== null && count < min) return false;
  if (max !== null && count > max) return false;
  return true;
}
function searchableMessageText(text) {
  const lines = String(text == null ? "" : text).split(/\r\n|\n|\r/);
  const firstN = lineFilterValue("searchFirstN");
  const lastN = lineFilterValue("searchLastN");
  if (firstN === null && lastN === null) return lines.join("\n");
  const keep = new Set();
  if (firstN !== null) for (let i = 0; i < Math.min(firstN, lines.length); i++) keep.add(i);
  if (lastN !== null) for (let i = Math.max(0, lines.length - lastN); i < lines.length; i++) keep.add(i);
  return lines.filter((_, i) => keep.has(i)).join("\n");
}
function pageHay(r) {
  return [r.date, r.time, r.title, r.url, r.platform, r.conversationId, String(r.id)].join(" ");
}
function askHay(c) {
  if (!messagePassesLineCount(c.text)) return "";
  return [fmtTs(c.ts), searchableMessageText(c.text), String(c.localIndex), c.responseId || ""].join(" ");
}
function ansHay(a) {
  if (!messagePassesLineCount(a.text)) return "";
  return [fmtTs(a.ts), searchableMessageText(a.text), String(a.localIndex), a.responseId || ""].join(" ");
}

function viewAsks(convKey) {
  return (filter === "recycle" ? recycleAsks : asksByConv).get(convKey) || [];
}
function nodeLiked(n) { return !!(n && n.liked); }
// Search in the favorites bag: only liked items become hits / item DOM.
// Normal fav-bag browsing (empty search) is unchanged.
function searchInFavOnlyLiked() {
  return filter === "favorites" && parseSearch($("q").value).tokens.length > 0;
}
function findByNid(nid) {
    //console.log("explorer2.js: findByNid(nid) is called, nid is: ", nid);
  const id = String(nid || "");
  const kind = (id.startsWith("ans-") || id.startsWith("seo-")) ? "answer" : id.startsWith("onMsg-") ? "onMsg" : "ask";
  const rest = id.replace(/^(?:onMsg|ask|ans|sei|seo)-/, "");
  const maps = [asksByConv, recycleAsks];
  //const maps = [asksByConv];
  for (const map of maps) {
    for (const list of map.values()) {
      for (const ask of list) {
        const askNid = askNidPrefix(ask) + "-" + (ask.recordKey || ask.localIndex);
        if (kind !== "answer" && (ask.recordKey === rest || askNid === id)) {
        return { node: ask, kind: isOnMsg(ask) ? "onMsg" : "ask" };
        
        
        }
        for (const ans of (ask.answers || [])) {
          const ansNid = answerNidPrefix(ans) + "-" + (ans.recordKey || ans.localIndex);
          if (kind === "answer" && (ans.recordKey === rest || ansNid === id)) return { node: ans, kind: "answer", parent: ask };
        }
      }
    }
  }
  return null;
}
function chatHasLiked(r) {
  return viewAsks(r.convKey).some((c) => nodeLiked(c) || (c.answers || []).some(nodeLiked));
}




function chatMatchesBag_original(r) {
  if (filter === "favorites") return chatHasLiked(r);
  if (filter === "recycle") return true;
  if (filter === "all") return true;
  return r.platform === filter;
}
// chatnamepattfilter: one line = space-separated tokens; a chat matches the line when
// "chat url + chat name" contains ALL tokens (case-insensitive). Several lines = OR.
function chatNamePattMatches(r, groups) {
  const hay = (String(r.url || r.conversationId || "") + " " + String(r.title || "")).toLowerCase();
  return groups.some(function (toks) { return toks.every(function (t) { return hay.indexOf(t) >= 0; }); });
}
function chatMatchesBagForId(r, bagId) {
  if (!r) return false;
  if (bagId === "favorites") return chatHasLiked(r);
  if (bagId === "recycle" || bagId === "all") return true;

  // Custom sidebar bags can match by platform, chat-id ranges, or chat url+name tokens.
  const customRoute = (sideRoutes || []).find(function (item) { return item.id === bagId; });
  if (!customRoute) return r.platform === bagId;

  const lines = String(customRoute.text || "").split(/\r\n|\n|\r/);
  let baseHit = r.platform === bagId;   // chats recorded under this item's own rule
  let hasBaseLine = false;              // platfilter / chatidfilter lines present
  const pattGroups = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line.indexOf("platfilter:") === 0) {
      hasBaseLine = true;
      const target = line.slice("platfilter:".length).trim();
      if (target && r.platform === target) baseHit = true;
    } else if (line.indexOf("chatidfilter:") === 0) {
      hasBaseLine = true;
      const rangeSpec = line.slice("chatidfilter:".length).trim();
      if (rangeSpec && chatIdInRanges(Number(r.id), rangeSpec)) baseHit = true;
    } else {
      const m = line.match(/^chatnamepattfilter\s*:\s*(.*)$/i);
      if (m) {
        const toks = m[1].toLowerCase().split(/\s+/).filter(Boolean);
        if (toks.length) pattGroups.push(toks);
      }
    }
  }
  const pattOk = !pattGroups.length || chatNamePattMatches(r, pattGroups);
  if (hasBaseLine) return baseHit && pattOk;          // pattern narrows the other lines
  if (pattGroups.length) return pattOk;               // pattern alone selects from all chats
  return baseHit;
}
// Names of the custom sidebar bags that contain this chat.
function bagNamesFor(r) {
  if (!r) return "";
  return (sideRoutes || [])
    .filter(function (b) { return b.id !== "actions" && chatMatchesBagForId(r, b.id); })
    .map(function (b) { return b.name; })
    .join(", ");
}
// Site column text: platform plus bag names. A raw "route-..." platform is hidden
// when its bag name is shown instead.
function siteCellText(r) {
  const names = bagNamesFor(r);
  const platform = String((r && r.platform) || "");
  const isRouteId = (sideRoutes || []).some(function (b) { return b.id === platform; });
  if (!names) return platform;
  return isRouteId || !platform ? "[" + names + "]" : platform + " [" + names + "]";
}
function siteCellHtml(r) {
  return '<span class="site-bags" data-ck="' + esc(r.convKey) + '">' + esc(siteCellText(r)) + "</span>";
}
function itemBagHtml(ck, chat) {
  const names = bagNamesFor(chat);
  return '<span class="item-bags" data-ck="' + esc(ck) + '">' + (names ? " [" + esc(names) + "]" : "") + "</span>";
}
// Update already-rendered rows and items after bags load or change.
function refreshBagNames() {
  document.querySelectorAll(".site-bags[data-ck], .item-bags[data-ck]").forEach(function (el) {
    const chat = findStatusSession(el.dataset.ck);
    if (!chat) return;
    if (el.classList.contains("site-bags")) el.textContent = siteCellText(chat);
    else {
      const names = bagNamesFor(chat);
      el.textContent = names ? " [" + names + "]" : "";
    }
  });
}

function chatMatchesBag(r) {
  return chatMatchesBagForId(r, filter);
}

// A checked bag is a global exclusion rule: its matching chats are omitted
// from ordinary search results and global navigation, regardless of which
// other bag is currently selected. The explicit fill-holes commands bypass
// this visibility layer so hidden chats can still be loaded deliberately.
function isChatHiddenByAnyBag(r) {
  if (!r || !hiddenBagIds || !hiddenBagIds.size) return false;
  const ck = String(r.convKey || "");
  for (const bagId of hiddenBagIds) {
    if (bagId === "actions") continue;
    if (bagId === "recycle") {
      if ((recycleChats || []).some(function (x) { return String(x.convKey || "") === ck; })) return true;
      continue;
    }
    if (chatMatchesBagForId(r, bagId)) return true;
  }
  return false;
}

 function chatIdInRanges(id, spec) {
  if (!Number.isFinite(id)) return false;
  return spec.split(",").some(part => {
    part = part.trim();
    if (!part) return false;
    const m = part.match(/^(\d+)\s*-\s*(\d+)$/);
    if (m) {
      const lo = +m[1], hi = +m[2];
      return id >= Math.min(lo, hi) && id <= Math.max(lo, hi);
    }
    return id === +part;   // single number
  });
}

function matchRow(r, q, ignoreRange) {

if (filter === "favorites") {
    if (!chatHasLiked(r)) return false;
  } else if (filter !== "all" && filter !== "recycle" && !chatMatchesBag(r)) return false;
 


  if (0) if (filter === "favorites") {
    if (!chatHasLiked(r)) return false;
  } else if (filter !== "all" && filter !== "recycle" && r.platform !== filter) return false;
  
  
  
  if (!ignoreRange && !chatInTime(r)) return false;
  const parsed = parseSearch(q);
  if (parsed.urlIds && parsed.urlIds.size && !parsed.urlIds.has(Number(r.id))) return false;
  const tokens = parsed.tokens;
  if (!tokens.length) return true;
  if (hayHasTokens(pageHay(r), tokens)) return true;
  const list = viewAsks(r.convKey);
  if (list.some((c) => showAskNode(c) && hayHasTokens(askHay(c), tokens))) return true;
  if (list.some((c) => (c.answers || []).some((a) => showAnsNode(a) && hayHasTokens(ansHay(a), tokens)))) return true;
  return false;
}

function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
    if (c === "&") return "&" + "amp;";
    if (c === "<") return "&" + "lt;";
    if (c === ">") return "&" + "gt;";
    if (c === '"') return "&" + "quot;";
    return "&#39;";
  });
}

function highlightText(text, tokens) {
  const src = String(text == null ? "" : text);
  if (!tokens.length) return esc(src);
  const active = tokens.map((t, i) => Object.assign({}, t, { i: i })).filter((t) => tokenOn[t.i] !== false);
  if (!active.length) return esc(src);
  const low = src.toLowerCase();
  const marks = [];
  for (const t of active) {
    let from = 0;
    while (from < low.length) {
      const at = low.indexOf(t.low, from);
      if (at < 0) break;
      marks.push({ start: at, end: at + t.low.length, i: t.i });
      from = at + Math.max(1, t.low.length);
    }
  }
  marks.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));
  let out = "", cur = 0, last = 0;
  for (const m of marks) {
    if (m.start < last) continue;
    out += esc(src.slice(cur, m.start));
    const col = TOKEN_COLORS[m.i % TOKEN_COLORS.length];
    out += '<span class="hit" style="background:' + col + "33;outline:1px solid " + col + '">' + esc(src.slice(m.start, m.end)) + "</span>";
    cur = m.end;
    last = m.end;
  }
  return out + esc(src.slice(cur));
}

function messageLines(text) {
  return String(text == null ? "" : text).split(/\r\n|\n|\r/);
}
function shouldFoldMessage(text) {
  return messageLines(text).length > foldM + foldN;
}
function foldedMessageText(text, expanded) {
  const src = String(text == null ? "" : text);
  const lines = messageLines(src);
  if (expanded || lines.length <= foldM + foldN) return src;
  const first = foldM > 0 ? lines.slice(0, foldM) : [];
  const last = foldN > 0 ? lines.slice(lines.length - foldN) : [];
  return first.concat(["…"], last).join("\n");
}
function messageIsExpanded(nid, convKey, tokens) {
  const key = String(nid || "");
  // Explicit per-message choices win in both search and non-search modes.
  if (messageFoldOverrides.has(key)) return messageFoldOverrides.get(key);
  // Untouched messages are collapsed by default everywhere, including search.
  return false;
}
function hitLinesHtml(text, tokens) {
  const lines = messageLines(text);
  const firstN = lineFilterValue("searchFirstN");
  const lastN = lineFilterValue("searchLastN");
  const allowed = new Set();
  if (firstN === null && lastN === null) {
    lines.forEach((_, i) => allowed.add(i));
  } else {
    if (firstN !== null) for (let i = 0; i < Math.min(firstN, lines.length); i++) allowed.add(i);
    if (lastN !== null) for (let i = Math.max(0, lines.length - lastN); i < lines.length; i++) allowed.add(i);
  }
  return lines.filter((line, i) => allowed.has(i) && tokens.length && hayHasAny(line, tokens))
    .map(line => highlightText(line, tokens)).join("\n");
}
function messageShownHtml(text, tokens, nid, isExpanded, convKey, titlePane) {
  const key = String(nid || "");
  const hitMode = !!(titlePane && tokens && tokens.length && convKey &&
    (chatUnfoldModes.get(String(convKey)) || "hit") === "hit");
  // Hit mode decides WHICH message nodes are included in the Title pane,
  // not WHICH lines are printed inside each included node. Keep all of the
  // logical folded text when collapsed, and the complete source text when
  // expanded; search matches remain highlighted without deleting other lines.
  return highlightText(foldedMessageText(text, isExpanded), tokens);
}
function messageContentHtml(text, tokens, nid, expanded, convKey, titlePane) {
  const isExpanded = messageIsExpanded(nid, convKey, tokens);
  return '<span class="msg-content" data-fold-id="' + esc(nid) + '" data-text="' + esc(String(text == null ? "" : text)) + '" data-foldable="' + (shouldFoldMessage(text) ? '1' : '0') + '" data-expanded="' + (isExpanded ? '1' : '0') + '">' + messageShownHtml(text, tokens, nid, isExpanded, convKey, titlePane) + '</span>';
}
function messageToggleHtml(text, nid, expanded, convKey, tokens) {
  if (!shouldFoldMessage(text)) return '';
  const isExpanded = messageIsExpanded(nid, convKey, tokens);
  return '<a href="#" class="msg-toggle" data-fold-id="' + esc(nid) + '" aria-expanded="' + (isExpanded ? 'true' : 'false') + '">' + (isExpanded ? 'Show less' : 'Read more') + '</a>';
}
function hitDotHtml(nid) {
  return searchHitNids.has(String(nid))
    ? '<span class="ptt-hit-dot" aria-label="Contains a search hit" title="Contains a search hit"></span>'
    : '';
}

function lineHits(text, tokens, isMessage) {
  if (forceAll) {
    const first = String(text || "").split(/\r?\n/).find(function (l) { return l.trim(); }) || "";
    return first ? [{ lineNo: 1, line: first }] : [];
  }
  if (isMessage && !messagePassesLineCount(text)) return [];
  const lines = String(text == null ? "" : text).split(/\r\n|\n|\r/);
  const firstN = isMessage ? lineFilterValue("searchFirstN") : null;
  const lastN = isMessage ? lineFilterValue("searchLastN") : null;
  const allowed = new Set();
  if (firstN === null && lastN === null) lines.forEach((_, i) => allowed.add(i));
  else {
    if (firstN !== null) for (let i = 0; i < Math.min(firstN, lines.length); i++) allowed.add(i);
    if (lastN !== null) for (let i = Math.max(0, lines.length - lastN); i < lines.length; i++) allowed.add(i);
  }
  const out = [];
  lines.forEach((line, i) => {
    if (allowed.has(i) && tokens.length && hayHasTokens(line, tokens)) out.push({ lineNo: i + 1, line: line });
  });
  return out;
}

function paintTokenBar(tokens) {
  const bar = $("tokenBar");
  if (!tokens.length) { bar.innerHTML = ""; tokenOn = []; return; }
  if (tokenOn.length !== tokens.length) tokenOn = tokens.map(function () { return true; });
  bar.innerHTML = tokens.map(function (t, i) {
    const col = TOKEN_COLORS[i % TOKEN_COLORS.length];
    const label = (!$("rawSearch") || !$("rawSearch").checked) && t.raw.indexOf(" ") >= 0 ? '"' + t.raw + '"' : t.raw;
    return '<label style="color:' + col + '"><input type="checkbox" data-tok="' + i + '" ' + (tokenOn[i] !== false ? "checked" : "") + " /> " + esc(label) + "</label>";
  }).join("");
  bar.querySelectorAll("input").forEach(function (inp) {
    inp.addEventListener("change", function () {
      tokenOn[Number(inp.dataset.tok)] = inp.checked;
      seek($("q").value);
    });
  });
}

function liveAsks(list) {
  const live = list.filter(isLive);
  live.sort((a, b) => (a.ts || 0) - (b.ts || 0));
  if (liveSort === "ts-desc") live.reverse();
  return live;
}


function chatItemOrder(convKey) {
  const cacheKey = String(convKey);
  const cached = chatItemOrderCache.get(cacheKey);
  if (cached) return cached;
  const list = viewAsks(convKey);
  const out = [];
  list.forEach(function (c) {
    if (!inTime(c.ts) && !(c.answers || []).some(function (a) { return inTime(a.ts); })) return;
    if (isOnMsg(c)) {
      if (showOnMsg) out.push({ nid: "onMsg-" + (c.recordKey || c.localIndex), kind: "ask" });
      return;
    }
    if (showAskNode(c)) out.push({ nid: askNidPrefix(c) + "-" + (c.recordKey || c.localIndex), kind: "ask" });
    (c.answers || []).forEach(function (a) {
      if (!inTime(a.ts) || !showAnsNode(a)) return;
      out.push({ nid: answerNidPrefix(a) + "-" + (a.recordKey || a.localIndex), kind: "answer" });
    });
  });
  chatItemOrderCache.set(cacheKey, out);
  return out;
}
function nodeHtmlFor(nid, convKey, tokens, titlePane = true) {
  const hit = findByNid(nid);
  if (!hit) return "";
  if (hit.kind === "answer") {
    const a = hit.node;
    const parent = hit.parent;
    return pttNode({
      nid: nid,
      ts: a.ts,
      ck: convKey,
      tag: (isSeenAns(a) ? "seo#" : "ans#") + (parent ? parent.localIndex : "?") + "." + (a.localIndex == null ? "?" : a.localIndex),
      body: fmtTs(a.ts) + "  " + (a.text || ""),
      bodyPrefix: fmtTs(a.ts) + "  ",
      foldText: a.text || "",
      tokens: tokens,
      kidsHtml: "",
      open: false,
      liked: nodeLiked(a),
      titlePane: titlePane,
      recordKey: a.recordKey || "",
      storeKind: "answer",
      editText: a.text || ""
    });
  }
  return pttAskNode(hit.node, tokens, false, hit.kind, convKey, titlePane);
}
function togPair(open, extra) {
  const mark = open ? "\u2212" : "+";
  const left = '<button type="button" class="ptt-tog" data-side="L" ' + extra + ">" + mark + "</button>";
  const right = '<button type="button" class="ptt-tog" data-side="R" ' + extra + ">" + mark + "</button>";
  return { left: left, right: right, mark: mark };
}

function pttNode(opts) {
  const hasKids = !!opts.kidsHtml;
  const open = !!opts.open;
  if (opts.ck && opts.nid) nidToConvKey.set(String(opts.nid), String(opts.ck));
  const extra = opts.ak ? ('data-ak="' + esc(opts.ak) + '"') : "";
  const ckAttr = opts.ck ? ('data-ck="' + esc(opts.ck) + '"') : "";
  const t = hasKids ? togPair(open, extra) : {
    left: '<button type="button" class="ptt-tog" disabled>\u00b7</button>',
    right: '<button type="button" class="ptt-tog" disabled>\u00b7</button>'
  };
  const kids = hasKids
    ? '<div class="ptt-kids"' + (open ? "" : " hidden") + ">" + opts.kidsHtml + "</div>"
    : "";
  const liked = !!opts.liked;
  const menu = opts.recordKey
    ? '<span class="ptt-more"><button type="button" class="ptt-dots" data-nid="' + esc(opts.nid || "") + '" data-rk="' + esc(opts.recordKey) + '" data-kind="' + esc(opts.storeKind || "ask") + '" data-liked="' + (liked ? "1" : "0") + '" data-text="' + esc(opts.editText || "") + '">\u22ee</button>' +
      '<span class="ptt-menu" hidden><button type="button" class="ptt-edit">Edit</button>' +
        '<button type="button" class="ptt-like">Like</button>'+
         (liked ? '<button type="button" class="ptt-unlike">Unlike</button>' :'')
         +
      '<button type="button" class="ptt-del">Delete</button></span></span>'
    : "";
  const star = liked ? '<span class="ptt-like-mark" title="liked">\u2605</span>' : "";
  // Chat metadata is resolved from the owning conversation; every ask and
  // answer node carries the same convKey. Keep it presentation-only.
  const chat = findStatusSession(opts.ck);
  const chatUpdated = chat && rowTs(chat) ? fmtTs(rowTs(chat)) : "unknown update time";
  const chatTitle = chat && chat.title ? chat.title : "(untitled chat)";
  const chatMeta = '<div class="ptt-chat-meta">' + esc(chatUpdated) + '  ' + esc(chatTitle) + '</div>';
  const label = hitDotHtml(opts.nid) + star + '<span class="ptt-label-wrap">' + globalIndexLabel(opts.nid) + '<span class="ptt-tag">' + esc(opts.tag) + '</span>' +
    (opts.foldText !== undefined ? messageToggleHtml(opts.foldText, opts.nid, false, opts.ck, opts.tokens) : '') + '</span>';
  const itemMeta = '<div class="ptt-item-meta">' + esc(opts.ts != null && Number(opts.ts) ? fmtTs(opts.ts) : "unknown item time") + '  ' + label + itemBagHtml(opts.ck, chat) + '</div>';
  const bodyHtml = opts.foldText !== undefined
    ? messageContentHtml(opts.foldText, opts.tokens, opts.nid, false, opts.ck, !!opts.titlePane)
    : highlightText(opts.body, opts.tokens);
  const globalIndex = globalIndexByNid.get(String(opts.nid || ""));
  const nodeTs = opts.ts != null ? Number(opts.ts) || 0 : 0;
  return '<div class="ptt-node" data-nid="' + esc(opts.nid) + '" data-ts="' + nodeTs + '"' + (globalIndex == null ? '' : ' data-global-index="' + globalIndex + '"') + ' ' + ckAttr + '><div class="ptt-row">' +
    t.left + (hasKids ? t.right : "") +
    '<div class="ptt-txt">' + chatMeta + itemMeta + '<div class="ptt-message-content">' + bodyHtml + '</div></div>' + menu + "</div>" + kids + "</div>";
}

function pttAskNode(c, tokens, kidsOpen, kind, convKey, titlePane = false) {

  const tag = isOnMsg(c) ? ("onMsg#" + c.localIndex)
    : isSeenAsk(c) ? ("sei#" + c.localIndex)
    : ("ask#" + c.localIndex);
  const nid = (kind === "ask" ? askNidPrefix(c) : kind) + "-" + (c.recordKey || c.localIndex);
  if (convKey) nidToConvKey.set(nid, convKey);

  const hitModeHere = !!((tokens && tokens.length || forceAll || forceAllActive) && convKey && (chatUnfoldModes.get(String(convKey)) || "hit") === "hit");
  const shownAnswers = (c.answers || []).filter((a) => inTime(a.ts) && showAnsNode(a) &&
    (!hitModeHere || searchHitNids.has(answerNidPrefix(a) + "-" + (a.recordKey || a.localIndex))));
  const kidsHtml = (kind !== "onMsg" && shownAnswers.length)
    ? shownAnswers.map(function (a) {
        if (filter === "favorites" && !nodeLiked(a)) return "";
        return pttNode({
          nid: answerNidPrefix(a) + "-" + (a.recordKey || a.localIndex),
          ts: a.ts,
          ck: convKey,
          tag: (isSeenAns(a) ? "seo#" : "ans#") + c.localIndex + "." + (a.localIndex == null ? "?" : a.localIndex),
          body: fmtTs(a.ts) + "  " + (a.text || ""),
          bodyPrefix: fmtTs(a.ts) + "  ",
          foldText: a.text || "",
          tokens: tokens,
          kidsHtml: "",
          open: false,
          liked: nodeLiked(a),
          titlePane: titlePane,
          recordKey: a.recordKey || "",
          storeKind: "answer",
          editText: a.text || ""
        });
      }).join("")
    : "";
  return pttNode({
    nid: nid,
    ts: c.ts,
    ck: convKey,
    tag: tag,
    body: fmtTs(c.ts) + "  " + (c.text || ""),
    bodyPrefix: fmtTs(c.ts) + "  ",
    foldText: c.text || "",
    tokens: tokens,
    kidsHtml: kidsHtml,
    open: !!(kidsHtml && kidsOpen),
    ak: c.recordKey,
    recordKey: c.recordKey || "",
    storeKind: kind === "onMsg" ? "onMsg" : "ask",
    editText: c.text || "",
    liked: nodeLiked(c),
    titlePane: titlePane
  });
}
function askBlock(r, list, tokens) {
  const flatItems = [];
  const hitMode = (tokens.length || forceAll || forceAllActive) && (chatUnfoldModes.get(String(r.convKey)) || "hit") === "hit";
  const showAsk = (c) => filter !== "favorites" || nodeLiked(c) || (c.answers || []).some(nodeLiked);

  // Read the time offset dynamically from Tab 3 inputs (defaulting to 0)
  const h = Number.parseInt($("offsetH") ? $("offsetH").value : 0, 10) || 0;
  const m = Number.parseInt($("offsetM") ? $("offsetM").value : 0, 10) || 0;
  const s = Number.parseInt($("offsetS") ? $("offsetS").value : 0, 10) || 0;
  const TIME_OFFSET_MS = (h * 3600 + m * 60 + s) * 1000;

  list.forEach(function (c) {
    // onMsg uses local time as-is; ask/sei (UTC) have the offset added
    const askTs = isOnMsg(c) ? (c.ts || 0) : ((c.ts || 0) + TIME_OFFSET_MS);

    // 1. Collect OnMsg nodes
    if (isOnMsg(c)) {
      if ((showOnMsg || filter === "favorites") && inTime(askTs) && showAsk(c)) {
        if (searchInFavOnlyLiked() && !nodeLiked(c)) return;
        const nid = "onMsg-" + (c.recordKey || c.localIndex);
        if (!hitMode || searchHitNids.has(nid)) {
          flatItems.push({
            ts: askTs,
            html: pttNode({
              nid: nid,
              ts: askTs,
              ck: r.convKey,
              tag: "onMsg#" + c.localIndex,
              body: fmtTs(askTs) + "  " + (c.text || ""),
              bodyPrefix: fmtTs(askTs) + "  ",
              foldText: c.text || "",
              tokens: tokens,
              kidsHtml: "", // No child container
              open: false,
              liked: nodeLiked(c),
              titlePane: true,
              recordKey: c.recordKey || "",
              storeKind: "onMsg",
              editText: c.text || ""
            })
          });
        }
      }
      return;
    }

    // 2. Collect Ask / Sei nodes independently (flat)
    if ((showSei || showAsk || filter === "favorites") && showAsk(c) && showAskNode(c) && inTime(askTs) && !(searchInFavOnlyLiked() && !nodeLiked(c))) {
      const askNid = askNidPrefix(c) + "-" + (c.recordKey || c.localIndex);
      const askHit = searchHitNids.has(askNid);

      if (!hitMode || askHit || (c.answers || []).some(a => searchHitNids.has(answerNidPrefix(a) + "-" + (a.recordKey || a.localIndex)))) {
        flatItems.push({
          ts: askTs,
          html: pttNode({
            nid: askNid,
            ts: askTs,
            ck: r.convKey,
            tag: (isSeenAsk(c) ? "sei#" : "ask#") + c.localIndex,
            body: fmtTs(askTs) + "  " + (c.text || ""),
            bodyPrefix: fmtTs(askTs) + "  ",
            foldText: c.text || "",
            tokens: tokens,
            kidsHtml: "", // No child container
            open: false,
            liked: nodeLiked(c),
            titlePane: true,
            recordKey: c.recordKey || "",
            storeKind: "ask",
            editText: c.text || ""
          })
        });
      }
    }

    // 3. Collect Answer / Seo nodes independently as top-level items
    if (showSeo || showAns || filter === "favorites") {
      (c.answers || []).forEach(function (a) {
        const ansTs = (a.ts || 0) + TIME_OFFSET_MS;

        if (!inTime(ansTs) || !showAnsNode(a)) return;
        if (filter === "favorites" && !nodeLiked(a)) return;
        const ansNid = answerNidPrefix(a) + "-" + (a.recordKey || a.localIndex);
        const ansHit = searchHitNids.has(ansNid);

        if (!hitMode || ansHit) {
          flatItems.push({
            ts: ansTs,
            html: pttNode({
              nid: ansNid,
              ts: ansTs,
              ck: r.convKey,
              tag: (isSeenAns(a) ? "seo#" : "ans#") + c.localIndex + "." + (a.localIndex == null ? "?" : a.localIndex),
              body: fmtTs(ansTs) + "  " + (a.text || ""),
              bodyPrefix: fmtTs(ansTs) + "  ",
              foldText: a.text || "",
              tokens: tokens,
              kidsHtml: "", // No child container
              open: false,
              liked: nodeLiked(a),
              titlePane: true,
              recordKey: a.recordKey || "",
              storeKind: "answer",
              editText: a.text || ""
            })
          });
        }
      });
    }
  });

  // Sort everything strictly by time ascending





  flatItems.sort((a, b) => (b.ts || 0) - (a.ts || 0));







  if (!flatItems.length) return '<div class="cmt">Nothing to show for current checkboxes.</div>';
  return '<div class="ptt-tree">' + flatItems.map(item => item.html).join("") + '</div>';
}
function askBlock_parentchild(r, list, tokens) {
  const flatItems = [];
  const hitMode = (tokens.length || forceAll || forceAllActive) && (chatUnfoldModes.get(String(r.convKey)) || "hit") === "hit";
  const showAsk = (c) => filter !== "favorites" || nodeLiked(c) || (c.answers || []).some(nodeLiked);

  // Read offset values dynamically from the UI inputs (defaulting to 0 if empty)
  const h = Number.parseInt($("offsetH") ? $("offsetH").value : 0, 10) || 0;
  const m = Number.parseInt($("offsetM") ? $("offsetM").value : 0, 10) || 0;
  const s = Number.parseInt($("offsetS") ? $("offsetS").value : 0, 10) || 0;
  const TIME_OFFSET_MS = (h * 3600 + m * 60 + s) * 1000;

  list.forEach(function (c) {
    const askTs = isOnMsg(c) ? (c.ts || 0) : ((c.ts || 0) + TIME_OFFSET_MS);

    // 1. Collect OnMsg nodes
    if (isOnMsg(c)) {
      if ((showOnMsg || filter === "favorites") && inTime(askTs) && showAsk(c)) {
        const nid = "onMsg-" + (c.recordKey || c.localIndex);
        if (!hitMode || searchHitNids.has(nid)) {
          flatItems.push({
            ts: askTs,
            html: pttNode({
              nid: nid,
              ts: askTs,
              ck: r.convKey,
              tag: "onMsg#" + c.localIndex,
              body: fmtTs(askTs) + "  " + (c.text || ""),
              bodyPrefix: fmtTs(askTs) + "  ",
              foldText: c.text || "",
              tokens: tokens,
              kidsHtml: "",
              open: false,
              liked: nodeLiked(c),
              titlePane: true,
              recordKey: c.recordKey || "",
              storeKind: "onMsg",
              editText: c.text || ""
            })
          });
        }
      }
      return;
    }

    // 2. Collect Ask / Sei nodes
    if ((showSei || showAsk || filter === "favorites") && showAsk(c) && showAskNode(c) && inTime(askTs)) {
      const askNid = askNidPrefix(c) + "-" + (c.recordKey || c.localIndex);
      const askHit = searchHitNids.has(askNid);

      if (!hitMode || askHit || (c.answers || []).some(a => searchHitNids.has(answerNidPrefix(a) + "-" + (a.recordKey || a.localIndex)))) {
        flatItems.push({
          ts: askTs,
          html: pttNode({
            nid: askNid,
            ts: askTs,
            ck: r.convKey,
            tag: (isSeenAsk(c) ? "sei#" : "ask#") + c.localIndex,
            body: fmtTs(askTs) + "  " + (c.text || ""),
            bodyPrefix: fmtTs(askTs) + "  ",
            foldText: c.text || "",
            tokens: tokens,
            kidsHtml: "",
            open: false,
            liked: nodeLiked(c),
            titlePane: true,
            recordKey: c.recordKey || "",
            storeKind: "ask",
            editText: c.text || ""
          })
        });
      }
    }

    // 3. Collect Answer / Seo nodes independently
    if (showSeo || showAns || filter === "favorites") {
      (c.answers || []).forEach(function (a) {
        const ansTs = (a.ts || 0) + TIME_OFFSET_MS;

        if (!inTime(ansTs) || !showAnsNode(a)) return;
        if (filter === "favorites" && !nodeLiked(a)) return;
        const ansNid = answerNidPrefix(a) + "-" + (a.recordKey || a.localIndex);
        const ansHit = searchHitNids.has(ansNid);

        if (!hitMode || ansHit) {
          flatItems.push({
            ts: ansTs,
            html: pttNode({
              nid: ansNid,
              ts: ansTs,
              ck: r.convKey,
              tag: (isSeenAns(a) ? "seo#" : "ans#") + c.localIndex + "." + (a.localIndex == null ? "?" : a.localIndex),
              body: fmtTs(ansTs) + "  " + (a.text || ""),
              bodyPrefix: fmtTs(ansTs) + "  ",
              foldText: a.text || "",
              tokens: tokens,
              kidsHtml: "",
              open: false,
              liked: nodeLiked(a),
              titlePane: true,
              recordKey: a.recordKey || "",
              storeKind: "answer",
              editText: a.text || ""
            })
          });
        }
      });
    }
  });

  // Sort strictly by adjusted timestamp in chronological order
  flatItems.sort((a, b) => (b.ts || 0) - (a.ts || 0));

  if (!flatItems.length) return '<div class="cmt">Nothing to show for current checkboxes.</div>';
  return '<div class="ptt-tree">' + flatItems.map(item => item.html).join("") + '</div>';
}



function askBlock_original(r, list, tokens) {
  const parts = [];
  const showAsk = (c) => filter !== "favorites" || nodeLiked(c) || (c.answers || []).some(nodeLiked);
  if (showOnMsg || filter === "favorites") {
    const hitMode = (tokens.length || forceAll || forceAllActive) && (chatUnfoldModes.get(String(r.convKey)) || "hit") === "hit";
    const live = liveAsks(list).filter((c) => isOnMsg(c) && inTime(c.ts) && showAsk(c) &&
      (!hitMode || searchHitNids.has("onMsg-" + (c.recordKey || c.localIndex))));
    if (live.length) {
      parts.push('<div class="ptt-tree">' + live.map(function (c) {
        return pttAskNode(c, tokens, false, "onMsg", r.convKey, true);
      }).join("") + "</div>");
    }
  }
  if (showSei || showAsk || showSeo || showAns || filter === "favorites") {
    const imp = list.filter((c) => !isOnMsg(c) && showAsk(c) && (showAskNode(c) || (c.answers || []).some(showAnsNode) || (filter === "favorites" && (nodeLiked(c) || (c.answers || []).some(nodeLiked)))) && (inTime(c.ts) || (c.answers || []).some((a) => inTime(a.ts))));
    if (imp.length) {
      const ansOpenAll = openAns.has(r.convKey) || batchAnsOpen;
      const hitMode = (tokens.length || forceAll || forceAllActive) && (chatUnfoldModes.get(String(r.convKey)) || "hit") === "hit";
      const nodes = imp.map(function (c) {
        const hitAns = tokens.length && (c.answers || []).some(function (a) { return showAnsNode(a) && searchHitNids.has(answerNidPrefix(a) + "-" + (a.recordKey || a.localIndex)); });
        const hitAsk = showAskNode(c) && searchHitNids.has(askNidPrefix(c) + "-" + (c.recordKey || c.localIndex));
        const openKids = ansOpenAll || forceOpenAsk.has(c.recordKey) || hitAns || (c.answers || []).some(showAnsNode);
        if (hitMode && !hitAsk && !hitAns) return "";
        if (!showAskNode(c) && !openKids) return "";
        return pttAskNode(c, tokens, openKids, "ask", r.convKey, true);
      }).join("");
      parts.push('<div class="ptt-tree">' + nodes + "</div>");
    }
  }
  if (!parts.length) return '<div class="cmt">Nothing to show for current checkboxes.</div>';
  return parts.join("");
}

function applySearchUnfold(r, tokens) {
  if ((!tokens.length && !forceAll) || !includeImpAns) return;
  const list = viewAsks(r.convKey);
  for (const c of list.filter(isImp)) {
    if ((c.answers || []).some(function (a) { return hayHasAny(ansHay(a), tokens); })) {
      forceOpenAsk.add(c.recordKey);
    }
  }
}

function collectHits(r, tokens) {
  const list = viewAsks(r.convKey);
  function add(kind, idLabel, text, ts, isMessage, likedNode) {
    if (searchInFavOnlyLiked() && !nodeLiked(likedNode)) return;
    lineHits(text, tokens, !!isMessage).forEach(function (h) {
      hitList.push({
        urlid: r.id,
        convKey: r.convKey,
        node: idLabel,
        nid: kind,
        lineNo: h.lineNo,
        line: h.line,
        ts: ts || 0,
        deletedAt: r.deletedAt || 0
      });
    });
  }
  if (hayHasAny(pageHay(r), tokens)) add("meta-" + r.id, "url#" + r.id, pageHay(r), rowTs(r), false, null);
  if (showOnMsg) {
    liveAsks(list).filter((c) => isOnMsg(c) && inTime(c.ts)).forEach(function (c) {
      add("onMsg-" + (c.recordKey || c.localIndex), "onMsg#" + c.localIndex, (c.text || ""), c.ts, true, c);
    });
  }
  list.filter((c) => !isOnMsg(c) && (inTime(c.ts) || (c.answers || []).some((a) => inTime(a.ts)))).forEach(function (c) {
    if (showAskNode(c) && inTime(c.ts)) add(askNidPrefix(c) + "-" + (c.recordKey || c.localIndex), (isSeenAsk(c) ? "sei#" : "ask#") + c.localIndex, c.text || "", c.ts, true, c);
    (c.answers || []).filter((a) => inTime(a.ts) && showAnsNode(a)).forEach(function (a) {
      add(answerNidPrefix(a) + "-" + (a.recordKey || a.localIndex), (isSeenAns(a) ? "seo#" : "ans#") + c.localIndex + "." + (a.localIndex == null ? "?" : a.localIndex), a.text || "", a.ts, true, a);
    });
  });
}

function rowHtml(r) {
  const q = $("q").value;
  const parsed = parseSearch(q);
  const tokens = parsed.tokens;
  const all = viewAsks(r.convKey);
  applySearchUnfold(r, tokens);
  // Session folding is always manual/per-chat, whether search is active or not.
  // Search hits affect message content, not whether the chat session is forced open.
  const show = openChats.has(r.convKey);
  const ansOn = openAns.has(r.convKey) || batchAnsOpen;
  const ansFold = '<button class="ansfold" data-ck="' + esc(r.convKey) + '" type="button" title="fold/unfold all imported answers">' + (ansOn ? "\u2212a" : "+a") + "</button>";
  const chatBtns =
    '<button class="chat-unfold-all" data-ck="' + esc(r.convKey) + '" type="button" title="Create and show every item in this chat">ua</button>' +
    '<button class="chat-unfold-existing" data-ck="' + esc(r.convKey) + '" type="button" title="Show items already created for this chat">ue</button>' +
    '<button class="chat-unfold-fav" data-ck="' + esc(r.convKey) + '" type="button" title="Unfold liked items in this chat">uf</button>' +
    '<button class="chat-unfold-range" data-ck="' + esc(r.convKey) + '" type="button" title="Unfold a range of items (e.g. 9:18,-17:-8)">ur</button>' +
    '<button class="chat-manual-onmsg" data-ck="' + esc(r.convKey) + '" type="button" title="Manually add an onMsg item">MO</button>' +
    '<button class="chat-clear-dom" data-ck="' + esc(r.convKey) + '" type="button" title="Clear this chat\'s rendered DOM only">CL</button>' +
    '<button class="chat-fold" data-ck="' + esc(r.convKey) + '" type="button" title="Hide this chat\'s items">Fold</button>';
  const detail = (tokens.length || forceAll || forceAllActive) && show
    ? '<tr class="cmt-row" data-ck="' + esc(r.convKey) + '"><td colspan="6">' + askBlock(r, all, tokens) + "</td></tr>"
    : "";
  return '<tr data-id="' + r.id + '" data-ck="' + esc(r.convKey) + '" class="' + (r.id === selectedId ? "sel" : "") + '">' +
    "<td>" + esc(fmtTs(rowTs(r))) + "</td><td>" + siteCellHtml(r) + "</td>" +
    '<td title="' + esc(r.title) + '">' + chatBtns + ansFold +
      '<span class="chat-title-controls"><button type="button" class="chat-title-edit" data-title-edit="1" data-ck="' + esc(r.convKey) + '" title="Edit this conversation title">Edit</button>' +
      '<label class="chat-title-lock-label" title="Prevent platform sync from replacing this title"><input class="chat-title-lock" type="checkbox" data-title-lock="1" data-ck="' + esc(r.convKey) + '"' + (r.titleLocked ? ' checked' : '') + '>Lock</label></span>' +
      esc(r.title || "") + '</td>' +
    '<td title="' + esc(r.url) + '">' + esc(r.conversationId || r.url || "") + "</td>" +
    "<td>" + (all.length || r.askCount || 0) + "</td><td>" + r.id + "</td></tr>" + detail;
}

function buildGlobalChronologicalIndex() {
  // A rebuilt global index can reflect changed records or visibility settings, so
  // invalidate per-chat indexes at the same boundary. Otherwise they stay cached.
  currentChatNavIndexCache.clear();
  globalChronologicalIndexGeneration++;
  currentBagNavIndexCache.clear();
  const entries = [];
  let seq = 0;
  const sourceMaps = [asksByConv, recycleAsks];
  const seen = new Set();
  nodeByNid.clear();
  sourceMaps.forEach(function (map) {
    map.forEach(function (list, convKey) {
      (list || []).forEach(function (c) {
        const askKind = askNidPrefix(c);
        const askNid = askKind + "-" + (c.recordKey || c.localIndex);
        if (askNid && !nodeByNid.has(askNid)) {
          nodeByNid.set(askNid, { node: c, kind: askKind, convKey: String(convKey) });
        }
        if (showAskNode(c) && !seen.has(askNid)) {
          seen.add(askNid);
          entries.push({ nid: askNid, ts: Number(c.ts) || 0, seq: seq++ });
        }
        (c.answers || []).forEach(function (a) {
          const answerKind = answerNidPrefix(a);
          const ansNid = answerKind + "-" + (a.recordKey || a.localIndex);
          if (ansNid && !nodeByNid.has(ansNid)) {
            nodeByNid.set(ansNid, { node: a, kind: answerKind, convKey: String(convKey) });
          }
          if (showAnsNode(a) && !seen.has(ansNid)) {
            seen.add(ansNid);
            entries.push({ nid: ansNid, ts: Number(a.ts) || 0, seq: seq++ });
          }
        });
      });
    });
  });
  // Global numbering is oldest = 1, newest = N. Sequence is a stable
  // deterministic tie-breaker for equal or missing timestamps.
  entries.sort(function (a, b) { return a.ts - b.ts || a.seq - b.seq || a.nid.localeCompare(b.nid); });
  globalIndexByNid = new Map();
  globalNidByIndex = new Map();
  entries.forEach(function (entry, i) {
    const index = i + 1;
    globalIndexByNid.set(entry.nid, index);
    globalNidByIndex.set(index, entry.nid);
  });
  
  timeIndex = entries.map(function (e) { return { nid: e.nid, ts: e.ts }; });
  
  updateGlobalNavSlider(globalIndexByNid.get(String(selectedNid || "")) || 1);
  updateExistingTimeNavSlider();
}
function globalIndexLabel(nid) {
  const index = globalIndexByNid.get(String(nid || ""));
  return index == null ? "" : '<span class="global-item-index" title="Global chronological index">#' + index + '</span>';
}

function updateGlobalNavSlider(index) {
  const slider = $("globalNavSlider");
  const count = $("globalNavSliderCount");
  if (!slider || !count) return;
  const total = globalNidByIndex.size;
  slider.min = total ? "1" : "0";
  slider.max = String(Math.max(1, total));
  slider.disabled = total === 0;
  const current = total ? Math.max(1, Math.min(total, Number(index) || 1)) : 0;
  slider.value = String(current || 0);
  count.textContent = total ? current + " / " + total : "0 / 0";
}

// This is deliberately the same logical collection as ptExist / ntExist:
// items already present in the active pane, ordered by the global time index.
// Hidden/folded DOM items remain eligible, just as they do for those buttons.




function getExistingTimeNavigationItems() {
  if (globalChronologicalIndexGeneration === 0) buildGlobalChronologicalIndex();
  const body = middleMode === "item" ? $("dateTimeView") : $("titleView");
  if (!body) return [];
  const existing = new Map();
  
  body.querySelectorAll(".ptt-node[data-nid], tr.item-row[data-nid]").forEach(function (el) {
    const nid = String(el.dataset.nid || "");
    if (!nid || existing.has(nid)) return;
    
    // --- PLATFORM / PLATFILTER RESTRICTION ---
    const ck = el.dataset.ck || findConvForNid(nid);
    const session = findStatusSession(ck);
    if (session && (!chatMatchesBag(session) || isChatHiddenByAnyBag(session))) {
      return; // Skip items outside the current bag or hidden by any bag
    }
    // -----------------------------------------

    existing.set(nid, el);
  });
  
  return Array.from(existing.entries()).map(function (entry) {
    return { nid: entry[0], el: entry[1], index: globalIndexByNid.get(entry[0]) };
  }).sort(function (a, b) { return a.index - b.index; });
}










function getExistingTimeNavigationItems_original() {
  if (globalChronologicalIndexGeneration === 0) buildGlobalChronologicalIndex();
  const body = middleMode === "item" ? $("dateTimeView") : $("titleView");
  if (!body) return [];
  const existing = new Map();
  body.querySelectorAll(".ptt-node[data-nid], tr.item-row[data-nid]").forEach(function (el) {
    const nid = String(el.dataset.nid || "");
    if (nid && !existing.has(nid) && globalIndexByNid.has(nid)) existing.set(nid, el);
  });
  return Array.from(existing.entries()).map(function (entry) {
    return { nid: entry[0], el: entry[1], index: globalIndexByNid.get(entry[0]) };
  }).sort(function (a, b) { return a.index - b.index; });
}

function drawExistingTimeHitStrip(items) {
  const canvas = $("existingTimeHitStrip");
  if (!canvas) return;
  const total = items.length;
  const tokens = parseSearch($("q") ? $("q").value : "").tokens;
  const hasKeywordSearch = tokens.length > 0;
  const height = 4;

  // One backing-store pixel column per existing NID. CSS scales this bitmap
  // to the available width; item colors are assigned discretely, not blended.
  canvas.width = Math.max(1, total);
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  //if (!total) return;

  for (let i = 0; i < total; i++) {
    const color = !hasKeywordSearch
      ? "#9aa0a6"                         // no active keyword search
      : searchHitNids.has(items[i].nid)
        ? "#269b68"                       // item has a keyword hit
        : "#d7a33d";                      // existing item, but no keyword hit
    ctx.fillStyle = color;
    ctx.fillRect(i, 0, 1, height);
  }
}

function updateExistingTimeNavSlider4() {}



function updateExistingTimeNavSlider2() {
  //console.log ("updateExistingTimeNavSlider#2    is called ")

//  ---if using this , when 'unfold all'  for a chat , it will induce a race condition. 
  const slider = $("existingTimeNavSlider");
  const count = $("existingTimeNavSliderCount");
  //if (!slider || !count) return;
  //if (!slider || !count) return;
  if (!slider ) return;
 
  
  slider.disabled = 0;
  //const items = getExistingTimeNavigationItems();
  //lastsorteditems = items; 
  //drawExistingTimeHitStrip(lastsorteditems);
  
  
  //TODO:   lastsorteditems is the stale one or empty . no one is updating it  !
  const current = lastsorteditems&&(lastsorteditems.findIndex(function (item) { return item.nid === String(selectedNid || ""); }) + 1);
  const total = lastsorteditems.length;
  slider.min = total ? "1" : "0";
  slider.max = String(Math.max(1, total));
    const previousPosition = Number(slider.value) || 0;
  const retained = total && previousPosition > 0 ? Math.max(1, Math.min(total, previousPosition)) : 0;
  const position = current > 0 ? current : retained;
  slider.value = String(position);
count.textContent = total ? position + " ------ " + total : "0 / 0";

}

function updateExistingTimeNavSlider() {
  //console.log ("updateExistingTimeNavSlider is called ")
  const slider = $("existingTimeNavSlider");
  const count = $("existingTimeNavSliderCount");
  //if (!slider || !count) return;
  if (!slider ) return;
  const items = getExistingTimeNavigationItems();
  items;
   //console.log ("in updateExistingTimeNavSlider assign to lastsorteditems ")
    lastsorteditems = items;
  drawExistingTimeHitStrip(items);
  const total = items.length;
  lasttotal = total;
  const current = items.findIndex(function (item) { return item.nid === String(selectedNid || ""); }) + 1;
  slider.min = total ? "1" : "0";
  slider.max = String(Math.max(1, total));
  //slider.disabled = total === 0;
  slider.disabled = 0;
  // If the selected NID is outside this slider's PT/NT collection, preserve
  // its last thumb position instead of snapping it to zero.
  const previousPosition = Number(slider.value) || 0;
  const retained = total && previousPosition > 0 ? Math.max(1, Math.min(total, previousPosition)) : 0;
  const position = current > 0 ? current : retained;
  slider.value = String(position);
  count.textContent = total ? position + " ++++ " + total : "0 / 0";
}

function collectItems(sessions, tokens) {
  const items = [];
  sessions.forEach(function (r) {
    const list = viewAsks(r.convKey);
    list.forEach(function (c) {
      const answers = c.answers || [];
      const isLiveAsk = isOnMsg(c) || !isImp(c);
      const hasShownAns = answers.some(function (a) { return inTime(a.ts) && showAnsNode(a); });
      if (isOnMsg(c) && !showOnMsg) return;
      if (!isOnMsg(c) && !showAskNode(c) && !hasShownAns) return;
      if (!inTime(c.ts) && !hasShownAns) return;
      if (filter === "favorites" && !nodeLiked(c) && !answers.some(nodeLiked)) return;
      const askHit = !tokens.length || hayHasAll(askHay(c), tokens) || hayHasAll(pageHay(r), tokens);
      const ansHit = answers.some(function (a) { return showAnsNode(a) && hayHasAll(ansHay(a), tokens); });
      const showAll = (chatUnfoldModes.get(String(r.convKey)) || "hit") === "all";
      if (tokens.length && !showAll && !askHit && !ansHit) return;
      items.push({
        ts: c.ts || 0,
        convKey: r.convKey,
        session: r,
        kind: isOnMsg(c) ? "onMsg" : "ask",
        source: c.source || "",
        localIndex: c.localIndex,
        text: c.text || "",
        recordKey: c.recordKey || "",
        liked: !!c.liked,
        answers: answers
      });
    });
  });
  items.sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); });
  return items;
}

function groupItems(items) {
  const groups = [];
  items.forEach(function (it) {
    const last = groups[groups.length - 1];
    if (!last || last.convKey !== it.convKey) {
      groups.push({ convKey: it.convKey, session: it.session, items: [it] });
    } else {
      last.items.push(it);
    }
  });
  return groups;
}


function bannerRowHtml(session) {
  return '<tr class="banner' + (session.id === selectedId ? " sel" : "") + '" data-id="' + session.id + '" data-ck="' + esc(session.convKey) + '">' +
    "<td>" + esc(fmtTs(rowTs(session))) + "</td><td>" + siteCellHtml(session) + "</td>" +
    '<td title="' + esc(session.title) + '"><b>' + esc(session.title || "(no title)") + "</b>" +
      '<span class="chat-title-controls"><button type="button" class="chat-title-edit" data-title-edit="1" data-ck="' + esc(session.convKey) + '" title="Edit this conversation title">Edit</button>' +
      '<label class="chat-title-lock-label" title="Prevent platform sync from replacing this title"><input class="chat-title-lock" type="checkbox" data-title-lock="1" data-ck="' + esc(session.convKey) + '"' + (session.titleLocked ? ' checked' : '') + '>Lock</label></span></td>' +
    '<td title="' + esc(session.url) + '">' + esc(session.conversationId || session.url || "") + "</td>" +
    "<td>" + (viewAsks(session.convKey).length || session.askCount || 0) + "</td><td>" + session.id + "</td></tr>";
}

function datetimeItemNid(it) {
  return askNidPrefix(it) + "-" + (it.recordKey || it.localIndex);
}

function datetimeItemsHtml(items, tokens) {
  const groups = groupItems(items);
  const html = [];
  groups.forEach(function (g) {
    html.push(bannerRowHtml(g.session));
    const groupNodes = [];
    const emittedNids = new Set();
    g.items.forEach(function (it) {
      const nid = datetimeItemNid(it);
      if (!emittedNids.has(nid)) {
        groupNodes.push(pttAskNode({
          localIndex: it.localIndex,
          ts: it.ts,
          text: it.text,
          recordKey: it.recordKey,
          source: it.source || "",
          liked: !!it.liked,
          answers: it.answers || []
        }, tokens, (it.answers || []).some(showAnsNode), it.kind, g.convKey));
        emittedNids.add(nid);
      }
    });
    html.push('<tr class="cmt-row" data-ck="' + esc(g.convKey) + '"><td colspan="6"><div class="ptt-tree">' + groupNodes.join("") + "</div></td></tr>");
  });
  return html.join("");
}

function datetimeRangeHtml(start, end, tokens) {
  return datetimeItemsHtml(datetimeItems.slice(start, end), tokens);
}

function datetimeItemFromNid(nid) {
  const hit = findByNid(nid);
  if (!hit) return null;
  const ask = hit.kind === "answer" ? hit.parent : hit.node;
  if (!ask) return null;
  const askNid = askNidPrefix(ask) + "-" + (ask.recordKey || ask.localIndex);
  const convKey = owningConversationKeyForNid(askNid);
  const session = sessionForConversationKey(convKey);
  if (!session) return null;
  return {
    ts: Number(ask.ts) || 0,
    convKey: convKey,
    session: session,
    kind: isOnMsg(ask) ? "onMsg" : "ask",
    source: ask.source || "",
    localIndex: ask.localIndex,
    text: ask.text || "",
    recordKey: ask.recordKey || "",
    liked: !!ask.liked,
    answers: ask.answers || []
  };
}

function pinNavigationNids(nids) {
  (nids || []).forEach(function (nid) {
    const key = String(nid || "");
    if (key) navigationPinnedNids.add(key);
  });
}

function titlePaneExistingNids() {
  const body = $("titleView");
  if (!body) return new Set();
  // Include nodes inside folded/hidden detail rows. A chat that was never
  // unfolded has no item DOM, so those nids are intentionally absent.
  const nids = new Set();
  body.querySelectorAll(".ptt-node[data-nid], tr.item-row[data-nid]").forEach(function (node) {
    const nid = String(node.dataset.nid || "");
    if (nid) nids.add(nid);
  });
  return nids;
}

function buildDateTimeItems(tokens) {
  // DateTime is a fixed projection of sessions currently unfolded in the title
  // pane. Folded sessions contribute no ordinary items. Navigation can unfold
  // a session through revealChat() before this list is rebuilt.
  // Optional: ignore the openChats filter, but still only show items that
  // already exist in the title pane (including ones hidden by a chat fold).
  const ignoreFold = $("datePaneIgnoreFold") && $("datePaneIgnoreFold").checked;
  const titleNids = ignoreFold ? titlePaneExistingNids() : null;
  const visibleSessions = ignoreFold
    ? matched.slice()
    : matched.filter(function (r) { return openChats.has(String(r.convKey)); });
  datetimeItems = collectItems(visibleSessions, tokens);
  if (titleNids) {
    datetimeItems = datetimeItems.filter(function (it) {
      if (titleNids.has(datetimeItemNid(it))) return true;
      return (it.answers || []).some(function (a) {
        return titleNids.has(answerNidPrefix(a) + "-" + (a.recordKey || a.localIndex));
      });
    });
  }
  // m/n/p/q can land on non-hit items. Keep those pinned items in the date
  // pane until the next search, even if collectItems filtered them out.
  const present = new Set();
  datetimeItems.forEach(function (it) {
    present.add(datetimeItemNid(it));
    (it.answers || []).forEach(function (a) {
      present.add(answerNidPrefix(a) + "-" + (a.recordKey || a.localIndex));
    });
  });
  navigationPinnedNids.forEach(function (nid) {
    if (titleNids && !titleNids.has(String(nid))) return;
    if (present.has(String(nid))) return;
    const item = datetimeItemFromNid(nid);
    if (!item) return;
    // Checkbox off: pins must not resurrect a chat that is folded in the title pane.
    if (!ignoreFold && !openChats.has(String(item.convKey))) return;
    const askNid = datetimeItemNid(item);
    if (present.has(askNid)) return;
    datetimeItems.push(item);
    present.add(askNid);
  });
  datetimeItems.sort(function (a, b) { return (Number(b.ts) || 0) - (Number(a.ts) || 0); });
  // collectItems sorts newest-to-oldest; the complete list is rendered at once.
  dtStart = 0;
  dtEnd = datetimeItems.length;
}

function renderDateTimeWindow(nid, scroll, scrollMode = "center") {
  return;
  const releaseScrollGuard = beginScrollFetchGuard();
  const tb = $("dateTimeView");
  const tokens = parseSearch($("q").value).tokens;
  // Recompute on every sync so title-pane fold/unfold and navigation state are
  // reflected immediately. There is no centered window or batch eviction.
  buildDateTimeItems(tokens);
  const targetExists = !!nid && datetimeItems.some(function (it) {
    return datetimeItemNid(it) === nid || (it.answers || []).some(function (a) {
      return answerNidPrefix(a) + "-" + (a.recordKey || a.localIndex) === nid;
    });
  });
  tb.innerHTML = datetimeItems.length ? datetimeItemsHtml(datetimeItems, tokens) : "";
  $("empty").hidden = datetimeItems.length > 0;
  $("status").textContent = datetimeItems.length + " chronological items (fixed list)";
  if (nid && targetExists) requestAnimationFrame(() => selectItemByNid(nid, !!scroll, scrollMode));
  releaseScrollGuard();
}

let datetimeHeadRefreshInFlight = false;
let datetimeHeadRefreshAt = 0;

async function refreshDateTimeHead() {
  if (datetimeHeadRefreshInFlight || Date.now() - datetimeHeadRefreshAt < 1200) return;
  const releaseScrollGuard = beginScrollFetchGuard();
  datetimeHeadRefreshInFlight = true;
  datetimeHeadRefreshAt = Date.now();
  const wrap = $(".listwrap");
  const tb = $("dateTimeView");
  const oldHeight = wrap.scrollHeight;
  try {
    // Refresh the backing records as well as the ask index; scrolling alone
    // cannot reveal records that were absent from the in-memory snapshot.
    const freshRows = await getAll();
    if (freshRows.length) rows = freshRows;
    await loadAsksIndex();
    const q = $("q").value;
    const source = filter === "recycle" ? recycleChats : rows;
    matched = source.filter(r => !isChatHiddenByAnyBag(r) && matchRow(r, q));
    const tokens = parseSearch(q).tokens;
    renderDateTimeWindow(selectedNid, false);
    // Fixed-list mode intentionally does not compensate for sliding-window batches.
  } catch (err) {
    console.warn("Could not refresh datetime head", err);
  } finally {
    datetimeHeadRefreshInFlight = false;
    releaseScrollGuard();
  }
}
function appendDateTimeBatch(direction) {
  // Kept as a compatibility hook for existing scroll listeners. DateTime no
  // longer fetches or evicts batches; its complete list is rendered in place.
  if (middleMode === "item") renderDateTimeWindow(selectedNid, false);
}

function renderItemMode(tokens) {
  return;
  // A fresh search/filter invalidates the cached chronological list; ordinary
  // pane switching reuses it and does not rebuild the DOM.
  buildDateTimeItems(tokens);
  renderDateTimeWindow(selectedId, false);
}

function isItemDisplayed(node, body) {
  if (!node || !node.isConnected || node.hidden) return false;
  for (let parent = node; parent && parent !== body; parent = parent.parentElement) {
    if (parent.hidden || parent.style.display === "none") return false;
  }
  return !!(node.getClientRects && node.getClientRects().length);
}

function getVisibleItems() {
  const body = middleMode === "item" ? $("dateTimeView") : $("titleView");
  if (!body) return [];
  return Array.from(body.querySelectorAll(".ptt-node[data-nid], tr.item-row[data-nid]"))
    .filter(function (node) { return isItemDisplayed(node, body); });
}

function clearItemSelection() {
  document.querySelectorAll("#titleView .ptt-selected, #dateTimeView .ptt-selected").forEach(function (el) { el.classList.remove("ptt-selected"); });
}

function findConvForNid(nid) {
  nid = String(nid || "");
  if (!nid) return null;

  // 1. A visible DOM copy is authoritative and cheapest when available.
  const el = document.querySelector('.ptt-node[data-nid="' + CSS.escape(nid) + '"][data-ck], tr.item-row[data-nid="' + CSS.escape(nid) + '"][data-ck]');
  if (el && el.dataset.ck) return String(el.dataset.ck);

  // 2. Prefer the direct maps. nodeByNid is populated alongside the global
  // chronological index and avoids a full asks/answers scan for each NID.
  if (nidToConvKey.has(nid)) return String(nidToConvKey.get(nid));
  const entry = nodeByNid.get(nid);
  if (entry && entry.convKey != null) return String(entry.convKey);

  return null;
}

// Setting "goShowChatBar": navigation targets always get their chat info bar back.
function unhideChatBar(nid) {
  const box = $("goShowChatBar");
  if (!box || !box.checked) return;
  const ck = findConvForNid(nid);
  if (!ck) return;
  const row = $("titleView").querySelector('tr[data-id][data-ck="' + CSS.escape(ck) + '"]');
  if (row) row.hidden = false;
  revealChat(ck);
}

(function bindGoShowChatBar() {
  const box = $("goShowChatBar");
  if (!box) return;
  box.addEventListener("change", function () {
    chrome.storage.local.set({ goShowChatBar: box.checked });
  });
  chrome.storage.local.get({ goShowChatBar: false }).then(function (bag) {
    box.checked = bag.goShowChatBar === true;
  });
})();

function selectItemByNid(nid, scroll = false, scrollMode = "center") {
  if (!nid) return false;
  if (scroll && scrollMode === "head") unhideChatBar(nid);   // Go buttons use "head"
  // A new selection from another navigation route supersedes a pending
  // debounced slider target. The slider's own callback sets the guard below.
  if (!existingTimeSliderNavigating) cancelPendingExistingTimeSliderNavigation();

  const body = middleMode === "item" ? $("dateTimeView") : $("titleView");
  const candidates = body ? Array.from(
    body.querySelectorAll(".ptt-node[data-nid], tr.item-row[data-nid]")
  ).filter((node) => node.dataset.nid === nid) : [];
  // The title pane can temporarily contain duplicate physical DOM nodes for
  // one logical NID while older/revealed trees are being reconciled. Prefer a
  // displayed copy so selection and scrolling do not get trapped on a hidden
  // duplicate; navigation itself continues to use the unique logical NID.
  const isDisplayed = function (node) {
    if (!node || !node.isConnected || node.hidden) return false;
    for (let parent = node; parent && parent !== body; parent = parent.parentElement) {
      if (parent.hidden || parent.style.display === "none") return false;
    }
    return !!(node.getClientRects && node.getClientRects().length);
  };
  // In title mode, prefer a visible copy inside the owning conversation's
  // detail row. Duplicate NIDs can temporarily exist in stale/recycled trees;
  // never let an earlier hidden copy win merely because it appears first.
  let preferredCandidates = candidates;
  if (middleMode !== "item") {
    const ck = owningConversationKeyForNid(nid);
    if (ck != null) {
      const detail = Array.from(body.querySelectorAll("tr.cmt-row[data-ck]"))
        .find((row) => String(row.dataset.ck) === String(ck));
      if (detail) {
        const inOwner = candidates.filter((node) => detail.contains(node));
        if (inOwner.length) preferredCandidates = inOwner;
      }
    }
  }
  const el = preferredCandidates.find(isDisplayed) || preferredCandidates[0];

  // Do not commit selectedNid until a physical target was actually found.
  // Otherwise the next press starts from a logical selection that never got
  // focused, which can make navigation appear stuck.
  if (!el) return false;
  selectedNid = nid;
  updateGlobalNavSlider(globalIndexByNid.get(String(nid)) || 1);
  //updateExistingTimeNavSlider();
  updateExistingTimeNavSlider2();
  updateSelectionStatus("item", nid, findConvForNid(nid));
  clearItemSelection();
  el.classList.add("ptt-selected");

  if (scroll) {
    // For pane switches and Prev/Next navigation, keep the beginning of a
    // long item visible (tag/fold icon + timestamp + opening text). Short
    // items retain the usual centered scrolling behavior.
    const textEl = el.querySelector(":scope > .ptt-row .ptt-txt") || el.querySelector("td:nth-child(3)");
    const textLength = textEl ? (textEl.textContent || "").trim().length : 0;
    const revealHead = scrollMode === "head" && textLength >= 240;
const wrap = el.closest(".listwrap") || document.querySelector(".listwrap");
 //scrollItemFirstLineToCenter(el);
 //el.scrollIntoView({ block: "start", inline: "nearest", behavior: "smooth" });
 scrollItemFirstLineToCenterTempMarker(el);
   if (0) if (revealHead) {
      // Positive offset places the item this many pixels below the top of
      // the scroll viewport (clear of the sticky DateTime/title header).
      // Negative values are supported to move the item closer to/above the top.
      const wrap = document.querySelector(".listwrap");
      const offsetInput = $("headOffsetPx");
      const parsedOffset = offsetInput ? Number.parseInt(offsetInput.value, 10) : 36;
      const offset = Number.isFinite(parsedOffset) ? parsedOffset : 36;
      //if (wrap) {
      if (0) {
        const itemRect = el.getBoundingClientRect();
        const wrapRect = wrap.getBoundingClientRect();
        const targetTop = wrap.scrollTop + itemRect.top - wrapRect.top - offset;
        wrap.scrollTo({ top: targetTop, behavior: "smooth" });
      } else {
        //el.scrollIntoView({ block: "start", inline: "nearest", behavior: "smooth" });
        //scrollItemFirstLineToCenter(el);
      }
    } else {
    
    //  el.scrollIntoView({
    //    block: "center",
    //    inline: "nearest",
    //    behavior: "smooth"
    //  });
   // scrollItemFirstLineToCenter(el);
    
    }
  }

  return true;
}

function revealChat(ck) {
  if (!ck) return;
  openChats.add(ck);
  const detail = document.querySelector('tr.cmt-row[data-ck="' + CSS.escape(ck) + '"]');
  if (detail) detail.hidden = false;
  const fold = document.querySelector('button.fold[data-ck="' + CSS.escape(ck) + '"]');
  if (fold) fold.textContent = "\u2212";
}
function jumpItem(delta) {
  cancelPendingExistingTimeSliderNavigation();
  const items = getVisibleItems();
  if (!items.length) return;
  const body = middleMode === "item" ? $("dateTimeView") : $("titleView");
  const selectedEl = body && body.querySelector(".ptt-selected[data-nid], tr.ptt-selected[data-nid]");
  let idx = selectedEl ? items.indexOf(selectedEl) : -1;
  if (idx < 0) idx = items.findIndex(function (el) { return el.dataset.nid === selectedNid; });
  if (idx < 0) idx = 0;
  else idx = (idx + delta + items.length) % items.length;
  const el = items[idx];
  const nid = el.dataset.nid;
  revealChat(el.dataset.ck || findConvForNid(nid));
  selectedNid = nid;
  updateGlobalNavSlider(globalIndexByNid.get(String(nid)) || 1);
     if (dirtyflag1)  updateExistingTimeNavSlider();
    
    if (dirtyflag1) dirtyflag1 = false; 
  clearItemSelection();
  el.classList.add("ptt-selected");
  updateSelectionStatus("item", nid, el.dataset.ck || findConvForNid(nid));
  el.scrollIntoView({ block: "center" });
}

function getExistingItems() {
  const body = middleMode === "item" ? $("dateTimeView") : $("titleView");
  if (!body) return [];
  return Array.from(body.querySelectorAll(".ptt-node[data-nid], tr.item-row[data-nid]"));
}

function revealExistingItem(el) {
  if (!el) return;
  const ck = el.dataset.ck || findConvForNid(el.dataset.nid);
  if (ck) revealChat(ck);
  el.hidden = false;
  if (el.style.display === "none") el.style.display = "";
  const body = middleMode === "item" ? $("dateTimeView") : $("titleView");
  let parent = el.parentElement;
  while (parent && parent !== body) {
    parent.hidden = false;
    if (parent.style.display === "none") parent.style.display = "";
    parent = parent.parentElement;
  }
}

function jumpExistingItem(delta) {
  cancelPendingExistingTimeSliderNavigation();
  const items = getExistingItems();
  if (!items.length) return;
  const body = middleMode === "item" ? $("dateTimeView") : $("titleView");
  const selectedEl = body && body.querySelector(".ptt-selected[data-nid], tr.ptt-selected[data-nid]");
  let idx = selectedEl ? items.indexOf(selectedEl) : -1;
  if (idx < 0) idx = items.findIndex(function (el) { return el.dataset.nid === selectedNid; });
  if (idx < 0) idx = 0;
  else idx = (idx + delta + items.length) % items.length;
  const el = items[idx];
  revealExistingItem(el);
  const nid = el.dataset.nid;
  selectedNid = nid;
  updateGlobalNavSlider(globalIndexByNid.get(String(nid)) || 1);
    if (dirtyflag1)  updateExistingTimeNavSlider();
    
    if (dirtyflag1) dirtyflag1 = false; 
  clearItemSelection();
  el.classList.add("ptt-selected");
  updateSelectionStatus("item", nid, el.dataset.ck || findConvForNid(nid));
  el.scrollIntoView({ block: "center" });
}

function jumpExistingByTime(delta) {
    if (dirtyflag1)  updateExistingTimeNavSlider();
    
    if (dirtyflag1) dirtyflag1 = false; 
  const items = getExistingTimeNavigationItems();
  if (!items.length) {
    //updateExistingTimeNavSlider();
    return;
  }
  let idx = items.findIndex(function (item) { return item.nid === String(selectedNid || ""); });
     if (idx < 0) idx = 0;
  //else idx = (idx + delta + items.length) % items.length;
   //if (idx < 0) idx = 0;
  if (0) if (idx < 0) {
    const body = middleMode === "item" ? $("dateTimeView") : $("titleView");
    const selectedEl = body && body.querySelector(".ptt-selected[data-nid], tr.ptt-selected[data-nid]");
    if (selectedEl) idx = items.findIndex(function (item) { return item.nid === String(selectedEl.dataset.nid || ""); });
  }

  if (idx < 0) {
    $("status").textContent = "Select an indexed item first.";
    return;
  }
  
  
  
  const step = delta < 0 ? -1 : 1;
const targetIndex = (idx + step + items.length) % items.length;
  //const targetIndex = idx + (delta < 0 ? -1 : 1);
  if (targetIndex < 0 || targetIndex >= items.length) {
    $("status").textContent = "No further existing item in time order.";
 
    return;
  }
  const target = items[targetIndex];
  
  
  revealExistingItem(target.el);
  const selected = selectItemByNid(target.nid, true, "head");
  if (!selected) $("status").textContent = "Could not focus existing item " + target.nid + ".";
 
}

function updateHeaderIndicators() {
  const thDt = $("thDateTime");
  const thTi = $("thTitle");
  if (thDt) thDt.textContent = "date-time" + (middleMode === "item" ? " ↓" : "");
  if (thTi) thTi.innerHTML = "Title" + (middleMode === "ptt" ? " ↓" : "") + ' <span class="grip" data-col="thTitle"></span>';
  const sel = $("dispMode");
  if (sel && sel.value !== dispStyle) sel.value = dispStyle;
}

function sortHits() {
  if (hitSort === "ts-desc") hitList.sort((a, b) => (b.ts || 0) - (a.ts || 0));
  else if (hitSort === "ts-asc") hitList.sort((a, b) => (a.ts || 0) - (b.ts || 0));
  const th = $("thHitDt");
  if (th) th.textContent = "datetime" + (hitSort === "ts-desc" ? " ↓" : hitSort === "ts-asc" ? " ↑" : "");
}

function paintHits(tokens) {
  // Keep hitList populated for Prev/Next Hit navigation, but do not render the
  // lower pane while the user has explicitly invalidated it.
  if ($("invalidateLowerPane") && $("invalidateLowerPane").checked) return;
  if (!delSort) sortHits();
  const tb = $("hitBody");
  tb.innerHTML = hitList.map(function (h, i) {
    return '<tr data-hi="' + i + '"><td>' + esc(fmtTs(h.ts)) + "</td><td>" + esc(fmtTs(h.deletedAt)) + "</td><td>" + h.urlid + "</td><td>" + esc(h.node) + "</td><td>" + h.lineNo + "</td><td>" + highlightText(h.line, tokens) + "</td></tr>";
  }).join("");
}

// Chat keys that already have a row in the title pane.
function renderedRowKeys(tb) {
  return new Set(Array.from(tb.querySelectorAll("tr[data-id][data-ck]"), function (row) {
    return String(row.dataset.ck || "");
  }));
}

function renderSlice(reset) {
  if (middleMode === "item") {
    //if (reset || !datetimeItems.length) renderItemMode(parseSearch($("q").value).tokens);
     
     if (selectedId && !$("dateTimeView").querySelector('[data-nid="' + CSS.escape(selectedId) + '"]')) renderDateTimeWindow(selectedId, true);
   
    // if (selectedId ) renderDateTimeWindow(selectedId, true);
    updateHeaderIndicators();
    return;
  }
  const tb = $("titleView");
  if (reset) { shown = 0; tb.innerHTML = ""; }
  // Pick by what is on screen: kept rows are not necessarily the first N matches.
  const present = renderedRowKeys(tb);
  const next = matched.filter(function (r) { return !present.has(String(r.convKey)); }).slice(0, PAGE);
  if (next.length) {
    tb.insertAdjacentHTML("beforeend", next.map(rowHtml).join(""));
    dirtyflag1 = true;
  }
  if (0) next.forEach(function (r) {
    const index = matched.indexOf(r);
    if (index >= 0) insertTitleSessionAtSearchPosition(index);
  });
  next.forEach(function (r) { renderedCks.add(String(r.convKey)); });
  const onScreen = renderedRowKeys(tb);
  shown = matched.filter(function (r) { return onScreen.has(String(r.convKey)); }).length;
  $("empty").hidden = matched.length > 0;
  $("status").textContent = shown + " of " + matched.length + " shown";
  updateHeaderIndicators();
  if (selectedNid) selectItemByNid(selectedNid, false);
}

function pushHist(q) {
  const s = String(q || "").trim();
  if (!s || s === lastLoggedQ) return;
  lastLoggedQ = s;
  searchHist = searchHist.filter((x) => x !== s);
  searchHist.unshift(s);
  searchHist = searchHist.slice(0, 40);
  try { chrome.storage.local.set({ explorerSearchHist: searchHist }); } catch (_) {}
  paintHist();
}

function paintHist() {
  const box = $("qHist");
  box.innerHTML = searchHist.map((s) => "<div>" + esc(s) + "</div>").join("");
}

function applyEditedText(recordKey, kind, text) {
  if (!recordKey) return;
  asksByConv.forEach(function (list) {
    list.forEach(function (ask) {
      if (kind !== "answer" && ask.recordKey === recordKey) ask.text = text;
      (ask.answers || []).forEach(function (ans) {
        if (kind === "answer" && ans.recordKey === recordKey) ans.text = text;
      });
    });
  });
  rows.forEach(function (row) {
    if (row.recordKey === recordKey) row.text = text;
  });
  recycleAsks.forEach(function (list) {
    list.forEach(function (ask) {
      if (ask.recordKey === recordKey) ask.text = text;
    });
  });
}

// Refresh only the edited message inside its existing three-line PTT node.
// Keep chat metadata, item metadata, tree controls, menu and node identity intact.

// Update only the liked star and the 3-dots menu button on an existing node.
function refreshLikedStateInNode(nodeEl, dotsBtn, liked) {
  if (!nodeEl || !dotsBtn) return;
  const menu = dotsBtn.parentElement && dotsBtn.parentElement.querySelector(".ptt-menu");
  if (menu) {
    const btn = menu.querySelector(".ptt-like, .ptt-unlike");
    if (btn) {
      //btn.className = liked ? "ptt-unlike" : "ptt-like";
      //btn.textContent = liked ? "Unlike" : "Like";
    }
    
    
    // const btn2 = menu.querySelector(".ptt-unlike");
    //if (btn2) btn2.textContent = '';
    
  }
  dotsBtn.dataset.liked = liked ? "1" : "0";

  const row = nodeEl.querySelector(":scope > .ptt-row");
  if (row) {
    let star = row.querySelector(".ptt-like-mark");
    if (liked) {
      if (!star) {
        star = document.createElement("span");
        star.className = "ptt-like-mark";
        star.title = "liked";
        star.textContent = "\u2605";
        const meta = row.querySelector(".ptt-item-meta") || row;
        meta.prepend(star);
      }
    } else if (star) {
      star.remove();
    }
  }
}

function refreshEditedMessageInNode(nodeEl, dotsBtn, text) {
  if (!nodeEl) return;
  const nid = String(nodeEl.dataset.nid || (dotsBtn && dotsBtn.dataset.nid) || "");
  const convKey = String(nodeEl.dataset.ck || nidToConvKey.get(nid) || "");
  const tokens = parseSearch($("q").value).tokens;
  const titlePane = !!nodeEl.closest("#titleView");
  const content = nodeEl.querySelector(":scope > .ptt-row .ptt-message-content .msg-content");
  const labelWrap = nodeEl.querySelector(":scope > .ptt-row .ptt-item-meta .ptt-label-wrap");
  if (!content) return;

  const expanded = content.dataset.expanded === "1";
  content.dataset.text = String(text == null ? "" : text);
  content.dataset.foldable = shouldFoldMessage(text) ? "1" : "0";
  content.dataset.expanded = expanded ? "1" : "0";
  content.innerHTML = messageShownHtml(text, tokens, nid, expanded, convKey, titlePane);

  if (labelWrap) {
    let toggle = labelWrap.querySelector(".msg-toggle");
    if (shouldFoldMessage(text)) {
      if (!toggle) {
        toggle = document.createElement("a");
        toggle.href = "#";
        toggle.className = "msg-toggle";
        toggle.dataset.foldId = nid;
        labelWrap.appendChild(toggle);
      }
      toggle.dataset.foldId = nid;
      toggle.textContent = expanded ? "Show less" : "Read more";
      toggle.setAttribute("aria-expanded", expanded ? "true" : "false");
    } else if (toggle) {
      toggle.remove();
    }
  }
  if (dotsBtn) dotsBtn.dataset.text = String(text == null ? "" : text);
}

function readFoldSetting(input) {
  const raw = String(input.value == null ? "" : input.value).trim();
  if (raw === "") return 0;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}
["foldM", "foldN"].forEach(function (id) {
  const input = $(id);
  if (!input) return;
  input.addEventListener("change", function () {
    const value = readFoldSetting(input);
    input.value = String(value);
    if (id === "foldM") foldM = value; else foldN = value;
    document.documentElement.style.setProperty("--fold-visual-lines", String(Math.max(1, foldM + foldN + 1)));
    seek($("q").value);
  });
});

document.documentElement.style.setProperty("--fold-visual-lines", String(Math.max(1, foldM + foldN + 1)));

function seek(q) {
  if (!forceAll) forceAllActive = false;
  // These derived indexes are scoped to one search/render pass. Build lazily and
  // reuse them across every item rendered for the same conversation.
  chatItemOrderCache.clear();
  const unfoldQuery = String(q == null ? "" : q);
  const isNewQuery = lastUnfoldQuery !== unfoldQuery;
  if (lastUnfoldQuery !== null && isNewQuery) {
    // A genuinely new query starts with the default "Hit" policy per chat.
    // Explicit per-message choices survive query changes.
    //alert('lastUnfoldQuery !== null && isNewQuery');
    chatUnfoldModes.clear();
    // m/n/p/q insertions are scoped to the current search only.
    navigationPinnedNids.clear();
  }
  lastUnfoldQuery = unfoldQuery;
  forceOpenAsk.clear();
  const parsed = parseSearch(q);
  paintTokenBar(parsed.tokens);
  const source = filter === "recycle" ? recycleChats : rows;
  if (!globalNidByIndex.size) buildGlobalChronologicalIndex();
  matched = source.filter(function (r) { return !isChatHiddenByAnyBag(r) && matchRow(r, q); });
  if ((isNewQuery && parsed.tokens.length) || forceAll) matched.forEach(function (r) { openChats.add(r.convKey); });
  hitList = [];
  if (parsed.tokens.length || forceAll) matched.forEach(function (r) { collectHits(r, parsed.tokens); });
  searchHitNids.clear();
  hitList.forEach(function (h) {
    if (/^(?:onMsg|ask|ans|sei|seo)-/.test(String(h.nid || ""))) searchHitNids.add(String(h.nid));
  });
  hitCursor = hitList.length ? 0 : -1;
  setSeek(100, "Seek 100%  " + matched.length + " urls + " + hitList.length + " hits");
  datetimeItems = []; dtStart = dtEnd = 0;
  if ($("dateTimeView")) $("dateTimeView").innerHTML = "";
  shown = 0;
  const titleBody = $("titleView");
  // Same query (a bag switch, refresh of the list): keep the pane and only
  // hide/show by bag, in search and no-search. A new query still rebuilds.
  let keepExisting = !forceAll && !isNewQuery && titleBody && titleBody.querySelector("tr[data-id][data-ck]");
    keepExisting = !forceAll  
   if (keepExisting) {
    const allowed = new Set(matched.map(function (r) { return String(r.convKey); }));
    const hiddenCks = new Set(source.filter(isChatHiddenByAnyBag).map(function (r) { return String(r.convKey); }));
    titleBody.querySelectorAll("tr[data-id][data-ck]").forEach(function (row) {
      const ck = String(row.dataset.ck || "");
      renderedCks.add(ck);
      const inBag = allowed.has(ck);
      const hiddenByBag = hiddenCks.has(ck);
      //row.hidden = hiddenByBag || !inBag;
      //row.hidden = !inBag;
      const detail = titleBody.querySelector('tr.cmt-row[data-ck="' + CSS.escape(ck) + '"]');
      if (row.hidden) {					 
//jcxn
        if (detail) detail.hidden = false;
        return;
      }
      if (detail) {
        openChats.add(ck);
        detail.hidden = false;
        const tree = detail.querySelector(".ptt-tree") || detail.querySelector("td");
        const replace = $("replaceExistingNid") && $("replaceExistingNid").checked;
        const hits = hitList.filter(function (h) { return String(h.convKey) === ck; });
        hits.forEach(function (h) {
          const nid = String(h.nid);
          if (searchInFavOnlyLiked()) {
            const hitNode = findByNid(nid);
            if (!hitNode || !hitNode.node || !nodeLiked(hitNode.node)) return;
          }
          const existing = detail.querySelector('.ptt-node[data-nid="' + CSS.escape(nid) + '"]');
          if (existing) {
            if (!replace) return;          // option 1: keep each data-nid once
            existing.remove();             // option 2: drop old, add fresh
          }
          if (tree) insertNidTimestampOrdered(tree, nodeHtmlFor(nid, ck, parsed.tokens), h.ts || 0);
        });
      } else if (parsed.tokens.length) {
        // Chat is entering this bag with no detail yet. Create its hits once.
        const session = matched.find(function (r) { return String(r.convKey) === ck; });
        if (session) {
          openChats.add(ck);
          row.insertAdjacentHTML("afterend",
            '<tr class="cmt-row" data-ck="' + esc(ck) + '"><td colspan="6">' +
            askBlock(session, viewAsks(ck), parsed.tokens) + "</td></tr>");
        }
      }
    });
    matched.slice(0, PAGE).forEach(function (r) {
      const ck = String(r.convKey);
      if (renderedCks.has(ck)) return;
      renderedCks.add(ck);
      if (parsed.tokens.length) openChats.add(ck);
      titleBody.insertAdjacentHTML("beforeend", rowHtml(r));
    });
    shown = matched.filter(function (r) { return renderedCks.has(String(r.convKey)); }).length;
    } else if (forceAll) {
  // original wipe + rebuild
  //if (titleBody) titleBody.innerHTML = "";
  const firstPage = matched.slice(0, PAGE);
  if (firstPage.length && titleBody) titleBody.insertAdjacentHTML("beforeend", firstPage.map(rowHtml).join(""));
  shown = firstPage.length;
  }  
  
  
  
  
  
  
  
  
  
  
  
  // Search fills both panes. Date-pane render happens before the pin replay
  // below, so a later m/n insert is not wiped by this search render.
  renderItemMode(parsed.tokens);
  if (middleMode !== "item") {
    $("empty").hidden = matched.length > 0;
    $("status").textContent = shown + " of " + matched.length + " shown";
  }
  paintHits(parsed.tokens);
  updateHeaderIndicators();
  // Re-apply m/n/p/q pins after a same-query rebuild (fold, filter, etc.).
  // A new or cleared search already emptied the set above.
  // No-search: restore only nodes that were already on screen, and only for
  // chats this bag listed. Do not pin-replay items from outside the bag.
  if (keepExisting) {
    // Pane was kept. m/n nodes are still in their detail rows.
  } else if (navigationPinnedNids.size) {
    const pinTokens = parsed.tokens;
    navigationPinnedNids.forEach(function (nid) {
      ensureTitleNidRendered(nid, pinTokens);
      ensureDateTimeNidRendered(nid, pinTokens);
    });
  }
  if (selectedNid) selectItemByNid(selectedNid, false);
  // Both search-hit membership and the rendered item collection are current.
  updateExistingTimeNavSlider();
}



function jumpHit(i) {
  if (!hitList.length) return;

  hitCursor = (i + hitList.length) % hitList.length;
  const h = hitList[hitCursor];

  //selectedId = h.urlid;
  
  console.log( "in jumpHit , h.urlid is :", h.urlid   );
  console.log( "in jumpHit , h.nid is :", h.nid   );
  
  
  selectedId = h.nid;
  updateSelectionStatus("hit", h.nid, h.convKey);
  revealChat(h.convKey);

  if (String(h.node).indexOf("ans#") === 0 || String(h.node).indexOf("seo#") === 0) {
    openAns.add(h.convKey);
  }

  if (middleMode === "item") {
    // Preserve the existing DateTime-pane behavior.
    renderSlice(true);
    //alert (' hit ');
  } else {
    // Find the target session in the complete search result list.
    const targetIndex = matched.findIndex(
      r => String(r.id) === String(h.urlid)
    );

    if (targetIndex >= 0) {
      const tb = $("titleView");
      const pageStart = Math.floor(targetIndex / PAGE) * PAGE;
      const pageItems = matched.slice(pageStart, pageStart + PAGE);

      // Render the target page BEFORE looking for the target node.
      //tb.innerHTML = pageItems.map(rowHtml).join("");
      shown = pageStart + pageItems.length;

      $("empty").hidden = matched.length > 0;
      $("status").textContent =
        shown + " of " + matched.length + " shown";

      updateHeaderIndicators();
    }
  }

  paintHits(parseSearch($("q").value).tokens);

  document.querySelectorAll("#hitBody tr").forEach(tr => {
    tr.classList.toggle(
      "on",
      Number(tr.dataset.hi) === hitCursor
    );
  });

  // Wait until the new title-pane DOM has been laid out.
  requestAnimationFrame(() => {
    const activeBody = middleMode === "item"
      ? $("dateTimeView")
      : $("titleView");

    const row = $("titleView").querySelector(
      'tr[data-id="' + CSS.escape(String(h.urlid)) + '"]'
    );

    if (row) {
      row.scrollIntoView({ block: "center" });
    }

    const node = activeBody.querySelector(
      '.ptt-node[data-nid="' + CSS.escape(String(h.nid)) + '"]'
    );

    if (node) {
      node.classList.add("ptt-jump");
      node.scrollIntoView({ block: "center" });

      setTimeout(() => {
        node.classList.remove("ptt-jump");
      }, 1200);
    }
  });
}

 
 
 
 
 
 
 
 
 
 
 
 

async function loadRecycle() {
  recycleItems = [];
  recycleAsks.clear();
  recycleChats = [];
  try {
    const res = await chrome.runtime.sendMessage({ type: "get-recycle" });
    recycleItems = (res && res.rows) || [];
  } catch (_) {}
  const chats = new Map();
  recycleItems.forEach(function (item) {
    const convKey = item.convKey || ("recycle|" + item.id);
    if (!chats.has(convKey)) {
      const d = new Date(item.deletedAt || item.ts || Date.now());
      chats.set(convKey, {
        id: item.id,
        convKey: convKey,
        platform: item.platform || "",
        title: item.title || (rows.find(function (r) { return r.convKey === convKey; }) || {}).title || "(recycled)",
        conversationId: item.conversationId || "",
        url: item.url || "",
        date: fmtTs(d.getTime()).slice(0, 10),
        time: fmtTs(d.getTime()).slice(11),
        deletedAt: item.deletedAt || 0,
        askCount: 0
      });
    }
    const list = recycleAsks.get(convKey) || [];
    const kind = item.kind || (String(item.originKey || "").includes("|onMsg|") ? "onMsg" : "ask");
    if (kind === "answer") {
      const parentIndex = item.askLocalIndex || 0;
      let parent = list.find(function (a) { return a.localIndex === parentIndex && a.kind !== "answer"; });
      if (!parent) {
        parent = {
          recordKey: "recycle-dummy:" + item.id,
          text: "(ask not logged)",
          ts: item.ts || 0,
          source: "seen-dummy",
          kind: "ask",
          localIndex: parentIndex || "?",
          answers: []
        };
        list.push(parent);
      }
      parent.answers.push({
        recordKey: "recycle:" + item.id,
        text: item.text || "",
        ts: item.ts || 0,
        localIndex: item.localIndex || item.id,
        source: "seen"
      });
    } else {
      list.push({
        recordKey: "recycle:" + item.id,
        text: item.text || "",
        ts: item.ts || 0,
        deletedAt: item.deletedAt || 0,
        responseId: item.responseId || "",
        source: kind === "onMsg" ? "onMsg" : "seen",
        kind: kind,
        localIndex: item.localIndex || item.id,
        answers: []
      });
    }
    recycleAsks.set(convKey, list);
    chats.get(convKey).askCount = list.length;
    chats.get(convKey).deletedAt = Math.max(chats.get(convKey).deletedAt || 0, item.deletedAt || 0);
  });
  recycleChats = Array.from(chats.values());
}

// Loads run one at a time, so quick clicks on the boxes can't interleave.
let loadChain = Promise.resolve();
function loadLazy() {
  loadChain = loadChain.then(loadLazyNow);
  return loadChain;
}
async function loadLazyNow() {
  rows = []; matched = []; shown = 0;
  renderedCks.clear();
  if ($("titleView")) $("titleView").innerHTML = "";
  if ($("dateTimeView")) $("dateTimeView").innerHTML = "";
  datetimeItems = []; dtStart = dtEnd = 0;
  setSeek(0, "Loading 0%");
  try {
    await loadAsksIndex();
    rows = await getAll();
    updateLockAllTitlesButton();
    await loadRecycle();
    // Refresh both the chronological indexes and the direct NID lookup after
    // the main and recycle collections have been loaded.
    buildGlobalChronologicalIndex();
    seek($("q").value);
    $("status").textContent = rows.length
      ? (shown + " of " + matched.length + " shown")
      : "0 chats.";
    if (!globalNidByIndex.size) buildGlobalChronologicalIndex();
 
    
  } catch (err) {
    $("status").textContent = "Load error: " + err;
    $("empty").hidden = false;
    $("empty").textContent = String(err);
  }
}

function onTreeToggle(e) {
  const tog = e.target.closest(".ptt-tog");
  if (!tog || tog.disabled) return;
  e.stopPropagation();
  const node = tog.closest(".ptt-node");
  const kids = node && node.querySelector(":scope > .ptt-kids");
  if (!kids) return;
  kids.hidden = !kids.hidden;
  const mark = kids.hidden ? "+" : "\u2212";
  node.querySelectorAll(":scope > .ptt-row > .ptt-tog").forEach(function (b) {
    if (!b.disabled) b.textContent = mark;
  });
  const ak = tog.dataset.ak;
  if (ak) {
    if (kids.hidden) forceOpenAsk.delete(ak);
    else forceOpenAsk.add(ak);
  }
}

function placeMenu(menu, dots) {
  menu.hidden = false;
  menu.style.position = "fixed";
  menu.style.zIndex = "1000";
  const r = dots.getBoundingClientRect();
  const w = menu.offsetWidth || 88;
  const h = menu.offsetHeight || 0;
  const below = r.bottom + 2;
  const top = (below + h > window.innerHeight && r.top - h - 2 > 0) ? (r.top - h - 2) : below;
  let left = r.right - w;
  if (left < 4) left = 4;
  if (left + w > window.innerWidth - 4) left = window.innerWidth - w - 4;
  menu.style.top = top + "px";
  menu.style.left = left + "px";
}
function closeMenus() {
  document.querySelectorAll(".ptt-menu").forEach(function (m) { m.hidden = true; });
}
document.querySelectorAll(".listwrap, .hitwrap").forEach(function (box) {
  box.addEventListener("scroll", closeMenus, true);
});
window.addEventListener("resize", closeMenus);
// Conversation title editing and locking are persisted by the background script,
// which also guards the canonical title-update path used by platform sync.
function updateLockAllTitlesButton() {
  const button = $("lockAllTitlesBtn");
  if (!button) return;
  const allLocked = rows.length > 0 && rows.every(function (r) { return !!r.titleLocked; });
  button.dataset.allLocked = allLocked ? "1" : "0";
  button.textContent = "lockAllTitlesBtn";
  button.title = allLocked
    ? "Currently all titles are locked; click to unlock all titles"
    : "Currently not all titles are locked; click to lock all titles";
}

$("lockAllTitlesBtn").addEventListener("click", async function () {
  const lock = $("lockAllTitlesBtn").dataset.allLocked !== "1";
  const result = await chrome.runtime.sendMessage({ type: "set-all-title-locks", locked: lock });
  if (result && result.error) {
    $("status").textContent = "Title lock update failed: " + result.error;
    return;
  }
  await loadLazy();
  $("status").textContent = lock ? "All saved conversation titles locked." : "All saved conversation titles unlocked.";
});

document.addEventListener("change", async function (e) {
  const checkbox = e.target.closest("input[data-title-lock][data-ck]");
  if (!checkbox) return;
  const result = await chrome.runtime.sendMessage({
    type: "set-title-lock", convKey: checkbox.dataset.ck, locked: checkbox.checked
  });
  if (!result || result.error || !result.ok) {
    checkbox.checked = !checkbox.checked;
    $("status").textContent = "Could not save title lock" + (result && result.error ? ": " + result.error : ".");
    return;
  }
  const rec = rows.find(function (r) { return String(r.convKey) === String(checkbox.dataset.ck); });
  if (rec) rec.titleLocked = checkbox.checked;
  updateLockAllTitlesButton();
  $("status").textContent = checkbox.checked ? "Conversation title locked." : "Conversation title unlocked.";
});


// ---- Lock/unlock titles of the current bag's chats by last-updated date range ----
(function setupLockRangeTitles() {
  const anchor = $("lockAllTitlesBtn");
  if (!anchor || $("lockRangeTitlesBtn")) return;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.id = "lockRangeTitlesBtn";
  btn.textContent = "lockRange";
  btn.title = "Lock or unlock titles of chats in the current bag whose last update falls in a date range";
  anchor.insertAdjacentElement("afterend", btn);

  function toDateInput(ts) {
    if (ts == null) return "";
    const d = new Date(ts);
    const p = function (n) { return String(n).padStart(2, "0"); };
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
  }
  function bagChats() {
    if (filter === "recycle") return [];
    return rows.filter(function (r) { return chatMatchesBag(r) && !isChatHiddenByAnyBag(r); });
  }

  btn.addEventListener("click", function () {
    if (filter === "recycle") { $("status").textContent = "Pick a bag other than the recycle bin first."; return; }
    if (document.getElementById("lockRangeDlg")) return;
    const cal = calendarRange();
    const ov = document.createElement("div");
    ov.id = "lockRangeDlg";
    ov.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.35);z-index:99999;display:flex;align-items:center;justify-content:center;";
    ov.innerHTML =
      '<div style="background:#fff;color:#222;border:1px solid #888;border-radius:6px;padding:14px 16px;min-width:300px;font:13px sans-serif;box-shadow:0 4px 18px rgba(0,0,0,.35)">' +
      '<div style="font-weight:bold;margin-bottom:8px">Lock titles by last-updated date</div>' +
      '<div style="margin-bottom:6px">From <input type="date" id="lrFrom"> to <input type="date" id="lrTo"></div>' +
      '<div style="margin-bottom:6px"><label><input type="radio" name="lrMode" value="lock" checked> Lock</label> ' +
      '<label style="margin-left:10px"><input type="radio" name="lrMode" value="unlock"> Unlock</label></div>' +
      '<div id="lrCount" style="margin-bottom:10px;color:#555"></div>' +
      '<div style="text-align:right"><button type="button" id="lrCancel">Cancel</button> <button type="button" id="lrApply">Apply</button></div></div>';
    document.body.appendChild(ov);
    $("lrFrom").value = toDateInput(cal.minTs);
    $("lrTo").value = toDateInput(cal.maxTs);

    function targets() {
      const mode = ov.querySelector('input[name="lrMode"]:checked').value;
      const lo = parseBound($("lrFrom").value, false);
      const hi = parseBound($("lrTo").value, true);
      const all = bagChats();
      const inRange = all.filter(function (r) {
        const t = Number(rowTs(r)) || 0;
        return (lo == null || t >= lo) && (hi == null || t <= hi);
      });
      const want = mode === "lock";
      return { mode: mode, all: all.length, inRange: inRange.length,
               list: inRange.filter(function (r) { return !!r.titleLocked !== want; }) };
    }
    function paint() {
      const t = targets();
      $("lrCount").textContent = t.all + " chats in this bag, " + t.inRange + " updated in range; " +
        t.list.length + " will be " + (t.mode === "lock" ? "locked" : "unlocked") + ".";
      $("lrApply").disabled = !t.list.length;
    }
    ov.addEventListener("input", paint);
    ov.addEventListener("change", paint);
    paint();
    $("lrCancel").addEventListener("click", function () { ov.remove(); });
    ov.addEventListener("mousedown", function (e) { if (e.target === ov) ov.remove(); });
    $("lrApply").addEventListener("click", async function () {
      const t = targets();
      const lock = t.mode === "lock";
      ov.remove();
      let done = 0, failed = 0;
      for (const r of t.list) {
        $("status").textContent = (lock ? "Locking" : "Unlocking") + " titles… " + done + "/" + t.list.length;
        let res = null;
        try { res = await chrome.runtime.sendMessage({ type: "set-title-lock", convKey: r.convKey, locked: lock }); } catch (_) {}
        if (res && res.ok && !res.error) {
          r.titleLocked = lock;
          done++;
          document.querySelectorAll('input[data-title-lock][data-ck="' + CSS.escape(String(r.convKey)) + '"]')
            .forEach(function (c) { c.checked = lock; });
        } else failed++;
      }
      updateLockAllTitlesButton();
      $("status").textContent = (lock ? "Locked " : "Unlocked ") + done + " title(s)" + (failed ? "; " + failed + " failed." : ".");
    });
  });
})();

function refreshChatTitle(ck, title) {
  const rec = rows.find(function (r) { return String(r.convKey) === String(ck); });
  if (rec) rec.title = title;
  const matchedRec = matched.find(function (r) { return String(r.convKey) === String(ck); });
  if (matchedRec && matchedRec !== rec) matchedRec.title = title;

  document.querySelectorAll('button.chat-title-edit[data-ck="' + CSS.escape(ck) + '"]').forEach(function (btn) {
    const td = btn.closest("td");
    if (!td) return;
    td.title = title;
    const b = td.querySelector(":scope > b");
    if (b) {
      b.textContent = title;
      return;
    }
    const controls = btn.closest(".chat-title-controls");
    let n = controls && controls.nextSibling;
    while (n && n.nodeType !== 3) n = n.nextSibling;
    if (n) n.nodeValue = title;
    else td.appendChild(document.createTextNode(title));
  });
}
document.addEventListener("click", function (e) {

  
  

  const btn = e.target.closest(".chat-clear-dom");
  if (!btn) return;
  e.preventDefault();
  e.stopPropagation();
  clearChatDom(btn.dataset.ck || "");
  $("status").textContent = "Cleared DOM for chat " + (btn.dataset.ck || "");
});

function clearChatDom(ck) {
  if (!ck) return;
  const titlePane = $("titleView");
  if (titlePane) {
    const detail = titlePane.querySelector('tr.cmt-row[data-ck="' + CSS.escape(String(ck)) + '"]');
    if (detail) detail.remove();
  }
  const datePane = $("dateTimeView");
  if (datePane) {
    datePane.querySelectorAll('[data-ck="' + CSS.escape(String(ck)) + '"]').forEach(function (el) {
      if (el.classList.contains("ptt-node") || el.classList.contains("cmt-row") || el.classList.contains("banner")) el.remove();
    });
  }
  openChats.delete(String(ck));
  chatUnfoldModes.delete(String(ck));
}




// Delegate from the document so Read more / Show less works in both panes.
document.addEventListener("click", function (e) {
//document.addEventListener("mousedown", function (e) {
	
	
  if (1) {
  	  const itemRow = e.target.closest("tr.item-row");
  if (itemRow && itemRow.dataset.nid) {
      e.preventDefault();
    e.stopPropagation();
    //hitNavFresh = 1;
    selectItemByNid(itemRow.dataset.nid, false);
    return;
  }
  }
	
	
  const titleEdit = e.target.closest("button[data-title-edit][data-ck]");
  if (titleEdit) {
    e.preventDefault();
    e.stopPropagation();
    const ck = titleEdit.dataset.ck;
    const rec = rows.find(function (r) { return String(r.convKey) === String(ck); }) || matched.find(function (r) { return String(r.convKey) === String(ck); });
    if (!rec) { $("status").textContent = "Could not find conversation for title edit."; return; }
    const edited = window.prompt("Edit conversation title:", String(rec.title || ""));
    if (edited === null) return;
    const title = edited.trim();
    if (!title) { $("status").textContent = "Title was not changed: title cannot be empty."; return; }
    chrome.runtime.sendMessage({ type: "set-conversation-title", convKey: ck, title: title }, function (result) {
      const err = chrome.runtime.lastError;
      if (err || !result || !result.ok) {
        $("status").textContent = "Title edit failed: " + (err ? err.message : (result && result.error) || "conversation not found");
        return;
      }
      refreshChatTitle(ck, title);
      $("status").textContent = "Conversation title saved.";
    });
    return;
  }
  const dots = e.target.closest(".ptt-dots");
  if (dots) {
    e.stopPropagation();
    const menu = dots.parentElement.querySelector(".ptt-menu");
    const open = menu.hidden;
    closeMenus();
    if (open) placeMenu(menu, dots);
    return;
  }
  const editBtn = e.target.closest(".ptt-edit");
  if (editBtn) {
    e.preventDefault();
    e.stopPropagation();
    const more = editBtn.closest(".ptt-more");
    const dotsBtn = more && more.querySelector(".ptt-dots");
    const nodeEl = editBtn.closest(".ptt-node");
    const messageBox = nodeEl && nodeEl.querySelector(":scope > .ptt-row .ptt-message-content");
    if (!dotsBtn || !nodeEl || !messageBox) return;
    closeMenus();
    const originalHtml = messageBox.innerHTML;
    const box = document.createElement("textarea");
    box.className = "ptt-editbox";
    box.value = dotsBtn.dataset.text || "";
    const actions = document.createElement("div");
    actions.className = "ptt-edit-actions";
    const save = document.createElement("button");
    save.type = "button";
    save.textContent = "Save";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.textContent = "Cancel";
    messageBox.replaceChildren(box, actions);
    actions.append(save, cancel);

    cancel.onclick = function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      messageBox.innerHTML = originalHtml;
    };
    save.onclick = function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      const rk = dotsBtn.dataset.rk;
      const kind = dotsBtn.dataset.kind;
      const editedText = box.value;
      const msg = rk.indexOf("recycle:") === 0
        ? { type: "update-recycle-text", id: Number(rk.slice(8)), text: editedText }
        : { type: "update-node-text", recordKey: rk, kind: kind, text: editedText };
      save.disabled = true;
      cancel.disabled = true;
      chrome.runtime.sendMessage(msg, function (result) {
        const err = chrome.runtime.lastError;
        if (err || (result && (result.ok === false || result.error))) {
          save.disabled = false;
          cancel.disabled = false;
          $("status").textContent = "Text save failed: " + (err ? err.message : result.error);
          return;
        }
        applyEditedText(rk, kind, editedText);
        messageBox.innerHTML = originalHtml;
        refreshEditedMessageInNode(nodeEl, dotsBtn, editedText);
        
        const nid = String(dotsBtn.dataset.nid || (nodeEl && nodeEl.dataset.nid) || "");
        const ck = String((nodeEl && nodeEl.dataset.ck) || nidToConvKey.get(nid) || "");
        if (typeof logUserAction === "function") {
  actionEntry=logUserAction("edit", nid, ck);
  prependActionRecordToNonEmptyPane(actionEntry);
}
//updateNonEmptyActionPaneForEdit(nid, ck);
//prependActionRecordToNonEmptyPane("edit", nid, ck);        
        
        $("status").textContent = "Text saved.";
      });
    };
    return;
  }
  const likeBtn = e.target.closest(".ptt-like, .ptt-unlike");
  if (likeBtn) {
    const more = likeBtn.closest(".ptt-more");
    const dotsBtn = more && more.querySelector(".ptt-dots");
    closeMenus();
    if (!dotsBtn) return;
    const nodeEl = likeBtn.closest(".ptt-node");
    const nid = dotsBtn.dataset.nid || (nodeEl && nodeEl.dataset.nid) || "";
    const hit = findByNid(nid);
    const rk = (hit && hit.node && hit.node.recordKey) || dotsBtn.dataset.rk || "";
    const kind = (hit && hit.kind) || dotsBtn.dataset.kind || "ask";
    const liked = likeBtn.classList.contains("ptt-like");
    const ck = (nodeEl && nodeEl.dataset.ck) || nidToConvKey.get(nid) || "";
    if (!rk) { $("status").textContent = "Like failed: no record for " + nid; return; }
    if (hit && hit.node) hit.node.liked = liked;
    if (ck) openChats.add(ck);
   const actionEntry = logUserAction(liked ? "like" : "unlike", nid, ck);
prependActionRecordToNonEmptyPane(actionEntry);
   
   // logUserAction(liked ? "like" : "unlike", nid, ck);
    
    //prependActionRecordToNonEmptyPane(liked ? "like" : "unlike", nid, ck);;
    
    chrome.runtime.sendMessage({ type: "set-liked", recordKey: rk, kind: kind, liked: liked }, function (res) {
      const err = chrome.runtime.lastError;
      const again = findByNid(nid);
      if (again && again.node) again.node.liked = liked;
      if (ck) openChats.add(ck);
      // only refresh this node (and any other rendered copy of the same nid)
      document.querySelectorAll('[data-nid="' + CSS.escape(nid) + '"]').forEach(function (el) {
        const btn = el.querySelector(".ptt-dots");
        refreshLikedStateInNode(el, btn || dotsBtn, liked);
      });
      if (!document.querySelector('[data-nid="' + CSS.escape(nid) + '"]')) {
        refreshLikedStateInNode(nodeEl, dotsBtn, liked);
      }
      $("status").textContent = err
        ? ("Like not saved: " + err.message)
        : ((liked ? "Liked " : "Unliked ") + nid + (res && res.updated === false ? " (not in DB)" : ""));
    });
    return;
  }
  if (e.target.closest(".ptt-del")) {
    const more = e.target.closest(".ptt-more");
    const dotsBtn = more && more.querySelector(".ptt-dots");
    closeMenus();
    if (!dotsBtn) return;
    const rk = dotsBtn.dataset.rk || "";
    if (rk.indexOf("recycle:") === 0) return;
    const nid = dotsBtn.dataset.nid || "";
    const kind = dotsBtn.dataset.kind || "ask";
    // Immediate local removal from asksByConv / recycleAsks and DOM
    removeAskFromMemory(rk, kind, nid);
    removeItemDom(nid);
    chrome.runtime.sendMessage({ type: "recycle-node", recordKey: rk, kind: kind }, function () {
      void chrome.runtime.lastError;
      // no full reload; memory + DOM already updated
    });
    return;
  }
  const msgToggle = e.target.closest(".msg-toggle");
  if (msgToggle) {
    e.preventDefault();
    e.stopPropagation();
    const nid = String(msgToggle.dataset.foldId || "");
    if (!nid) return;
    const clickedContent = msgToggle.closest(".ptt-node, tr.item-row");
    const localContent = clickedContent && clickedContent.querySelector('.msg-content[data-fold-id="' + CSS.escape(nid) + '"]');
    const expanded = localContent ? localContent.dataset.expanded !== "1" : !messageIsExpanded(nid, nidToConvKey.get(nid), parseSearch($("q").value).tokens);
    messageFoldOverrides.set(nid, expanded);
    if (expanded) expandedMessageNids.add(nid);
    else expandedMessageNids.delete(nid);
    saveUiState("expanded:" + nid, expanded);

    // Apply the same state to every currently rendered copy in both panes.
    const tokens = parseSearch($("q").value).tokens;
    document.querySelectorAll(".msg-content").forEach(function (content) {
      if (String(content.dataset.foldId || "") !== nid) return;
      const text = content.dataset.text || "";
      content.dataset.expanded = expanded ? "1" : "0";
      const titlePane = !!content.closest("#titleView");
      content.innerHTML = messageShownHtml(text, tokens, nid, expanded, nidToConvKey.get(nid), titlePane);
    });
    document.querySelectorAll(".msg-toggle").forEach(function (toggle) {
      if (String(toggle.dataset.foldId || "") !== nid) return;
      toggle.textContent = expanded ? "Show less" : "Read more";
      toggle.setAttribute("aria-expanded", expanded ? "true" : "false");
    });
    return;
  }
  if (e.target.closest(".ptt-tog")) { clearTemporaryNavigationReveal(); onTreeToggle(e); return; }
  const pttNode = e.target.closest(".ptt-node");
  if (pttNode && pttNode.dataset.nid) {
    hitNavFresh = 1;
    selectItemByNid(pttNode.dataset.nid, false);
    return;
  }

  
function removeAskFromMemory(recordKey, kind, nid) {
  const maps = [asksByConv, recycleAsks];
  for (const map of maps) {
    for (const [ck, list] of map) {
      if (!Array.isArray(list)) continue;
      if (kind === "answer") {
        for (const ask of list) {
          if (Array.isArray(ask.answers)) {
            const before = ask.answers.length;
            ask.answers = ask.answers.filter(function (a) {
              return a.recordKey !== recordKey && (answerNidPrefix(a) + "-" + (a.recordKey || a.localIndex)) !== nid;
            });
            if (ask.answers.length !== before) map.set(ck, list);
          }
        }
      } else {
        const next = list.filter(function (a) {
          return a.recordKey !== recordKey && (askNidPrefix(a) + "-" + (a.recordKey || a.localIndex)) !== nid;
        });
        if (next.length !== list.length) map.set(ck, next);
      }
    }
  }
  if (nid) {
    searchHitNids.delete(String(nid));
    nidToConvKey.delete(String(nid));
    nodeByNid.delete(String(nid));
  }
}

function removeItemDom(nid) {
  if (!nid) return;
  document.querySelectorAll('[data-nid="' + CSS.escape(String(nid)) + '"]').forEach(function (el) {
    el.remove();
  });
}


const unfoldAllBtn = e.target.closest(".chat-unfold-all");
  if (unfoldAllBtn) {
    e.preventDefault();
    e.stopPropagation();
    const ck = String(unfoldAllBtn.dataset.ck || "");
    if (!ck) return;
    
    
        openChats.add(ck);
    chatUnfoldModes.set(ck, "all");

    // do not use chatItemOrder / its cache
    const asks = viewAsks(ck) || [];
    const tokens = parseSearch($("q").value).tokens;
    asks.forEach(function (c) {
      const askNid = askNidPrefix(c) + "-" + (c.recordKey || c.localIndex);
      ensureTitleNidRendered(askNid, tokens);
      (c.answers || []).forEach(function (a) {
        const ansNid = answerNidPrefix(a) + "-" + (a.recordKey || a.localIndex);
        ensureTitleNidRendered(ansNid, tokens);
        dirtyflag1 = true;
      });
    });

    // still un-hide the detail
    const shown = document.querySelector('#titleView tr.cmt-row[data-ck="' + CSS.escape(ck) + '"]');
    if (shown) {
      shown.hidden = false;
      shown.querySelectorAll(".ptt-node").forEach(function (node) {
        node.hidden = false;
        if (node.style.display === "none") node.style.display = "";
      });
    }
    return;
  }
  
  
  
  const unfoldExistingBtn = e.target.closest(".chat-unfold-existing");
  if (unfoldExistingBtn) {
    e.preventDefault();
    e.stopPropagation();
    const ck = String(unfoldExistingBtn.dataset.ck || "");
    if (!ck) return;
    openChats.add(ck);
    const detail = document.querySelector('#titleView tr.cmt-row[data-ck="' + CSS.escape(ck) + '"]');
    if (!detail) return;
    detail.hidden = false;
    detail.querySelectorAll(".ptt-node").forEach(function (node) {
      node.hidden = false;
      if (node.style.display === "none") node.style.display = "";
    });
    return;
  }

  const unfoldFavBtn = e.target.closest(".chat-unfold-fav");
  if (unfoldFavBtn) {
    e.preventDefault();
    e.stopPropagation();
    const ck = String(unfoldFavBtn.dataset.ck || "");
    if (!ck) return;
    openChats.add(ck);

    const tokens = parseSearch($("q").value).tokens;
    const bar = document.querySelector('#titleView tr[data-id][data-ck="' + CSS.escape(ck) + '"]');
    let detail = document.querySelector('#titleView tr.cmt-row[data-ck="' + CSS.escape(ck) + '"]');

  if (0)  if (!detail && bar) {
      const session = matched.find(function (r) { return String(r.convKey) === ck; }) || sessionForConversationKey(ck);
      if (session) {
        bar.insertAdjacentHTML("afterend",
          '<tr class="cmt-row" data-ck="' + esc(ck) + '"><td colspan="6">' +
          askBlock(session, viewAsks(ck), tokens) + "</td></tr>");
        detail = bar.nextElementSibling;
      }
    }
    if (!detail && bar) {
      bar.insertAdjacentHTML("afterend",
        '<tr class="cmt-row" data-ck="' + esc(ck) + '"><td colspan="6"><div class="ptt-tree"></div></td></tr>');
      detail = bar.nextElementSibling;
    }
    if (!detail) return;
    detail.hidden = false;

    const likedNids = [];
    (viewAsks(ck) || []).forEach(function (c) {
      if (nodeLiked(c)) likedNids.push(askNidPrefix(c) + "-" + (c.recordKey || c.localIndex));
      (c.answers || []).forEach(function (a) {
        if (nodeLiked(a)) likedNids.push(answerNidPrefix(a) + "-" + (a.recordKey || a.localIndex));
      });
    });

    const tree = detail.querySelector(".ptt-tree") || detail.querySelector("td");
    likedNids.forEach(function (nid) {
      let node = detail.querySelector('.ptt-node[data-nid="' + CSS.escape(nid) + '"]');
      if (!node && tree) {
        const hit = findByNid(nid);
        insertNidTimestampOrdered(tree, nodeHtmlFor(nid, ck, tokens), (hit && hit.node && hit.node.ts) || 0);
        node = detail.querySelector('.ptt-node[data-nid="' + CSS.escape(nid) + '"]');
      }
      if (node) {
        node.hidden = false;
        if (node.style.display === "none") node.style.display = "";
      }
    });
    return;
  }

  // ---- unfold range (ur) ----
  function chatLocalNids(ck) {
    // Returns ordered list of NIDs from oldest to newest for this chat.
    const asks = viewAsks(ck) || [];
    const nids = [];
    for (const ask of asks) {
      nids.push(askNidPrefix(ask) + "-" + (ask.recordKey || ask.localIndex));
      for (const ans of (ask.answers || [])) {
        nids.push(answerNidPrefix(ans) + "-" + (ans.recordKey || ans.localIndex));
      }
    }
    return nids;
  }

  function parseUnfoldRange(raw, total) {
    // Positive ranges count from the most-recent end (1 = newest).
    // Negative ranges count from the oldest end (-1 = oldest).
    // Overlaps are merged; out-of-scope values are clamped.
    if (!total) return [];
    const ranges = [];
    String(raw || "").split(/[\s,]+/).filter(Boolean).forEach(function (part) {
      const m = part.match(/^(-?\d+):(-?\d+)$/);
      if (!m) return;
      let a = parseInt(m[1], 10);
      let b = parseInt(m[2], 10);
      function toIndex(n) {
        // return 0-based index into oldest→newest array
        if (n < 0) {
          // negative: from oldest. -1 = oldest (index 0), -2 = next, ...
          const fromOld = -n;               // 1-based from old end
          return Math.max(0, Math.min(total - 1, fromOld - 1));
        } else {
          // positive: from newest. 1 = newest (index total-1), 2 = second newest, ...
          const fromNew = n;                // 1-based from new end
          return Math.max(0, Math.min(total - 1, total - fromNew));
        }
      }
      let ia = toIndex(a);
      let ib = toIndex(b);
      if (ia > ib) { const t = ia; ia = ib; ib = t; }
      ranges.push([ia, ib]);
    });
    if (!ranges.length) return [];
    ranges.sort(function (x, y) { return x[0] - y[0]; });
    const merged = [ranges[0].slice()];
    for (let i = 1; i < ranges.length; i++) {
      const last = merged[merged.length - 1];
      const cur = ranges[i];
      if (cur[0] <= last[1] + 1) {
        last[1] = Math.max(last[1], cur[1]);
      } else {
        merged.push(cur.slice());
      }
    }
    return merged;
  }

  const unfoldRangeBtn = e.target.closest(".chat-unfold-range");
  if (unfoldRangeBtn) {
    e.preventDefault();
    e.stopPropagation();
    const ck = String(unfoldRangeBtn.dataset.ck || "");
    if (!ck) return;
    const raw = prompt("Unfold range (e.g. 9:18,-17:-8)\nPositive = from newest, negative = from oldest", "1:20");
    if (raw == null) return;
    const nids = chatLocalNids(ck);
    const total = nids.length;
    if (!total) {
      if ($("status")) $("status").textContent = "No items in this chat.";
      return;
    }
    const ranges = parseUnfoldRange(raw, total);
    if (!ranges.length) {
      if ($("status")) $("status").textContent = "No valid range.";
      return;
    }
    openChats.add(ck);
    const tokens = parseSearch($("q").value).tokens;
    let count = 0;
    ranges.forEach(function (rg) {
      for (let i = rg[0]; i <= rg[1]; i++) {
        const nid = nids[i];
        if (nid) {
          ensureTitleNidRendered(nid, tokens);
          ensureDateTimeNidRendered(nid, tokens);
          count++;
        }
      }
    });
    // make sure the detail row is visible
    const detail = document.querySelector('#titleView tr.cmt-row[data-ck="' + CSS.escape(ck) + '"]');
    if (detail) {
      detail.hidden = false;
      detail.querySelectorAll(".ptt-node").forEach(function (node) {
        node.hidden = false;
        if (node.style.display === "none") node.style.display = "";
      });
    }
    if ($("status")) $("status").textContent = "Unfolded " + count + " item(s) in range.";
    return;
  }
  const foldOneBtn = e.target.closest(".chat-fold");
  if (foldOneBtn) {
    e.preventDefault();
    e.stopPropagation();
    const ck = String(foldOneBtn.dataset.ck || "");
    if (!ck) return;
    openChats.delete(ck);
    const detail = document.querySelector('#titleView tr.cmt-row[data-ck="' + CSS.escape(ck) + '"]');
    if (detail) detail.hidden = true;
    return;
  }
  const ans = e.target.closest(".ansfold");
  if (ans) {
    clearTemporaryNavigationReveal();
    const ck = ans.dataset.ck;
    if (openAns.has(ck)) openAns.delete(ck);
    else openAns.add(ck);
    seek($("q").value);
    return;
  }
  const tr = e.target.closest("tr[data-id]");
  if (!tr) return;
  selectedId = Number(tr.dataset.id);
  document.querySelectorAll("#titleView tr[data-id], #dateTimeView tr[data-id]").forEach(function (x) {
    x.classList.toggle("sel", Number(x.dataset.id) === selectedId);
  });
  
  if (0) {
  	  const itemRow = e.target.closest("tr.item-row");
  if (itemRow && itemRow.dataset.nid) {
      e.preventDefault();
    e.stopPropagation();
    hitNavFresh = 1;
    selectItemByNid(itemRow.dataset.nid, false);
    return;
  }
  }
  
  
  
});
//end of click big
//end of "click" big


$("hitBody").addEventListener("click", function (e) {
  const tr = e.target.closest("tr[data-hi]");
  if (!tr) return;
  document.querySelectorAll("#hitBody tr").forEach((x) => x.classList.remove("on"));
  tr.classList.add("on");
  hitCursor = Number(tr.dataset.hi);
});
$("hitBody").addEventListener("dblclick", function (e) {
  const tr = e.target.closest("tr[data-hi]");
  if (!tr) return;
  jumpHit(Number(tr.dataset.hi));
});

$("thHitDt").addEventListener("click", function () {
  hitSort = hitSort === "ts-desc" ? "ts-asc" : "ts-desc";
  delSort = "";
  paintHits(parseSearch($("q").value).tokens);
});

function nearestIndexedNid(index) {
  if (!globalNidByIndex.size) return null;
  const wanted = Number(index);
  if (!Number.isFinite(wanted)) return null;
  if (globalNidByIndex.has(wanted)) return globalNidByIndex.get(wanted);
  let bestNid = null, bestDistance = Infinity, bestIndex = Infinity;
  globalIndexByNid.forEach(function (candidateIndex, nid) {
    const distance = Math.abs(candidateIndex - wanted);
    if (distance < bestDistance || (distance === bestDistance && candidateIndex < bestIndex)) {
      bestDistance = distance; bestIndex = candidateIndex; bestNid = nid;
    }
  });
  return bestNid;
}
function goToGlobalIndex(goAll) {
  const input = $("globalIndexInput");
  const requested = Number.parseInt(input && input.value, 10);
  if (!Number.isFinite(requested) || requested < 1) {
    if (input) input.focus();
    $("status").textContent = "Enter a global index (1 or greater).";
    return;
  }
  if (!globalNidByIndex.size) buildGlobalChronologicalIndex();
  let nid = globalNidByIndex.get(requested) || nearestIndexedNid(requested);
  if (!nid) { $("status").textContent = "No indexed items are available with the current item-type checkboxes."; return; }
  const actualIndex = globalIndexByNid.get(nid);
  if (actualIndex != null && actualIndex !== requested) {
    $("status").textContent = "Index " + requested + " is unavailable; jumping to nearest item #" + actualIndex + ".";
  }
  const tokens = parseSearch($("q").value).tokens;
  if (middleMode === "item") {
    // The datetime pane contains ask/onMsg rows with answers nested inside them.
    // Compare both the parent item and each answer by its own global index, but
    // retain the actual answer NID when an answer is the nearest target.
    buildDateTimeItems(tokens);
    if (!datetimeItems.length) { $("status").textContent = "No datetime-pane items match the current filters/search."; return; }
    const targetIndex = globalIndexByNid.get(nid);
    if (targetIndex == null) { $("status").textContent = "The requested global index could not be resolved."; return; }
    let bestNid = null, distance = Infinity, bestIdx = Infinity, bestCk = null;
    function consider(candidateNid, candidateCk) {
      const idx = globalIndexByNid.get(candidateNid);
      if (idx == null) return;
      const d = Math.abs(idx - targetIndex);
      if (d < distance || (d === distance && idx < bestIdx)) {
        bestNid = candidateNid; bestCk = candidateCk; distance = d; bestIdx = idx;
      }
    }
    datetimeItems.forEach(function (it) {
      consider(datetimeItemNid(it), it.convKey);
      (it.answers || []).forEach(function (a) {
        if (!showAnsNode(a) || !inTime(a.ts)) return;
        if (filter === "favorites" && !nodeLiked(a)) return;
        const ansNid = answerNidPrefix(a) + "-" + (a.recordKey || a.localIndex);
        // In Hit-only search mode, only answer nodes that the renderer would
        // actually emit are valid Goto targets. Go All switches to All mode
        // below, so it can consider the answer even if it is not a search hit.
        const hitMode = tokens.length && (chatUnfoldModes.get(String(it.convKey)) || "hit") === "hit";
        if (hitMode && !goAll && !searchHitNids.has(ansNid)) return;
        consider(ansNid, it.convKey);
      });
    });
    if (!bestNid) { $("status").textContent = "No indexed datetime-pane item is available."; return; }
    if (goAll && bestCk) {
      datetimeItems.filter(it => String(it.convKey) === String(bestCk)).forEach(function (it) {
        (it.answers || []).forEach(function (a) {
          const ansNid = answerNidPrefix(a) + "-" + (a.recordKey || a.localIndex);
          expandedMessageNids.add(ansNid);
          messageFoldOverrides.set(ansNid, true);
        });
      });
    }
    renderDateTimeWindow(bestNid, true, "head");
    return;
  }
  const hit = findByNid(nid);
  if (!hit) { $("status").textContent = "The indexed item could not be resolved to a message record."; return; }
  const ck = findConvForNid(nid) || (function () {
    for (const [key, list] of asksByConv) if (list.some(c => c === hit.node || (c.answers || []).includes(hit.node))) return key;
    return null;
  })();
  if (!ck) { $("status").textContent = "Could not locate the owning chat session for this item."; return; }
  if (goAll) {
    openChats.add(ck);
    openAns.add(ck);
  }
  // Make sure the owning session row exists even if search/time/favorites filters
  // excluded it from the current list. It is added only to the title-pane DOM.
  let session = matched.find(r => String(r.convKey) === String(ck)) || rows.find(r => String(r.convKey) === String(ck)) || recycleChats.find(r => String(r.convKey) === String(ck));
  if (!session) { $("status").textContent = "The owning chat session is not available in the current data snapshot."; return; }
  const titleBody = $("titleView");
  let sessionRow = Array.from(titleBody.querySelectorAll('tr[data-ck]')).find(el => String(el.dataset.ck) === String(ck) && el.dataset.id);
  if (!sessionRow) {
    // Render only this session's row, not the entire result set.
    titleBody.insertAdjacentHTML("beforeend", rowHtml(session));
    sessionRow = Array.from(titleBody.querySelectorAll('tr[data-ck]')).find(el => String(el.dataset.ck) === String(ck) && el.dataset.id);
  }
  openChats.add(String(ck));
  let detail = sessionRow && sessionRow.nextElementSibling;
  if (!detail || !detail.classList.contains("cmt-row") || String(detail.dataset.ck) !== String(ck)) {
    if (sessionRow) {
      sessionRow.insertAdjacentHTML("afterend", '<tr class="cmt-row" data-ck="' + esc(ck) + '"><td colspan="6"><div class="ptt-tree"></div></td></tr>');
      detail = sessionRow.nextElementSibling;
    }
  }
  if (detail) detail.hidden = false;
  const fold = sessionRow && sessionRow.querySelector("button.fold");
  if (fold) fold.textContent = "\u2212";
  requestAnimationFrame(function () {
    if (!titleBody.querySelector('[data-nid="' + CSS.escape(nid) + '"]')) {
      // If the target is filtered out, add it only inside its owning session.
      // Keep ask nodes in timestamp order within the appropriate tree; answers
      // remain children of their parent ask whenever that parent can be found.
      const cell = detail && detail.querySelector("td");
      if (cell && !cell.querySelector(".ptt-tree")) cell.insertAdjacentHTML("beforeend", '<div class="ptt-tree"></div>');
      const tree = cell && cell.querySelector(".ptt-tree");
      const targetHtml = nodeHtmlFor(nid, ck, []);
      const insertTimestampOrdered = function (container, html, ts) {
        if (!container || !html) return;
        const siblings = Array.from(container.children).filter(el => el.classList.contains("ptt-node"));
        const next = siblings.find(el => (Number(el.dataset.ts) || 0) > (Number(ts) || 0));
        if (next) next.insertAdjacentHTML("beforebegin", html); else container.insertAdjacentHTML("beforeend", html);
      };
      if (hit.kind === "answer") {
        const parent = hit.parent;
        const parentNid = askNidPrefix(parent) + "-" + (parent.recordKey || parent.localIndex);
        let parentEl = titleBody.querySelector('[data-nid="' + CSS.escape(parentNid) + '"]');
        if (!parentEl && tree) {
          insertTimestampOrdered(tree, nodeHtmlFor(parentNid, ck, []), parent.ts);
          parentEl = titleBody.querySelector('[data-nid="' + CSS.escape(parentNid) + '"]');
        }
        if (parentEl && targetHtml) {
          let kids = parentEl.querySelector(":scope > .ptt-kids");
          if (!kids) {
            parentEl.insertAdjacentHTML("beforeend", '<div class="ptt-kids"></div>');
            kids = parentEl.querySelector(":scope > .ptt-kids");
          }
          if (kids) { kids.hidden = false; insertTimestampOrdered(kids, targetHtml, hit.node.ts); }
          const row = parentEl.querySelector(":scope > .ptt-row");
          if (row && !row.querySelector('.ptt-tog[data-side="R"]')) row.insertAdjacentHTML("beforeend", '<button type="button" class="ptt-tog" data-side="R">−</button>');
        }
      } else {
        insertTimestampOrdered(tree, targetHtml, hit.node.ts);
      }
    }
    selectItemByNid(nid, true, "head");
  });
}


function owningConversationKeyForNid(nid) {
  nid = String(nid || "");
  if (!nid) return null;

  const mapped = findConvForNid(nid);
  if (mapped != null) return String(mapped);

  // Keep the legacy scan only as a compatibility fallback for records that
  // have not yet entered either direct lookup map.
  const entry = nodeByNid.get(nid);
  if (entry && entry.convKey != null) return String(entry.convKey);

  const hit = findByNid(nid);
  if (!hit) return null;
  const maps = [asksByConv, recycleAsks];
  for (const map of maps) {
    for (const [ck, list] of map) {
      if ((list || []).some(function (ask) {
        return ask === hit.node || ask === hit.parent || (ask.answers || []).includes(hit.node);
      })) return String(ck);
    }
  }
  return null;
}

function sessionForConversationKey(ck) {
  return matched.find(r => String(r.convKey) === String(ck)) ||
    rows.find(r => String(r.convKey) === String(ck)) ||
    recycleChats.find(r => String(r.convKey) === String(ck)) || null;
}

const timestampNormalizedContainers = new WeakSet();

function insertNidTimestampOrdered(container, html, ts) {
  if (!container || !html) return;

  const readTs = function (el) {
    const value = Number(el && el.dataset ? el.dataset.ts : NaN);
    return Number.isFinite(value) ? value : null;
  };

  // Normalize a container once because older versions of this helper could
  // insert newly revealed items at the wrong end. Keep existing nodes (and
  // their event handlers/state) intact while moving them into newest-first
  // order. Items without a usable timestamp go last.
  if (!timestampNormalizedContainers.has(container)) {
    const existing = Array.from(container.children)
      .filter(el => el.classList.contains("ptt-node"));
    existing.sort(function (a, b) {
      const aTs = readTs(a), bTs = readTs(b);
      if (aTs == null && bTs == null) return 0;
      if (aTs == null) return 1;
      if (bTs == null) return -1;
      return bTs - aTs;
    });
    existing.forEach(el => container.appendChild(el));
    timestampNormalizedContainers.add(container);
  }

  const numericTs = Number(ts);
  const newTs = Number.isFinite(numericTs) ? numericTs : null;
  const siblings = Array.from(container.children)
    .filter(el => el.classList.contains("ptt-node"));
  // Newest first. Insert before the first older (or timestamp-less) item;
  // equal timestamps stay stable, with the new item following existing peers.
  const next = siblings.find(function (el) {
    const siblingTs = readTs(el);
    if (newTs == null) return false;
    return siblingTs == null || siblingTs < newTs;
  });
  if (next) next.insertAdjacentHTML("beforebegin", html);
  else container.insertAdjacentHTML("beforeend", html);
}

function clearTemporaryNavigationReveal() {
  const titleBody = $("titleView");
  if (!titleBody) return;
  titleBody.querySelectorAll('tr.cmt-row[data-navigation-temporary="1"]').forEach(function (detail) {
    detail.querySelectorAll('.ptt-node[data-navigation-display-saved]').forEach(function (node) {
      node.style.display = node.dataset.navigationDisplaySaved;
      delete node.dataset.navigationDisplaySaved;
      delete node.dataset.navigationRevealed;
    });
    detail.querySelectorAll('.ptt-kids[data-navigation-hidden-saved]').forEach(function (kids) {
      kids.hidden = kids.dataset.navigationHiddenSaved === "1";
      delete kids.dataset.navigationHiddenSaved;
    });
    detail.hidden = !openChats.has(String(detail.dataset.ck || ""));
    delete detail.dataset.navigationTemporary;
  });
}

function temporarilyRevealNavigationTarget(nid) {
  const titleBody = $("titleView");
  if (!titleBody) return false;
  const ck = owningConversationKeyForNid(nid);
  if (ck == null) return false;
  const sessionRow = Array.from(titleBody.querySelectorAll('tr[data-id][data-ck]'))
    .find(row => String(row.dataset.ck) === String(ck));
  const detail = sessionRow && sessionRow.nextElementSibling;
  if (!detail || !detail.classList.contains('cmt-row') || String(detail.dataset.ck) !== String(ck)) return false;
  // An already-open chat still needs the stepped node unhidden. Fold all and
  // Hit mode can leave the node or its detail row hidden.
  if (openChats.has(String(ck))) {
    detail.hidden = false;
    const openTarget = Array.from(detail.querySelectorAll('[data-nid]'))
      .find(node => String(node.dataset.nid) === String(nid));
    if (openTarget) {
      openTarget.hidden = false;
      if (openTarget.style.display === "none") openTarget.style.display = "";
      let parent = openTarget.parentElement;
      while (parent && parent !== detail) {
        parent.hidden = false;
        if (parent.style.display === "none") parent.style.display = "";
        parent = parent.parentElement;
      }
    }
    return !!openTarget;
  }

  // Choose the copy in this conversation's own detail row, not the first
  // same-NID node elsewhere in the pane (which may be hidden/stale).
  const target = Array.from(detail.querySelectorAll('[data-nid]'))
    .find(node => String(node.dataset.nid) === String(nid));
  if (!target) return false;
  target.hidden = false;

  // Keep the session folded in its normal state, but expose the accumulated
  // navigation-revealed items plus this target. Previous revealed items stay
  // visible until the user explicitly changes Hit/All or fold state.
  detail.dataset.navigationTemporary = "1";
  detail.hidden = false;
  detail.querySelectorAll('.ptt-node').forEach(function (node) {
    if (node.dataset.navigationRevealed === "1") return;
    if (!Object.prototype.hasOwnProperty.call(node.dataset, 'navigationDisplaySaved')) {
      node.dataset.navigationDisplaySaved = node.style.display;
    }
    node.style.display = "none";
  });
  const parentAsk = target.closest('.ptt-kids') && target.closest('.ptt-kids').parentElement;
  [parentAsk, target].filter(Boolean).forEach(function (node) {
    if (!Object.prototype.hasOwnProperty.call(node.dataset, 'navigationDisplaySaved')) {
      node.dataset.navigationDisplaySaved = node.style.display;
    }
    node.dataset.navigationRevealed = "1";
    node.style.display = node.dataset.navigationDisplaySaved || "";
  });
  if (parentAsk) {
    const kids = parentAsk.querySelector(':scope > .ptt-kids');
    if (kids) {
      if (!Object.prototype.hasOwnProperty.call(kids.dataset, 'navigationHiddenSaved')) {
        kids.dataset.navigationHiddenSaved = kids.hidden ? "1" : "0";
      }
      kids.hidden = false;
    }
  }
  return true;
}


function chatNidShouldShow(nid, ck, tokens) {
  const mode = chatUnfoldModes.get(String(ck)) || "hit";
  if (!tokens.length || mode === "all") return true;
  return searchHitNids.has(String(nid));
}

function paneNode(pane, nid) {
  if (!pane || !nid) return null;
  return pane.querySelector('[data-nid="' + CSS.escape(String(nid)) + '"]');
}

function syncDatePaneGroupVisibility() {
  const pane = $("dateTimeView");
  if (!pane) return;
  pane.querySelectorAll("tr.cmt-row[data-ck]").forEach(function (row) {
    const nodes = Array.from(row.querySelectorAll(".ptt-node[data-nid]"));
    const anyVisible = nodes.some(function (node) { return !node.hidden; });
    row.hidden = !anyVisible;
    const banner = row.previousElementSibling;
    if (banner && banner.classList.contains("banner") && String(banner.dataset.ck || "") === String(row.dataset.ck || "")) {
      banner.hidden = !anyVisible;
    }
  });
}

function datePaneNodesForChat(ck) {
  const pane = $("dateTimeView");
  if (!pane || !ck) return [];
  return Array.from(pane.querySelectorAll('.ptt-node[data-ck="' + CSS.escape(String(ck)) + '"]'));
}

function applyChatItemVisibility(ck, createMissing, preserveExisting) {
  const tokens = parseSearch($("q").value).tokens;
  const titlePane = $("titleView");
  const datePane = $("dateTimeView");
  const ignoreFold = $("datePaneIgnoreFold") && $("datePaneIgnoreFold").checked;
  const chatOpen = openChats.has(String(ck));
  chatItemOrder(ck).forEach(function (it) {
    const nid = String(it.nid || "");
    if (!nid) return;
    const show = preserveExisting ? true : chatNidShouldShow(nid, ck, tokens);
    let titleNode = paneNode(titlePane, nid);
    if (!titleNode && show && createMissing && chatOpen) ensureTitleNidRendered(nid, tokens);
    titleNode = paneNode(titlePane, nid);
    if (titleNode) titleNode.hidden = !show;
    const dateShow = show && (chatOpen || ignoreFold);
    let dateNode = paneNode(datePane, nid);
    if (!dateNode && dateShow && createMissing) ensureDateTimeNidRendered(nid, tokens);
    dateNode = paneNode(datePane, nid);
    if (dateNode) dateNode.hidden = !dateShow;
  });
  // Unfold restores nodes already on screen, including m/n inserts that are
  // not search hits. Hit/All remains the control that filters them.
  if (preserveExisting && chatOpen && titlePane) {
    const detail = titlePane.querySelector('tr.cmt-row[data-ck="' + CSS.escape(String(ck)) + '"]');
    if (detail) {
      detail.hidden = false;
      detail.querySelectorAll(".ptt-node").forEach(function (node) {
        node.hidden = false;
        if (node.style.display === "none") node.style.display = "";
      });
    }
  }
  // Fold must hide every on-screen date-pane node for this chat, including
  // All Go Prev inserts that are outside chatItemOrder's from-to filter.
  if (!chatOpen && !ignoreFold) {
    datePaneNodesForChat(ck).forEach(function (node) { node.hidden = true; });
  } else if (chatOpen) {
    datePaneNodesForChat(ck).forEach(function (node) { node.hidden = false; });
  }
  syncDatePaneGroupVisibility();
}

function flatTitleNodeHtml(entry, nid, convKey, tokens) {
  if (!entry || !entry.node) return "";
  const node = entry.node;
  const kind = entry.kind;
  const isAnswer = kind === "ans" || kind === "seo";
  const isLiveMessage = kind === "onMsg";
  const isSeen = kind === "sei" || kind === "seo";
  const localIndex = node.localIndex == null ? "?" : node.localIndex;
  const tag = isAnswer
    ? (isSeen ? "seo#" : "ans#") + localIndex
    : (isLiveMessage ? "onMsg#" : isSeen ? "sei#" : "ask#") + localIndex;
  const text = node.text || "";
  return pttNode({
    nid: nid,
    ts: node.ts,
    ck: convKey,
    tag: tag,
    body: fmtTs(node.ts) + "  " + text,
    bodyPrefix: fmtTs(node.ts) + "  ",
    foldText: text,
    tokens: tokens || [],
    kidsHtml: "",
    open: false,
    liked: nodeLiked(node),
    titlePane: true,
    recordKey: node.recordKey || "",
    storeKind: isAnswer ? "answer" : (isLiveMessage ? "onMsg" : "ask"),
    editText: text
  });
}

function ensureTitleNidRendered(nid, tokens) {
  nid = String(nid || "");
  const titleBody = $("titleView");
  if (!titleBody) return false;

  const already = titleBody.querySelector('[data-nid="' + CSS.escape(nid) + '"]');
  if (already) { already.hidden = false; return true; }

  // Build the direct lookup on first use. Thereafter this function does not
  // call findByNid() or scan the ask/answer collections.
  if (globalChronologicalIndexGeneration === 0) buildGlobalChronologicalIndex();
  const entry = nodeByNid.get(nid);
  if (!entry || !entry.node) return false;
  const ck = String(entry.convKey || "");
  if (!ck) return false;

  dirtyflag1 = true;
  const session = sessionForConversationKey(ck);
  if (!session) return false;

  // Navigation may materialize an item, but must not change the user's
  // per-chat folded/unfolded choice. Keep openChats as the source of truth.
  let sessionRow = Array.from(titleBody.querySelectorAll('tr[data-id][data-ck]'))
    .find(el => String(el.dataset.ck) === ck);
  if (!sessionRow) {
    const sessionIndex = matched.findIndex(r => String(r.convKey) === ck);
    const nextSession = Array.from(titleBody.querySelectorAll('tr[data-id][data-ck]')).find(function (el) {
      const idx = matched.findIndex(r => String(r.convKey) === String(el.dataset.ck));
      return sessionIndex >= 0 && idx > sessionIndex;
    });
    if (nextSession) nextSession.insertAdjacentHTML("beforebegin", rowHtml(session));
    else titleBody.insertAdjacentHTML("beforeend", rowHtml(session));
    sessionRow = Array.from(titleBody.querySelectorAll('tr[data-id][data-ck]'))
      .find(el => String(el.dataset.ck) === ck);
  }
  if (!sessionRow) return false;

  let detail = sessionRow.nextElementSibling;
  if (!detail || !detail.classList.contains("cmt-row") || String(detail.dataset.ck) !== ck) {
    sessionRow.insertAdjacentHTML("afterend",
      '<tr class="cmt-row" data-ck="' + esc(ck) + '" data-navigation-materialized="1"><td colspan="6"><div class="ptt-tree"></div></td></tr>');
    detail = sessionRow.nextElementSibling;
  }
  if (!detail) return false;
  if (detail.dataset.navigationMaterialized === "1") {
    detail.hidden = !openChats.has(ck);
    delete detail.dataset.navigationMaterialized;
  }

  const cell = detail.querySelector("td");
  if (!cell) return false;

  // All item types share one tree. If an older render left multiple trees,
  // consolidate their top-level nodes into the first tree before inserting.
  let tree = cell.querySelector(".ptt-tree");
  if (!tree) {
    cell.insertAdjacentHTML("beforeend", '<div class="ptt-tree"></div>');
    tree = cell.querySelector(".ptt-tree");
  }
  if (!tree) return false;
  Array.from(cell.querySelectorAll(".ptt-tree")).slice(1).forEach(function (extraTree) {
    Array.from(extraTree.children).filter(el => el.classList.contains("ptt-node")).forEach(function (node) {
      insertNidTimestampOrdered(tree, node.outerHTML, node.dataset.ts);
      node.remove();
    });
    extraTree.remove();
  });

  const html = flatTitleNodeHtml(entry, nid, ck, tokens || []);
  if (!html) return false;
  insertNidTimestampOrdered(tree, html, entry.node.ts);
  return !!titleBody.querySelector('[data-nid="' + CSS.escape(nid) + '"]');
}

function datePaneRank(nid) {
  const idx = globalIndexByNid.get(String(nid || ""));
  if (idx != null) return idx;
  const hit = findByNid(nid);
  return hit && hit.node ? Number(hit.node.ts) || 0 : 0;
}

function datePaneItemCk(node) {
  if (!node) return "";
  return String(node.dataset.ck || owningConversationKeyForNid(node.dataset.nid) || "");
}

function ensureDateTimeNidRendered(nid, tokens) {
  return false;
  const tbody = $("dateTimeView");
  if (!tbody) return false;
  const already = tbody.querySelector('[data-nid="' + CSS.escape(String(nid)) + '"]');
  if (already) {
    already.hidden = false;
    const row = already.closest("tr.cmt-row");
    if (row) {
      row.hidden = false;
      const banner = row.previousElementSibling;
      if (banner && banner.classList.contains("banner")) banner.hidden = false;
    }
    return true;
  }
  const hit = findByNid(nid);
  const ck = owningConversationKeyForNid(nid);
  if (!hit || !ck) return false;
  const session = sessionForConversationKey(ck);
  if (!session) return false;
  // Date pane is not the title pane: do not apply hit-only text suppression.
  const html = nodeHtmlFor(nid, ck, tokens || [], false);
  if (!html) return false;

  if (!globalNidByIndex.size) buildGlobalChronologicalIndex();
  const rank = datePaneRank(nid);
  const nodes = Array.from(tbody.querySelectorAll(".ptt-node[data-nid]"));
  // Newest-first: a higher global index belongs earlier.
  let insertBefore = null;
  let prevItem = null;
  for (let i = 0; i < nodes.length; i++) {
    if (datePaneRank(nodes[i].dataset.nid) < rank) { insertBefore = nodes[i]; break; }
    prevItem = nodes[i];
  }
  const prevCk = datePaneItemCk(prevItem);
  const nextCk = datePaneItemCk(insertBefore);
  const sameAsPrev = !!prevItem && String(prevCk) === String(ck);
  const sameAsNext = !!insertBefore && String(nextCk) === String(ck);
  // A bar is needed only when neither neighbor is this chat. The same-chat
  // neighbor is often the next item, because the pane is newest-first.
  const needBanner = !sameAsPrev && !sameAsNext;
  const splitsRun = !!(needBanner && insertBefore && prevCk && nextCk === prevCk && nextCk !== String(ck));

  if (sameAsPrev || sameAsNext) {
    const anchor = sameAsPrev ? prevItem : insertBefore;
    const tree = anchor.closest(".ptt-tree");
    if (tree) {
      if (sameAsNext) insertBefore.insertAdjacentHTML("beforebegin", html);
      else if (insertBefore && tree.contains(insertBefore)) insertBefore.insertAdjacentHTML("beforebegin", html);
      else tree.insertAdjacentHTML("beforeend", html);
    } else if (sameAsNext) {
      insertBefore.insertAdjacentHTML("beforebegin", html);
    } else {
      prevItem.insertAdjacentHTML("afterend", html);
    }
  } else {
    const block = bannerRowHtml(session) +
      '<tr class="cmt-row" data-ck="' + esc(ck) + '"><td colspan="6"><div class="ptt-tree">' + html + "</div></td></tr>";
    if (insertBefore) {
      const row = insertBefore.closest("tr.cmt-row") || insertBefore;
      const anchor = row.previousElementSibling && row.previousElementSibling.classList.contains("banner")
        ? row.previousElementSibling
        : row;
      anchor.insertAdjacentHTML("beforebegin", block);
    } else {
      tbody.insertAdjacentHTML("beforeend", block);
    }
  }

  if (splitsRun) {
    const nextRow = insertBefore.closest("tr.cmt-row");
    const nextBanner = nextRow && nextRow.previousElementSibling;
    const hasOwnBanner = nextBanner && nextBanner.classList.contains("banner") &&
      String(nextBanner.dataset.ck) === nextCk;
    if (nextRow && !hasOwnBanner) {
      const nextSession = sessionForConversationKey(nextCk);
      if (nextSession) nextRow.insertAdjacentHTML("beforebegin", bannerRowHtml(nextSession));
    }
  }
  return !!tbody.querySelector('[data-nid="' + CSS.escape(String(nid)) + '"]');
}

function nearestVisibleDateTimeNid(index) {
  const wanted = Number(index);
  let best = null, bestDistance = Infinity, bestIndex = Infinity;
  function consider(nid) {
    const idx = globalIndexByNid.get(String(nid || ""));
    if (idx == null) return;
    const d = Math.abs(idx - wanted);
    if (d < bestDistance || (d === bestDistance && idx < bestIndex)) {
      best = nid; bestDistance = d; bestIndex = idx;
    }
  }
  datetimeItems.forEach(function (it) {
    consider(datetimeItemNid(it));
    (it.answers || []).forEach(function (a) {
      const ansNid = answerNidPrefix(a) + "-" + (a.recordKey || a.localIndex);
      if (showAnsNode(a) && inTime(a.ts) && (filter !== "favorites" || nodeLiked(a))) consider(ansNid);
    });
  });
  return best;
}
async function navigateGlobalOffset2(offset, directionLabel) {
  try {
    cancelPendingExistingTimeSliderNavigation();
    if (!Number.isInteger(offset) || offset === 0) {
      $("status").textContent = "Enter a non-zero integer offset (positive for next, negative for previous).";
      return;
    }
    if (!globalNidByIndex.size) buildGlobalChronologicalIndex();

    // 1. Filter global items to ONLY those belonging to the current bag/platfilter scope
    const allowedEntries = [];
    for (let i = 1; i <= globalNidByIndex.size; i++) {
      const nid = globalNidByIndex.get(i);
      if (!nid) continue;
      const ck = findConvForNid(nid) || owningConversationKeyForNid(nid);
      const session = findStatusSession(ck);
      if (session && chatMatchesBag(session) && !isChatHiddenByAnyBag(session)) {
        allowedEntries.push({ index: i, nid: String(nid) });
      }
    }

    if (!allowedEntries.length) {
      $("status").textContent = "No items match the current bag or platfilter scope.";
      return;
    }

    // 2. Find where our current selected NID sits within this scoped subset
    let currentNid = String(selectedNid || "");
    let scopedPos = allowedEntries.findIndex(function (entry) { return entry.nid === currentNid; });

    if (scopedPos < 0) {
      // If current selection isn't in scope, find the nearest scoped item by global index
      const globalCurrIdx = globalIndexByNid.get(currentNid) || 1;
      let closestDist = Infinity;
      allowedEntries.forEach(function (entry, pos) {
        const dist = Math.abs(entry.index - globalCurrIdx);
        if (dist < closestDist) {
          closestDist = dist;
          scopedPos = pos;
        }
      });
    }

    if (scopedPos < 0) scopedPos = 0;

    // 3. Apply the offset strictly within the filtered bag items
    const targetScopedPos = scopedPos + offset;
    if (targetScopedPos < 0 || targetScopedPos >= allowedEntries.length) {
      $("status").textContent = directionLabel === "next"
        ? "Reached the end of the current bag items."
        : "Reached the beginning of the current bag items.";
      return;
    }

    const targetEntry = allowedEntries[targetScopedPos];
    const targetNid = targetEntry.nid;
    selectedNid = targetNid;

    const tokens = parseSearch($("q").value).tokens;
    ensureTitleNidRendered(targetNid, tokens);
    ensureDateTimeNidRendered(targetNid, tokens);

    if (middleMode === "item") {
      renderDateTimeWindow(targetNid, true, "head");
    } else {
      temporarilyRevealNavigationTarget(targetNid);
      selectItemByNid(targetNid, true, "head");
    }

    $("status").textContent = "Jumped to scoped item #" + (targetScopedPos + 1) + " of " + allowedEntries.length + " in current bag.";

  } finally {
    if (dirtyflag1) updateExistingTimeNavSlider();
    if (dirtyflag1) dirtyflag1 = false;
  }
}
async function navigateGlobalOffset(offset, directionLabel) {  try {
 
  cancelPendingExistingTimeSliderNavigation();
  if (!Number.isInteger(offset) || offset === 0) {
    $("status").textContent = "Enter a non-zero integer offset (positive for next, negative for previous).";
    return;
  }
  if (!globalNidByIndex.size) buildGlobalChronologicalIndex();

  // Resolve the current logical item independently of the number/order of DOM
  // copies. If the cached index no longer contains it, recover the NID from the
  // selected title-pane node and rebuild the chronological index once before
  // giving up. This makes Next/Prev resilient to duplicate/stale title nodes.
  let currentNid = String(selectedNid || "");
  let currentIndex = currentNid ? globalIndexByNid.get(currentNid) : null;
  if (currentIndex == null) {
    const selectedNode = document.querySelector(
      (middleMode === "item" ? "#dateTimeView" : "#titleView") + " .ptt-selected[data-nid], " +
      (middleMode === "item" ? "#dateTimeView" : "#titleView") + " tr.ptt-selected[data-nid]"
    );
    if (selectedNode && selectedNode.dataset.nid) currentNid = String(selectedNode.dataset.nid);
    if (!globalNidByIndex.size) buildGlobalChronologicalIndex();
    currentIndex = currentNid ? globalIndexByNid.get(currentNid) : null;
  }
  if (currentIndex == null) {
    $("status").textContent = "Select an indexed item first; the current selection has no global index even after rebuilding the index.";
    return;
  }
  selectedNid = currentNid;
  if ((directionLabel === "next" && offset < 0) || (directionLabel === "prev" && offset > 0)) {
    $("status").textContent = directionLabel === "next"
      ? "Go Next N requires a positive n."
      : "Go Prev M requires a negative m.";
    return;
  }
  // Build the navigable sequence by omitting every chat hidden by a bag.
  // Resolve visibility once per conversation, not once per item: doing a
  // session-array search and hidden-bag test for every NID was needlessly
  // expensive on large histories.
  const visibleConvKeys = new Set();
  const sessionByConvKey = new Map();
  [matched, rows, recycleChats].forEach(function (pool) {
    (pool || []).forEach(function (session) {
      if (!session || session.convKey == null) return;
      const ck = String(session.convKey);
      if (!sessionByConvKey.has(ck)) sessionByConvKey.set(ck, session);
    });
  });
  sessionByConvKey.forEach(function (session, ck) {
    if (!isChatHiddenByAnyBag(session)) visibleConvKeys.add(ck);
  });

  const allowedEntries = [];
  for (let idx = 1; idx <= globalNidByIndex.size; idx++) {
    const nid = globalNidByIndex.get(idx);
    if (!nid) continue;
    const entry = nodeByNid.get(String(nid));
    const ck = (entry && entry.convKey != null)
      ? String(entry.convKey)
      : (findConvForNid(nid) || owningConversationKeyForNid(nid));
    if (ck != null && visibleConvKeys.has(String(ck))) {
      allowedEntries.push({ globalIndex: idx, nid: String(nid) });
    }
  }
  if (!allowedEntries.length) {
    $("status").textContent = "No globally navigable items remain; all matching chats may be hidden.";
    return;
  }

  let currentPos = allowedEntries.findIndex(function (entry) { return entry.nid === currentNid; });
  if (currentPos < 0) {
    // If the selected item itself is hidden, anchor on the visible item on
    // the opposite side of the requested movement so m/n lands on the next
    // visible item rather than accidentally skipping it.
    if (offset > 0) {
      currentPos = -1;
      for (let pos = 0; pos < allowedEntries.length; pos++) {
        if (allowedEntries[pos].globalIndex <= currentIndex) currentPos = pos;
        else break;
      }
    } else {
      currentPos = allowedEntries.length;
      for (let pos = 0; pos < allowedEntries.length; pos++) {
        if (allowedEntries[pos].globalIndex >= currentIndex) { currentPos = pos; break; }
      }
    }
  }
  const targetPos = currentPos + offset;
  if (targetPos < 0 || targetPos >= allowedEntries.length) {
    $("status").textContent = directionLabel === "next"
      ? "Reached the end of globally visible items."
      : "Reached the beginning of globally visible items.";
    return;
  }

  const targetEntry = allowedEntries[targetPos];
  const targetNid = targetEntry.nid;
  const targetGlobalIndex = targetEntry.globalIndex;
  // Navigation reveals accumulate, but hidden-bag items are not included in
  // the stride or in the intervening reveal range.
  const lowPos = Math.min(currentPos, targetPos);
  const highPos = Math.max(currentPos, targetPos);
  const tokens = parseSearch($("q").value).tokens;
  const intervalNidsForBoth = allowedEntries.slice(lowPos, highPos + 1).map(function (entry) { return entry.nid; });
  pinNavigationNids(intervalNidsForBoth);
  // Keep both panes in sync. A hidden existing node must be unhidden, not skipped.
  intervalNidsForBoth.forEach(function (nid) {
    ensureTitleNidRendered(nid, tokens);
    ensureDateTimeNidRendered(nid, tokens);
  });

  if (middleMode === "item") {
    const tbody = $("dateTimeView");
    if (!tbody) {
      $("status").textContent = "Datetime pane is not available.";
      return;
    }
    // One ordered insert per missing nid. No pre-insert and no full innerHTML rebuild.
    let renderedInterval = 0;
    intervalNidsForBoth.forEach(function (nid) {
      if (ensureDateTimeNidRendered(nid, tokens)) renderedInterval++;
    });
    const hasRenderedNodes = !!tbody.querySelector('.ptt-node[data-nid]');
    $("empty").hidden = hasRenderedNodes;
    $("status").textContent = "Inserted " + renderedInterval + " visible interval item(s); selected global index " + targetGlobalIndex + ".";
    requestAnimationFrame(function () { selectItemByNid(targetNid, true, "head"); });
    
    

    
    return;
  }
   
  // In title mode, materialize AND reveal every indexed NID in the interval.
  // This is important for strides > 1: intermediate items must remain visible
  // too, not merely exist as hidden DOM nodes. For folded chats the reveal is
  // item-scoped, accumulates across navigation presses, and does not mark the
  // whole chat as unfolded. Explicit fold/unfold or Hit/All controls clear it.
  let rendered = 0;
  const intervalNids = [];
  intervalNidsForBoth.forEach(function (nid) {
    if (ensureTitleNidRendered(nid, tokens)) {
      rendered++;
      intervalNids.push(String(nid));
    }
  });
  // Reveal each item after all interval nodes have been materialized, so each
  // target can be located in its final timestamp-ordered position. Reveals
  // persist because temporarilyRevealNavigationTarget preserves prior reveals.
  intervalNids.forEach(function (nid) {
    temporarilyRevealNavigationTarget(nid);
  });
  if (!ensureTitleNidRendered(targetNid, tokens)) {
    $("status").textContent = "Could not render target item at global index " + targetGlobalIndex + ".";
    return;
  }
  requestAnimationFrame(function () {
    temporarilyRevealNavigationTarget(targetNid);
    const selected = selectItemByNid(targetNid, true, "head");
    
    
    
    if (!selected) {
      // A hidden duplicate or stale rendered tree must not make the button
      // claim success. Re-materialize/reveal the target once, then retry.
      ensureTitleNidRendered(targetNid, tokens);
      temporarilyRevealNavigationTarget(targetNid);
      
      

      
      
      const retried = selectItemByNid(targetNid, true, "head");
      $("status").textContent = retried
        ? "Recovered title-pane target at global index " + targetGlobalIndex + " after refreshing its rendered node."
        : "Could not focus title-pane target at global index " + targetGlobalIndex + " (NID " + targetNid + "). Try Refresh, then navigate again.";
      return;
    }
    $("status").textContent = "Rendered " + rendered + " globally visible item(s); selected global index " +
      targetGlobalIndex + " (NID " + targetNid + ").";
  });






} finally {

               //if (1) updateExistingTimeNavSlider();
              if (dirtyflag1)  updateExistingTimeNavSlider();
       //alert ('in naviglobal any ');
        //if (dirtyflag1) alert ('in naviglobal dirty ');
    //if (dirtyflag1) dirtyflag1 = false; 
}

}

// The bag that owns a chat: the active tab if it is a real bag containing the
// chat, else the first custom bag containing it, else the chat's platform.
function bagIdForChat(convKey) {
  const session = findStatusSession(convKey);
  if (!session) return "";
  const inRows = (rows || []).some(function (r) { return String(r.convKey) === String(convKey); });
  if (!inRows) return "recycle";
  const generic = ["all", "favorites", "recycle", "actions"];
  if (generic.indexOf(filter) < 0 && chatMatchesBagForId(session, filter)) return filter;
  const custom = (sideRoutes || []).find(function (b) {
    return generic.indexOf(b.id) < 0 && chatMatchesBagForId(session, b.id);
  });
  return custom ? custom.id : String(session.platform || "");
}

// bagId defaults to the active sidebar tab. keepCk is a chat that stays in the
// list even if a checked (hidden) bag would normally exclude it.
function currentBagChronologicalIndex(bagId, keepCk) {
  bagId = String(bagId || filter || "all");
  const bagKey = bagId + "|" + (keepCk || "");
  const cached = currentBagNavIndexCache.get(bagKey);
  if (cached && cached.generation === globalChronologicalIndexGeneration) return cached;

  // Build directly from the conversations/items in the active bag. This does
  // not consult globalNidByIndex/globalIndexByNid, just as P/Q does not.
  const source = bagId === "recycle" ? recycleChats : rows;
  const entries = [];
  const seen = new Set();
  let seq = 0;
  const seenChats = new Set();

  for (const session of (source || [])) {
    const convKey = String(session && session.convKey != null ? session.convKey : "");
    if (!convKey || seenChats.has(convKey) || !chatMatchesBagForId(session, bagId) ||
        (convKey !== keepCk && isChatHiddenByAnyBag(session))) continue;
    seenChats.add(convKey);

    const list = viewAsks(convKey);
    for (const ask of list) {
      const askNid = askNidPrefix(ask) + "-" + (ask.recordKey || ask.localIndex);
      if (showAskNode(ask) && (bagId !== "favorites" || nodeLiked(ask)) && !seen.has(askNid)) {
        seen.add(askNid);
        entries.push({ nid: String(askNid), ts: Number(ask.ts) || 0, seq: seq++ });
      }
      for (const answer of (ask.answers || [])) {
        const answerNid = answerNidPrefix(answer) + "-" + (answer.recordKey || answer.localIndex);
        if (showAnsNode(answer) && (bagId !== "favorites" || nodeLiked(answer)) && !seen.has(answerNid)) {
          seen.add(answerNid);
          entries.push({ nid: String(answerNid), ts: Number(answer.ts) || 0, seq: seq++ });
        }
      }
    }
  }

  entries.sort(function (a, b) {
    return a.ts - b.ts || a.seq - b.seq || a.nid.localeCompare(b.nid);
  });
  const nids = entries.map(function (entry) { return entry.nid; });
  const positionByNid = new Map();
  nids.forEach(function (nid, position) { positionByNid.set(nid, position); });
  const result = {
    bagKey: bagKey,
    generation: globalChronologicalIndexGeneration,
    nids: nids,
    positionByNid: positionByNid
  };
  currentBagNavIndexCache.set(bagKey, result);
  return result;
}



async function navigateCurrentBagOffset(step, directionLabel) {
  cancelPendingExistingTimeSliderNavigation();
  if (!Number.isInteger(step) || step <= 0) {
    $("status").textContent = "Enter a positive integer step.";
    return;
  }
  if (!selectedNid) {
    $("status").textContent = "Select an item first.";
    return;
  }

  const startNid = String(selectedNid);
  const convKey = String(findConvForNid(startNid) || owningConversationKeyForNid(startNid) || "");
  const bagId = bagIdForChat(convKey);
  if (!bagId) {
    $("status").textContent = "Could not determine a bag for the selected item.";
    return;
  }
  // Always rebuild, so bag edits and new items are picked up.
  // no Always rebuild, so bag edits and new items are picked up.
  //currentBagNavIndexCache.delete(bagId + "|" + convKey);
  const bagIndex = currentBagChronologicalIndex(bagId, convKey);
  const startPosition = bagIndex.positionByNid.get(startNid);
  if (startPosition == null) {
    $("status").textContent = "The selected item is not in its bag's navigation index (check the item-type checkboxes).";
    return;
  }
  return navigateCurrentChatOffsetFromIndex(bagIndex, startPosition, step, directionLabel, "current-bag");
}


function currentChatChronologicalIndex(convKey) {
  const key = String(convKey == null ? "" : convKey);
  const cached = currentChatNavIndexCache.get(key);
  if (cached && cached.generation === globalChronologicalIndexGeneration) return cached;

  // Build from this conversation's own ask/answer collections. This index is
  // independent of the global chronological index; seq gives deterministic
  // stable ordering for equal timestamps within the source collections.
  const entries = [];
  const seen = new Set();
  let seq = 0;
  for (const sourceMap of [asksByConv, recycleAsks]) {
    const list = sourceMap.get(key) || [];
    for (const ask of list) {
      const askNid = askNidPrefix(ask) + "-" + (ask.recordKey || ask.localIndex);
      if (showAskNode(ask) && !seen.has(askNid)) {
        seen.add(askNid);
        entries.push({ nid: String(askNid), ts: Number(ask.ts) || 0, seq: seq++ });
      }
      for (const answer of (ask.answers || [])) {
        const answerNid = answerNidPrefix(answer) + "-" + (answer.recordKey || answer.localIndex);
        if (showAnsNode(answer) && !seen.has(answerNid)) {
          seen.add(answerNid);
          entries.push({ nid: String(answerNid), ts: Number(answer.ts) || 0, seq: seq++ });
        }
      }
    }
  }

  entries.sort(function (a, b) {
    return a.ts - b.ts || a.seq - b.seq || a.nid.localeCompare(b.nid);
  });
  const nids = entries.map(entry => entry.nid);
  const positionByNid = new Map();
  nids.forEach((nid, position) => positionByNid.set(nid, position));

  const result = {
    convKey: key,
    generation: globalChronologicalIndexGeneration,
    nids,
    positionByNid
  };
  currentChatNavIndexCache.set(key, result);
  return result;
}

async function navigateCurrentChatOffset(step, directionLabel) {
  cancelPendingExistingTimeSliderNavigation();
  if (!Number.isInteger(step) || step <= 0) {
    $("status").textContent = "Enter a positive integer step.";
    return;
  }
  if (!selectedNid) {
    $("status").textContent = "Select an item in the chat first.";
    return;
  }

  // p/q are intentionally chat-local: do not build or consult the global
  // chronological index to find either the destination or intermediate items.
  const startNid = String(selectedNid);
  const convKey = findConvForNid(startNid) || owningConversationKeyForNid(startNid);
  if (convKey == null) {
    $("status").textContent = "Could not determine the current chat for the selected item.";
    return;
  }

  const chatIndex = currentChatChronologicalIndex(convKey);
  const startPosition = chatIndex.positionByNid.get(startNid);
  if (startPosition == null) {
    // Refresh only this chat's cache. No global index build is needed.
    currentChatNavIndexCache.delete(String(convKey));
    const refreshed = currentChatChronologicalIndex(convKey);
    const refreshedStart = refreshed.positionByNid.get(startNid);
    if (refreshedStart == null) {
      $("status").textContent = "The selected item is not present in the current chat's navigation index.";
      return;
    }
    return navigateCurrentChatOffsetFromIndex(refreshed, refreshedStart, step, directionLabel);
  }
  return navigateCurrentChatOffsetFromIndex(chatIndex, startPosition, step, directionLabel);
}

async function navigateCurrentChatOffsetFromIndex(chatIndex, startPosition, step, directionLabel) {
  const direction = directionLabel === "next" ? 1 : -1;
  const targetPosition = startPosition + direction * step;
  if (targetPosition < 0 || targetPosition >= chatIndex.nids.length) {
    $("status").textContent = direction > 0
      ? "Reached the end of the current chat before finding " + step + " more item(s)."
      : "Reached the beginning of the current chat before finding " + step + " previous item(s).";
    return;
  }

  const targetNid = String(chatIndex.nids[targetPosition]);
  const low = Math.min(startPosition, targetPosition);
  const high = Math.max(startPosition, targetPosition);
  const tokens = parseSearch($("q").value).tokens;
  let rendered = 0;

  // Materialize every item in the chat-local interval, then reveal each one.
  // This preserves stride behavior while avoiding global-index work and items
  // belonging to other conversations.
  const intervalNids = chatIndex.nids.slice(low, high + 1).map(String);
  pinNavigationNids(intervalNids);
  // Insert into both panes so a later switch does not lose the stepped items.
  intervalNids.forEach(function (nid) {
    ensureTitleNidRendered(nid, tokens);
    ensureDateTimeNidRendered(nid, tokens);
  });
  if (middleMode === "item") {
    const tbody = $("dateTimeView");
    if (!tbody) {
      $("status").textContent = "Datetime pane is not available.";
      return;
    }
    for (const nid of intervalNids) {
      if (ensureDateTimeNidRendered(nid, tokens)) rendered++;
    }
    requestAnimationFrame(function () {
      const selected = selectItemByNid(targetNid, true, "head");
      $("status").textContent = selected
        ? "Rendered " + rendered + " current-chat item(s) across chat-local positions " + (low + 1) + "–" + (high + 1) + "; selected " + targetNid + "."
        : "Could not focus current-chat target " + targetNid + ".";
    });
    return;
  }

  for (const nid of intervalNids) {
    if (ensureTitleNidRendered(nid, tokens)) rendered++;
  }
  intervalNids.forEach(function (nid) { temporarilyRevealNavigationTarget(nid); });
  requestAnimationFrame(function () {
    temporarilyRevealNavigationTarget(targetNid);
    const selected = selectItemByNid(targetNid, true, "head");
    $("status").textContent = selected
      ? "Rendered and revealed " + rendered + " current-chat item(s) across chat-local positions " + (low + 1) + "–" + (high + 1) + "; selected " + targetNid + "."
      : "Could not focus current-chat target " + targetNid + ".";
  });
}

function bindGlobalOffsetControls() {
  $("goNextGlobalBtn").addEventListener("click", function () {
    const raw = $("goNextGlobalOffset").value.trim();
    const n = Number(raw);
    if (!raw || !Number.isInteger(n) || n <= 0) { $("status").textContent = "Enter a positive integer n for All Go Next."; return; }
      navigateGlobalOffset(n, "next");
    if (dirtyflag1)  updateExistingTimeNavSlider();
    
    if (dirtyflag1) dirtyflag1 = false; 
  });
  $("goPrevGlobalBtn").addEventListener("click", function () {
    const raw = $("goPrevGlobalOffset").value.trim();
    const m = Number(raw);
    if (!raw || !Number.isInteger(m) || m <= 0) { $("status").textContent = "Enter a positive integer m for All Go Prev."; return; }
       navigateGlobalOffset(-m, "prev");
        if (dirtyflag1)  updateExistingTimeNavSlider();
       
      //  if (dirtyflag1)  alert("updateExistingTimeNavSlider()  ;   in goPrevGlobalOffset handler    ");
    if (dirtyflag1) dirtyflag1 = false; 
  });
  $("goNextPBtn").addEventListener("click", function () {
    const raw = $("goNextOffset").value.trim();
    const p = Number(raw);
    if (!raw || !Number.isInteger(p) || p <= 0) { $("status").textContent = "Enter a positive integer p."; return; }
    navigateCurrentChatOffset(p, "next");
        if (dirtyflag1)  updateExistingTimeNavSlider();
    if (dirtyflag1) dirtyflag1 = false; 
  });
  $("goPrevQBtn").addEventListener("click", function () {
    const raw = $("goPrevOffset").value.trim();
    const q = Number(raw);
    if (!raw || !Number.isInteger(q) || q <= 0) { $("status").textContent = "Enter a positive integer q."; return; }
    navigateCurrentChatOffset(q, "prev");
        if (dirtyflag1)  updateExistingTimeNavSlider();
    if (dirtyflag1) dirtyflag1 = false; 
  });
  const goNextBagUBtn = $("goNextBagUBtn");
  if (goNextBagUBtn) goNextBagUBtn.addEventListener("click", function () {
    const input = $("goNextBagUOffset");
    const raw = input ? input.value.trim() : "";
    const u = Number(raw);
    if (!raw || !Number.isInteger(u) || u <= 0) {
      $("status").textContent = "Enter a positive integer u for Bag Go Next.";
      return;
    }
    navigateCurrentBagOffset(u, "next");
    if (dirtyflag1) updateExistingTimeNavSlider();
    if (dirtyflag1) dirtyflag1 = false;
  });
  const goPrevBagvBtn = $("goPrevBagvBtn");
  if (goPrevBagvBtn) goPrevBagvBtn.addEventListener("click", function () {
    const input = $("goPrevBagVOffset");
    const raw = input ? input.value.trim() : "";
    const v = Number(raw);
    if (!raw || !Number.isInteger(v) || v <= 0) {
      $("status").textContent = "Enter a positive integer v for Bag Go Prev.";
      return;
    }
    navigateCurrentBagOffset(v, "prev");
    if (dirtyflag1) updateExistingTimeNavSlider();
    if (dirtyflag1) dirtyflag1 = false;
  });
  [
    ["goNextGlobalOffset", "goNextGlobalBtn"],
    ["goPrevGlobalOffset", "goPrevGlobalBtn"],
    ["goNextOffset", "goNextPBtn"],
    ["goPrevOffset", "goPrevQBtn"],
    ["goNextBagUOffset", "goNextBagUBtn"],
    ["goPrevBagVOffset", "goPrevBagvBtn"]
  ].forEach(function (pair) {
    $(pair[0]).addEventListener("keydown", function (e) { if (e.key === "Enter") $(pair[1]).click(); });
  });
}
bindGlobalOffsetControls();

(function bindGlobalNavSlider() {
  const slider = $("globalNavSlider");
  if (!slider) return;
  slider.addEventListener("input", function () {
    const total = globalNidByIndex.size;
    $("globalNavSliderCount").textContent = total ? Number(slider.value) + " / " + total : "0 / 0";
  });
  slider.addEventListener("change", function () {
    if (!globalNidByIndex.size) buildGlobalChronologicalIndex();
    const total = globalNidByIndex.size;
    if (!total) { updateGlobalNavSlider(0); return; }
    const target = Math.max(1, Math.min(total, Number(slider.value) || 1));
    const nid = globalNidByIndex.get(target);
    if (!nid) return;
    const input = $("globalIndexInput");
    if (input) input.value = String(target);
    // Reuse the established global-index jump path so folded/filtered sessions
    // are handled consistently with Goto; no full pane rebuild is requested here.
    goToGlobalIndex(false);
    updateGlobalNavSlider(globalIndexByNid.get(String(nid)) || target);
  });
  if (!globalNidByIndex.size) buildGlobalChronologicalIndex();
  updateGlobalNavSlider(globalIndexByNid.get(String(selectedNid || "")) || 1);
})();


(function bindExistingTimeNavSlider() {
  const slider = $("existingTimeNavSlider");
  if (!slider) return;
    if (slider && slider.parentElement) {
      slider.parentElement.addEventListener("click", function (e) {
        if (dirtyflag1)  updateExistingTimeNavSlider();
        if (dirtyflag1)  dirtyflag1 = false;
      });
    }
  function navigateToSliderPosition() {
    existingTimeSliderTimer = null;
    const items = getExistingTimeNavigationItems();
    const total = items.length;
    if (!total) { updateExistingTimeNavSlider(); return; }
    const targetPosition = Math.max(1, Math.min(total, Number(slider.value) || 1));
    const target = items[targetPosition - 1];
    if (!target) return;
    revealExistingItem(target.el);
    existingTimeSliderNavigating = true;
    let selected = false;
    try {
      selected = selectItemByNid(target.nid, true, "head");
    } finally {
      existingTimeSliderNavigating = false;
    }
    if (!selected) $("status").textContent = "Could not focus existing item " + target.nid + ".";
            if (dirtyflag1)  updateExistingTimeNavSlider();
        if (dirtyflag1)  dirtyflag1 = false;
  }

  slider.addEventListener("input", function () {
    const total = getExistingTimeNavigationItems().length;
    const position = total ? Math.max(1, Math.min(total, Number(slider.value) || 1)) : 0;
    $("existingTimeNavSliderCount").textContent = total ? position + " / " + total : "0 / 0";

    // Live/debounced navigation: thumb and counter respond immediately, while
    // actual NID selection runs after the user pauses for 200 ms.
    cancelPendingExistingTimeSliderNavigation();
    if (total) {
      existingTimeSliderTimer = setTimeout(navigateToSliderPosition, EXISTING_TIME_SLIDER_DEBOUNCE_MS);
    }
  });

  // Native range controls fire change when the drag is released. Flush the
  // pending target immediately so the final position never waits for timeout.
  slider.addEventListener("change", function () {
    cancelPendingExistingTimeSliderNavigation();
    navigateToSliderPosition();
  });

         if (dirtyflag1)  updateExistingTimeNavSlider();
        if (dirtyflag1)  dirtyflag1 = false;
})();

if (0) $("bagNewestBtn").addEventListener("click", function () { 
const newest = globalNidByIndex.get(globalNidByIndex.size);
  if (newest) {
    selectedNid = newest;
    const tokens = parseSearch($("q").value).tokens;
    const existing = document.querySelector('[data-nid="' + CSS.escape(newest) + '"]');
    if (!existing) ensureTitleNidRendered(newest, tokens);
    revealChat(findConvForNid(newest));
    selectItemByNid(newest, true, "head");
  }
 });
 
 
 
 
$("bagNewestBtn").addEventListener("click", function () {
  cancelPendingExistingTimeSliderNavigation();

  // Build/get the chronological index for the CURRENT bag only.
  const bagIndex = currentBagChronologicalIndex();

  if (!bagIndex.nids.length) {
    $("status").textContent = "No items in the current bag.";
    return;
  }

  // Last entry = newest item in the current bag.
  const newest = bagIndex.nids[bagIndex.nids.length - 1];

  selectedNid = newest;

  const tokens = parseSearch($("q").value).tokens;

  // Materialize and reveal the target item.
  ensureTitleNidRendered(newest, tokens);
  ensureDateTimeNidRendered(newest, tokens);

  revealChat(findConvForNid(newest));

  if (middleMode === "item") {
    renderDateTimeWindow(newest, true, "head");
  } else {
    selectItemByNid(newest, true, "head");
  }

  $("status").textContent =
    "Jumped to newest item in current bag: " + newest;
});

 
 
 
 
if (0) $("bagNewestBtn").addEventListener("click", function () { 
if (!globalNidByIndex.size) buildGlobalChronologicalIndex();
dirtyflag1 = true;
  const newest = globalNidByIndex.get(globalNidByIndex.size);
  if (!newest) {
    $("status").textContent = "No indexed items.";
    return;
  }
  const tokens = parseSearch($("q").value).tokens;
  const existing = document.querySelector('#titleView [data-nid="' + CSS.escape(newest) + '"]');
  if (!existing) ensureTitleNidRendered(newest, tokens);
  revealChat(findConvForNid(newest));
  selectItemByNid(newest, true, "head");
  selectedNid = newest;
 });
$("globalGoAllBtn").addEventListener("click", function () { goToGlobalIndex(true); });
$("globalIndexInput").addEventListener("keydown", function (e) { if (e.key === "Enter") goToGlobalIndex(false); });

function showMiddleMode(mode) {
  middleMode = mode;
  $("titleView").hidden = mode !== "ptt";
  $("dateTimeView").hidden = mode !== "item";
  updateHeaderIndicators();
  updateExistingTimeNavSlider();
}


$("thTitle").addEventListener("click", function () {
  if (selectedNid) jumpToItemByNid(selectedNid, true, "head");
});

function jumpToItemByNid(nid, scroll = true, scrollMode = "center") {
  if (!nid) return;

  const ck = findConvForNid(nid);
  if (!ck) return;
  revealChat(ck);

  const tokens = parseSearch($("q").value).tokens;
  if (middleMode === "item") {
    const existing = $("dateTimeView").querySelector('[data-nid="' + CSS.escape(nid) + '"]');
    if (existing) {
      selectItemByNid(nid, scroll, scrollMode);
      return;
    }
    renderDateTimeWindow(nid, scroll, scrollMode);
    return;
  }

  const tb = $("titleView");
  const existingTitleNode = tb.querySelector('[data-nid="' + CSS.escape(nid) + '"]');
  if (existingTitleNode) {
    selectItemByNid(nid, scroll, scrollMode);
    return;
  }

  // Target is not in the title pane. Insert that nid only. Do not flip the
  // chat to All mode or rebuild every item; Unfold all is the chat-bar button.
  openChats.add(ck);
  ensureTitleNidRendered(nid, tokens);
  revealChat(ck);
  requestAnimationFrame(() => {
    selectItemByNid(nid, scroll, scrollMode);
  });
}

$("dispMode").addEventListener("change", function () {
  dispStyle = this.value === "flat" ? "flat" : "ptt";
  seek($("q").value);
});
$("thDelDt").addEventListener("click", function () {
  delSort = delSort === "del-desc" ? "del-asc" : "del-desc";
  hitList.sort(function (a, b) { return delSort === "del-desc" ? (b.deletedAt || 0) - (a.deletedAt || 0) : (a.deletedAt || 0) - (b.deletedAt || 0); });
  const th = $("thDelDt");
  if (th) th.textContent = "del datetime" + (delSort === "del-desc" ? " ↓" : " ↑");
  paintHits(parseSearch($("q").value).tokens);
});
function selectedNodeTs() {
  if (!selectedNid) return null;
  const hit = findByNid(selectedNid);
  if (hit && hit.node && hit.node.ts) return hit.node.ts;
  const it = datetimeItems.find(function (x) {
    return (x.kind + "-" + (x.recordKey || x.localIndex)) === selectedNid;
  });
  return it ? it.ts : null;
}


function existingHitNidsInActivePane(requireDisplayed = false) {
  const body = middleMode === "item" ? $("dateTimeView") : $("titleView");
  const present = new Set();
  if (!body) return present;
  body.querySelectorAll(".ptt-node[data-nid], tr.item-row[data-nid]").forEach(function (el) {
    if (requireDisplayed && !isItemDisplayed(el, body)) return;
    const nid = String(el.dataset.nid || "");
    if (nid) present.add(nid);
  });
  return present;
}


function hitsByTime(requireDisplayed = false) {
  const present = existingHitNidsInActivePane(requireDisplayed);
  const seen = new Set();
  return hitList
    .filter(function (h) {
      const nid = String(h.nid || "");
      if (!nid || !present.has(nid) || seen.has(nid)) return false;
      seen.add(nid);
      return true;
    })
    .slice()
    .sort(function (a, b) { return (a.ts || 0) - (b.ts || 0); });
}

function jumpToHit(h) {
  if (!h) return;
  hitNavNid = h.nid;
  const i = hitList.findIndex(function (x) { return x.nid === h.nid; });
  if (i >= 0) jumpHit(i);
}
function stepUniqueHit(delta) {
  const list = hitsByTime();
  if (!list.length) return;
  let i = list.findIndex(function (h) { return h.nid === hitNavNid; });
  if (i < 0 && hitCursor >= 0 && hitList[hitCursor]) {
    i = list.findIndex(function (h) { return h.nid === hitList[hitCursor].nid; });
  }
  if (i < 0) i = delta > 0 ? -1 : list.length;
  const next = list[i + delta];
  if (next) jumpToHit(next);
}


$("prevHit").onclick = function () {
  const list = hitsByTime();
  if (!list.length) return;
  if (hitNavFresh === 1) {
    hitNavFresh = 0;
    const ts = selectedNodeTs();
    if (ts == null) { stepUniqueHit(-1); return; }
    let prev = null;
    for (let i = 0; i < list.length; i++) {
      if ((list[i].ts || 0) <= ts && list[i].nid !== selectedNid) prev = list[i];
      else if ((list[i].ts || 0) > ts) break;
    }
    if (prev) jumpToHit(prev);
    return;
  }
  stepUniqueHit(-1);
};
$("nextHit").onclick = function () {
  const list = hitsByTime();
  if (!list.length) return;
  if (hitNavFresh === 1) {
    hitNavFresh = 0;
    const ts = selectedNodeTs();
    if (ts == null) { stepUniqueHit(1); return; }
    const next = list.find(function (h) { return (h.ts || 0) > ts; });
    if (next) jumpToHit(next);
    return;
  }
  stepUniqueHit(1);
};




$("prevItem").onclick = function () { jumpItem(-1); };
$("nextItem").onclick = function () { jumpItem(1); };
$("prevExisting").onclick = function () { jumpExistingItem(-1); };
$("nextExisting").onclick = function () { jumpExistingItem(1); };
$("ptExist").onclick = function () { jumpExistingByTime(-1); };
$("ntExist").onclick = function () { jumpExistingByTime(1); };
$("foldAllChatsBtn").onclick = function () {
  clearTemporaryNavigationReveal();
  batchAskOpen = false;
  const cks = new Set();
  openChats.forEach(function (ck) { cks.add(String(ck)); });
  document.querySelectorAll("#titleView [data-ck], #dateTimeView [data-ck]").forEach(function (el) {
    if (el.dataset.ck) cks.add(String(el.dataset.ck));
  });
  cks.forEach(function (ck) {
    // openChats.delete(ck);  // commented out so bag switch / later reveal still sees open state
    const detail = document.querySelector('#titleView tr.cmt-row[data-ck="' + CSS.escape(ck) + '"]');
    if (detail) detail.hidden = true;
  });
};
$("foldAsksBtn").onclick = function () { clearTemporaryNavigationReveal(); batchAskOpen = false; matched.forEach((r) => openChats.delete(r.convKey)); seek($("q").value); };
$("unfoldAsksBtn").onclick = function () { clearTemporaryNavigationReveal(); batchAskOpen = true; matched.forEach((r) => openChats.add(r.convKey)); seek($("q").value); };
$("foldAnsBtn").onclick = function () { clearTemporaryNavigationReveal(); batchAnsOpen = false; openAns.clear(); forceOpenAsk.clear(); seek($("q").value); };
$("unfoldAnsBtn").onclick = function () { clearTemporaryNavigationReveal(); batchAnsOpen = true; matched.forEach((r) => openAns.add(r.convKey)); seek($("q").value); };

if (0) document.querySelector(".listwrap").addEventListener("scroll", function (e) {
  const el = e.target;
  if (middleMode === "item") {
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 100) enforceSlidingWindow("down");
    else if (el.scrollTop < 80) enforceSlidingWindow("up");
  } else if (el.scrollTop + el.clientHeight >= el.scrollHeight - 40 && shown < matched.length) {
    renderSlice(false);
  }
});

if (0) document.addEventListener("keydown", function (e) {
  if (e.key === "PageUp") {
    if (middleMode === "item") {
      const wrap = document.querySelector(".listwrap");
      if (wrap && wrap.scrollTop <= 80) {
        e.preventDefault();
        appendDateTimeBatch("up");
      }
    }
  }
});

function patternLen(q) {
  let s = String(q == null ? "" : q);
  if ($("rawSearch") && $("rawSearch").checked) return s.length;
  s = s.replace(/"urlid\s+[^"]*"/ig, " ");
  s = s.replace(/(^|\s)urlid:\S+/ig, " ");
  s = s.replace(/"/g, "");
  return s.trim().length;
}
let searchTimer = null;
let flickerTimer = null;
function flickerShort() {
  clearTimeout(flickerTimer);
  const el = $("status");
  const msg = "search pattern string length leq 203, need to press enter key";
  el.textContent = msg;
  let n = 0;
  const tick = function () {
    el.style.background = n % 2 === 0 ? "#7a0000" : "";
    n += 1;
    if (n < 6) flickerTimer = setTimeout(tick, 280);
    else el.style.background = "";
  };
  tick();
}
function scheduleSearchFromControls() {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(function () { seek($("q").value); }, 120);
}
function bindSearchRelation() {
  const ids = ["rawSearch", "searchAnd", "searchOr"];
  const boxes = ids.map((id) => $(id)).filter(Boolean);
  boxes.forEach(function (box) {
    box.addEventListener("change", function () {
      if (box.checked) boxes.forEach((other) => { if (other !== box) other.checked = false; });
      boxes.forEach((b) => saveUiState(b.id, b.checked));
      //seek($("q").value);
    });
  });
}
bindSearchRelation();





$("rawSearch").addEventListener("change", function () {
  saveUiState("rawSearch", $("rawSearch").checked);
  seek($("q").value);
});
["searchFirstN", "searchLastN", "minLines", "maxLines"].forEach(function (id) {
  $(id).addEventListener("input", scheduleSearchFromControls);
  $(id).addEventListener("change", scheduleSearchFromControls);
});
$("q").addEventListener("input", function () {
  clearTimeout(searchTimer);
  const n = patternLen($("q").value);
  if (n <= 203 && n >= 1) { flickerShort(); return; }
  if (n > 203 || n === 0) searchTimer = setTimeout(function () { seek($("q").value); }, 500);
});
$("q").addEventListener("keydown", function (e) {
  if (e.key !== "Enter") return;
  clearTimeout(searchTimer);
  seek($("q").value);
});
$("q").addEventListener("focus", function () { $("qHist").style.display = searchHist.length ? "block" : "none"; });
$("q").addEventListener("blur", function () { setTimeout(function () { $("qHist").style.display = "none"; pushHist($("q").value); }, 180); });
$("qHist").addEventListener("mousedown", function (e) {
  const d = e.target.closest("div");
  if (!d) return;
  $("q").value = d.textContent;
  seek($("q").value);
});
function applyBagFilter() {
  const titleBody = $("titleView");
  if (!titleBody) return;

  // rebuild the matched set using the current filter + current query,
  // but only for bag/time rules (after you have removed search filtering from matchRow)
  const q = $("q") ? $("q").value : "";
  const source = filter === "recycle" ? recycleChats : rows;
  const matchedNow = source.filter(function (r) { return !isChatHiddenByAnyBag(r) && matchRow(r, q); });
  const allowed = new Set(matchedNow.map(function (r) { return String(r.convKey); }));

  titleBody.querySelectorAll("tr[data-id][data-ck]").forEach(function (row) {
    const ck = String(row.dataset.ck || "");
    const inBag = allowed.has(ck);
    row.hidden = !inBag;
    const detail = titleBody.querySelector('tr.cmt-row[data-ck="' + CSS.escape(ck) + '"]');
    if (detail) detail.hidden = !inBag;
  });
}

if (0) document.querySelector(".side").addEventListener("click", function (e) {
   applyBagFilter( );
   })
if (1) document.querySelector(".side").addEventListener("click", function (e) {
  if (e.target.closest(".bag-hide-toggle, .bag-scroll-toggle")) {
    e.stopPropagation();
  }
});
document.querySelector(".side").addEventListener("change", function (e) {
  const toggle = e.target.closest(".bag-scroll-toggle");
  const bagEl = toggle && toggle.closest("[data-filter]");
  if (!bagEl) return;
  const bagId = String(bagEl.dataset.filter || "");
  if (toggle.checked) scrollOffBagIds.add(bagId);
  else scrollOffBagIds.delete(bagId);
  chrome.storage.local.set({ scrollOffBagIds: Array.from(scrollOffBagIds) });
});
if (1) document.querySelector(".side").addEventListener("change", function (e) {
  const toggle = e.target.closest(".bag-hide-toggle");
  if (!toggle) return;
  const bagEl = toggle.closest("[data-filter]");
  if (!bagEl) return;
  const bagId = String(bagEl.dataset.filter || "");
  if (toggle.checked) hiddenBagIds.add(bagId);
  else hiddenBagIds.delete(bagId);
  currentBagNavIndexCache.clear();
  chrome.storage.local.set({ hiddenBagIds: Array.from(hiddenBagIds) });
  // Re-run the active search so newly hidden chats disappear immediately.
  seek($("q").value);
});
if (1) document.querySelector(".side").addEventListener("click", function (e) {
  //e.preventDefault();
   //isScrollFetching2 = true;
   isLastActionPhysical = false;
  if (e.target.closest(".bag-hide-toggle, .bag-scroll-toggle")) return;
  const el = e.target.closest("[data-filter]");
  if (!el) return;
  document.querySelectorAll(".side [data-filter]").forEach(function (x) { x.classList.remove("on"); });
  el.classList.add("on");
  filter = el.dataset.filter;
  
 
  // --- ADD THIS LINE TO RE-SYNC HITS AND NAVIGATION STATE ON BAG SWITCH ---
//seek($("q").value);
if (filter === "actions") {
    showActionPane();
    return;
  }

  hideActionPane();
  //applyBagFilter();
  
  
  //seek("");
  
  // Bag click only: hide other chat bars + details, reveal own. No seek, no rebuild.

  const titleBody = $("titleView");
  if (!titleBody) return;
  const source = filter === "recycle" ? recycleChats : rows;
  const byKey = new Map(source.map(function (r) { return [String(r.convKey), r]; }));
  titleBody.querySelectorAll("tr[data-id][data-ck]").forEach(function (row) {
    const ck = String(row.dataset.ck || "");
    const r = byKey.get(ck);
    const inBag = r ? (chatMatchesBag(r) && chatInTime(r) && !isChatHiddenByAnyBag(r)) : false;
    row.hidden = !inBag;
          const detail = titleBody.querySelector('tr.cmt-row[data-ck="' + CSS.escape(ck) + '"]');
      if (detail) detail.hidden = !inBag || !openChats.has(ck);
    
  });
  
  //matched = source.filter(function (r) { return !isChatHiddenByAnyBag(r) && matchRow(r, $("q").value); });
  //const present = renderedRowKeys(titleBody);
  //shown = matched.filter(function (r) { return present.has(String(r.convKey)); }).length;
  //renderSlice(false);   // fill in this bag's first rows
  

  
  
  
  // Keep lower pane in sync when a search is active
  const parsed = parseSearch($("q").value);
  if (parsed.tokens.length) {
    const allowed = new Set();
    titleBody.querySelectorAll("tr[data-id][data-ck]").forEach(function (row) {
      if (!row.hidden) allowed.add(String(row.dataset.ck || ""));
    });
    hitList = hitList.filter(function (h) { return allowed.has(String(h.convKey)); });
    searchHitNids.clear();
    hitList.forEach(function (h) {
      if (/^(?:onMsg|ask|ans|sei|seo)-/.test(String(h.nid || ""))) searchHitNids.add(String(h.nid));
    });
    paintHits(parsed.tokens);
  }
  updateExistingTimeNavSlider();
  if (filter === "favorites") showFavPane(); else hideFavPane();
  
     
  isScrollFetching2 = false;
  
});

function bindCheck(id, labelId, apply, key) {
  const box = $(id);
  const lab = $(labelId);
  function paint(on) {
    apply(!!on);
    box.checked = !!on;
    lab.textContent = on ? "on" : "off";
  }
  box.addEventListener("change", function () {
    paint(box.checked);
    const o = {};
    o[key] = box.checked;
    chrome.storage.local.set(o);
    loadLazy();
  });
  return paint;
}
const paintOnMsg = bindCheck("showOnMsg", "showOnMsgLabel", function (v) { showOnMsg = v; syncSourceFlags(); }, "showOnMsg");
const paintSei = bindCheck("showSei", "showSeiLabel", function (v) { showSei = v; syncSourceFlags(); }, "showSei");
const paintSeo = bindCheck("showSeo", "showSeoLabel", function (v) { showSeo = v; syncSourceFlags(); }, "showSeo");
const paintAsk = bindCheck("showAsk", "showAskLabel", function (v) { showAsk = v; syncSourceFlags(); }, "showAsk");
const paintAns = bindCheck("showAns", "showAnsLabel", function (v) { showAns = v; syncSourceFlags(); }, "showAns");

// Optional compact layout for each PTT node. This is presentation-only:
// the node structure, ordering, selection and delegated event handlers remain unchanged.
function functionSetPttSingleLine() {
  const box = $("pttSingleLine");
  if (!box) return;
  function paint(on) {
    box.checked = !!on;
    document.body.classList.toggle("ptt-single-line", !!on);
  }
  box.addEventListener("change", function () {
    paint(box.checked);
    chrome.storage.local.set({ pttSingleLine: box.checked });
  });
  chrome.storage.local.get({ pttSingleLine: false }).then(function (bag) {
    paint(bag.pttSingleLine);
  });
}
functionSetPttSingleLine();

// Global chat metadata visibility for every PTT node. This is a CSS-only
// presentation toggle: it does not rebuild nodes or refresh either pane.
function functionSetPttShowChatInfo() {
  const box = $("pttShowChatInfo");
  if (!box) return;
  function paint(on) {
    box.checked = !!on;
    document.body.classList.toggle("ptt-hide-chat-info", !on);
  }
  box.addEventListener("change", function () {
    paint(box.checked);
    chrome.storage.local.set({ pttShowChatInfo: box.checked });
  });
  chrome.storage.local.get({ pttShowChatInfo: true }).then(function (bag) {
    paint(bag.pttShowChatInfo !== false);
  });
}
functionSetPttShowChatInfo();

chrome.storage.local.get({ showOnMsg: false, showSei: false, showSeo: false, showAsk: false, showAns: false, liveAskSort: "ts-asc", explorerSearchHist: [], explorerFromHist: [], explorerToHist: [], explorerFromValue: "", explorerToValue: "" }).then(function (bag) {
  paintOnMsg(bag.showOnMsg);
  paintSei(bag.showSei);
  paintSeo(bag.showSeo);
  paintAsk(bag.showAsk);
  paintAns(bag.showAns);
  liveSort = bag.liveAskSort === "ts-desc" ? "ts-desc" : "ts-asc";
  $("liveSort").value = liveSort;
  searchHist = Array.isArray(bag.explorerSearchHist) ? bag.explorerSearchHist.slice(0, 40) : [];
  fromHist = Array.isArray(bag.explorerFromHist) ? bag.explorerFromHist.slice(0, 20) : [];
  toHist = Array.isArray(bag.explorerToHist) ? bag.explorerToHist.slice(0, 20) : [];
  if ($("fromBox")) $("fromBox").value = bag.explorerFromValue || "";
  if ($("toBox")) $("toBox").value = bag.explorerToValue || "";
  paintHist();
  paintTimeHist("from");
  paintTimeHist("to");
  seek($("q").value);
});
$("liveSort").addEventListener("change", function () {
  liveSort = $("liveSort").value;
  chrome.storage.local.set({ liveAskSort: liveSort });
  seek($("q").value);
});

function clearExistingKeepHits() {
  const body = $("titleView");
  if (!body) return;
  const nodes = Array.from(body.querySelectorAll(".ptt-node[data-nid]"));
  const drop = nodes.filter(function (node) {
    const nid = String(node.dataset.nid || "");
    const isHit = searchHitNids.has(nid) || !!node.querySelector(":scope > .ptt-row .ptt-hit-dot");
    const holdsHit = Array.from(node.querySelectorAll(".ptt-node[data-nid]")).some(function (child) {
      return searchHitNids.has(String(child.dataset.nid || "")) || !!child.querySelector(":scope > .ptt-row .ptt-hit-dot");
    });
    return !isHit && !holdsHit;
  });
  drop.forEach(function (node) { if (node.isConnected) node.remove(); });
  body.querySelectorAll("tr.cmt-row").forEach(function (detail) {
    if (!detail.querySelector(".ptt-node[data-nid]")) detail.remove();
  });
  if (!globalNidByIndex.size) buildGlobalChronologicalIndex();
 
  
  $("status").textContent = "Cleared non-hit items. Selected newest.";
}

$("reloadBtn").onclick = function () { clearExistingKeepHits(); };
$("clearAllBtn").onclick = function () {
const wrap = document.querySelector(".listwrap");
if (wrap) wrap.scrollTop = 0;
  $("q").value = "";
  searchHitNids.clear();
  navigationPinnedNids.clear();  //added this 
  renderedCks.clear();
  const body = $("titleView");
  if (body) {
  body.querySelectorAll("tr[data-id][data-ck]").forEach(row => row.remove());
    body.querySelectorAll(".ptt-node[data-nid]").forEach(function (node) { node.remove(); });
    body.querySelectorAll("tr.cmt-row").forEach(function (detail) { detail.remove(); });
  }
  seek("");
  if (!globalNidByIndex.size) buildGlobalChronologicalIndex();
 
  
  $("status").textContent = "Cleared search and existing items.";
};












$("delBtn").onclick = async function () {
  if (!selectedId) return;
  await chrome.runtime.sendMessage({ type: "delete-record", id: selectedId });
  selectedId = null;
  await loadLazy();
};

// name-fromYYYYMMDD-HHMMSS---toYYYYMMDD-HHMMSS.json, taken from the From/To
// boxes. A blank box falls back to the oldest/newest item in the export.
function rangedExportName(base, payload) {
  const range = calendarRange();
  let first = null, last = null;
  payload.asks.concat(payload.answers).forEach(function (item) {
    const ts = Number(item && item.ts) || 0;
    if (!ts) return;
    if (first == null || ts < first) first = ts;
    if (last == null || ts > last) last = ts;
  });
  function stamp(ms) {
    if (ms == null) return "unknown";
    const d = new Date(ms);
    const p = function (n) { return String(n).padStart(2, "0"); };
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + "-" +
      p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
  }
  return base + "-from" + stamp(range.minTs != null ? range.minTs : first) +
    "---to" + stamp(range.maxTs != null ? range.maxTs : last) + ".json";
}

$("exportBtn").onclick = async function () {
  // Read the database directly: the page may hold only the ticked types.
  const items = await readItems(calendarRange(), true, true);
  const payload = {
    records: await getAll(),
    asks: items.asks.map(function (c) {
      const copy = Object.assign({}, c);
      delete copy.answers;
      return copy;
    }),
    answers: items.answers
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = rangedExportName("ai-chat-ask-log", payload);
  a.click();
};
$("importBtn").onclick = function () { $("fileInput").click(); };
$("fileInput").onchange = async function (e) {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  const data = JSON.parse(await file.text());
  const recs = Array.isArray(data) ? data : (data.records || []);
  const asks = Array.isArray(data) ? [] : (data.asks || []);
  const answers = Array.isArray(data) ? [] : (data.answers || []);
  const db = await openDb();
  const names = [STORE, ASK_STORE];
  if (db.objectStoreNames.contains(ANSWER_STORE)) names.push(ANSWER_STORE);
  await new Promise(function (resolve, reject) {
    const tx = db.transaction(names, "readwrite");
    const rs = tx.objectStore(STORE);
    const as = tx.objectStore(ASK_STORE);
    recs.forEach(function (row) {
      const rest = Object.assign({}, row);
      if (!rest.convKey && rest.platform && rest.conversationId) rest.convKey = rest.platform + "|" + rest.conversationId;
      if (!rest.convKey) return;
      const existingReq = rs.index("byConv").get(rest.convKey);
      existingReq.onsuccess = function () {
        const existing = existingReq.result;
        if (existing) {
          // An import may update other metadata, but it must not bypass a title lock.
          rest.id = existing.id;
          if (existing.titleLocked) {
            rest.title = existing.title;
            rest.titleLocked = true;
          } else if (rest.titleLocked == null) {
            rest.titleLocked = !!existing.titleLocked;
          }
        } else {
          delete rest.id;
          if (rest.titleLocked == null) rest.titleLocked = false;
        }
        rs.put(rest);
      };
    });
    asks.forEach(function (a) {
      if (!a.recordKey) return;
      a.source = "import";
      as.put(a);
    });
    if (names.indexOf(ANSWER_STORE) >= 0) {
      const ns = tx.objectStore(ANSWER_STORE);
      answers.forEach(function (a) {
        if (!a.recordKey) return;
        a.source = "import";
        ns.put(a);
      });
    }
    tx.oncomplete = resolve;
    tx.onerror = function () { reject(tx.error); };
  });
  e.target.value = "";
  await loadLazy();
};

const COL_WIDTHS_KEY = "explorerColWidths";
let colWidths = {};

function applyColWidth(id, width) {
  const th = $(id);
  if (!th) return;
  th.style.width = width + "px";
  // Let the pane scroll sideways instead of squeezing the URL column to nothing.
  if (id === "thTitle") {
    let total = 0;
    Array.from(th.parentNode.children).forEach(function (cell) {
      total += parseFloat(cell.style.width) || 200;
    });
    th.closest("table").style.minWidth = total + "px";
  }
}

// Delegated: updateHeaderIndicators() rebuilds the Title header (and its grip),
// so a listener attached to the grip itself would be lost.
function bindColResize() {
  let swallowClick = false;
  document.addEventListener("mousedown", function (ev) {
    const g = ev.target.closest && ev.target.closest(".grip");
    if (!g || ev.button !== 0) return;
    const id = g.dataset.col;
    const th = $(id);
    if (!th) return;
    ev.preventDefault();
    swallowClick = true;
    const startX = ev.clientX;
    const startW = th.getBoundingClientRect().width;
    let width = 0;
    function move(e) {
      width = Math.round(Math.max(80, startW + (e.clientX - startX)));
      applyColWidth(id, width);
    }
    function up() {
      document.removeEventListener("mousemove", move);
      document.removeEventListener("mouseup", up);
      // The click that follows a drag must not trigger the header's sort/jump.
      setTimeout(function () { swallowClick = false; }, 0);
      if (!width) return;
      colWidths[id] = width;
      chrome.storage.local.set({ [COL_WIDTHS_KEY]: colWidths });
    }
    document.addEventListener("mousemove", move);
    document.addEventListener("mouseup", up);
  });
  document.addEventListener("click", function (e) {
    if (swallowClick) { e.stopPropagation(); e.preventDefault(); }
  }, true);

  chrome.storage.local.get(COL_WIDTHS_KEY, function (bag) {
    colWidths = (bag && bag[COL_WIDTHS_KEY]) || {};
    Object.keys(colWidths).forEach(function (id) { applyColWidth(id, colWidths[id]); });
  });
}
bindColResize();

(function bindInvalidateLowerPane() {
  const checkbox = $("invalidateLowerPane");
  if (!checkbox) return;
  const split = $("hSplit");
  const pane = $("hitsPane");
  const storageKey = "aiChatExplorerInvalidateLowerPane";
  function apply() {
    const disabled = checkbox.checked;
    if (split) split.style.display = disabled ? "none" : "";
    if (pane) pane.style.display = disabled ? "none" : "";
    if (disabled) $("hitBody").innerHTML = "";
    else paintHits(parseSearch($("q").value).tokens);
  }
  try {
    chrome.storage.local.get(storageKey, function (bag) {
      checkbox.checked = bag[storageKey] === true;
      apply();
    });
  } catch (_) { apply(); }
  checkbox.addEventListener("change", function () {
    apply();
    try { chrome.storage.local.set({ [storageKey]: checkbox.checked }); } catch (_) {}
  });
})();

(function bindHSplit() {
  const split = $("hSplit");
  const pane = $("hitsPane");
  split.addEventListener("mousedown", function (ev) {
    ev.preventDefault();
    const startY = ev.clientY;
    const startH = pane.getBoundingClientRect().height;
    function move(e) {
      pane.style.height = Math.max(60, startH - (e.clientY - startY)) + "px";
    }
    function up() {
      document.removeEventListener("mousemove", move);
      document.removeEventListener("mouseup", up);
    }
    document.addEventListener("mousemove", move);
    document.addEventListener("mouseup", up);
  });
})();

function pushTimeHist(which, value) {
  const s = String(value || "").trim();
  if (!s) return;
  const storeKey = which === "from" ? "explorerFromHist" : "explorerToHist";
  let arr = which === "from" ? fromHist : toHist;
  arr = arr.filter((x) => x !== s);
  arr.unshift(s);
  arr = arr.slice(0, 20);
  if (which === "from") fromHist = arr;
  else toHist = arr;
  const o = {};
  o[storeKey] = arr;
  try { chrome.storage.local.set(o); } catch (_) {}
  paintTimeHist(which);
}
function paintTimeHist(which) {
  const box = $(which === "from" ? "fromHist" : "toHist");
  const arr = which === "from" ? fromHist : toHist;
  if (!box) return;
  box.innerHTML = arr.map((s) => "<div>" + esc(s) + "</div>").join("");
}
function saveTimeValue(which, value) {
  const key = which === "from" ? "explorerFromValue" : "explorerToValue";
  const o = {};
  o[key] = String(value || "");
  try { chrome.storage.local.set(o); } catch (_) {}
}
function bindTimeBox(which) {
  const box = $(which === "from" ? "fromBox" : "toBox");
  const hist = $(which === "from" ? "fromHist" : "toHist");
  const cal = $(which === "from" ? "fromCal" : "toCal");
  const picker = $(which === "from" ? "fromPicker" : "toPicker");
  box.addEventListener("focus", function () { hist.style.display = (which === "from" ? fromHist : toHist).length ? "block" : "none"; });
  box.addEventListener("blur", function () {
    setTimeout(function () { hist.style.display = "none"; pushTimeHist(which, box.value); saveTimeValue(which, box.value); }, 180);
  });
  box.addEventListener("input", function () {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(function () { saveTimeValue(which, box.value); seek($("q").value); }, 120);
  });
  hist.addEventListener("mousedown", function (e) {
    const d = e.target.closest("div");
    if (!d) return;
    box.value = d.textContent;
    saveTimeValue(which, box.value);
    seek($("q").value);
  });
  function openCal() {
    if (box.value && /^\d{4}-\d{2}-\d{2}/.test(box.value)) picker.value = box.value.slice(0, 10);
    if (picker.showPicker) picker.showPicker();
    else picker.click();
  }
  cal.addEventListener("click", openCal);
  box.addEventListener("click", openCal);
  picker.addEventListener("change", applyPicker);
  picker.addEventListener("input", applyPicker);
  function applyPicker() {
    box.value = picker.value || "";
    saveTimeValue(which, box.value);
    if (box.value) pushTimeHist(which, box.value);
    seek($("q").value);
  }
  const clr = $(which === "from" ? "fromClr" : "toClr");
  clr.addEventListener("click", function () {
    box.value = "";
    picker.value = "";
    saveTimeValue(which, "");
    seek($("q").value);
  });
}
bindTimeBox("from");
bindTimeBox("to");

// Declared before initialization because the initial search pass can run
// before the asynchronous sidebar settings read completes.
let sideRoutes = [];
let hiddenBagIds = new Set();
let scrollOffBagIds = new Set();   // bags that switch off the .listwrap scroll listener while selected
let hiddenSideItems = new Set();   // sidebar rows hidden from tab 1 (set in tab 4)
let sideTarget = null;

void initializeUiStateAndLoad();
function paintBagHideToggles() {
  if (!document.getElementById("bagHideToggleStyle")) {
    const style = document.createElement("style");
    style.id = "bagHideToggleStyle";
    style.textContent = ".side-tab-panel [data-filter]{display:flex;align-items:center;gap:5px}.side-tab-panel .bag-hide-toggle,.side-tab-panel .bag-scroll-toggle{width:13px;height:13px;flex:0 0 13px;margin:0;cursor:pointer}.side-tab-panel .bag-name{min-width:0;flex:1}";
    document.head.appendChild(style);
  }
  document.querySelectorAll(".side [data-filter]").forEach(function (el) {
    const bagId = String(el.dataset.filter || "");
    if (bagId === "actions") return;
    let toggle = el.querySelector(".bag-hide-toggle");
    if (!toggle) {
      const name = document.createElement("span");
      name.className = "bag-name";
      name.textContent = el.textContent.trim();
      toggle = document.createElement("input");
      toggle.type = "checkbox";
      toggle.className = "bag-hide-toggle";
      toggle.title = "Hide chats matched by this bag from search results and global m/n navigation";
      toggle.setAttribute("aria-label", "Hide chats matched by " + name.textContent);
      el.textContent = "";
      el.appendChild(toggle);
      el.appendChild(name);
    }
    toggle.checked = hiddenBagIds.has(bagId);

    let scrollToggle = el.querySelector(".bag-scroll-toggle");
    if (!scrollToggle) {
      scrollToggle = document.createElement("input");
      scrollToggle.type = "checkbox";
      scrollToggle.className = "bag-scroll-toggle";
      scrollToggle.title = "Turn off scroll auto-loading while this bag is selected";
      scrollToggle.setAttribute("aria-label", scrollToggle.title);
      toggle.after(scrollToggle);
    }
    scrollToggle.checked = scrollOffBagIds.has(bagId);
  });
}
// Tab 4: one checkbox per sidebar item (built-in and custom). Ticked = the row is shown in tab 1.
// This hides only the row; it does not change which chats the item matches (see hiddenBagIds).
function sideItemName(el) {
  const n = el.querySelector(".bag-name");
  return (n ? n.textContent : el.textContent).trim();
}
function applySideItemVisibility() {
  const items = Array.from(document.querySelectorAll(".side-current-items [data-filter]"));
  const ids = new Set(items.map(function (el) { return String(el.dataset.filter || ""); }));
  const before = hiddenSideItems.size;
  hiddenSideItems = new Set(Array.from(hiddenSideItems).filter(function (id) { return ids.has(id) && id !== "all"; }));
  if (hiddenSideItems.size !== before) chrome.storage.local.set({ hiddenSideItems: Array.from(hiddenSideItems) });
  items.forEach(function (el) {
    el.style.display = hiddenSideItems.has(String(el.dataset.filter || "")) ? "none" : "";
  });
  paintSideItemTab(items);
}
function paintSideItemTab(items) {
  const panel = $("tab4Items");
  if (!panel) return;
  panel.textContent = "";
  (items || Array.from(document.querySelectorAll(".side-current-items [data-filter]"))).forEach(function (el) {
    const id = String(el.dataset.filter || "");
    const row = document.createElement("label");
    row.title = id === "all" ? "All chats is always shown" : "Show this item in the Current tab";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = !hiddenSideItems.has(id);
    cb.disabled = id === "all";
    cb.addEventListener("change", function () {
      if (cb.checked) hiddenSideItems.delete(id); else hiddenSideItems.add(id);
      chrome.storage.local.set({ hiddenSideItems: Array.from(hiddenSideItems) });
      el.style.display = cb.checked ? "" : "none";
    });
    row.appendChild(cb);
    row.appendChild(document.createTextNode(" " + sideItemName(el)));
    panel.appendChild(row);
  });
}
function paintSideRoutes() {
  document.querySelectorAll(".side .extra-route").forEach((el) => el.remove());
  const side = document.querySelector(".side-current-items");
  if (!side) return;
  sideRoutes.forEach(function (item) {
    const div = document.createElement("div");
    div.className = "extra-route";
    div.dataset.filter = item.id;
    div.dataset.extra = "1";
    div.textContent = item.name;
    if (filter === item.id) div.classList.add("on");
    side.appendChild(div);
  });
  paintBagHideToggles();
  refreshBagNames();
  applySideItemVisibility();
}
chrome.storage.local.get(["sideRoutes", "hiddenBagIds", "hiddenSideItems", "scrollOffBagIds"], function (bag) {
  sideRoutes = Array.isArray(bag.sideRoutes) ? bag.sideRoutes : [];
  hiddenBagIds = new Set(Array.isArray(bag.hiddenBagIds) ? bag.hiddenBagIds.map(String) : []);
  scrollOffBagIds = new Set(Array.isArray(bag.scrollOffBagIds) ? bag.scrollOffBagIds.map(String) : []);
  hiddenSideItems = new Set(Array.isArray(bag.hiddenSideItems) ? bag.hiddenSideItems.map(String) : []);
  currentBagNavIndexCache.clear();
  paintSideRoutes();
  // The first data load may have searched before these preferences arrived.
  if (Array.isArray(rows) && rows.length) seek($("q").value);
});

// Export/import only user-created sidebar items (sideRoutes). Built-in filters
// such as All chats, ChatGPT, Gemini, Grok, favorites, and recycle are defined
// in explorer.html and are intentionally not part of this backup.
$("exportSideBtn").addEventListener("click", function () {
  const payload = {
    format: "ai-chat-logger-side-pane",
    version: 1,
    sideRoutes: sideRoutes.map(function (item) {
      return { id: item.id, name: item.name, text: item.text || "" };
    })
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "ai-chat-logger-side-pane.json";
  a.click();
  setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
});

$("importSideBtn").addEventListener("click", function () {
  $("sideFileInput").click();
});

$("sideFileInput").addEventListener("change", async function (e) {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const imported = Array.isArray(data) ? data : data && data.sideRoutes;
    if (!Array.isArray(imported)) {
      throw new Error("This JSON does not contain a sideRoutes array.");
    }

    const seenIds = new Set();
    const clean = [];
    imported.forEach(function (item, index) {
      if (!item || typeof item !== "object" || typeof item.name !== "string" || !item.name.trim()) return;
      let id = typeof item.id === "string" && item.id.trim() ? item.id.trim() : "";
      if (!id || seenIds.has(id)) id = "route-import-" + Date.now() + "-" + index;
      seenIds.add(id);
      clean.push({ id: id, name: item.name.trim(), text: typeof item.text === "string" ? item.text : "" });
    });

    if (clean.length !== imported.length) {
      const ok = confirm("The file contains " + imported.length + " entries, but only " + clean.length + " valid sidebar items. Import the valid items anyway?");
      if (!ok) return;
    } else if (!confirm("Replace the current " + sideRoutes.length + " custom sidebar item(s) with " + clean.length + " item(s) from this file? Built-in filters and conversation data will not be changed.")) {
      return;
    }

    await new Promise(function (resolve, reject) {
      chrome.storage.local.set({ sideRoutes: clean }, function () {
        if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
        else resolve();
      });
    });
    sideRoutes = clean;
    const builtInBagIds = new Set(["all", "chatgpt", "gemini", "grok", "favorites", "recycle"]);
    const validCustomBagIds = new Set(clean.map(function (item) { return item.id; }));
    hiddenBagIds = new Set(Array.from(hiddenBagIds).filter(function (id) { return builtInBagIds.has(id) || validCustomBagIds.has(id); }));
    chrome.storage.local.set({ hiddenBagIds: Array.from(hiddenBagIds) });
    scrollOffBagIds = new Set(Array.from(scrollOffBagIds).filter(function (id) { return builtInBagIds.has(id) || validCustomBagIds.has(id); }));
    chrome.storage.local.set({ scrollOffBagIds: Array.from(scrollOffBagIds) });
    if (filter !== "all" && !["chatgpt", "gemini", "grok", "favorites", "recycle"].includes(filter) && !sideRoutes.some(function (item) { return item.id === filter; })) {
      filter = "all";
      document.querySelectorAll(".side [data-filter]").forEach(function (el) {
        el.classList.toggle("on", el.dataset.filter === "all");
      });
    }
    paintSideRoutes();
    seek($("q").value);
    alert("Imported " + clean.length + " custom sidebar item(s).");
  } catch (err) {
    alert("Side Pane import failed: " + (err && err.message ? err.message : String(err)));
  } finally {
    e.target.value = "";
  }
});

function withFavContext(fn) {
  const saved = { filter: filter, showAsk: showAsk, showAns: showAns, showSei: showSei, showSeo: showSeo, showOnMsg: showOnMsg };
  filter = "favorites";
  showAsk = showAns = showSei = showSeo = showOnMsg = true;
  try { return fn(); } finally {
    filter = saved.filter;
    showAsk = saved.showAsk; showAns = saved.showAns;
    showSei = saved.showSei; showSeo = saved.showSeo; showOnMsg = saved.showOnMsg;
  }
}
function favOnlyNodes(session) {
  const list = viewAsks(session.convKey);
  const parts = [];
  withFavContext(function () {
    list.forEach(function (c) {
      const likedAns = (c.answers || []).filter(nodeLiked);
      if (!nodeLiked(c) && !likedAns.length) return;
      const savedAns = c.answers;
      c.answers = likedAns;
      try {
        parts.push(pttAskNode(c, [], true, isOnMsg(c) ? "onMsg" : "ask", session.convKey, true));
      } finally {
        c.answers = savedAns;
      }
    });
  });
  return parts.length ? '<div class="ptt-tree">' + parts.join("") + "</div>" : '<div class="cmt">No liked items in this chat.</div>';
}
function favBarHtml(session, withDetail) {
  const detail = withDetail
    ? '<tr class="cmt-row fav-detail" data-ck="' + esc(session.convKey) + '"><td colspan="6">' + favOnlyNodes(session) + "</td></tr>"
    : "";
  return '<tr data-id="' + session.id + '" data-ck="' + esc(session.convKey) + '" class="fav-bar">' +
    "<td>" + esc(fmtTs(rowTs(session))) + "</td><td>" + siteCellHtml(session) + "</td>" +
    '<td><button type="button" class="unfoldfav" data-ck="' + esc(session.convKey) + '">unfoldfav</button>' +
    esc(session.title || "(untitled)") + "</td>" +
    '<td>' + esc(session.conversationId || session.url || "") + "</td>" +
    "<td></td><td>" + session.id + "</td></tr>" + detail;
}
function chatsWithFavs() {
  const source = rows.concat(recycleChats || []);
  const seen = new Set();
  return source.filter(function (r) {
    const k = String(r.convKey);
    if (seen.has(k)) return false;
    if (!chatHasLiked(r)) return false;
    seen.add(k);
    return true;
  });
}
function showFavPane() {
  const pane = $("thfavPane");
  if (pane) pane.classList.add("on");
}
function hideFavPane() {
  const pane = $("thfavPane");
  if (pane) pane.classList.remove("on");
}
function unfoldAllFav() {
  const tb = $("thfavView");
  if (!tb) return;
  showFavPane();
  const chats = chatsWithFavs();
  tb.innerHTML = chats.map(function (r) { return favBarHtml(r, true); }).join("");
  $("status").textContent = "Favorites pane: " + chats.length + " chat(s) with liked items.";
}
function unfoldFavChat(ck) {
  const tb = $("thfavView");
  if (!tb) return;
  showFavPane();
  const session = rows.concat(recycleChats || []).find(function (r) { return String(r.convKey) === String(ck); });
  if (!session) return;
  const existing = tb.querySelector('tr.fav-bar[data-ck="' + CSS.escape(ck) + '"]');
  const html = favBarHtml(session, true);
  if (existing) {
    const detail = existing.nextElementSibling;
    if (detail && detail.classList.contains("fav-detail")) detail.remove();
    existing.outerHTML = html;
  } else {
    tb.insertAdjacentHTML("beforeend", html);
  }
}

document.querySelector(".side").addEventListener("contextmenu", function (e) {
  e.preventDefault();
  sideTarget = e.target.closest("[data-filter]");
  if (sideTarget && sideTarget.dataset.filter === "favorites") {
    const fm = $("favMenu");
    if (fm) {
      fm.hidden = false;
      fm.style.left = e.clientX + "px";
      fm.style.top = e.clientY + "px";
    }
    $("sideMenu").hidden = true;
    return;
  }
  $("favMenu").hidden = true;
  $("sideAdd").hidden = false;
  $("sideConfig").hidden = !(sideTarget && sideTarget.dataset.extra === "1");
  $("sideDelete").hidden = !(sideTarget && sideTarget.dataset.extra === "1");
  const menu = $("sideMenu");
  menu.hidden = false;
  menu.style.left = e.clientX + "px";
  menu.style.top = e.clientY + "px";
});
$("favUnfoldAll").addEventListener("click", function () {
  $("favMenu").hidden = true;
  alert ('using the \' force search button \' instead ....');
  //unfoldAllFav();
});
document.addEventListener("click", function (e) {
  if (!e.target.closest("#favMenu")) $("favMenu").hidden = true;
});
document.addEventListener("click", function (e) {
  const btn = e.target.closest(".unfoldfav");
  if (!btn) return;
  unfoldFavChat(btn.dataset.ck);
});
// YouTube-style copy behavior: when a user selects text in a folded message,
// Ctrl+C copies the canonical full message text rather than only the visible preview.
if (0) document.addEventListener("copy", function (e) {
  const selection = window.getSelection && window.getSelection();
  if (!selection || selection.isCollapsed || !e.clipboardData) return;

  function containingMessage(node) {
    const el = node && (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement);
    return el && el.closest ? el.closest(".msg-content") : null;
  }

  const startMessage = containingMessage(selection.anchorNode);
  const endMessage = containingMessage(selection.focusNode);
  if (!startMessage || startMessage !== endMessage || startMessage.dataset.expanded === "1") return;

  // Only override copying when the selection is inside one collapsed message.
  const fullText = startMessage.dataset.text;
  if (typeof fullText !== "string") return;
  e.clipboardData.setData("text/plain", fullText);
  e.preventDefault();
});

document.addEventListener("click", function () { $("sideMenu").hidden = true; });
$("sideAdd").addEventListener("click", function () {
  const name = prompt("Item name");
  if (!name) return;
  sideRoutes.push({ id: "route-" + Date.now(), name: name.trim(), text: "" });
  chrome.storage.local.set({ sideRoutes: sideRoutes });
  paintSideRoutes();
});
if (0) $("sideConfig").addEventListener("click", function () {
  if (!sideTarget) return;
  const item = sideRoutes.find((x) => x.id === sideTarget.dataset.filter);
  if (!item) return;
  $("routeTitle").textContent = item.name;
  $("routeText").value = item.text || "";
  $("routeBox").hidden = false;
  $("routeBox").dataset.id = item.id;
});

$("sideConfig").addEventListener("click", function () {
  if (!sideTarget) return;
  const item = sideRoutes.find((x) => x.id === sideTarget.dataset.filter);
  if (!item) return;
  
  $("routeTitle").textContent = item.name;
  $("routeText").value = item.text || "";
  
  // --- ADD THIS BLOCK TO DISPLAY PLATFORM / ROUTE ID ---
  let platformDisplay = document.getElementById("routePlatformInfo");
  if (!platformDisplay) {
    platformDisplay = document.createElement("div");
    platformDisplay.id = "routePlatformInfo";
    platformDisplay.style.cssText = "margin-bottom: 6px; font-size: 11px; color: #555;";
    const textarea = $("routeText");
    textarea.parentNode.insertBefore(platformDisplay, textarea);
  }
  // Make the platform text copyable using a read-only input or selectable text box
  platformDisplay.innerHTML = 'Platform ID: <input type="text" readonly value="' + esc(item.id) + '" style="width: 230px; font-family: Consolas, monospace; font-size: 11px; background: #f0f0f0; border: 1px solid #ccc; padding: 2px 4px;" title="Click to select and copy">';
  // ----------------------------------------------------

  $("routeBox").hidden = false;
  $("routeBox").dataset.id = item.id;
});











$("routeSave").addEventListener("click", function () {
  const item = sideRoutes.find((x) => x.id === $("routeBox").dataset.id);
  if (!item) return;
  item.text = $("routeText").value;
  chrome.storage.local.set({ sideRoutes: sideRoutes });
  currentBagNavIndexCache.clear();
  refreshBagNames();
  if (filter === item.id && typeof applyBagFilter === "function") applyBagFilter();
  $("routeBox").hidden = true;
});
$("routeClose").addEventListener("click", function () { $("routeBox").hidden = true; });
$("sideRename").addEventListener("click", function (e) {
if (!sideTarget) return;
  const item = sideRoutes.find((x) => x.id === sideTarget.dataset.filter);
  if (!item) return;

  // This will pop out the native prompt message box
  const newName = prompt("Enter new name:", item.name);
  if (!newName || !newName.trim()) return;

  // Update the item name
  item.name = newName.trim();

  // Save to storage and refresh the sidebar UI
  chrome.storage.local.set({ sideRoutes: sideRoutes }, function () {
    paintSideRoutes();
    
    // Hide the side menu after renaming
    $("sideMenu").hidden = true;
  });
});





// ---- Manually add chat from bag context menu ----
function parseChatUrl(raw) {
  const s = String(raw || "").trim();
  if (!s) return null;
  try {
    const u = new URL(s);
    const host = u.hostname.toLowerCase();
    const parts = u.pathname.split("/").filter(Boolean);
    let platform = "";
    let conversationId = "";
    if (host.includes("chatgpt") || host.includes("openai.com")) {
      platform = "chatgpt";
      const i = parts.indexOf("c");
      conversationId = i >= 0 && parts[i + 1] ? parts[i + 1] : (parts[parts.length - 1] || "");
    } else if (host.includes("grok") || host.includes("x.com")) {
      platform = "grok";
      const i = parts.indexOf("c");
      conversationId = i >= 0 && parts[i + 1] ? parts[i + 1] : (parts[parts.length - 1] || "");
    } else if (host.includes("gemini") || host.includes("google.com")) {
      platform = "gemini";
      const i = parts.indexOf("app");
      conversationId = i >= 0 && parts[i + 1] ? parts[i + 1] : (parts[parts.length - 1] || "");
    } else {
      platform = (filter && filter !== "all" && filter !== "favorites" && filter !== "recycle") ? filter : "";
      conversationId = parts[parts.length - 1] || s;
    }
    if (!platform || !conversationId) return null;
    return { platform, conversationId, url: s };
  } catch (_) {
    return null;
  }
}

if ($("sideManualChat")) {
  $("sideManualChat").addEventListener("click", async function () {
    $("sideMenu").hidden = true;
    const raw = prompt("Paste chat URL (e.g. https://chatgpt.com/c/....):");
    if (!raw || !raw.trim()) return;
    
    
    const bagId = (sideTarget && sideTarget.dataset.filter) || "";
    
    let parsed = parseChatUrl(raw);
let platform, conversationId, title, url;

if (parsed && parsed.platform && parsed.conversationId) {
  platform = parsed.platform;
  conversationId = parsed.conversationId;
  title = /* optional second prompt or parsed title */ raw;
  url = parsed.url;
} else {
  // fallback: bag’s platform + whole input as title
  if (!bagId || ["all", "favorites", "recycle"].includes(bagId)) {
    alert("Right-click a platform bag (chatgpt / grok / gemini / a custom route) first.");
    return;
  }
  platform = bagId;
  conversationId = "manual-" + Date.now();   // satisfies the non-empty / not-"pending" check
  title = raw.trim();
  url = "";
}
    try {
      const res = await chrome.runtime.sendMessage({
  type: "log-ask",
  platform,
  conversationId,
  url,
  title,
  text: "",
  ts: Date.now()
      });
      if (!res || res.error) throw new Error((res && res.error) || "failed");
      $("status").textContent = "Added chat " + platform + " / " + conversationId;
      await loadLazy();
    } catch (err) {
      alert("Failed to add chat: " + err.message);
    }
  });
}

// ---- [MO] manually add onMsg on a chat info bar ----
document.addEventListener("click", async function (e) {
  const btn = e.target.closest(".chat-manual-onmsg");
  if (!btn) return;
  e.preventDefault();
  e.stopPropagation();
  const ck = btn.dataset.ck;
  if (!ck) return;
  const text = prompt("onMsg text to add:");
  if (!text || !text.trim()) return;
  const sess = rows.find(function (r) { return String(r.convKey) === String(ck); });
  if (!sess) {
    alert("Chat not found in current list.");
    return;
  }
  try {
    const res = await chrome.runtime.sendMessage({
      type: "log-ask",
      platform: sess.platform,
      conversationId: sess.conversationId,
      url: sess.url || "",
      title: sess.title || "",
      text: text.trim(),
      ts: Date.now(),
      nonce: Date.now(),
      source: "onMsg"
    });
    if (!res || res.error) throw new Error((res && res.error) || "failed");
    $("status").textContent = "Added onMsg to " + (sess.title || ck);
    await loadLazy();
  } catch (err) {
    alert("Failed to add onMsg: " + err.message);
  }
});

$("sideDelete").addEventListener("click", function () {
  if (!sideTarget) return;
  const deletedBagId = sideTarget.dataset.filter;
  sideRoutes = sideRoutes.filter((x) => x.id !== deletedBagId);
  hiddenBagIds.delete(String(deletedBagId));
  scrollOffBagIds.delete(String(deletedBagId));
  chrome.storage.local.set({ scrollOffBagIds: Array.from(scrollOffBagIds) });
  chrome.storage.local.set({ sideRoutes: sideRoutes, hiddenBagIds: Array.from(hiddenBagIds) });
  paintSideRoutes();
});

document.querySelector(".listwrap").addEventListener("scroll", function (e) {
    if (scrollOffBagIds.has(String(filter))) return;   // selected bag has scroll loading off
    if (!isLastActionPhysical) return;
    if (isScrollFetching) return;
    if (isScrollFetching2) return;
    if (isScrollFetching3) return;
    if (isScrollFetching4) return;
    console.log ("explorer3.js ;  .listwrap scroll listener is entered, phy/1/2/3/4 is ",isLastActionPhysical, isScrollFetching,isScrollFetching2,isScrollFetching3,isScrollFetching4 );
  const el = e.target;
  
  if (middleMode === "item") {

    const scrollPercentage = (el.scrollTop + el.clientHeight) / el.scrollHeight;
    
    // Trigger when user scrolls past 95%
    if (scrollPercentage >= 0.99) {
      if (dtEnd < datetimeItems.length) {
        isScrollFetching = true;
        enforceSlidingWindow("down");
        
        // --- BREAK THE LOOP: Nudge scroll position up to ~85% ---
        // This drops the percentage below 95%, so it won't auto-trigger again 
        // until the user actively scrolls down further.
        setTimeout(() => {
          el.scrollTop -=200;
          if (scrollFetchGuardDepth === 0) isScrollFetching = false;
        }, 0);
      }
    } 
    // Trigger when user scrolls near the top
    else if (el.scrollTop <= 80) {
      if (dtStart > 0) {
        isScrollFetching = true;
        enforceSlidingWindow("up");
        
        setTimeout(() => {
          el.scrollTop += 150; // Nudge down slightly so it doesn't spam top triggers
          if (scrollFetchGuardDepth === 0) isScrollFetching = false;
        }, 50);
      }
    }
  } else if (el.scrollTop + el.clientHeight >= el.scrollHeight - 40 && shown < matched.length) {
  
  // renderSlice(false);   ---this is needed by the title pane,   if without this , title pane 's down scroll appending becomes stutter . ---by jcx
   renderSlice(false);
  }
});
 
const MAX_WINDOW = 300; // Can safely handle small or large windows now

 let isSliding = false;

function enforceSlidingWindow(direction) {
  if (isSliding) return;
  isSliding = true;

  try {
    if (middleMode !== "item" || !datetimeItems.length) return;

    const tb = $("dateTimeView");
    const wrap = document.querySelector(".listwrap");
    const tokens = parseSearch($("q").value).tokens;

    dtStart = 0;
    dtEnd = datetimeItems.length;
    // Fixed list: do not append, prepend, or trim a datetime window.
    return;

    if (direction === "down") {
      if (dtEnd < datetimeItems.length) {
        dtEnd = Math.min(datetimeItems.length, dtEnd + DT_BATCH);

        // Enforce maximum window size by shifting dtStart forward if needed.
        if (dtEnd - dtStart > MAX_WINDOW) {
          dtStart = dtEnd - MAX_WINDOW;
        }

        tb.innerHTML = datetimeRangeHtml(dtStart, dtEnd, tokens);
      }
    } else if (direction === "up") {
      if (dtStart > 0) {
        const beforeHeight = wrap ? wrap.scrollHeight : 0;

        dtStart = Math.max(0, dtStart - DT_BATCH);

        // Enforce maximum window size by shifting dtEnd backward if needed.
        if (dtEnd - dtStart > MAX_WINDOW) {
          dtEnd = dtStart + MAX_WINDOW;
        }

        tb.innerHTML = datetimeRangeHtml(dtStart, dtEnd, tokens);

        if (wrap) {
          wrap.scrollTop += wrap.scrollHeight - beforeHeight;
        }
      } else {
         //refreshDateTimeHead();
        return;
      }
    }

    $("status").textContent =  
      `  Showing items ${dtStart} to ${dtEnd} of ${datetimeItems.length} (Sliding window active)`;

  } finally {
    isSliding = false;
    console.log("--> enforceSlidingWindow finished: isSliding =", isSliding);
  }
}

// Ctrl-hover popup: parent session, site, and exact hovered item information.
(function initCtrlHoverChatInfo() {
  const popup = document.createElement("div");
  popup.id = "ctrlHoverChatInfo";
  Object.assign(popup.style, {
    position: "fixed", zIndex: "99999", display: "none",
    maxWidth: "min(560px, calc(100vw - 24px))",
    maxHeight: "min(70vh, calc(100vh - 24px))", overflow: "auto",
    padding: "9px 12px", border: "1px solid #777", borderRadius: "5px",
    background: "#fffbe6", color: "#222", boxShadow: "0 2px 8px rgba(0,0,0,.28)",
    font: '13px/1.4 "Segoe UI", Tahoma, sans-serif',
    whiteSpace: "normal", overflowWrap: "anywhere", pointerEvents: "none"
  });
  const lines = {};
  function addLine(key, strong) {
    const line = document.createElement("div");
    if (strong) line.style.fontWeight = "700";
    lines[key] = line;
    popup.appendChild(line);
  }
  addLine("session", true); addLine("chatId", false); addLine("site", false); addLine("siteUrl", false);
  const separator = document.createElement("div");
  separator.textContent = "────────────────────────";
  separator.style.color = "#aaa";
  popup.appendChild(separator);
  addLine("itemTitle", true); addLine("itemText", false); addLine("kind", false);
  addLine("nid", false); addLine("convKey", false); addLine("recordKey", false);
  document.body.appendChild(popup);

  let lastX = 0, lastY = 0, lastItemKey = null;
  function findSession(convKey) {
    if (!convKey) return null;
    for (const source of [matched, rows, recycleChats]) {
      const session = source.find((item) => item && item.convKey === convKey);
      if (session) return session;
    }
    return null;
  }
  function setLine(key, label, value) {
    lines[key].textContent = label + ": " + (value == null || value === "" ? "(not available)" : String(value));
  }
  function findItemRecord(convKey, nid) {
    if (!convKey || !nid) return null;
    for (const ask of viewAsks(convKey)) {
      const askKind = isOnMsg(ask) ? "onMsg" : "ask";
      if (askNidPrefix(ask) + "-" + (ask.recordKey || ask.localIndex) === nid) {
        return { kind: askKind, recordKey: ask.recordKey, text: ask.text, localIndex: ask.localIndex };
      }
      for (const answer of (ask.answers || [])) {
        if (answerNidPrefix(answer) + "-" + (answer.recordKey || answer.localIndex) === nid) {
          return { kind: "answer", recordKey: answer.recordKey, text: answer.text, localIndex: answer.localIndex };
        }
      }
    }
    return null;
  }
  function hide() { popup.style.display = "none"; lastItemKey = null; }
  function position(x, y) {
    const gap = 14;
    popup.style.left = "0px"; popup.style.top = "0px";
    const rect = popup.getBoundingClientRect();
    let left = x + gap, top = y + gap;
    if (left + rect.width > window.innerWidth - 8) left = x - rect.width - gap;
    if (top + rect.height > window.innerHeight - 8) top = y - rect.height - gap;
    popup.style.left = Math.max(8, Math.min(left, window.innerWidth - rect.width - 8)) + "px";
    popup.style.top = Math.max(8, Math.min(top, window.innerHeight - rect.height - 8)) + "px";
  }
  function updateFromPoint(x, y, ctrlHeld) {
    lastX = x; lastY = y;
    if (!ctrlHeld) { hide(); return; }
    const target = document.elementFromPoint(x, y);
    const wrap = target && target.closest(".listwrap");
    const item = wrap && target.closest(".ptt-node[data-ck], tr.item-row[data-ck]");
    if (!item) { hide(); return; }
    const nid = item.dataset.nid || "";
    const convKey = item.dataset.ck || (nid && nidToConvKey.get(nid));
    const session = findSession(convKey);
    if (!session) { hide(); return; }
    const itemKey = convKey + "\n" + nid;
    if (lastItemKey !== itemKey) {
      const record = findItemRecord(convKey, nid);
      let domText = "";
      if (item.matches("tr.item-row")) {
        const cell = item.cells && item.cells[2];
        domText = cell ? cell.textContent.trim() : item.textContent.trim();
      } else {
        const textNode = item.querySelector(":scope > .ptt-row > .ptt-txt");
        domText = textNode ? textNode.textContent.trim() : "";
      }
      const kind = record ? record.kind : (nid.split("-")[0] || "item");
      setLine("session", "Chat session", session.title || "(no title)");
      setLine("chatId", "Chat ID", session.conversationId || session.url);
      setLine("site", "Site", session.platform);
      setLine("siteUrl", "Site URL", session.url);
      setLine("itemTitle", "Hovered item", kind === "answer" ? "Answer" : kind === "onMsg" ? "Ask / message" : "Ask");
      //setLine("itemText", "Item text", record && record.text != null ? record.text : domText);
      setLine("kind", "Type", kind);
      setLine("nid", "NID", nid);
      setLine("convKey", "convKey", convKey);
      setLine("recordKey", "recordKey", record && record.recordKey);
      lastItemKey = itemKey;
    }
    popup.style.display = "block";
    position(x, y);
  }
  document.addEventListener("mousemove", (event) => updateFromPoint(event.clientX, event.clientY, event.ctrlKey), true);
  document.addEventListener("keydown", (event) => { if (event.key === "Control" && !event.repeat) updateFromPoint(lastX, lastY, true); }, true);
  document.addEventListener("keyup", (event) => { if (event.key === "Control") hide(); }, true);
  window.addEventListener("blur", hide);
})();








// Bind offset inputs to automatically trigger a seek/re-render when modified
["offsetH", "offsetM", "offsetS"].forEach(function (id) {
  const input = $(id);
  if (!input) return;
  input.addEventListener("input", function () {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(function () {
      const vals = {
        offsetH: Number.parseInt($("offsetH").value, 10) || 0,
        offsetM: Number.parseInt($("offsetM").value, 10) || 0,
        offsetS: Number.parseInt($("offsetS").value, 10) || 0
      };
      chrome.storage.local.set(vals);
      seek($("q").value);
    }, 120);
  });
});

// Load saved offset values on startup
if ($("forceSearch")) $("forceSearch").addEventListener("click", function () {
  forceAllActive = true;
  forceAll = true;
  seek($("q").value);
  forceAll = false;

  
});


// Tab 3: one checkbox per toolbar/bar2/slider control, to hide or show it.
(function buildTab3Toggles() {
  const panel = $("tab3Toggles");
  if (!panel) return;
  const seen = new Set();
  const entries = [];
  function add(el, target, name) {
    if (!el || !el.id || seen.has(el.id)) return;
    seen.add(el.id);
    entries.push({ id: el.id, target: target || el, name: name });
  }
  document.querySelectorAll(".toolbar button, .bar2 button").forEach(function (el) {
    add(el, el, el.textContent.trim() || el.id);
  });
  document.querySelectorAll(".toolbar input, .bar2 input, .toolbar select, .bar2 select").forEach(function (el) {
    if (el.type === "hidden" || el.hidden) return;
    const label = el.closest("label");
    const caption = label ? label.textContent.replace(/\s+/g, " ").trim() : "";
    add(el, label || el, caption || el.id);
  });
  const seek = $("seek");
  if (seek) add(seek, seek, "Seek");
  const gSlider = $("globalNavSliderRow");
  if (gSlider) add(gSlider, gSlider, "Sorted items slider");
  const eSlider = $("existingTimeNavSliderWrap");
  if (eSlider) add(eSlider, eSlider, "PT / NT slider");

  const keys = entries.map(function (e) { return "uiHide_" + e.id; });
  chrome.storage.local.get(keys, function (bag) {
    entries.forEach(function (e) {
      const hidden = bag["uiHide_" + e.id] === true;
      const row = document.createElement("label");
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = !hidden;
      e.target.style.display = hidden ? "none" : "";
      cb.addEventListener("change", function () {
        e.target.style.display = cb.checked ? "" : "none";
        const rec = {};
        rec["uiHide_" + e.id] = !cb.checked;
        chrome.storage.local.set(rec);
      });
      row.appendChild(cb);
      row.appendChild(document.createTextNode(" " + e.name));
      panel.appendChild(row);
    });
  });
})();

chrome.storage.local.get({ offsetH: 0, offsetM: 0, offsetS: 0 }).then(function (bag) {
  if ($("offsetH")) $("offsetH").value = bag.offsetH;
  if ($("offsetM")) $("offsetM").value = bag.offsetM;
  if ($("offsetS")) $("offsetS").value = bag.offsetS;
})














function appendUnrevealedForBag(limit) {
  // Deliberate exception: hidden chats remain eligible for explicit fill-holes loading.
  const titleBody = document.getElementById("titleView");
  if (!titleBody) return;

  const source = (typeof filter !== "undefined" && filter === "recycle") ? recycleChats : rows;
  const bagMatched = source.filter(function (r) { return matchRow(r, ""); });

  const present = new Set();
  titleBody.querySelectorAll("tr[data-id][data-ck]").forEach(function (row) {
    present.add(String(row.dataset.ck || ""));
  });

  let missing = bagMatched.filter(function (r) { return !present.has(String(r.convKey)); });
  if (typeof limit === "number" && limit > 0) {
    missing = missing.slice(0, limit);   // ← only the next N
  }

  if (!missing.length) {
    document.getElementById("status").textContent = "No more unrevealed chat bars.";
    return;
  }

  titleBody.insertAdjacentHTML("beforeend", missing.map(rowHtml).join(""));
  document.getElementById("status").textContent = "Appended " + missing.length + " chat bars.";
}


function fillHolesInChatBars(limit) {
  // Deliberate exception: do not apply isChatHiddenByAnyBag() here.
  const titleBody = document.getElementById("titleView");
  if (!titleBody) return;

  const source = (typeof filter !== "undefined" && filter === "recycle") ? recycleChats : rows;
  // bag only, ignore search and the From-To range
  const bagMatched = source.filter(function (r) { return matchRow(r, "", true); });

  const present = new Set();
  titleBody.querySelectorAll("tr[data-id][data-ck]:not([hidden])").forEach(function (row) {
    present.add(String(row.dataset.ck || ""));
  });

  let missing = bagMatched.filter(function (r) { return !present.has(String(r.convKey)); });
  if (typeof limit === "number" && limit > 0) missing = missing.slice(0, limit);
  if (!missing.length) {
    document.getElementById("status").textContent = "No holes to fill.";
    return;
  }

  // Insert each missing bar at the correct place according to bagMatched order
  missing.forEach(function (r) {
    const ck = String(r.convKey);
    const hiddenRow = titleBody.querySelector('tr[data-id][data-ck="' + CSS.escape(ck) + '"]');
    if (hiddenRow) {   // already in the pane: just show it again
      hiddenRow.hidden = false;
      const detail = titleBody.querySelector('tr.cmt-row[data-ck="' + CSS.escape(ck) + '"]');
      if (detail) detail.hidden = !openChats.has(ck);
      return;
    }
    const idx = bagMatched.findIndex(function (x) { return String(x.convKey) === ck; });
    // find the first already-rendered bar that should come AFTER this one
    let insertBefore = null;
    for (let i = idx + 1; i < bagMatched.length; i++) {
      const laterCk = String(bagMatched[i].convKey);
      const laterRow = titleBody.querySelector('tr[data-id][data-ck="' + CSS.escape(laterCk) + '"]');
      if (laterRow) { insertBefore = laterRow; break; }
    }
    const html = rowHtml(r);
    if (insertBefore) {
      insertBefore.insertAdjacentHTML("beforebegin", html);
    } else {
      titleBody.insertAdjacentHTML("beforeend", html);
    }
  });

  document.getElementById("status").textContent = "Filled " + missing.length + " hole(s).";
}



document.addEventListener("keydown", function (e) {
  // Ctrl+9 → same as scrolling to the bottom (load next batch / renderSlice)
  if (e.ctrlKey && e.key === "8" && !e.altKey && !e.metaKey) {
    e.preventDefault();          // optional: stop the normal page scroll
    fillHolesInChatBars(20);
  }
});

// this is the brutal search method.
if (0) $("goTimePointBtn").addEventListener("click", function () {
  const raw = ($("timePointInput").value || "").trim();
  const target = Date.parse(raw.replace(" ", "T"));
  if (!Number.isFinite(target)) { $("status").textContent = "Enter a time like 2026-11-15 12:00."; return; }
  if (!globalNidByIndex.size) buildGlobalChronologicalIndex();

  let bestNid = null, bestDist = Infinity;
  globalNidByIndex.forEach(function (nid) {
    const hit = findByNid(nid);
    const ts = hit && hit.node ? (hit.node.ts || 0) : 0;
    const d = Math.abs(ts - target);
    if (d < bestDist) { bestDist = d; bestNid = nid; }
  });
  if (!bestNid) { $("status").textContent = "No indexed items."; return; }

  const tokens = parseSearch($("q").value).tokens;
  ensureTitleNidRendered(bestNid, tokens);
  revealChat(findConvForNid(bestNid));
  selectItemByNid(bestNid, true, "head");
  selectedNid = bestNid;
  $("status").textContent = "Closest item to " + raw + ": " + bestNid + " (" + Math.round(bestDist / 1000) + "s off).";
});




(function initTimePointScroll() {
  const input = $("timePointInput");
  if (!input) return;

  function saveValue() {
    try {
      chrome.storage.local.set({ explorerTimePointValue: String(input.value || "") });
    } catch (_) {}
  }

  // Persist both typed/pasted edits and changes made by the mouse wheel.
  input.addEventListener("input", saveValue);
  input.addEventListener("change", saveValue);

  function fmt(ts) {
    const d = new Date(ts);
    const p = function (n) { return String(n).padStart(2, "0"); };
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate())
      + " " + p(d.getHours()) + ":" + p(d.getMinutes());
  }

  input.addEventListener("wheel", function (e) {
    e.preventDefault();
    let base = Date.parse((input.value || "").trim().replace(" ", "T"));
    if (!Number.isFinite(base)) base = Date.now();
    const step = e.deltaY > 0 ? -3600000 : 3600000;   // down = -1h, up = +1h
    input.value = fmt(base + step);
    saveValue();
  }, { passive: false });
})();


function closestByTime(target) {
  if (!timeIndex.length) return null;
  let lo = 0, hi = timeIndex.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (timeIndex[mid].ts < target) lo = mid + 1;
    else hi = mid;
  }
  const next = timeIndex[lo];
  const prev = timeIndex[lo - 1];
  if (!prev) return next.nid;
  return (target - prev.ts) <= (next.ts - target) ? prev.nid : next.nid;
}

$("goTimePointBtn").addEventListener("click", function () {
  const raw = ($("timePointInput").value || "").trim();
  const target = Date.parse(raw.replace(" ", "T"));
  if (!Number.isFinite(target)) { $("status").textContent = "Enter a time like 2026-11-15 12:00."; return; }
  if (!globalNidByIndex.size) buildGlobalChronologicalIndex();

  const bestNid = closestByTime(target);
  if (!bestNid) { $("status").textContent = "No indexed items."; return; }

  const tokens = parseSearch($("q").value).tokens;
  ensureTitleNidRendered(bestNid, tokens);
  revealChat(findConvForNid(bestNid));
  selectItemByNid(bestNid, true, "head");
  selectedNid = bestNid;
  $("status").textContent = "Closest item to " + raw + ": " + bestNid + ".";
});

// Search the active bag only; the existing Go timepoint button remains global.
$("goTimePointBagBtn").addEventListener("click", function () {
  cancelPendingExistingTimeSliderNavigation();

  const raw = ($("timePointInput").value || "").trim();
  const target = Date.parse(raw.replace(" ", "T"));
  if (!Number.isFinite(target)) {
    $("status").textContent = "Enter a time like 2026-11-15 12:00.";
    return;
  }

  if (!globalNidByIndex.size) buildGlobalChronologicalIndex();
  const bagIndex = currentBagChronologicalIndex();
  if (!bagIndex.nids.length) {
    $("status").textContent = "No items in the current bag.";
    return;
  }

  const bagNids = bagIndex.positionByNid;
  const candidates = timeIndex.filter(function (entry) {
    return bagNids.has(entry.nid);
  });
  if (!candidates.length) {
    $("status").textContent = "No timestamped items in the current bag.";
    return;
  }

  // timeIndex is chronological, so binary-search the nearest item in this bag.
  let lo = 0;
  let hi = candidates.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (candidates[mid].ts < target) lo = mid + 1;
    else hi = mid;
  }

  const next = candidates[lo];
  const prev = candidates[lo - 1];
  const best = !prev ? next :
    ((target - prev.ts) <= (next.ts - target) ? prev : next);
  const bestNid = best.nid;

  const tokens = parseSearch($("q").value).tokens;
  ensureTitleNidRendered(bestNid, tokens);
  ensureDateTimeNidRendered(bestNid, tokens);
  revealChat(findConvForNid(bestNid));
  selectedNid = bestNid;
  if (middleMode === "item") {
    renderDateTimeWindow(bestNid, true, "head");
  } else {
    selectItemByNid(bestNid, true, "head");
  }

  $("status").textContent = "Closest item in current bag to " + raw + ": " +
    bestNid + " (" + Math.round(Math.abs(best.ts - target) / 1000) + "s off).";
});


// ========== User Action Log (standalone IndexedDB) ==========
const ACTION_DB_NAME = "aiChatLoggerUserActions";
const ACTION_STORE = "user_action_log";
let actionDbPromise = null;
let actionRecords = [];
let actionFiltered = [];
let actionCursor = -1;
let actionNodeFormat = "$action $timestamp:\\n$itemts $itemtext\\n\  \n$convTitle $convURL";

function openActionDb() {
  if (actionDbPromise) return actionDbPromise;
  actionDbPromise = new Promise(function (resolve, reject) {
    if (!window.indexedDB) { reject(new Error("IndexedDB unavailable")); return; }
    const req = indexedDB.open(ACTION_DB_NAME, 1);
    req.onupgradeneeded = function () {
      const db = req.result;
      if (!db.objectStoreNames.contains(ACTION_STORE)) {
        const store = db.createObjectStore(ACTION_STORE, { keyPath: "id", autoIncrement: true });
        store.createIndex("ts", "ts");
        store.createIndex("nid", "nid");
        store.createIndex("action_type", "action_type");
      }
    };
    req.onsuccess = function () { resolve(req.result); };
    req.onerror = function () { reject(req.error); };
  }).catch(function (err) { actionDbPromise = null; throw err; });
  return actionDbPromise;
}

function logUserAction(actionType, nid, convKey, existingRec) {
  const rec = existingRec || {
    id: null,
    ts: Date.now(),
    action_type: String(actionType || ""),
    nid: String(nid || ""),
    convKey: String(convKey || "")
  };

  const promise = openActionDb().then(function (db) {
    return new Promise(function (resolve, reject) {
      const tx = db.transaction(ACTION_STORE, "readwrite");
      const req = tx.objectStore(ACTION_STORE).add({
        ts: rec.ts,
        action_type: rec.action_type,
        nid: rec.nid,
        convKey: rec.convKey
      });
      req.onsuccess = function () {
        const realId = req.result;
        rec.id = realId;
      };
      req.onerror = function () { reject(req.error); };
      tx.oncomplete = function () { resolve(rec); };
      tx.onabort = function () { reject(tx.error); };
    });
  }).catch(function (err) {
    console.warn("Action log write failed", err);
    return rec;
  });

  return { rec: rec, promise: promise };
}


async function loadAllActions() {
  const db = await openActionDb();
  return new Promise(function (resolve, reject) {
    const req = db.transaction(ACTION_STORE, "readonly").objectStore(ACTION_STORE).getAll();
    req.onsuccess = function () { resolve(req.result || []); };
    req.onerror = function () { reject(req.error); };
  });
}

function parseActionFormat() {
  // Look for action_node_format in the current side route text if any
  const route = (sideRoutes || []).find(function (r) { return r.id === "actions" || (r.text || "").toLowerCase().indexOf("action_node_format:") >= 0; });
  if (route && route.text) {
    const m = String(route.text).match(/action_node_format:\s*([^\n]+)/i);
    if (m) actionNodeFormat = m[1].trim();
  }
}

function formatActionNode2(rec) {
  const hit = findByNid(rec.nid);
  const itemText = (hit && hit.node && hit.node.text) || "";
  const session = rec.convKey ? (rows.concat(recycleChats || []).find(function (r) { return String(r.convKey) === String(rec.convKey); }) || null) : null;
  const convTitle = (session && session.title) || "";
  const convURL = (session && (session.url || session.conversationId)) || "";
  const map = {
    action: rec.action_type || "",
    timestamp: fmtTs(rec.ts),
    itemtext: itemText,
    convtitle: convTitle,
    convurl: convURL
  };
  let out = actionNodeFormat;
  out = out.replace(/\\n/g, "\n");
  out = out.replace(/\$(\w+)/gi, function (_, key) {
    const k = key.toLowerCase();
    return map[k] != null ? String(map[k]) : "";
  });
  return out;
}


function formatActionNode(rec) {
  const hit = findByNid(rec.nid);
  const itemText = (hit && hit.node && hit.node.text) || "";
  const itemTs = hit && hit.node && Number(hit.node.ts) ? fmtTs(hit.node.ts) : "";
  const session = rec.convKey
    ? (sessionForConversationKey(rec.convKey) || null)
    : null;
  const convTitle = (session && session.title) || "";
  const convURL = (session && (session.url || session.conversationId)) || "";
  const convTs0 = session && Number(session.createdAt) ? fmtTs(session.createdAt) : "";
  const updatedRaw = session ? (session.updatedAt || rowTs(session)) : 0;
  const convTs1 = Number(updatedRaw) ? fmtTs(updatedRaw) : "";

  const map = {
    action: rec.action_type || "",
    timestamp: fmtTs(rec.ts),
    itemtext: itemText,
    itemts: itemTs,
    convtitle: convTitle,
    convurl: convURL,
    convts0: convTs0,
    convts1: convTs1
  };
  let out = actionNodeFormat;
  out = out.replace(/\\n/g, "\n");
  out = out.replace(/\$(\w+)/gi, function (_, key) {
    const k = key.toLowerCase();
    return map[k] != null ? String(map[k]) : "";
  });
  return out;
}
 
function actionInRange(ts) {
  const from = parseBound($("actionFrom") && $("actionFrom").value, false);
  const to = parseBound($("actionTo") && $("actionTo").value, true);
  const n = Number(ts) || 0;
  if (from != null && n < from) return false;
  if (to != null && n > to) return false;
  return true;
}


function rebuildActionHitsFromFiltered() {
  const q = ($("actionQ") && $("actionQ").value) || "";
  const tokens = parseSearch(q).tokens;
  if (typeof actionHits !== "undefined" && Array.isArray(actionHits)) {
    actionHits.length = 0;
    actionFiltered.forEach(function (rec, idx) {
      if (!tokens.length || hayHasTokens(formatActionNode(rec), tokens)) {
        actionHits.push(idx);
      }
    });
  }
}
function addActionRecordToDb(actionType, nid, convKey) {
  return openActionDb().then(function (db) {
    return new Promise(function (resolve, reject) {
      const tx = db.transaction(ACTION_STORE, "readwrite");
      const req = tx.objectStore(ACTION_STORE).add({
        ts: Date.now(),
        action_type: String(actionType || ""),
        nid: String(nid || ""),
        convKey: String(convKey || "")
      });
      let insertedId = null;
      req.onsuccess = function () { insertedId = req.result; };
      req.onerror = function () { reject(req.error); };
      tx.oncomplete = function () { resolve(insertedId); };
      tx.onabort = function () { reject(tx.error); };
    });
  });
}


//jcxn : hol -gemini ---- Fixing IndexedDB Deletion Issues
function prependActionRecordToNonEmptyPane(actionEntry) {
  const list = $("actionList");
  if (!list || list.querySelectorAll(".action-node").length === 0 || !actionEntry || !actionEntry.rec) return;

  parseActionFormat();
  const rec = actionEntry.rec;

  actionRecords.unshift(rec);
  const q = ($("actionQ") && $("actionQ").value) || "";
  const tokens = parseSearch(q).tokens;
  const onlyHits = $("actionOnlyHits") && $("actionOnlyHits").checked;
  const raw = formatActionNode(rec);
  if (!actionInRange(rec.ts)) return;
  if (onlyHits && tokens.length && !hayHasTokens(raw, tokens)) return;

  actionFiltered.unshift(rec);
  if (rec.nid && rec.convKey) nidToConvKey.set(String(rec.nid), String(rec.convKey));

  const html =
    '<div class="action-node ptt-node" data-idx="0" data-nid="' + esc(rec.nid) + '" data-ck="' + esc(rec.convKey) + '">' +
    '<div class="ptt-row"><div class="ptt-txt">' + highlightText(raw, tokens) + '</div></div></div>';
  list.insertAdjacentHTML("afterbegin", html);
  const insertedEl = list.firstElementChild;

  Array.from(list.querySelectorAll(".action-node")).forEach(function (node, i) {
    node.dataset.idx = String(i);
    if (actionCursor >= 0) node.classList.toggle("sel", i === actionCursor + 1);
  });
  if (actionCursor >= 0) actionCursor += 1;
  if ($("actionStatus")) $("actionStatus").textContent = actionFiltered.length + " action(s)";

  if (actionEntry.promise && typeof actionEntry.promise.then === "function") {
    actionEntry.promise.then(function (updatedRec) {
      if (insertedEl && updatedRec && updatedRec.id != null) {
        insertedEl.dataset.actionId = String(updatedRec.id);
      }
    });
  }
}

function updateNonEmptyActionPaneForEdit(nid, convKey) {
  const list = $("actionList");
  if (!list || list.querySelectorAll(".action-node").length === 0) return;
  parseActionFormat();
  const q = ($("actionQ") && $("actionQ").value) || "";
  const tokens = parseSearch(q).tokens;
  const targetNid = String(nid || "");

  actionFiltered.forEach(function (rec) {
    if (String(rec.nid || "") === targetNid) {
      const el = list.querySelector('.action-node[data-nid="' + CSS.escape(targetNid) + '"]');
      const txtEl = el && el.querySelector(".ptt-txt");
      if (txtEl) txtEl.innerHTML = highlightText(formatActionNode(rec), tokens);
    }
  });
}


async function refreshActionPane(forceLoad = false) {
  if (filter !== "actions") return;
  const list = $("actionList");
  const isEmpty = !list || list.querySelectorAll(".action-node").length === 0;

  if (!forceLoad && !isEmpty) {
    if ($("actionStatus")) {
      $("actionStatus").textContent = actionFiltered.length + " action(s) (cached)";
    }
    return;
  }

  parseActionFormat();
  try {
    actionRecords = await loadAllActions();
  } catch (e) {
    actionRecords = [];
  }
  actionRecords.sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); });
  const q = ($("actionQ") && $("actionQ").value) || "";
  const tokens = parseSearch(q).tokens;
  const onlyHits = $("actionOnlyHits") && $("actionOnlyHits").checked;
  actionFiltered = actionRecords.filter(function (rec) {
    if (!actionInRange(rec.ts)) return false;
    if (onlyHits && tokens.length) {
      const text = formatActionNode(rec);
      if (!hayHasTokens(text, tokens)) return false;
    }
    return true;
  });
  renderActionList(tokens);
  if ($("actionStatus")) $("actionStatus").textContent = actionFiltered.length + " action(s)";
  if (actionCursor >= actionFiltered.length) actionCursor = actionFiltered.length - 1;
}

function selectActionAt(idx, fillGlobalInput = true) {
  const list = $("actionList");
  if (!list || idx < 0 || idx >= actionFiltered.length) return;
  actionCursor = idx;
  list.querySelectorAll(".action-node").forEach(function (n) {
    n.classList.toggle("sel", Number(n.dataset.idx) === actionCursor);
  });

  const rec = actionFiltered[actionCursor];
  const nid = rec && rec.nid ? String(rec.nid) : "";
  const ck = rec && rec.convKey ? String(rec.convKey) : "";
  if (!nid) {
    if ($("actionStatus")) $("actionStatus").textContent = "This action has no item NID.";
    return;
  }

  if (ck) nidToConvKey.set(nid, ck);
  //selectedNid = nid;

  if (!globalIndexByNid.size) buildGlobalChronologicalIndex();
  const gIdx = globalIndexByNid.get(nid);
  const indexInput = $("globalIndexInput");

  if (fillGlobalInput && indexInput) {
    if (gIdx != null) {
      indexInput.value = String(gIdx);
      $("actionStatus").textContent = "Item " + nid + " ";
    } else {
      indexInput.value = "";
      if ($("actionStatus")) {
        $("actionStatus").textContent = "Item " + nid + " is not in the current global index (check item-type checkboxes).";
      }
    }
  }
  updateActionNavSlider();
}
function renderActionList(tokens) {
  const list = $("actionList");
  if (!list) return;
  list.innerHTML = actionFiltered.map(function (rec, i) {
    const nid = String(rec.nid || "");
    const ck = String(rec.convKey || "");
    if (nid && ck) nidToConvKey.set(nid, ck);
    const raw = formatActionNode(rec);
    const html = highlightText(raw, tokens || []);
    return '<div class="action-node ptt-node" data-idx="' + i + '" data-nid="' + esc(nid) + '" data-ck="' + esc(ck) + '">' +
      '<div class="ptt-row"><div class="ptt-txt">' + html + '</div></div></div>';
  }).join("");
  if (actionCursor >= 0) {
    const el = list.querySelector('[data-idx="' + actionCursor + '"]');
    if (el) el.classList.add("sel");
  }
}
function showActionPane() {
  document.body.classList.add("mode-actions");
  refreshActionPane();
}
function hideActionPane() {
  document.body.classList.remove("mode-actions");
}

// Hook into filter changes
const _origSeek = seek;
seek = function (q) {
  if (filter === "actions") {
    showActionPane();
    return;
  }
  hideActionPane();
  return _origSeek(q);
};




  function updateActionNavSlider() {
  const slider = $("actionNavSlider");
  const count = $("actionNavSliderCount");
  if (!slider || !count) return;
  const total = actionFiltered.length;
  slider.min = total ? "1" : "0";
  slider.max = String(Math.max(1, total));
  slider.disabled = total === 0;
  const pos = total && actionCursor >= 0 ? Math.min(total, actionCursor + 1) : 0;
  slider.value = String(pos);
  count.textContent = total ? pos + " / " + total : "0 / 0";
}





  async function deleteActionById(id) {
  if (id == null) return false;
  const db = await openActionDb();
  return new Promise(function (resolve, reject) {
    const tx = db.transaction(ACTION_STORE, "readwrite");
    const req = tx.objectStore(ACTION_STORE).delete(id);
    req.onsuccess = function () { resolve(true); };
    req.onerror = function () { reject(req.error); };
  });
}
//let actionHits = [];

// Bind action pane controls
function bindActionControls() {
  const q = $("actionQ");
  //if (q) q.addEventListener("input", function () { refreshActionPane(); });
  if (0) if (q) {
  q.addEventListener("keydown", function (e) {
    if (e.key === "Enter") {
      e.preventDefault();
      refreshActionPane();
      refreshActionPaneHighlights();
    }
  });
}
if (q) {
  q.addEventListener("keydown", function (e) {
    if (e.key === "Enter") {
      e.preventDefault();
      if ($("actionOnlyHits") && $("actionOnlyHits").checked) {
        refreshActionPane(true);
      }
      recomputeActionHits();
      actionCursor = -1;
      refreshActionPaneHighlights();
      if ($("actionStatus")) {
        $("actionStatus").textContent =
          actionHits.length + " hit(s) in " + actionFiltered.length + " action(s)";
      }
    }
  });
}
  
  const actionSlider = $("actionNavSlider");
let actionSliderTimer = null;
function jumpActionFromSlider() {
  actionSliderTimer = null;
  const total = actionFiltered.length;
  if (!total) {
    updateActionNavSlider();
    return;
  }
  const pos = Math.max(1, Math.min(total, Number(actionSlider.value) || 1));
  const idx = pos - 1;
  selectActionAt(idx, true);
  const el = $("actionList") && $("actionList").querySelector('[data-idx="' + idx + '"]');
  if (el) el.scrollIntoView({ block: "nearest" });
}
if (actionSlider) {
  actionSlider.addEventListener("input", function () {
    const total = actionFiltered.length;
    const pos = total ? Math.max(1, Math.min(total, Number(actionSlider.value) || 1)) : 0;
    if ($("actionNavSliderCount")) {
      $("actionNavSliderCount").textContent = total ? pos + " / " + total : "0 / 0";
    }
    if (actionSliderTimer !== null) clearTimeout(actionSliderTimer);
    //if (total) actionSliderTimer = setTimeout(jumpActionFromSlider, 200);
    if (total) actionSliderTimer = setTimeout(jumpActionFromSlider, 0);
  });
  actionSlider.addEventListener("change", function () {
    if (actionSliderTimer !== null) {
      clearTimeout(actionSliderTimer);
      actionSliderTimer = null;
    }
    jumpActionFromSlider();
  });
}
  
  
  const ACTION_FROM_KEY = "explorerActionFromValue";
const ACTION_TO_KEY = "explorerActionToValue";

function saveActionDateRange() {
  const fromVal = $("actionFrom") ? String($("actionFrom").value || "") : "";
  const toVal = $("actionTo") ? String($("actionTo").value || "") : "";
  try {
    chrome.storage.local.set({
      [ACTION_FROM_KEY]: fromVal,
      [ACTION_TO_KEY]: toVal
    });
  } catch (_) {}
}

function applyActionDateFilter() {
  saveActionDateRange();
  refreshActionPane(true);
}
  
  
  
  
  
  
  const only = $("actionOnlyHits");
  if (only) only.addEventListener("change", function () { refreshActionPane(); });
  ["actionFrom", "actionTo"].forEach(function (id) {
  const box = $(id);
  if (!box) return;
  box.addEventListener("change", applyActionDateFilter);
  box.addEventListener("input", applyActionDateFilter);
});

function bindCal(which) {
  const box = $(which === "from" ? "actionFrom" : "actionTo");
  const cal = $(which === "from" ? "actionFromCal" : "actionToCal");
  const picker = $(which === "from" ? "actionFromPicker" : "actionToPicker");
  if (!box || !cal || !picker) return;
  function open() {
    if (box.value && /^\d{4}-\d{2}-\d{2}/.test(box.value)) picker.value = box.value.slice(0, 10);
    if (picker.showPicker) picker.showPicker(); else picker.click();
  }
  cal.addEventListener("click", open);
  box.addEventListener("click", open);
  function syncFromPicker() {
    box.value = picker.value || "";
    applyActionDateFilter();
  }
  picker.addEventListener("change", syncFromPicker);
  picker.addEventListener("input", syncFromPicker);
}
bindCal("from");
bindCal("to");

chrome.storage.local.get({
  [ACTION_FROM_KEY]: "",
  [ACTION_TO_KEY]: ""
}).then(function (bag) {
  if ($("actionFrom")) $("actionFrom").value = bag[ACTION_FROM_KEY] || "";
  if ($("actionTo")) $("actionTo").value = bag[ACTION_TO_KEY] || "";
  if (filter === "actions") refreshActionPane(true);
});
  
  
  
  
  function clearActionSelection() {
  actionCursor = -1;
  const list = $("actionList");
  if (list) {
    list.querySelectorAll(".action-node.sel").forEach(function (n) {
      n.classList.remove("sel");
    });
  }
  const indexInput = $("globalIndexInput");
  if (indexInput) indexInput.value = "";
}
  const delBtn = $("actionDelBtn");
if (delBtn) {
  delBtn.addEventListener("click", async function () {
    const list = $("actionList");
    if (actionCursor < 0 || actionCursor >= actionFiltered.length) {
      if ($("actionStatus")) $("actionStatus").textContent = "Select an action item first.";
      return;
    }
    const target = actionFiltered[actionCursor];
    if (!target || target.id == null) {
      if ($("actionStatus")) $("actionStatus").textContent = "Selected action has no ID.";
      return;
    }

    try {
      await deleteActionById(target.id);

      // 1. Remove only the target DOM node (by data-action-id if present, else by current data-idx).
      if (list) {
        const byId = list.querySelector('.action-node[data-action-id="' + CSS.escape(String(target.id)) + '"]');
        const byIdx = list.querySelector('.action-node[data-idx="' + actionCursor + '"]');
        const nodeToRemove = byId || byIdx;
        if (nodeToRemove) nodeToRemove.remove();
      }

      // 2. Keep in-memory arrays in sync without re-reading IndexedDB or rebuilding innerHTML.
      actionRecords = actionRecords.filter(function (rec) { return rec !== target && rec.id !== target.id; });
      actionFiltered.splice(actionCursor, 1);

      // 3. Re-index remaining .action-node elements so data-idx stays contiguous.
      const remaining = list ? Array.from(list.querySelectorAll(".action-node")) : [];
      remaining.forEach(function (node, i) {
        node.dataset.idx = String(i);
        node.classList.remove("sel");
      });

      // 4. Update cursor and selection without triggering a full list re-render.
      if (!actionFiltered.length || !remaining.length) {
        clearActionSelection();
      } else {
        if (actionCursor >= actionFiltered.length) {
          actionCursor = actionFiltered.length - 1;
        }
        const nextNode = list.querySelector('.action-node[data-idx="' + actionCursor + '"]');
        if (nextNode) nextNode.classList.add("sel");
        updateActionNavSlider();
      }

      if ($("actionStatus")) $("actionStatus").textContent = "Deleted action #" + target.id + ".";
    } catch (err) {
      if ($("actionStatus")) {
        $("actionStatus").textContent = "Delete failed: " + (err && err.message ? err.message : String(err));
      }
    }
  });
}
  
  
  function scrollActionNodeIntoView(list, node) {
  if (!list || !node) return;
  if (list.offsetParent === null || list.clientHeight === 0) return;

  const listRect = list.getBoundingClientRect();
  const nodeRect = node.getBoundingClientRect();
  const relativeTop = nodeRect.top - listRect.top + list.scrollTop;
  const targetTop = relativeTop - (list.clientHeight - nodeRect.height) / 2;

  list.scrollTo({
    top: Math.max(0, targetTop),
    behavior: "auto"
  });
}


function refreshActionPaneHighlights() {
  const list = $("actionList");
  if (!list) return;

  const q = ($("actionQ") && $("actionQ").value) || "";
  const tokens = parseSearch(q).tokens;
  const nodes = Array.from(list.querySelectorAll(".action-node"));

  nodes.forEach(function (node, i) {
    const idxAttr = Number(node.dataset.idx);
    const recIdx = Number.isInteger(idxAttr) && idxAttr >= 0 ? idxAttr : i;
    const rec = actionFiltered[recIdx];
    const txtEl = node.querySelector(".ptt-txt");
    if (rec && txtEl) {
      txtEl.innerHTML = highlightText(formatActionNode(rec), tokens);
    }
  });
}

let actionHits = [];

function recomputeActionHits() {
  const q = ($("actionQ") && $("actionQ").value) || "";
  const tokens = parseSearch(q).tokens;
  actionHits = [];
  for (let i = 0; i < actionFiltered.length; i++) {
    if (!tokens.length || hayHasTokens(formatActionNode(actionFiltered[i]), tokens)) {
      actionHits.push(i);
    }
  }
}

function stepActionHit(dir) {
  const list = $("actionList");
  if (!list || !actionFiltered.length) return;
  if (!actionHits.length) recomputeActionHits();
  if (!actionHits.length) return;

  let pos = actionHits.indexOf(actionCursor);
  if (pos === -1) {
    pos = dir > 0 ? 0 : actionHits.length - 1;
  } else {
    pos = (pos + dir + actionHits.length) % actionHits.length;
  }

  const targetIdx = actionHits[pos];
  actionCursor = targetIdx;

  const nodes = list.querySelectorAll(".action-node");
  for (let i = 0; i < nodes.length; i++) {
    nodes[i].dataset.idx = String(i);
    nodes[i].classList.toggle("sel", i === targetIdx);
  }

  const targetNode = nodes[targetIdx];
  if (targetNode && list.offsetParent !== null && list.clientHeight > 0) {
    const listRect = list.getBoundingClientRect();
    const nodeRect = targetNode.getBoundingClientRect();
    const targetTop = nodeRect.top - listRect.top + list.scrollTop - (list.clientHeight - nodeRect.height) / 2;
    list.scrollTop = Math.max(0, targetTop);
  }
}

function stepActionHit_mayre_render(dir) {
  const list = $("actionList");
  if (!list || !actionFiltered.length) return;

  const q = ($("actionQ") && $("actionQ").value) || "";
  const tokens = parseSearch(q).tokens;

  const hitIndices = [];
  actionFiltered.forEach(function (rec, i) {
    if (!tokens.length || hayHasTokens(formatActionNode(rec), tokens)) {
      hitIndices.push(i);
    }
  });
  if (!hitIndices.length) return;

  let pos = hitIndices.indexOf(actionCursor);
  if (pos === -1) {
    pos = dir > 0 ? 0 : hitIndices.length - 1;
  } else {
    pos = (pos + dir + hitIndices.length) % hitIndices.length;
  }

  const targetIdx = hitIndices[pos];
  actionCursor = targetIdx;

  const nodes = Array.from(list.querySelectorAll(".action-node"));
  nodes.forEach(function (n, i) {
    n.dataset.idx = String(i);
    n.classList.toggle("sel", i === targetIdx);
  });

  const targetNode = nodes[targetIdx];
  if (targetNode) {
    scrollActionNodeIntoView(list, targetNode);
  }

  if (typeof updateActionNavSlider === "function") {
    updateActionNavSlider();
  }
  if ($("actionStatus")) {
    $("actionStatus").textContent =
      "Hit " + (pos + 1) + " of " + hitIndices.length + " (" + actionFiltered.length + " total)";
  }
}








   $("actionHitPrev").addEventListener("click", function () {
  
  stepActionHit(-1);
  updateActionNavSlider();
  })
     $("actionHitNext").addEventListener("click", function () {
  
  stepActionHit(1);
  updateActionNavSlider();
  })
  
  
  
  
  
  
  
  const prev = $("actionPrev");
  const next = $("actionNext");
  if (prev) prev.addEventListener("click", function () {
    if (!actionFiltered.length) return;
    actionCursor = (actionCursor <= 0 ? actionFiltered.length - 1 : actionCursor - 1);
    //renderActionList(parseSearch($("actionQ").value).tokens);
    
    
 

  
  
  
    const el = $("actionList").querySelector('[data-idx="' + actionCursor + '"]');
        const idx = Number(el.dataset.idx);
    if (!Number.isInteger(idx)) return;
    selectActionAt(idx, true);
    if (el) el.scrollIntoView({ block: "nearest" });
  });
  
  
  
  if (next) next.addEventListener("click", function () {
    if (!actionFiltered.length) return;
    actionCursor = (actionCursor >= actionFiltered.length - 1 ? 0 : actionCursor + 1);
    //renderActionList(parseSearch($("actionQ").value).tokens);
    const el = $("actionList").querySelector('[data-idx="' + actionCursor + '"]');
            const idx = Number(el.dataset.idx);
    if (!Number.isInteger(idx)) return;
    selectActionAt(idx, true);
    if (el) el.scrollIntoView({ block: "nearest" });
  });
  
  
  
  
  
  const list = $("actionList");
  if (list) list.addEventListener("click", function (e) {
    const node = e.target.closest(".action-node");
    if (!node) return;
   // actionCursor = Number(node.dataset.idx);
    //list.querySelectorAll(".action-node").forEach(function (n) { n.classList.toggle("sel", n === node); });
    const idx = Number(node.dataset.idx);
    if (!Number.isInteger(idx)) return;
    selectActionAt(idx, true);
  });
}
// end of function  bindactioncontrols








if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bindActionControls);
} else {
  bindActionControls();
}


// ========== Live prepend of newly arriving asks ==========
function shouldPrependNew() {
  return !!($("prependNew") && $("prependNew").checked);
}

function upsertRowLive(rec) {
  if (!rec || !rec.convKey) return false;
  const ck = String(rec.convKey);
  const i = rows.findIndex(function (r) { return String(r.convKey) === ck; });
  if (i >= 0) {
    rows[i] = Object.assign(rows[i], rec);
    return false;
  }
  if (shouldPrependNew()) rows.unshift(rec);
  else rows.push(rec);
  return true;
}

function upsertAskLive(ask) {
  if (!ask || !ask.convKey) return;
  const list = asksByConv.get(ask.convKey) || [];
  if (list.some(function (x) { return x.recordKey === ask.recordKey; })) return;
  ask.answers = ask.answers || [];
  list.push(ask);
  list.sort(function (a, b) { return (a.ts || 0) - (b.ts || 0); });
  asksByConv.set(ask.convKey, list);
  const nid = askNidPrefix(ask) + "-" + (ask.recordKey || ask.localIndex);
  nodeByNid.set(String(nid), { node: ask, kind: askNidPrefix(ask), convKey: String(ask.convKey) });
}

function moveChatBarToTop(ck) {
  const tb = $("titleView");
  if (!tb) return;
  const row = tb.querySelector('tr[data-id][data-ck="' + CSS.escape(ck) + '"]');
  if (!row) return;
  const detail = row.nextElementSibling && row.nextElementSibling.classList.contains("cmt-row")
    ? row.nextElementSibling : null;
  if (tb.firstChild !== row) tb.insertBefore(row, tb.firstChild);
  if (detail) tb.insertBefore(detail, row.nextSibling);
}

function onExplorerAskAdded(msg) {
if (!shouldPrependNew()) return;
  if (!msg || !msg.convKey || !msg.askKey) return;
  const ck = String(msg.convKey);
  const session = {
    convKey: ck,
    platform: msg.platform || "",
    conversationId: msg.conversationId || "",
    url: msg.url || "",
    title: msg.title || msg.conversationId || "(new chat)",
    createdAt: msg.ts || Date.now(),
    updatedAt: msg.ts || Date.now()
  };
  // Preserve existing id / title if the chat is already known
  const existing = rows.find(function (r) { return String(r.convKey) === ck; });
  if (existing) {
    session.id = existing.id;
    if (existing.title) session.title = existing.title;
  } else {
    session.id = "live-" + Date.now();
  }
  upsertRowLive(session);

  const ask = {
    convKey: ck,
    recordKey: msg.askKey,
    localIndex: msg.askLocalIndex || 0,
    text: msg.text || "",
    ts: msg.ts || Date.now(),
    source: msg.source || "onMsg",
    answers: []
  };
  upsertAskLive(ask);

  const nid = askNidPrefix(ask) + "-" + (ask.recordKey || ask.localIndex);
  const tokens = parseSearch($("q").value).tokens;
  const sess = rows.find(function (r) { return String(r.convKey) === ck; });
  if (sess && matchRow(sess, $("q").value)) {
    ensureTitleNidRendered(nid, tokens);
    if (shouldPrependNew()) moveChatBarToTop(ck);
  }
}

chrome.runtime.onMessage.addListener(function (msg) {
  if (msg && msg.type === "explorer-ask-added") {
    onExplorerAskAdded(msg);
    dirtyflag1 = true;
  }
});



if  (0) (function addStatusDot() {
  const status = document.getElementById("status");
  if (!status || document.getElementById("statusDot")) return;
  const dot = document.createElement("span");
  dot.id = "statusDot";
  dot.className = "status-dot";
  status.insertBefore(dot, status.firstChild);
})();


//use pickAndImportActionsInRange to import from the export action .json file . 
//use exportActionsInRange to  export to action .json file . 
async function exportActionsInRange(asText = false) {
  parseActionFormat();
  const all = await loadAllActions();
  const ranged = all
    .filter((rec) => actionInRange(rec.ts))
    .sort((a, b) => (b.ts || 0) - (a.ts || 0)); // newest first, matching refreshActionPane

  const content = asText
    ? ranged.map((rec) => formatActionNode(rec)).join("\n\n---\n\n")
    : JSON.stringify({
        exportedAt: fmtTs(Date.now()),
        from: ($("actionFrom") && $("actionFrom").value) || null,
        to: ($("actionTo") && $("actionTo").value) || null,
        count: ranged.length,
        actions: ranged.map((rec) => ({
          ...rec,
          formatted: formatActionNode(rec)
        }))
      }, null, 2);

  const blob = new Blob([content], { type: asText ? "text/plain;charset=utf-8" : "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = asText ? "ai-chat-actions-ranged.txt" : "ai-chat-actions-ranged.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}


async function exportAllActions(asText = false) {
  parseActionFormat();
  const all = await loadAllActions();
  all.sort((a, b) => (b.ts || 0) - (a.ts || 0)); // newest first

  const content = asText
    ? all.map((rec) => formatActionNode(rec)).join("\n\n---\n\n")
    : JSON.stringify({
        exportedAt: fmtTs(Date.now()),
        count: all.length,
        actions: all.map((rec) => ({
          ...rec,
          formatted: formatActionNode(rec)
        }))
      }, null, 2);

  const blob = new Blob([content], { type: asText ? "text/plain;charset=utf-8" : "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = asText ? "ai-chat-actions-all.txt" : "ai-chat-actions-all.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}


const exportRangeBtn = $("actionExportRangeBtn");
if (exportRangeBtn) {
  exportRangeBtn.addEventListener("click", () => exportActionsInRange(false)); // pass true for .txt
}

const exportAllBtn = $("actionExportAllBtn");
if (exportAllBtn) {
  exportAllBtn.addEventListener("click", () => exportAllActions(false)); // pass true for .txt
}

function actionSignature(rec) {
  if (!rec || typeof rec !== "object") return "";
  const ts = Number(rec.ts);
  const normTs = Number.isFinite(ts) && ts > 0 ? ts : 0;
  const actionType = String(rec.action_type || rec.action || "");
  const nid = String(rec.nid || "");
  const convKey = String(rec.convKey || "");
  return [normTs, actionType, nid, convKey].join("|");
}

async function writeActionRecords(records) {
  if (!Array.isArray(records) || !records.length) return 0;
  const existing = await loadAllActions();
  const seen = new Set(existing.map(actionSignature).filter(Boolean));

  const db = await openActionDb();
  return new Promise(function (resolve, reject) {
    const tx = db.transaction(ACTION_STORE, "readwrite");
    const store = tx.objectStore(ACTION_STORE);
    let written = 0;

    records.forEach(function (raw) {
      if (!raw || typeof raw !== "object") return;
      const ts = Number(raw.ts);
      const item = {
        ts: Number.isFinite(ts) && ts > 0 ? ts : Date.now(),
        action_type: String(raw.action_type || raw.action || ""),
        nid: String(raw.nid || ""),
        convKey: String(raw.convKey || "")
      };
      if (!item.action_type && !item.nid && !item.convKey) return;

      const sig = actionSignature(item);
      if (sig && seen.has(sig)) return;
      if (sig) seen.add(sig);

      const req = store.add(item);
      req.onsuccess = function () { written++; };
    });

    tx.oncomplete = function () { resolve(written); };
    tx.onerror = function () { reject(tx.error); };
    tx.onabort = function () { reject(tx.error); };
  });
}
async function writeActionRecords_nodedup(records) {
  if (!Array.isArray(records) || !records.length) return 0;
  const db = await openActionDb();
  return new Promise(function (resolve, reject) {
    const tx = db.transaction(ACTION_STORE, "readwrite");
    const store = tx.objectStore(ACTION_STORE);
    let written = 0;

    records.forEach(function (raw) {
      if (!raw || typeof raw !== "object") return;
      const ts = Number(raw.ts);
      const item = {
        ts: Number.isFinite(ts) && ts > 0 ? ts : Date.now(),
        action_type: String(raw.action_type || raw.action || ""),
        nid: String(raw.nid || ""),
        convKey: String(raw.convKey || "")
      };
      if (!item.action_type && !item.nid && !item.convKey) return;
      const req = store.add(item);
      req.onsuccess = function () { written++; };
    });

    tx.oncomplete = function () { resolve(written); };
    tx.onerror = function () { reject(tx.error); };
    tx.onabort = function () { reject(tx.error); };
  });
}

function extractImportedActions(parsed) {
  if (Array.isArray(parsed)) return parsed;
  if (parsed && Array.isArray(parsed.actions)) return parsed.actions;
  if (parsed && Array.isArray(parsed.items)) return parsed.items;
  throw new Error("JSON must be an array or contain an 'actions' array.");
}


async function importActionsInRangeFromFile(file) {
  if (!file) return;
  const parsed = JSON.parse(await file.text());
  const rawList = extractImportedActions(parsed);

  const ranged = rawList.filter(function (rec) {
    return actionInRange(rec && rec.ts);
  });

  const count = await writeActionRecords(ranged);
  if (filter === "actions") await refreshActionPane();
  if ($("actionStatus")) {
    $("actionStatus").textContent = "Imported " + count + " of " + rawList.length + " action(s) in range.";
  }
}


async function importAllActionsFromFile(file) {
  if (!file) return;
  const parsed = JSON.parse(await file.text());
  const rawList = extractImportedActions(parsed);

  const count = await writeActionRecords(rawList);
  if (filter === "actions") await refreshActionPane();
  if ($("actionStatus")) {
    $("actionStatus").textContent = "Imported all " + count + " valid action(s) from file.";
  }
}


const rangeInp = $("actionRangeFileInput");
const rangeBtn = $("actionImportRangeBtn");
if (rangeBtn && rangeInp) {
  rangeBtn.addEventListener("click", () => rangeInp.click());
  rangeInp.addEventListener("change", async function (e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    try { await importActionsInRangeFromFile(file); }
    catch (err) { if ($("actionStatus")) $("actionStatus").textContent = "Range import failed: " + err.message; }
  });
}


async function clearAllActionRecords() {
  const db = await openActionDb();
  await new Promise(function (resolve, reject) {
    const tx = db.transaction(ACTION_STORE, "readwrite");
    const store = tx.objectStore(ACTION_STORE);
    const req = store.clear();
    req.onsuccess = function () { resolve(); };
    req.onerror = function () { reject(req.error); };
    tx.onabort = function () { reject(tx.error); };
  });

  actionRecords = [];
  actionFiltered = [];
  if (typeof clearActionSelection === "function") clearActionSelection();
  if (filter === "actions") await refreshActionPane();
  if ($("actionStatus")) $("actionStatus").textContent = "Cleared all action records.";
}

const allInp = $("actionAllFileInput");
const allBtn = $("actionImportAllBtn");
if (allBtn && allInp) {
  allBtn.addEventListener("click", () => allInp.click());
  allInp.addEventListener("change", async function (e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    try { await importAllActionsFromFile(file); }
    catch (err) { if ($("actionStatus")) $("actionStatus").textContent = "Full import failed: " + err.message; }
  });
}



async function pickAndImportActionsInRange() {
  const file = await new Promise((resolve) => {
    const inp = document.createElement("input");
    inp.type = "file";
    inp.accept = ".json,application/json";
    inp.style.display = "none";
    document.body.appendChild(inp);

    inp.addEventListener("change", () => {
      const f = inp.files && inp.files[0] ? inp.files[0] : null;
      inp.remove();
      resolve(f);
    }, { once: true });

    inp.addEventListener("cancel", () => {
      inp.remove();
      resolve(null);
    }, { once: true });

    inp.click();
  });

  if (!file) return 0;
  return await importActionsInRangeFromFile(file);
}




function scrollItemFirstLineToCenter(el, behavior = "smooth") {
  if (!el) return;
  const targetForCenter = el.matches(".ptt-node")
    ? (el.querySelector(":scope > .ptt-row .ptt-item-meta") || el.querySelector(":scope > .ptt-row") || el)
    : el;

  targetForCenter.scrollIntoView({
    block: "center",
    inline: "nearest",
    behavior
  });
}



function scrollItemFirstLineToCenterTempMarker(el, wrap, behavior = "smooth") {
  if (!el) return;
  const container = wrap || el.closest(".listwrap") || document.querySelector(".listwrap");
  const target = el.matches(".ptt-node")
    ? (el.querySelector(":scope > .ptt-row .ptt-txt") || el.querySelector(":scope > .ptt-row") || el)
    : el;

  const marker = document.createElement("span");
  marker.textContent = "\u200b";
  marker.style.visibility = "hidden";
  marker.style.pointerEvents = "none";

  let markerRect;
  try {
    target.prepend(marker);
    markerRect = marker.getBoundingClientRect();
  } finally {
    marker.remove();
  }

  if (!container) {
    el.scrollIntoView({ block: "center", inline: "nearest", behavior });
    return;
  }

  const wrapRect = container.getBoundingClientRect();
  const offset = (container.clientHeight / 2) - (markerRect.height / 2);
  const targetTop = Math.max(0, container.scrollTop + markerRect.top - wrapRect.top - offset);

  container.scrollTo({ top: targetTop, behavior });
}