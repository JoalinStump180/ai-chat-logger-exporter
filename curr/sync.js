const params = new URLSearchParams(location.search);
const tabId = Number(params.get("tabId") || 0);
const from = Math.max(1, parseInt(params.get("from") || "1", 10));
const to = Math.max(from, parseInt(params.get("to") || "10", 10));

const $ = (id) => document.getElementById(id);
$("closeBtn").onclick = () => window.close();

let sessions = [];
let platform = "";
let token = "";
let account = "";
let currentFetcher = "";
let activePagePlatform = "";

function sendTab(msg) {
  return new Promise((resolve, reject) => {
    if (!tabId) return reject(new Error("no tabId — open Sync from the popup while an AI tab is active"));
    chrome.tabs.sendMessage(tabId, msg, (res) => {
      if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
      else resolve(res);
    });
  });
}

function sendBg(msg) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(msg, (res) => {
      if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
      else resolve(res);
    });
  });
}

function paint() {
  $("rows").innerHTML = sessions.map((s, i) => `
    <div class="item" data-i="${i}">
      <label title="log asks"><input type="checkbox" class="ck-ask" ${s.logAsk ? "checked" : ""} /> ask</label>
      <label title="log answers"><input type="checkbox" class="ck-ans" ${s.logAnswer ? "checked" : ""} /> answer</label>
      <div>
        <div class="title">${esc(s.n + ". " + (s.title || s.id))}</div>
        <div class="url">${esc(s.url || s.id)}</div>
      </div>
      <div class="st ${s.cls || ""}" id="st-${i}">${esc(s.status || "")}</div>
    </div>`).join("") || "<div class='item'>No sessions in this range.</div>";
  $("rows").querySelectorAll(".item").forEach((el) => {
    const i = Number(el.dataset.i);
    el.querySelector(".ck-ask")?.addEventListener("change", (e) => { sessions[i].logAsk = e.target.checked; });
    el.querySelector(".ck-ans")?.addEventListener("change", (e) => { sessions[i].logAnswer = e.target.checked; });
  });
}


