const api = globalThis.browser ?? globalThis.chrome;
const { LANGS, resolveLang, t, langInfo } = globalThis.TLDR_I18N;
const { normalizeSite, matchSite } = globalThis.TLDR_SITES;
const $ = (id) => document.getElementById(id);
const send = (msg) => api.runtime.sendMessage(msg);
const save = (obj) => api.storage.sync.set(obj);

// displayed sensitivity (1 to 10, right = more summaries) <-> score threshold (12 to 3)
const toThreshold = (sens) => 13 - sens;
const toSensitivity = (thr) => Math.min(10, Math.max(1, 13 - thr));

let s = null; // settings
let lang = 'en';
let hostname = null;
let tabUrl = null;
let lastStatus = null;

async function init() {
  try {
    const [tab] = await api.tabs.query({ active: true, currentWindow: true });
    const u = new URL(tab.url);
    if (/^https?:$/.test(u.protocol)) { hostname = u.hostname; tabUrl = u; }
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
    // on: add this host; off: remove every pattern that matches this page
    setSites(e.target.checked
      ? [...s.sites, hostname]
      : s.sites.filter((p) => !matchSite(tabUrl, [p])));
  };
  $('addSite').onsubmit = (e) => {
    e.preventDefault();
    const input = $('siteInput');
    const p = normalizeSite(input.value);
    input.classList.toggle('bad', !p);
    if (!p) return;
    input.value = '';
    setSites([...s.sites, p]);
  };
  $('siteInput').oninput = (e) => e.target.classList.remove('bad');
  $('sites').onclick = (e) => {
    const p = e.target.closest('button')?.dataset.site;
    if (p) setSites(s.sites.filter((x) => x !== p));
  };
  $('sensitivity').oninput = (e) => { $('thresholdOut').textContent = `${e.target.value}/10`; };
  $('sensitivity').onchange = (e) => { s.threshold = toThreshold(Number(e.target.value)); save({ threshold: s.threshold }); };
  $('minChars').oninput = (e) => { $('minCharsOut').textContent = `${e.target.value} ${t(lang, 'chars')}`; };
  $('minChars').onchange = (e) => { s.minChars = Number(e.target.value); save({ minChars: s.minChars }); };
  for (const id of ['verifyDoubtful', 'showButton', 'manual']) {
    $(id).onchange = (e) => { s[id] = e.target.checked; save({ [id]: s[id] }); render(); };
  }
  $('summaryLang').onchange = (e) => { s.summaryLang = e.target.value; save({ summaryLang: s.summaryLang }); };
  for (const id of ['model']) {
    $(id).onclick = (e) => {
      const v = e.target.closest('button')?.dataset.v;
      if (!v) return;
      s[id] = v; save({ [id]: v }); render();
    };
  }
  let customTimer = null;
  $('customPrompt').oninput = (e) => {
    clearTimeout(customTimer);
    customTimer = setTimeout(() => {
      s.customPrompt = e.target.value;
      save({ customPrompt: s.customPrompt });
      $('customSaved').classList.add('on');
      setTimeout(() => $('customSaved').classList.remove('on'), 1200);
    }, 500);
  };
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

function setSites(list) {
  s.sites = [...new Set(list)];
  save({ sites: s.sites });
  render();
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
  $('site').checked = !!tabUrl && matchSite(tabUrl, s.sites);
  $('siteInput').placeholder = t(lang, 'site_ph');
  $('sites').replaceChildren(...s.sites.map((p) => {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button'; b.dataset.site = p; b.textContent = '✕'; b.title = p;
    li.append(p, b);
    return li;
  }));
  $('site').disabled = !hostname || !s.enabled;

  const sens = toSensitivity(s.threshold);
  $('sensitivity').value = sens;
  $('thresholdOut').textContent = `${sens}/10`;
  $('minChars').value = s.minChars;
  $('minCharsOut').textContent = `${s.minChars} ${t(lang, 'chars')}`;
  $('verifyDoubtful').checked = s.verifyDoubtful;
  if (document.activeElement !== $('customPrompt')) $('customPrompt').value = s.customPrompt || '';
  $('customPrompt').placeholder = t(lang, 'custom_prompt_ph');
  // manual: nothing automatic, the hover button is the only way in
  $('manual').checked = !!s.manual;
  $('autoOpts').classList.toggle('off', !!s.manual);
  for (const id of ['sensitivity', 'minChars', 'verifyDoubtful']) $(id).disabled = !!s.manual;
  $('showButton').checked = s.showButton || !!s.manual;
  $('showButton').disabled = !!s.manual;
  const opts = [
    { v: 'ui', label: `🌐 ${t(lang, 'summary_lang_ui')} (${info.name})` },
    { v: 'source', label: `💬 ${t(lang, 'summary_lang_source')}` },
    ...LANGS.map((l) => ({ v: l.code, label: `${l.flag} ${l.name}` })),
  ];
  $('summaryLang').replaceChildren(...opts.map((o) => new Option(o.label, o.v)));
  $('summaryLang').value = s.summaryLang || 'ui';
  for (const id of ['model']) {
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
    withCmd('status_host_missing_help', './install.sh --check');
    if (res?.error) {
      const err = document.createElement('span');
      err.className = 'err';
      err.textContent = res.error;
      help.append(err);
    }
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
