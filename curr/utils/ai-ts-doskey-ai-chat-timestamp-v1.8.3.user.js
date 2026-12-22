// ==UserScript==
// @name         AI Chat Timestamp (Direct Pop-Up Draggable Box + Hold Last Text)
// @namespace    https://grok.local/userscripts
// @version      1.8.3
// @description  Draggable timestamp box with pause/resume scanning; starts paused.
// @author       Grok
// @match        https://chatgpt.com/*
// @match        https://chat.openai.com/*
// @match        *://*/*
// @match        https://grok.com/*
// @match        https://x.com/i/grok*
// @match        https://x.com/grok*
// @run-at       document-idle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_addValueChangeListener
// ==/UserScript==

(function () {
  'use strict';

  const ENABLE_TS_DEFAULT = true;
  const ENABLE_BOX_DEFAULT = true;

  // Start paused on every page load. Use the UI button to begin scanning.
  let SCAN_PAUSED = false;

  function gmGet(k, d) {
    try { if (typeof GM_getValue === 'function') return GM_getValue(k, d); } catch (_) {}
    try {
      const raw = localStorage.getItem('ai-chat-flags');
      if (raw) { const o = JSON.parse(raw); if (k in o) return o[k]; }
    } catch (_) {}
    return d;
  }

  function gmSet(k, v) {
    try { if (typeof GM_setValue === 'function') GM_setValue(k, v); } catch (_) {}
    try {
      const o = JSON.parse(localStorage.getItem('ai-chat-flags') || '{}');
      o[k] = v;
      localStorage.setItem('ai-chat-flags', JSON.stringify(o));
    } catch (_) {}
  }

  let ENABLE_TS = !!gmGet('enableTs', ENABLE_TS_DEFAULT);
  let ENABLE_BOX = !!gmGet('enableDraggableBox', ENABLE_BOX_DEFAULT);

  const TS_STORAGE_KEY = 'ai_chat_persistent_timestamps';
  const POS_STORAGE_KEY = 'ai_ts_box_pos';
  const BOX_ID = 'ai-ts-draggable-box';

  let tsStoreCache = null;
  function getStoredTimestamps() {
    if (tsStoreCache) return tsStoreCache;
    try {
      tsStoreCache = JSON.parse(gmGet(TS_STORAGE_KEY, '{}')) || {};
    } catch (_) {
      tsStoreCache = {};
    }
    return tsStoreCache;
  }

  function saveStoredTimestamps(store) {
    tsStoreCache = store;
    gmSet(TS_STORAGE_KEY, JSON.stringify(store));
  }

  function getMessageTimestamp(cid, text) {
    if (!text) return Date.now();
    const key = `${cid}:${text.slice(0, 100)}`;
    const store = getStoredTimestamps();
    if (store[key]) return store[key];

    const now = Date.now();
    store[key] = now;
    saveStoredTimestamps(store);
    return now;
  }

  const host = location.hostname;
  const platform =
    host.includes('gemini') ? 'gemini' :
    host.includes('grok') || host === 'x.com' ? 'grok' :
    (host.includes('chatgpt') || host.includes('openai')) ? 'chatgpt' :
    null;

  function applyBaseBoxCss(box, pos) {
    const left = pos && typeof pos.left === 'number' ? `${pos.left}px` : 'auto';
    const right = pos && typeof pos.left === 'number' ? 'auto' : '18px';
    const top = pos && typeof pos.top === 'number' ? `${pos.top}px` : '72px';

    box.style.cssText = [
      'position:fixed',
      `top:${top}`,
      `left:${left}`,
      `right:${right}`,
      'z-index:2147483647',
      'min-width:240px',
      'max-width:360px',
      'background:rgba(24,24,28,0.92)',
      'color:#ffffff',
      'padding:10px 12px',
      'border-radius:8px',
      'font:12px/1.4 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace',
      'box-shadow:0 4px 16px rgba(0,0,0,0.45)'
    ].join(';');
  }

  function makeDraggable(box, handle) {
    let dragging = false;
    let startX = 0, startY = 0, origLeft = 0, origTop = 0;

    handle.addEventListener('pointerdown', (e) => {
      // Do not initiate dragging from the Pause/Resume button.
      if (e.target.closest(`#${BOX_ID}-pause`)) return;
      if (e.button !== 0) return;
      dragging = true;
      handle.setPointerCapture(e.pointerId);
      const rect = box.getBoundingClientRect();
      startX = e.clientX;
      startY = e.clientY;
      origLeft = rect.left;
      origTop = rect.top;
      box.style.right = 'auto';
      box.style.bottom = 'auto';
      box.style.left = `${origLeft}px`;
      box.style.top = `${origTop}px`;
      e.preventDefault();
    });

    handle.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const maxLeft = Math.max(0, window.innerWidth - box.offsetWidth);
      const maxTop = Math.max(0, window.innerHeight - box.offsetHeight);
      const nextLeft = Math.min(maxLeft, Math.max(0, origLeft + (e.clientX - startX)));
      const nextTop = Math.min(maxTop, Math.max(0, origTop + (e.clientY - startY)));
      box.style.left = `${Math.round(nextLeft)}px`;
      box.style.top = `${Math.round(nextTop)}px`;
    });

    const endDrag = (e) => {
      if (!dragging) return;
      dragging = false;
      try { handle.releasePointerCapture(e.pointerId); } catch (_) {}
      gmSet(POS_STORAGE_KEY, JSON.stringify({
        left: parseInt(box.style.left, 10) || 18,
        top: parseInt(box.style.top, 10) || 72
      }));
    };

    handle.addEventListener('pointerup', endDrag);
    handle.addEventListener('pointercancel', endDrag);
  }

  function ensureBox() {
    let box = document.getElementById(BOX_ID);
    if (!box) {
      box = document.createElement('div');
      box.id = BOX_ID;
      let savedPos = null;
      try { savedPos = JSON.parse(gmGet(POS_STORAGE_KEY, 'null')); } catch (_) {}
      applyBaseBoxCss(box, savedPos);

      const header = document.createElement('div');
      header.id = `${BOX_ID}-header`;
      header.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;cursor:move;font-weight:bold;margin-bottom:6px;user-select:none;color:#7dd3fc;';

      const headerTitle = document.createElement('span');
      headerTitle.id = `${BOX_ID}-header-title`;
      headerTitle.textContent = 'Last Ask TS (0)';

      const pauseBtn = document.createElement('button');
      pauseBtn.id = `${BOX_ID}-pause`;
      pauseBtn.type = 'button';
      pauseBtn.textContent = SCAN_PAUSED ? 'Resume' : 'Pause';
      pauseBtn.style.cssText = 'flex:none;cursor:pointer;border:1px solid #64748b;border-radius:4px;background:#334155;color:white;padding:2px 8px;font:11px sans-serif;';
      pauseBtn.addEventListener('pointerdown', e => e.stopPropagation());
      pauseBtn.addEventListener('click', e => {
        e.stopPropagation();
        setScanPaused(!SCAN_PAUSED);
      });

      const body = document.createElement('div');
      body.id = `${BOX_ID}-body`;
      body.style.cssText = 'max-height:220px;overflow-y:auto;white-space:pre-wrap;word-break:break-word;';
      body.textContent = 'Paused — press Resume to scan visible user messages.';

      header.appendChild(headerTitle);
      header.appendChild(pauseBtn);
      box.appendChild(header);
      box.appendChild(body);
      makeDraggable(box, header);
    }

    const parent = document.body || document.documentElement;
    if (parent && box.parentElement !== parent) {
      parent.appendChild(box);
    }
    return box;
  }

  function pad(n) { return String(n).padStart(2, '0'); }

  function formatStamp(d) {
    let dateObj = d instanceof Date ? d : new Date(Number(d) || d);
    if (isNaN(dateObj.getTime())) dateObj = new Date();
    return `${dateObj.getFullYear()}-${pad(dateObj.getMonth() + 1)}-${pad(dateObj.getDate())} ${pad(dateObj.getHours())}:${pad(dateObj.getMinutes())}:${pad(dateObj.getSeconds())}`;
  }

  function isInViewport(el) {
    if (!el || !el.isConnected) return false;
    const rect = el.getBoundingClientRect();
    return (
      rect.width > 0 &&
      rect.height > 0 &&
      rect.bottom > 0 &&
      rect.top < window.innerHeight
    );
  }

  function queryAllDeep(selector, root = document) {
    const out = [];
    const seen = new Set();
    const visit = (node) => {
      if (!node || seen.has(node)) return;
      seen.add(node);
      if (node.querySelectorAll) {
        try { node.querySelectorAll(selector).forEach((el) => out.push(el)); } catch (_) {}
      }
      const kids = node.querySelectorAll ? node.querySelectorAll('*') : [];
      for (const el of kids) {
        if (el.shadowRoot) visit(el.shadowRoot);
      }
      if (node.shadowRoot) visit(node.shadowRoot);
    };
    visit(root);
    return out;
  }

  function queryUserMessages() {
    const found = [];
    if (platform === 'chatgpt') {
      found.push(...queryAllDeep('[data-message-author-role="user"]'));
      found.push(...queryAllDeep('.user-message-bubble-color'));
      found.push(...queryAllDeep('[data-user-message-bubble]'));
    } else if (platform === 'gemini') {
      found.push(...queryAllDeep('.query-text'));
      found.push(...queryAllDeep('user-query'));
    } else {
      found.push(...queryAllDeep('[data-message-author-role="user"]'));
      found.push(...queryAllDeep("[data-testid='user-message']"));
      found.push(...queryAllDeep('mat-card.from-user-message-card-content'));
    }

    const unique = [...new Set(found)].filter((el) => el instanceof HTMLElement);
    return unique.filter((el) => !unique.some((other) => other !== el && el.contains(other)));
  }

  function messageText(el) {
    if (!el) return '';
    return (el.innerText || el.textContent || '')
      .replace(/\u00a0/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function getConversationId() {
    const path = location.pathname || '';
    let m;
    if (platform === 'chatgpt') m = path.match(/\/c\/([^/?#]+)/i);
    else if (platform === 'gemini') m = path.match(/\/(?:app|chat)\/([^/?#]+)/i);
    else if (platform === 'grok') m = path.match(/\/(?:chat|c|conversation)\/([^/?#]+)/i);
    if (m && m[1] !== 'app') return m[1];

    const q = new URLSearchParams(location.search);
    for (const key of ['chat', 'cid', 'conversation', 'c']) {
      if (q.get(key)) return q.get(key);
    }
    return path || 'default';
  }

  const seenAlerts = new WeakSet();
  let lastLines = null;

  function setScanPaused(paused) {
    SCAN_PAUSED = !!paused;

    const btn = document.getElementById(`${BOX_ID}-pause`);
    if (btn) btn.textContent = SCAN_PAUSED ? 'Resume' : 'Pause';

    if (SCAN_PAUSED) {
      const title = document.getElementById(`${BOX_ID}-header-title`);
      if (title) title.textContent = `Paused Ask TS (${lastLines ? lastLines.length : 0})`;
      return; // Preserve the current display; do not perform a scan.
    }

    updateViewportBox(); // Resume with an immediate fresh scan.
  }

  function updateViewportBox() {
    if (!ENABLE_TS || !ENABLE_BOX) {
      document.getElementById(BOX_ID)?.remove();
      return;
    }

    const box = ensureBox();
    if (SCAN_PAUSED) {
      // Keep the box and its last displayed contents intact while paused.
      const title = document.getElementById(`${BOX_ID}-header-title`);
      if (title) title.textContent = `Paused Ask TS (${lastLines ? lastLines.length : 0})`;
      return;
    }

    const headerTitle = document.getElementById(`${BOX_ID}-header-title`);
    const bodyEl = document.getElementById(`${BOX_ID}-body`);

    const visibleElements = queryUserMessages().filter(isInViewport);
    const cid = getConversationId();
    const lines = [];

    visibleElements.forEach((el, idx) => {
      const text = messageText(el);
      if (!text) return;
      const ts = getMessageTimestamp(cid, text);

      if (!seenAlerts.has(el)) {
        seenAlerts.add(el);
        if (typeof myalert === 'function') {
          myalert(-1, '\n[ASK]', formatStamp(ts), text.slice(0, 50));
        }
      }

      const snippet = text.slice(0, 38) + (text.length > 38 ? '…' : '');
      lines.push(`[${idx + 1}] ${formatStamp(ts)}  ${snippet}`);
    });

    if (lines.length > 0) {
      lastLines = lines;
    }

    const displayLines = lastLines || [];
    if (headerTitle) {
      headerTitle.textContent =
        visibleElements.length > 0
          ? `Visible Ask TS (${lines.length})`
          : `Held Ask TS (${displayLines.length})`;
    }
    if (bodyEl && displayLines.length > 0) {
      bodyEl.textContent = displayLines.join('\n');
    }
  }

  function setBoxEnabled(enabled) {
    ENABLE_BOX = !!enabled;
    gmSet('enableDraggableBox', ENABLE_BOX);
    updateViewportBox();
  }

  if (typeof GM_registerMenuCommand === 'function') {
    GM_registerMenuCommand('Toggle draggable TS box', () => setBoxEnabled(!ENABLE_BOX));
    GM_registerMenuCommand('Reset draggable TS box position', () => {
      gmSet(POS_STORAGE_KEY, 'null');
      const box = document.getElementById(BOX_ID);
      if (box) applyBaseBoxCss(box, null);
    });
    GM_registerMenuCommand('Toggle timestamps on/off', () => {
      ENABLE_TS = !ENABLE_TS;
      gmSet('enableTs', ENABLE_TS);
      updateViewportBox();
    });
    GM_registerMenuCommand('Resume timestamp scanning', () => setScanPaused(false));
    GM_registerMenuCommand('Pause timestamp scanning', () => setScanPaused(true));
  }

  let mutTimer = null;
  const observer = new MutationObserver((mutations) => {
    const box = document.getElementById(BOX_ID);
    if (box && mutations.every((m) => box.contains(m.target))) return;
    if (SCAN_PAUSED) return;
    clearTimeout(mutTimer);
    mutTimer = setTimeout(updateViewportBox, 100);
  });
  observer.observe(document.body || document.documentElement, {
    childList: true,
    subtree: true
  });

  window.addEventListener('scroll', () => {
    if (!SCAN_PAUSED) updateViewportBox();
  }, { passive: true, capture: true });

  window.addEventListener('resize', () => {
    if (!SCAN_PAUSED) updateViewportBox();
  }, { passive: true });

  if (ENABLE_TS && ENABLE_BOX) {
    ensureBox();
  }
  updateViewportBox();

  if (typeof GM_addValueChangeListener === 'function') {
    GM_addValueChangeListener('enableDraggableBox', (_k, _old, newVal) => setBoxEnabled(!!newVal));
    GM_addValueChangeListener('enableTs', (_k, _old, newVal) => {
      ENABLE_TS = !!newVal;
      updateViewportBox();
    });
  }

  console.log('[AI Chat TS] v1.8.3 loaded — starts paused; press Resume to scan.');
})();