function fillPlatformPick() {
  const sel = $("platformPick");
  if (!sel) return;
  const builtins = ["chatgpt", "gemini", "grok", "favorites", "recycle"];
  chrome.storage.local.get("sideRoutes", function (bag) {
    const routes = Array.isArray(bag.sideRoutes) ? bag.sideRoutes : [];
    sel.innerHTML = '<option value="">— pick a bag / route —</option>';
    builtins.forEach(function (id) {
      const opt = document.createElement("option");
      opt.value = id;
      opt.textContent = id;
      sel.appendChild(opt);
    });
    routes.forEach(function (item) {
      if (!item || !item.id) return;
      const opt = document.createElement("option");
      opt.value = item.id;
      opt.textContent = (item.name || item.id) + "  (" + item.id + ")";
      sel.appendChild(opt);
    });
  });
}
fillPlatformPick();
if ($("platformPick")) {
  $("platformPick").addEventListener("change", function () {
    if (this.value) $("platformBox").value = this.value;
  });
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function setStatus(i, text, cls) {
  sessions[i].status = text;
  sessions[i].cls = cls || "";
  const el = document.getElementById("st-" + i);
  if (el) {
    el.textContent = text;
    el.className = "st " + (cls || "");
  }
}

async function loadSessions() {
  try {
    $("meta").textContent = "Listing sessions…";
    const res = await sendTab({ type: "list-sessions", to, fetcher: currentFetcher || undefined });
    if (!res || !res.ok) throw new Error((res && res.error) || "list failed");
    platform = res.platform || currentFetcher || "";
    token = res.token || "";
    account = res.account || "";
    const sliced = (res.rows || []).slice(from - 1, to);
    sessions = sliced.map((row, idx) => ({
      ...row,
      n: from + idx,
      logAsk: true,
      logAnswer: true,
      status: "ready",
      cls: ""
    }));
    $("meta").textContent = `${platform} · range ${from}:${to} · ${sessions.length} chat(s)` + (account ? " · " + account : "");
    paint();
  } catch (err) {
    $("meta").textContent = "Detect failed: " + err.message +
      " — keep the AI tab (Grok / ChatGPT) focused, reload that tab after loading the extension, then Sync again.";
  }
}

async function initFetchers() {
  const sel = $("fetcherPick");
  try {
    const res = await sendTab({ type: "get-fetchers" });
    if (!res || !res.ok) throw new Error((res && res.error) || "get-fetchers failed");
    const list = res.fetchers || [];
    activePagePlatform = res.sitePlatform || res.platform || "";
    sel.innerHTML = "";
    if (!list.length) {
      sel.innerHTML = '<option value="">— no fetchers registered —</option>';
      return;
    }
    list.forEach(function (f) {
      const opt = document.createElement("option");
      opt.value = f.id;
      opt.textContent = f.label || f.id;
      sel.appendChild(opt);
    });
    // prefer suggested, else first
    const preferred = res.suggested && list.some(f => f.id === res.suggested) ? res.suggested : list[0].id;
    sel.value = preferred;
    currentFetcher = preferred;
    if (activePagePlatform === "gemini") {
      $("titleDiscoveryMode").value = "dom";
      updateTitleDiscoveryControls();
    }
  } catch (err) {
    if (sel) sel.innerHTML = '<option value="">— fetchers unavailable —</option>';
    console.warn("initFetchers", err);
  }
}

(async () => {
  await initFetchers();
  await loadSessions();
})();

if ($("fetcherPick")) {
  $("fetcherPick").addEventListener("change", function () {
    currentFetcher = this.value;
    loadSessions();
  });
}

$("logBtn").onclick = async () => {
  $("logBtn").disabled = true;
  $("foot").textContent = "logging…";
  let done = 0;
  for (let i = 0; i < sessions.length; i++) {
    const s = sessions[i];
    if (!s.logAsk && !s.logAnswer) {
      setStatus(i, "skipped", "");
      done++;
      continue;
    }
    setStatus(i, "fetching…", "run");
    try {
      const pack = await sendTab({ type: "fetch-session", id: s.id, token, fetcher: currentFetcher || undefined });
      if (!pack || !pack.ok) throw new Error((pack && pack.error) || "fetch failed");
      setStatus(i, "writing…", "run");
      const chosen = ($("platformBox") && $("platformBox").value.trim()) || platform;
      const saved = await sendBg({
        type: "import-turns",
        platform: chosen,
        conversationId: s.id,
        url: pack.url || s.url,
        title: pack.title || s.title,
        account,
        logAsk: s.logAsk,
        logAnswer: s.logAnswer,
        overwriteText: !!document.getElementById("overwriteText")?.checked,
        turns: pack.turns || []
      });
      if (!saved || saved.error) throw new Error(saved && saved.error || "db write failed");
      setStatus(i, `ok  +${saved.asksAdded || 0} ask / +${saved.answersAdded || 0} ans  (total ${saved.askTotal}/${saved.answerTotal})`, "ok");
    } catch (err) {
      setStatus(i, "error: " + err.message, "err");
    }
    done++;
    $("foot").textContent = done + " / " + sessions.length;
  }
  $("foot").textContent = "all items finished — window stays open";
  $("logBtn").disabled = false;
};

// --------------------------------------------------
// Bulk title-prefix wizard. Discovery and mutation are
// deliberately separate from the existing manual logger.
// --------------------------------------------------
const titleReviewRows = [];
const titleWizardStatus = (text) => { $("titleWizardStatus").textContent = text || ""; };

function localDateInputValue(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

(function initTitleWizardDates() {
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth(), 1);
  $("titleDateFrom").value = localDateInputValue(first);
  $("titleDateTo").value = localDateInputValue(now);
})();

function updateTitleDiscoveryControls() {
  const isDom = $("titleDiscoveryMode").value === "dom";
  $("dateFromWrap").style.display = isDom ? "none" : "flex";
  $("dateToWrap").style.display = isDom ? "none" : "flex";
  $("simulateScrollWrap").style.display = isDom ? "block" : "none";
}
$("titleDiscoveryMode").addEventListener("change", updateTitleDiscoveryControls);
updateTitleDiscoveryControls();

function renderTitleReview() {
  const root = $("titleReview");
  root.innerHTML = "";
  let selectedCount = 0;
  titleReviewRows.forEach((row, index) => {
    const eligible = row.matched && row.beforeTitle !== row.afterTitle && (!row.titleLocked || $("overrideTitleLocks").checked);
    if (row.selected && eligible) selectedCount++;
    const item = document.createElement("div");
    item.className = "review-row";
    const check = document.createElement("input");
    check.type = "checkbox";
    check.checked = !!row.selected;
    check.disabled = !eligible;
    check.title = !row.matched ? "No matching chat row in the selected bag" : (row.titleLocked && !$("overrideTitleLocks").checked ? "Locked — enable override to select" : "Select this title update");
    check.addEventListener("change", () => { row.selected = check.checked; renderTitleReview(); });
    const body = document.createElement("div");
    const before = document.createElement("div");
    before.className = "before";
    before.textContent = row.beforeTitle || "(untitled)";
    const after = document.createElement("div");
    after.className = "after";
    after.textContent = "→ " + (row.afterTitle || "(empty)");
    const detail = document.createElement("div");
    detail.className = "detail";
    detail.textContent = `${row.platform} · ${row.conversationId}`;
    body.append(before, after, detail);
    const status = document.createElement("div");
    status.className = "review-status" + (row.titleLocked ? " locked" : "");
    status.textContent = !row.matched ? "Not in selected bag" : (row.beforeTitle === row.afterTitle ? "In bag · no change" : (row.titleLocked ? "In bag · locked" : "In selected bag"));
    item.append(check, body, status);
    root.appendChild(item);
  });
  $("titleReviewCount").textContent = `${titleReviewRows.length} discovered · ${titleReviewRows.filter(r => r.matched).length} found in selected bag · ${selectedCount} selected`;
  $("applyTitlesBtn").disabled = selectedCount === 0;
}

$("overrideTitleLocks").addEventListener("change", () => {
  if (!$("overrideTitleLocks").checked) {
    titleReviewRows.forEach((row) => { if (row.titleLocked) row.selected = false; });
  }
  renderTitleReview();
});

$("selectAllTitles").addEventListener("click", () => {
  const override = $("overrideTitleLocks").checked;
  titleReviewRows.forEach((row) => { row.selected = !!row.matched && row.beforeTitle !== row.afterTitle && (!row.titleLocked || override); });
  renderTitleReview();
});
$("selectNoTitles").addEventListener("click", () => {
  titleReviewRows.forEach((row) => { row.selected = false; });
  renderTitleReview();
});

$("discoverTitlesBtn").addEventListener("click", async () => {
  const prefix = $("titlePrefix").value;
  if (!prefix.trim()) { titleWizardStatus("Enter a prefix first."); $("titlePrefix").focus(); return; }
  const mode = $("titleDiscoveryMode").value;
  const btn = $("discoverTitlesBtn");
  btn.disabled = true;
  $("titleReviewWrap").hidden = true;
  titleWizardStatus("Discovering conversations…");
  try {
    const request = {
      type: "discover-title-candidates",
      mode,
      fetcher: currentFetcher || undefined,
      simulateScroll: mode === "dom" && $("simulateScroll").checked
    };
    // Dates are meaningful only for API listing (last activity); DOM mode is
    // intentionally independent of the date controls.
    if (mode !== "dom") {
      request.dateFrom = $("titleDateFrom").value;
      request.dateTo = $("titleDateTo").value;
    }
    const discovered = await sendTab(request);
    if (!discovered || !discovered.ok) throw new Error(discovered && discovered.error || "Discovery failed");
    const candidates = discovered.rows || [];
    if (!candidates.length) {
      if (mode === "dom") {
        throw new Error("No recognizable conversation links were found in the current page/sidebar. Make sure the conversation list is visible; enable simulated scrolling to discover more entries.");
      }
      throw new Error("No conversations found in the selected last-activity date range.");
    }
    const targetPlatform = ($("platformBox") && $("platformBox").value.trim()) || discovered.platform || platform;
    const preview = await sendBg({
      type: "preview-bulk-conversation-titles",
      platform: targetPlatform,
      prefix,
      candidates
    });
    if (!preview || !preview.ok) throw new Error(preview && preview.error || "Could not build title preview");
    titleReviewRows.splice(0, titleReviewRows.length, ...(preview.rows || []).map((row) => ({ ...row })));
    $("titleReviewWrap").hidden = false;
    renderTitleReview();
    const matched = titleReviewRows.filter(r => r.matched).length;
    titleWizardStatus(`${candidates.length} discovered · ${matched} found in selected bag · ${preview.bagRowCount ?? "?"} local chat row(s) in bag · target: ${targetPlatform}`);
  } catch (err) {
    titleWizardStatus("Error: " + err.message);
  } finally {
    btn.disabled = false;
  }
});

$("applyTitlesBtn").addEventListener("click", async () => {
  const selected = titleReviewRows.filter((row) => row.selected && row.matched && row.beforeTitle !== row.afterTitle && (!row.titleLocked || $("overrideTitleLocks").checked));
  if (!selected.length) return;
  if (!confirm(`Apply title changes to ${selected.length} local conversation(s)?`)) return;
  const btn = $("applyTitlesBtn");
  btn.disabled = true;
  titleWizardStatus("Applying title changes…");
  try {
    const result = await sendBg({
      type: "apply-bulk-conversation-titles",
      overrideLocked: $("overrideTitleLocks").checked,
      rows: selected.map((row) => ({ convKey: row.convKey, recordId: row.recordId, expectedTitle: row.beforeTitle, title: row.afterTitle }))
    });
    if (!result || !result.ok) throw new Error(result && result.error || "Bulk update failed");
    titleWizardStatus(`Finished: ${result.updated} updated · ${result.skipped} skipped · ${result.conflicts} conflicts · ${result.missing} missing`);
    // Refresh the preview from the applied results so the next run is not based on stale titles.
    const updatedByKey = new Map((result.results || []).filter(r => r.status === "updated").map(r => [r.convKey, r.title]));
    titleReviewRows.forEach((row) => {
      if (updatedByKey.has(row.convKey)) {
        row.beforeTitle = updatedByKey.get(row.convKey);
        row.afterTitle = row.beforeTitle;
        row.selected = false;
      }
    });
    renderTitleReview();
  } catch (err) {
    titleWizardStatus("Error: " + err.message);
  } finally {
    btn.disabled = false;
  }
});
