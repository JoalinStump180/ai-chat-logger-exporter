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
