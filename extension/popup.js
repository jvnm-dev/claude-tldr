const api = globalThis.browser ?? globalThis.chrome;
const { LANGS, resolveLang, t, langInfo } = globalThis.TLDR_I18N;
const $ = (id) => document.getElementById(id);
const send = (msg) => api.runtime.sendMessage(msg);
const save = (obj) => api.storage.sync.set(obj);

// displayed sensitivity (1 to 10, right = more summaries) <-> score threshold (12 to 3)
const toThreshold = (sens) => 13 - sens;
const toSensitivity = (thr) => Math.min(10, Math.max(1, 13 - thr));

let s = null; // settings
let lang = 'en';
let hostname = null;
let lastStatus = null;

async function init() {
  try {
    const [tab] = await api.tabs.query({ active: true, currentWindow: true });
    const u = new URL(tab.url);
    if (/^https?:$/.test(u.protocol)) hostname = u.hostname;
  } catch {}

  s = (await send({ type: 'settings' })).data;
  bindControls();
  render();
  refreshStatus();

  // Firefox MV3: site access must be granted explicitly
  if (!(await api.permissions.contains({ origins: ['<all_urls>'] }))) {
    $('grant').hidden = false;
    $('grant').onclick = () => api.permissions.request({ origins: ['<all_urls>'] }).then(() => location.reload());
  }
}

function bindControls() {
  $('enabled').onchange = (e) => { s.enabled = e.target.checked; save({ enabled: s.enabled }); render(); };
  $('site').onchange = (e) => {
    const set = new Set(s.disabledHosts);
    e.target.checked ? set.delete(hostname) : set.add(hostname);
    s.disabledHosts = [...set];
    save({ disabledHosts: s.disabledHosts });
  };
  $('sensitivity').oninput = (e) => { $('thresholdOut').textContent = `${e.target.value}/10`; };
  $('sensitivity').onchange = (e) => { s.threshold = toThreshold(Number(e.target.value)); save({ threshold: s.threshold }); };
  $('minChars').oninput = (e) => { $('minCharsOut').textContent = `${e.target.value} ${t(lang, 'chars')}`; };
  $('minChars').onchange = (e) => { s.minChars = Number(e.target.value); save({ minChars: s.minChars }); };
  for (const id of ['verifyDoubtful', 'showButton']) {
    $(id).onchange = (e) => { s[id] = e.target.checked; save({ [id]: s[id] }); };
  }
  for (const id of ['model', 'summaryLang']) {
    $(id).onclick = (e) => {
      const v = e.target.closest('button')?.dataset.v;
      if (!v) return;
      s[id] = v; save({ [id]: v }); render();
    };
  }
  $('clear').onclick = async () => {
    await send({ type: 'clearCache' });
    $('cache').textContent = t(lang, 'cleared');
    setTimeout(refreshStatus, 900);
  };

  // language picker
  const btn = $('langBtn'), menu = $('langMenu');
  const close = () => { menu.classList.remove('open'); btn.setAttribute('aria-expanded', 'false'); };
  btn.onclick = (e) => {
    e.stopPropagation();
    const open = !menu.classList.contains('open');
    menu.classList.toggle('open', open);
    btn.setAttribute('aria-expanded', String(open));
    if (open) menu.querySelector('[aria-checked="true"]')?.focus();
  };
  document.addEventListener('click', close);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  menu.onclick = (e) => {
    const v = e.target.closest('button')?.dataset.lang;
    if (!v) return;
    s.lang = v; save({ lang: v }); close(); render(); if (lastStatus) showStatus(lastStatus);
  };
}

function render() {
  lang = resolveLang(s.lang);
  const info = langInfo(lang);
  document.documentElement.lang = lang;
  document.documentElement.dir = info.rtl ? 'rtl' : 'ltr';
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(lang, el.dataset.i18n);

  // language menu
  $('langFlag').textContent = s.lang === 'auto' ? '🌐' : info.flag;
  $('langBtn').title = t(lang, 'language');
  const items = [{ code: 'auto', flag: '🌐', name: t(lang, 'auto') }, null, ...LANGS];
  $('langMenu').replaceChildren(...items.map((l) => {
    if (!l) return document.createElement('hr');
    const b = document.createElement('button');
    b.setAttribute('role', 'menuitemradio');
    b.dataset.lang = l.code;
    b.setAttribute('aria-checked', String((s.lang || 'auto') === l.code));
    b.innerHTML = `<span class="flag"></span><span class="name"></span><span class="check">✓</span>`;
    b.querySelector('.flag').textContent = l.flag;
    b.querySelector('.name').textContent = l.name;
    return b;
  }));

  // settings
  $('enabled').checked = s.enabled;
  const siteLabel = $('siteLabel');
  siteLabel.textContent = '';
  const parts = t(lang, 'enabled_site', { host: '\u0000' }).split('\u0000');
  const h = document.createElement('span'); h.className = 'host'; h.textContent = hostname || t(lang, 'this_site');
  siteLabel.append(parts[0], h, parts[1] ?? '');
  $('site').checked = !s.disabledHosts.includes(hostname);
  $('site').disabled = !hostname || !s.enabled;

  const sens = toSensitivity(s.threshold);
  $('sensitivity').value = sens;
  $('thresholdOut').textContent = `${sens}/10`;
  $('minChars').value = s.minChars;
  $('minCharsOut').textContent = `${s.minChars} ${t(lang, 'chars')}`;
  $('verifyDoubtful').checked = s.verifyDoubtful;
  $('showButton').checked = s.showButton;
  for (const id of ['model', 'summaryLang']) {
    for (const b of $(id).querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.v === s[id]));
  }
}

async function refreshStatus() {
  const res = await send({ type: 'status' }).catch((e) => ({ ok: false, error: String(e) }));
  lastStatus = res;
  showStatus(res);
}

function showStatus(res) {
  const dot = $('dot'), text = $('statusText'), help = $('statusHelp');
  const withCmd = (key, cmd) => {
    const [a, b] = t(lang, key, { cmd: '\u0000' }).split('\u0000');
    const c = document.createElement('code'); c.textContent = cmd;
    help.replaceChildren(a, c, b ?? '');
  };
  if (!res?.ok) {
    dot.className = 'dot ko';
    text.textContent = t(lang, 'status_host_missing');
    withCmd('status_host_missing_help', './install.sh');
    $('cache').textContent = '';
    return;
  }
  const d = res.data;
  if (!d.loggedIn) {
    dot.className = 'dot ko';
    text.textContent = t(lang, 'status_not_logged');
    withCmd('status_not_logged_help', 'claude auth login');
  } else {
    dot.className = 'dot ok';
    text.textContent = t(lang, 'status_connected');
    help.textContent = d.loginExpiresAt
      ? t(lang, 'status_expires', { date: new Date(d.loginExpiresAt).toLocaleDateString(lang, { day: 'numeric', month: 'long' }) })
      : '';
  }
  $('cache').textContent = t(lang, 'cache', { local: d.localCache, disk: d.cacheEntries });
}

init();
