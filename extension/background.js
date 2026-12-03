// Background: queue to the native host + local cache (storage.local).
// Chrome (service worker) loads i18n.js here; Firefox loads it through manifest.background.scripts
if (!globalThis.TLDR_I18N && typeof importScripts === 'function') importScripts('i18n.js');
const api = globalThis.browser ?? globalThis.chrome;
const { resolveLang, t, langInfo } = globalThis.TLDR_I18N;
const HOST = 'claude_tldr';
const MAX_CONCURRENT = 2;
const CACHE_MAX = 5000;

const SETTINGS_DEFAULTS = {
  enabled: true,
  model: 'haiku',
  minChars: 400,
  threshold: 6,
  sites: globalThis.TLDR_SITES.DEFAULT_SITES,
  showButton: false,
  manual: false, // no automatic TL;DR: only the hover button
  verifyDoubtful: true,
  lang: 'auto',
  summaryLang: 'ui', // 'ui' = the extension's language, 'source' = the message's, or a language code
  customPrompt: '',
  length: 'normal', // TL;DR length, picked in the box: 'short' | 'normal' | 'long'
};

const PROMPT_VERSION = 'v9'; // keep in step with the host: a new version ignores old cached TL;DRs

// ---------- cache ----------
let memCache = null; // Map key -> { summary, at }
const inflight = new Map(); // key -> Promise

async function loadCache() {
  if (memCache) return memCache;
  let stored = {};
  try { stored = (await api.storage.local.get('tldrCache')).tldrCache || {}; } catch {}
  memCache = new Map(Object.entries(stored && typeof stored === 'object' ? stored : {})
    .filter(([, v]) => v && typeof v.summary === 'string'));
  return memCache;
}

let saveTimer = null;
function persistCache() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    // keep the CACHE_MAX most recent entries
    const entries = [...memCache.entries()].sort((a, b) => b[1].at - a[1].at).slice(0, CACHE_MAX);
    memCache = new Map(entries);
    try { await api.storage.local.set({ tldrCache: Object.fromEntries(entries) }); } catch {} // the host's disk cache is the backstop
  }, 300); // short: Chrome may stop the service worker soon after a reply
}

