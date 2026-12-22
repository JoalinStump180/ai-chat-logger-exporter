// ==UserScript==
// @name         YouTube Title Modifier + yttitle toggle version 2 ---debounce worked , but yt does not allow button
// @namespace    http://tampermonkey.net/
// @version      0.5
// @description  Modify YouTube page title + secret "yttitle" button that shows live updateTitle count
// @author       Your Name
// @match        *://*/*
// @grant        none
// @run-at       document-start
// ==/UserScript==

(function() {
    'use strict';
        var currentURL='currurl';
var lastURL='lasturl';

try{



const DEBUG_LOG = false;
const DEBUG_WARN = false;
const DEBUG_ERR = false;

const LOG = (...args) => {
  if (DEBUG_LOG) console.log('%c[YTMOD]', 'color:#0af;font-weight:bold', ...args);
};

const WARN = (...args) => {
  if (DEBUG_WARN) console.warn('%c[YTMOD]', 'color:orange;font-weight:bold', ...args);
};

const ERR = (...args) => {
  if (DEBUG_ERR) console.error('%c[YTMOD]', 'color:red;font-weight:bold', ...args);
};
    LOG('script evaluating…');

    // ===== Pause when mouse is over certain elements =====
    let isPaused = false;
    //'ytd-player',
        //'yt-thumbnail-view-model',
    const PAUSE_KEYWORDS = [
        
        'progress-bar'
    ];

    function isInsidePauseZone(el) {
        if (!el || !(el instanceof Element)) return false;

        let current = el;
        while (current && current !== document.documentElement) {
            const tag = (current.tagName || "").toLowerCase();
            const id = (current.id || "").toLowerCase();
            const className = typeof current.className === 'string' ? current.className.toLowerCase() : "";

            for (const keyword of PAUSE_KEYWORDS) {
                const kw = keyword.toLowerCase();
                if (tag.includes(kw) || id.includes(kw) || className.includes(kw)) {
                    return true;
                }
            }

            current = current.parentElement || (current.getRootNode && current.getRootNode().host);
        }
        return false;
    }

    document.addEventListener('mouseover', (e) => {
        if (isInsidePauseZone(e.target)) {
            isPaused = true;
        } else isPaused = false;
    }, true);

    if (0) document.addEventListener('mouseout', (e) => {
        if (isInsidePauseZone(e.target)) {
            if (!isInsidePauseZone(e.relatedTarget)) {
                isPaused = false;
            }
        }
    }, true);
    // =====================================================


        var myaccountprefix = "myaccount - ";
    var lastprefix = "";
const PREFIX_RULES = [
    { prefix: "hol - ",    patterns: ["kuraki mai", "holptbjdd", "nile farcell"] },
    { prefix: "martin - ", patterns: ["martin guptile", "guptilemartin"] },
    { prefix: "archi - ",  patterns: ["nathan lowry", "archibald flowers","archibaldflowers"] },
    { prefix: "mpa - ",  patterns: ["mpa mithiya", "mia mpa"] },
    { prefix: "hiram - ",  patterns: ["hiram"] },
    { prefix: "archi - ",  patterns: ["nathan lowry", "archibald flowers","archibaldflowers"] },
    { prefix: "archi - ",  patterns: ["nathan lowry", "archibald flowers","archibaldflowers"] }

];

function getEarliestPrefix() {
    let bodyText = "";
    try {
        bodyText = (document.body?.textContent || "").toLowerCase();
    } catch {
        bodyText = "";
    }
    const urlText = window.location.href.toLowerCase();

    let bestIndex = Infinity;
    let matchedPrefix = null;

    for (const rule of PREFIX_RULES) {
        for (const rawPattern of rule.patterns) {
            const pattern = rawPattern.toLowerCase();

            // Check earliest occurrence in body text and URL
            const bodyIdx = bodyText ? bodyText.indexOf(pattern) : -1;
            const urlIdx = urlText.indexOf(pattern);

            const candidates = [bodyIdx, urlIdx].filter((idx) => idx !== -1);
            if (candidates.length === 0) continue;

            const earliestForPattern = Math.min(...candidates);
            if (earliestForPattern < bestIndex) {
                bestIndex = earliestForPattern;
                matchedPrefix = rule.prefix;
            }
        }
    }

    return matchedPrefix;
}

function refreshPrefix() {
    lastprefix = myaccountprefix;
    const nextPrefix = getEarliestPrefix();
    if (nextPrefix !== null) {
        myaccountprefix = nextPrefix;
    }
}

    function getShortsUploader2() {
        const shortsLink = document.querySelector('a[href*="/@"][href*="/shorts"]');
        const watchPageLink = document.querySelector('#owner #channel-name a[href^="/@"], #owner #channel-name a[href^="/channel/"]');
        const targetLink = shortsLink || watchPageLink;

        if (!targetLink) return null;

        const href = targetLink.getAttribute('href');
        const match = href.match(/(@[^/?#]+|\/channel\/[a-zA-Z0-9_-]+)/);
        return match ? match[0] : null;
    }

    function sanitizeWindowsFilename(filename) {
        return filename;
    }

    if (!String.prototype.sanitizeWindowsFilename) {
        Object.defineProperty(String.prototype, 'sanitizeWindowsFilename', {
            value: function() {
                return sanitizeWindowsFilename(this.toString());
            },
            enumerable: false,
            writable: true,
            configurable: true
        });
    }

    // ===== Run counter + IndexedDB =====
    const runStats = {
        url: '',
        count: 0,
        lastRun: 0
    };

    const DB_NAME = 'YTTitleMonitor';
    const DB_VERSION = 1;
    const STORE_NAME = 'lowRunUrls';
    let dbPromise = null;

    function openDB() {
        if (dbPromise) return dbPromise;
        dbPromise = new Promise((resolve, reject) => {
            const req = indexedDB.open(DB_NAME, DB_VERSION);
            req.onupgradeneeded = (e) => {
                const db = e.target.result;
                if (!db.objectStoreNames.contains(STORE_NAME)) {
                    const store = db.createObjectStore(STORE_NAME, { keyPath: 'id', autoIncrement: true });
                    store.createIndex('url', 'url', { unique: false });
                    store.createIndex('timestamp', 'timestamp', { unique: false });
                }
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
        return dbPromise;
    }

    async function logLowRunUrl(url, count) {
        try {
            const db = await openDB();
            const tx = db.transaction(STORE_NAME, 'readwrite');
            const store = tx.objectStore(STORE_NAME);
            store.add({
                url,
                count,
                timestamp: Date.now(),
                date: new Date().toISOString()
            });
            LOG('Logged low-run URL to IndexedDB:', url, `(${count} runs)`);
        } catch (err) {
            ERR('IndexedDB write failed:', err);
        }
    }

    function updateButtonCount() {
        if (logButton) {
            logButton.textContent = `YT Logs (${runStats.count})`;
        }
    }

    function trackRun() {
        const currentUrl = location.href.split('&')[0];

        if (runStats.url !== currentUrl) {
            if (runStats.url && runStats.count < 3) {
                WARN(`updateTitle ran only ${runStats.count} time(s):`, runStats.url);
                logLowRunUrl(runStats.url, runStats.count);
            }
            runStats.url = currentUrl;
            runStats.count = 0;
            LOG('URL changed, reset count. New URL:', currentUrl);
        }

        runStats.count++;
        runStats.lastRun = Date.now();
        updateButtonCount();

        if (runStats.count === 1) {
            setTimeout(() => {
                if (runStats.url === currentUrl && runStats.count < 3) {
                    WARN(`Still only ${runStats.count} run(s) after 8s:`, currentUrl);
                    logLowRunUrl(currentUrl, runStats.count);
                }
            }, 8000);
        }
    }
    // ===================================

    function updateTitle() {
        //if (isPaused) return;

        //myalert(2, `in updateTitle, myaccountprefix is ${myaccountprefix}`);
         lastURL=currentURL;
        try {
            trackRun();

            if (isPaused) {
                LOG('updateTitle skipped (paused)');
                return;
            }

              currentURL = window.location.href;
            const date = new Date();
            const year = date.getFullYear();
            const month = String(date.getMonth() + 1).padStart(2, '0');
            const day = String(date.getDate()).padStart(2, '0');
            const formattedDate = `${year}${month}${day}`;
            const formattedTime = 'time' +
                String(date.getHours()).padStart(2, '0') +
                String(date.getMinutes()).padStart(2, '0') +
                String(date.getSeconds()).padStart(2, '0');

            const uploaderElement = document.querySelector('h3#title.style-scope.ytd-video-description-infocards-section-renderer');
            const title3 = document.querySelector('title')?.textContent.trim() ?? "";

            refreshPrefix();
            if (lastprefix && myaccountprefix) {
                document.title = document.title.replaceAll(lastprefix, myaccountprefix);
            }

            if (window.location.href.includes('youtube.com')) {
                if (!document.title.includes(myaccountprefix)) {
                    if (window.location.href.includes('/watch') || window.location.href.includes('youtube.com/short')) {
                        const title1 = document.querySelector('h1.ytd-watch-metadata')?.textContent.trim() ?? "";
                        const title2 = document.querySelector('yt-dynamic-text-view-model.ytPageHeaderViewModelTitle:nth-child(2) > h1:nth-child(1)')?.textContent.trim() ?? "";
                        const uploader1 = decodeURI(uploaderElement?.textContent.slice(0, 25) ?? "");
                        let uploader2 = decodeURI(getShortsUploader2() ?? "");

                        if (window.location.href.includes('/watch')) {
                           if (lastURL!==currentURL||!document.title.includes('@')) document.title = `${formattedDate} ${formattedTime} ${myaccountprefix} ${uploader1}${uploader2} ----${title1}[${formattedDate}]   ${currentURL}`.sanitizeWindowsFilename();
                        }
                        if (window.location.href.includes('youtube.com/short')) {
                          if (1) {
                              uploader2 = decodeURI(getShortsUploader2() ?? "");
                              document.title = `${uploader2} ---- ${title2}[${formattedDate}]   ${currentURL}`.sanitizeWindowsFilename();

                          }
                        }
                    } else if (window.location.href.includes('www.youtube.com/@') || window.location.href.includes('www.youtube.com/channel')) {
                        let uploader2 = decodeURI(getShortsUploader2() ?? "");
                        if (!document.title.includes('playlist') && !document.title.includes('ytc_usermainpage')) {
                            const t = document.querySelector('title');
                            if (t) {
                               if (lastURL!==currentURL||!document.title.includes('----'))  document.title = ` ${uploader2} ----${t.textContent} + ytc_usermainpage  ${formattedDate}   ${currentURL}`.sanitizeWindowsFilename();
                            }
                        }
                    } else {
                        let uploader2 = decodeURI(getShortsUploader2() ?? "");
                       if (lastURL!==currentURL||!document.title.includes('----'))  document.title =  ` ${uploader2}----${title3}  ${myaccountprefix}${formattedDate}   ${currentURL}`.sanitizeWindowsFilename();
                    }
                }
            }

            if (!window.location.href.includes('youtube.com')) {
                if (window.location.href.includes('google.com') ||
                    window.location.href.includes('gmail.com') ||
                    window.location.href.includes('bing.com') ||
                    window.location.href.includes('grok.com') ||
                    window.location.href.includes('claude.ai') ||
                    window.location.href.includes('taobao.com') ||
                    window.location.href.includes('chatgpt.com')) {
                    if (!document.title.includes(myaccountprefix)) {
                       if (lastURL!==currentURL||!document.title.includes('----'))  document.title = `${myaccountprefix} ---- ${document.title} ${currentURL}`;
                    }
                } else {
                    if (!document.title.includes(formattedDate)) {
                       if (lastURL!==currentURL||!document.title.includes('----'))  document.title = `${title3} ytc_none ---- ${formattedDate} ${formattedTime}  ${currentURL}`.sanitizeWindowsFilename();
                    }
                }
            }
        } catch (err) {
            ERR('updateTitle error:', err);
        }
    }

    // ===== Secret toggle button: type "yttitle" =====
    let keyBuffer = '';
    let logButton = null;
    let keyListenerAttached = false;
    let lastKey = '';
    let lastKeyTime = 0;

    function createLogButton() {
        if (logButton) {
            LOG('createLogButton: already exists');
            return;
        }

        LOG('createLogButton: creating…');
        logButton = document.createElement('button');
        logButton.textContent = `YT Logs (${runStats.count})`;
        logButton.id = 'yt-title-log-btn';
        logButton.style.cssText = `
            position: fixed !important;
            right: 8px !important;
            top: 8px !important;
            z-index: 2147483647 !important;
            padding: 6px 12px !important;
            background: #111 !important;
            color: #fff !important;
            border: none !important;
            border-radius: 4px !important;
            font: 12px/1.2 sans-serif !important;
            cursor: pointer !important;
            opacity: 0.9 !important;
            box-shadow: 0 2px 6px rgba(0,0,0,.4) !important;
        `;

        logButton.addEventListener('click', async () => {
            LOG('button clicked');
            try {
                const db = await openDB();
                const tx = db.transaction(STORE_NAME, 'readonly');
                const store = tx.objectStore(STORE_NAME);
                const req = store.getAll();
                req.onsuccess = () => {
                    LOG('IndexedDB records:');
                    console.table(req.result);
                };
            } catch (err) {
                ERR('Failed to read IndexedDB:', err);
            }
        });

        const root = document.body || document.documentElement;
        if (!root) {
            ERR('No root element to append button');
            return;
        }
        root.appendChild(logButton);
        LOG('button appended to', root.tagName);
    }

    function removeLogButton() {
        if (logButton) {
            logButton.remove();
            logButton = null;
            LOG('button removed');
        }
    }

    function isTypingTarget(el) {
        if (!el || el === document || el === window) return false;
        const tag = (el.tagName || '').toLowerCase();
        return tag === 'input' || tag === 'textarea' || el.isContentEditable || el.getAttribute?.('contenteditable') === 'true';
    }

    function onSecretKey(e) {
        const key = (e.key || '').toLowerCase();
        const typing = isTypingTarget(e.target);
        const now = Date.now();

        // Debounce: ignore the same key if it arrives again within 40 ms
        if (key.length === 1 && key === lastKey && (now - lastKeyTime) < 40) {
            LOG(`keydown ignored (duplicate): "${key}"`);
            return;
        }

        if (key.length === 1) {
            lastKey = key;
            lastKeyTime = now;
            LOG(`keydown: "${key}"  typingTarget=${typing}  buffer="${keyBuffer}"  target=${e.target?.tagName || '?'}`);
        }

        if (typing) {
            keyBuffer = '';
            return;
        }

        if (key.length !== 1) return;

        keyBuffer = (keyBuffer + key).slice(-20);
        LOG(`buffer now: "${keyBuffer}"`);

        if (keyBuffer.includes('zzxx')) {
            LOG('*** SECRET SEQUENCE DETECTED ***');
            if (logButton) {
                removeLogButton();
            } else {
                createLogButton();
            }
            keyBuffer = '';
        }
    }

    function attachKeyListeners() {
        if (keyListenerAttached) {
            LOG('key listeners already attached — skipping');
            return;
        }
        document.addEventListener('keydown', onSecretKey, true);
        window.addEventListener('keydown', onSecretKey, true);
        keyListenerAttached = true;
        LOG('key listeners attached (document + window, capture)');
    }

    attachKeyListeners();

    // One delayed re-attach only (in case of early document replacement)
    setTimeout(() => {
        if (!keyListenerAttached) {
            LOG('delayed attach');
            attachKeyListeners();
        } else {
            LOG('delayed check: listeners already present');
        }
    }, 2000);

    // ================================================================

    // Expose for manual debugging
    window._ytTitleDebug = {
        createButton: createLogButton,
        removeButton: removeLogButton,
        stats: runStats,
        forceUpdate: updateTitle,
        getBuffer: () => keyBuffer,
        log: LOG
    };

    LOG('debug helpers exposed as window._ytTitleDebug');

    // Initial + recurring updates

    setInterval(updateTitle, 3000);
    if (0) setInterval(() => {
    if (!logButton) createLogButton();
}, 3000);
    LOG('script fully started — type yttitle (outside inputs) to toggle button');
    LOG('manual test: _ytTitleDebug.createButton()');
} catch (err) {
        console.error('[MyScript] failed to start:', err);
        alert('[MyScript] failed to start:\n' + (err && err.stack || err));
    }


function myalert(seconds, text) {
  const box = document.createElement("div");
  box.textContent = text;
  Object.assign(box.style, {
    position: "fixed",
    right: "12px",
    bottom: "12px",
    zIndex: "2147483647",
    background: "#111",
    color: "#fff",
    padding: "8px 12px",
    borderRadius: "6px"
  });
  // stack if several are open
  const open = document.querySelectorAll(".myalert").length;
  box.className = "myalert";
  box.style.bottom = (12 + open * 40) + "px";
  document.documentElement.appendChild(box);

  if (seconds === -1) {
    const ok = document.createElement("button");
    ok.textContent = "OK";
    ok.onclick = () => box.remove();
    box.appendChild(ok);
  } else {
    setTimeout(() => box.remove(), seconds * 1000);
  }
}

})();