async function sha256(str) {
  const data = new TextEncoder().encode(str);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Same text = same key, whatever invisible differences the page adds (spacing, zero-width chars, emoji variants).
// Must stay identical to normalize() in host/tldr_host.js.
const normalize = (t) => String(t).normalize('NFKC').replace(/[\u200B-\u200D\u2060\uFEFF\uFE0E\uFE0F]/g, '').replace(/\s+/g, ' ').trim();

// ---------- native host ----------
let active = 0;
const queue = [];

function native(msg) {
  return new Promise((resolve, reject) => {
    const run = async () => {
      active++;
      try {
        // time limit: a call that never returns must not block the queue
        const res = await Promise.race([
          api.runtime.sendNativeMessage(HOST, { id: Date.now(), ...msg }),
          new Promise((_, rej) => setTimeout(() => rej(new Error('native host not responding (110 s)')), 110_000)),
        ]);
        if (!res?.ok) throw new Error(res?.error || 'empty response from host');
        resolve(res);
      } catch (e) {
        reject(new Error(String(e?.message || e)));
      } finally {
        active--;
        queue.shift()?.();
      }
    };
    active < MAX_CONCURRENT ? run() : queue.push(run);
  });
}

async function getSettings() {
  return { ...SETTINGS_DEFAULTS, ...(await api.storage.sync.get(null)) };
}

// language forced on the TL;DR ('' = the message's own)
const outLangOf = (st) => {
  if (st.summaryLang === 'source') return '';
  const code = !st.summaryLang || st.summaryLang === 'ui' ? resolveLang(st.lang) : st.summaryLang;
  return langInfo(code).english;
};

const customOf = (st) => String(st.customPrompt || '').trim().slice(0, 1000);
// Pictures of the message: [{ n, data (JPEG base64) }]. Same text + same pictures = same key.
const imagesOf = (images) => (Array.isArray(images) ? images : [])
  .filter((i) => Number.isInteger(i?.n) && typeof i.data === 'string' && i.data).slice(0, 6);
// Must stay identical to imagesKey() in host/tldr_host.js. Text-only keys don't change.
const imagesKey = (images) => (images.length ? `|img:${images.map((i) => `${i.n}:${i.data}`).join('|')}` : '');
const lengthOf = (l) => (['short', 'long'].includes(l) ? l : 'normal');
// Must stay identical to lengthKey() in host/tldr_host.js. 'normal' keys don't change.
const lengthKey = (l) => (l === 'normal' ? '' : `|len:${l}`);
const keyOf = (st, mode, text, images = [], length = 'normal') =>
  sha256(`${PROMPT_VERSION}|${mode}|${st.model}|${outLangOf(st)}|${customOf(st)}|${normalize(text)}${imagesKey(images)}${lengthKey(length)}`);

// Picture the page won't let the content script read (another site): downloaded here, shrunk, JPEG base64.
async function fetchImage(url) {
  if (!/^https?:/.test(url)) throw new Error('bad image url');
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) throw new Error(`image ${res.status}`);
  const bmp = await createImageBitmap(await res.blob());
  const k = Math.min(1, 1568 / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * k), h = Math.round(bmp.height * k);
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bmp, 0, 0, w, h);
  const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 })).arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function summarize(text, mode = 'summarize', images = [], length) {
  const st = await getSettings();
  const { model } = st;
  const outLang = outLangOf(st);
  images = imagesOf(images);
  length = lengthOf(length ?? st.length);
  const key = await keyOf(st, mode, text, images, length);
  const cache = await loadCache();
  const hit = cache.get(key);
  if (hit) {
    hit.at = Date.now(); // most recently used stays longest
    persistCache();
    return { summary: hit.summary, notAi: hit.summary === 'NOT_AI', cached: true, key };
  }
  if (inflight.has(key)) return inflight.get(key);

  const p = native({ type: 'summarize', text, model, mode, outLang, custom: customOf(st), images, length })
    .then((res) => {
      cache.set(key, { summary: res.summary, at: Date.now() });
      persistCache();
      return { summary: res.summary, notAi: res.summary === 'NOT_AI', cached: res.cached, key };
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

// ---------- messages ----------
api.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    switch (msg.type) {
      case 'summarize': return summarize(msg.text, msg.mode, msg.images, msg.length);
      case 'fetchImage': return fetchImage(msg.url);
      case 'peekCache': {
        // instant answer when already in the local cache (no host call)
        const st = await getSettings();
        const key = await keyOf(st, 'summarize', msg.text, imagesOf(msg.images), lengthOf(msg.length ?? st.length));
        const hit = (await loadCache()).get(key);
        return hit ? { summary: hit.summary, cached: true, key } : null;
      }
      case 'status': {
        const res = await native({ type: 'status' });
        return { ...res, localCache: (await loadCache()).size };
      }
      case 'clearCache': {
        memCache = new Map();
        await api.storage.local.set({ tldrCache: {} });
        return native({ type: 'clearCache' });
      }
      case 'settings': return getSettings();
      default: throw new Error(`unknown message: ${msg.type}`);
    }
  })().then(
    (data) => sendResponse({ ok: true, data }),
    (e) => sendResponse({ ok: false, error: String(e.message || e) }),
  );
  return true; // async response
});

// ---------- context menu: TL;DR of a selection ----------
async function menuTitle() {
  return t(resolveLang((await getSettings()).lang), 'menu_selection');
}
api.runtime.onInstalled.addListener(async () => {
  api.contextMenus.create({ id: 'tldr-selection', title: await menuTitle(), contexts: ['selection'] });
});
api.storage.onChanged.addListener(async (changes) => {
  if (changes.lang) api.contextMenus.update('tldr-selection', { title: await menuTitle() });
});

api.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== 'tldr-selection' || !tab?.id) return;
  api.tabs.sendMessage(tab.id, { type: 'tldrSelection', text: info.selectionText }, { frameId: info.frameId ?? 0 });
});
