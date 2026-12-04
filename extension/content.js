// Content script: spots AI-style walls of text visible on screen and shows a TL;DR above them.
(() => {
  if (window.__claudeTldrLoaded) return;
  window.__claudeTldrLoaded = true;

  const api = globalThis.browser ?? globalThis.chrome;
  const I18N = globalThis.TLDR_I18N;
  const L = (key, vars) => I18N.t(I18N.resolveLang(settings?.lang), key, vars);
  const isRtl = () => !!I18N.langInfo(I18N.resolveLang(settings?.lang)).rtl;
  const BOX_ATTR = 'data-claude-tldr-box';
  const MARK_ATTR = 'data-claude-tldr-mark'; // temporary [image N] labels, never seen by the user
  const MAX_IMAGES = 6;
  const CONTAINER_SELECTOR = 'div, article, section, td, blockquote, span, p';
  const SKIP_SELECTOR = `[${BOX_ATTR}], script, style, noscript, nav, header, footer, [contenteditable="true"], textarea, input, code, pre, svg, [role="code"], [role="tooltip"]`;
  const EMOJI_RE = /[✅❌⚠️🚀📌💡🔍🎯👉✨📝🔧🛠️📊🧪🔥⭐️➡️🔴🟢🟡🟠✔️❗️🧠📎🗂️]/gu;
  const EMOJI_ONE_RE = new RegExp(EMOJI_RE.source, 'u'); // no /g: stateless .test()
  // Explicit mention of an AI, in 6 languages ("d'après claude", "según ChatGPT", "根据 Claude"...)
  const AI_NAME = '(claude|chatgpt|chat gpt|gpt-?\\d\\w*|copilot|gemini|mistral|llama|l\'ia|the ai|an ai|ia|ai|llm)';
  const AI_CUE_RE = new RegExp(
    `(?<![a-zA-Zà-ÿ])(d'après|selon|via|demandé à|réponse de|from|according to|asked|per|generated (with|by)|según|preguntado a|根据|按照|问了|के अनुसार|से पूछा|حسب|وفقا ل|سألت)\\s*${AI_NAME}(?![a-zA-Zà-ÿ])` +
    `|(?<![a-zA-Zà-ÿ])${AI_NAME}\\s*(says|dit|propose|suggests|répond|dice|说|认为|कहता|के अनुसार|ने कहा|يقول)|🤖|generated with \\[?claude|co-authored-by: claude`, 'iu');
  const AI_NAME_RE = /\b(claude|chatgpt|copilot|gemini)\b/i;
  // Typical AI phrasing (structure, hedging, self-justification), 6 languages
  const PHRASES = [
    // fr
    'en résumé', 'pour résumer', 'en conclusion', 'points clés', 'prochaines étapes', 'il est important de noter',
    'cause racine', 'voici ', "n'hésite pas", "n'hésitez pas", 'recommandation', 'en bref', 'ce qui signifie',
    'analyse détaillée', 'contexte :', 'solution proposée', 'impact :', 'probablement', 'très probablement',
    "j'en déduis", "je n'ai pas", 'ma supposition', 'à vérifier', 'il vaut la peine', 'le correctif', 'la correction est',
    'presque certainement', 'apparemment', 'cf. ', 'ex. ', 'à noter', 'concrètement', 'autrement dit', 'en pratique',
    'pour être clair', 'il faut noter', 'deux options', 'option a', 'option b',
    // en
    'in summary', 'to summarize', 'key points', 'next steps', "it's worth", 'root cause', "here's ",
    'let me know if', 'recommendation', 'in short', 'overall,', 'tl;dr', 'proposed solution', 'impact:',
    'i inferred', 'inferred', 'my guess is', 'almost certainly', 'apparently', 'the fix is', 'likely', 'probably',
    "i didn't", 'i have not', "i haven't", 'worth checking', 'before asking', 'this means', 'in other words',
    'e.g.', 'i.e.', 'note that', 'in practice', 'that said', 'to be clear', 'happy to', 'feel free to',
    // es
    'en resumen', 'próximos pasos', 'cabe destacar', 'es importante tener en cuenta', 'puntos clave', 'causa raíz',
    'en conclusión', 'aquí tienes', 'no dudes en', 'probablemente', 'recomendación', 'en otras palabras', 'por ejemplo',
    // zh
    '总结', '总之', '综上所述', '关键点', '下一步', '值得注意的是', '根本原因', '建议', '以下是', '首先', '其次', '最后', '换句话说',
    // hi
    'सारांश', 'निष्कर्ष', 'मुख्य बिंदु', 'अगले कदम', 'ध्यान देने योग्य', 'मूल कारण', 'सुझाव', 'संक्षेप में', 'दूसरे शब्दों में',
    // ar
    'باختصار', 'الخلاصة', 'النقاط الرئيسية', 'الخطوات التالية', 'تجدر الإشارة', 'السبب الجذري', 'توصية', 'إليك', 'لا تتردد',
    'في الختام', 'بعبارة أخرى',
  ];
  const TICKET_RE = /\b[A-Z][A-Z0-9]{1,9}-\d{2,6}\b/g;           // PROJ-123, ABC2-24411
  const HASH_RE = /\b[0-9a-f]{7,40}\b/g;                          // commits, digests
  const PATH_RE = /(?:^|\s)[\w.-]+\/[\w./-]+\.\w{1,5}\b/g;        // src/lib/foo.ts
  // "Label : texte" / "1 : Option B" / "Cause : ..." (y compris deux-points pleine chasse chinois)
  const LABEL_LINE_RE = /^[^\s:：].{0,45}?\s?[:：]\s+\S/;

  let settings = null;
  let processed = new WeakMap(); // element -> signature of the processed text
  const dismissed = new Set(); // signatures dismissed by hand (this session)

  // ---------------- settings ----------------
  async function loadSettings() {
    const res = await api.runtime.sendMessage({ type: 'settings' });
    settings = res?.ok ? res.data : null;
  }
  // Settings that change what a TL;DR says: redo the ones on screen (debounced, the popup saves while typing)
  const OUTPUT_KEYS = ['model', 'summaryLang', 'lang', 'customPrompt'];
  let redoTimer = null;
  api.storage.onChanged.addListener((changes) => {
    const redo = Object.keys(changes).some((k) => OUTPUT_KEYS.includes(k));
    loadSettings().then(() => {
      scheduleScan();
      if (!redo) return;
      clearTimeout(redoTimer);
      redoTimer = setTimeout(redoBoxes, 1500);
    });
  });

  function redoBoxes() {
    for (const host of document.querySelectorAll(`[${BOX_ATTR}]`)) {
      const el = host.nextElementSibling;
      if (el) el.style.display = '';
      host.remove();
    }
    processed = new WeakMap();
    scheduleScan(document.body);
  }

  const activeHere = () => settings?.enabled && globalThis.TLDR_SITES.matchSite(location, settings.sites);

  // ---------------- detection ----------------
  const signature = (text) => `${text.length}:${text.slice(0, 120)}:${text.slice(-60)}`;

  const count = (text, re) => (text.match(re) || []).length;

  // "AI wall of text" fingerprint: shape matters more than size. Every signal is capped,
  // no single clue (except an explicit AI mention) is enough on its own.
  function aiScore(el, text) {
    const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
    const lower = text.toLowerCase();
    const s = {};

    // explicit mention of an AI
    s.mention = AI_CUE_RE.test(text) ? 4 : AI_NAME_RE.test(text.slice(0, 200)) ? 2 : 0;

    // structure : listes, titres, lignes "Label : ...", mise en forme
    const bullets = Math.max(lines.filter((l) => /^([-*•▪◦–]|\d+[.)]|\d+\s?[:：])\s*/.test(l)).length, el.querySelectorAll('li').length);
    s.bullets = bullets >= 8 ? 3 : bullets >= 3 ? 2 : 0;
    const headings = el.querySelectorAll('h1,h2,h3,h4,h5,h6').length +
      lines.filter((l) => /^#{1,4}\s/.test(l) || (l.length < 60 && /[:：]$/.test(l))).length;
    s.headings = headings >= 2 ? 2 : 0;
    const labels = lines.filter((l) => LABEL_LINE_RE.test(l)).length + [...el.querySelectorAll('li')].filter((li) => LABEL_LINE_RE.test(li.innerText.trim())).length;
    s.labels = labels >= 5 ? 2 : labels >= 3 ? 1 : 0;
    const bolds = el.querySelectorAll('strong, b, em, i, [style*="bold"], [style*="italic"], [style*="font-weight"]').length;
    s.bold = bolds >= 3 ? 2 : bolds >= 1 ? 1 : 0;
    s.md = count(text, /\*\*[^*\n]+\*\*/g) >= 2 || count(text, /`[^`\n]+`/g) >= 3 || /```|^#{2,4}\s|- \[[ x]\]/m.test(text) ? 2 : 0;

    // machine typography: « », “ ”, …, —, →, series of parentheses
    const guillemets = count(text, /«/g);
    s.quotes = guillemets >= 3 ? 4 : guillemets >= 1 ? 3 : 0;
    s.curly = count(text, /[“”’]/g) >= 3 ? 1 : 0;
    s.ellipsis = text.includes('…') ? 1 : 0;
    s.dashes = count(text, /—/g) >= 2 ? 1 : 0;
    s.arrows = count(text, /[→⇒➜←]/g) >= 2 ? 1 : 0;
    const parens = count(text, /\(/g);
    s.parens = parens >= 8 ? 2 : parens >= 4 ? 1 : 0;
    // every sentence neatly punctuated: rare in hand-typed chat
    const longLines = lines.filter((l) => l.length > 25);
    const clean = longLines.filter((l) => /[.!?:;)»。！？؟।]$/.test(l)).length;
    s.punctuation = longLines.length >= 5 && clean / longLines.length >= 0.9 ? 1 : 0;

    // contenu technique dense
    const inline = [...el.querySelectorAll('code')].filter((c) => !c.closest('pre')).length;
    s.inlineCode = inline >= 8 ? 3 : inline >= 3 ? 2 : 0;
    s.codeBlock = el.querySelector('pre, [role="code"]') ? 1 : 0;
    const refs = count(text, TICKET_RE) + count(text, HASH_RE) + count(text, PATH_RE);
    s.refs = refs >= 5 ? 2 : refs >= 2 ? 1 : 0;

    // emojis en texte + emojis rendus en <img> (Google Chat, Slack, Jira)
    const emojiImgs = [...el.querySelectorAll('img[data-emoji], img[alt]')].filter((i) => EMOJI_ONE_RE.test(i.alt || i.dataset.emoji || '')).length;
    s.emojis = count(text, EMOJI_RE) + emojiImgs >= 2 ? 2 : 0;

    // vocabulaire
    s.phrases = Math.min(PHRASES.filter((p) => lower.includes(p)).length, 4);

    // size: absolute, and above all relative to the other messages in the thread
    s.length = text.length >= 4000 ? 3 : text.length >= 2500 ? 2 : text.length >= 1200 ? 1 : 0;
    const median = peerMedian(el);
    const ratio = median ? text.length / median : 0;
    s.outlier = ratio >= 8 && text.length >= 1500 ? 4 : ratio >= 4 ? 2 : 0;

    const total = Object.values(s).reduce((a, b) => a + b, 0);
    if (debug) console.debug('[claude-tldr]', total, s, el, text.slice(0, 80));
    return total;
  }

  // Median length of "peer" messages: same CSS class (e.g. all Google Chat messages),
  // otherwise same-structure siblings up to 4 levels up (thread rows, Jira comments).
  function peerMedian(el) {
    const median = (nodes) => {
      const lens = [...nodes].slice(0, 300).map((n) => n.textContent.trim().length).filter((l) => l > 0).sort((a, b) => a - b);
      return lens.length >= 3 ? lens[Math.floor(lens.length / 2)] : 0;
    };
    const cls = [...el.classList].find((c) => !c.startsWith('claude-'));
    if (cls) {
      const m = median(document.getElementsByClassName(cls));
      if (m) return m;
    }
    let node = el;
    for (let depth = 0; depth < 4 && node.parentElement; depth++, node = node.parentElement) {
      const sib = [...node.parentElement.children].filter((c) => c.tagName === node.tagName && c.className === node.className);
      const m = median(sib);
      if (m) return m;
    }
    return 0;
  }

  // Debug: in the page console, `localStorage.claudeTldrDebug = 1` then reload.
  let debug = false;
  try { debug = !!localStorage.getItem('claudeTldrDebug'); } catch {}

  // ---------------- images ----------------
  // A real picture of the message (screenshot, diagram), not an avatar, an icon or an emoji.
  function isContentImg(img) {
    const alt = img.alt || '';
    if (img.dataset.emoji || alt.startsWith('@') || EMOJI_ONE_RE.test(alt) || img.closest(`[${BOX_ATTR}]`)) return false;
    const r = img.getBoundingClientRect();
    // folded message (display: none): fall back on the declared or natural size
    const w = r.width || Number(img.getAttribute('width')) || img.naturalWidth;
    const h = r.height || Number(img.getAttribute('height')) || img.naturalHeight;
    return w >= 64 && h >= 40;
  }
  const contentImages = (el) => [...el.querySelectorAll('img')].filter(isContentImg).slice(0, MAX_IMAGES);
  const srcOf = (img) => img.currentSrc || img.src;

  // UI controls (excluding @mentions, links and emojis, which live in the text).
  // Pictures of the message and the buttons around them (Jira media cards) are content, not controls.
  const CONTROLS = 'button, [role="button"]:not(a), time, img:not([data-emoji]):not([alt^="@"])';
  // Also part of the text, not of the app: mentions, link icons and emojis inside a sentence or a bullet,
  // the copy / wrap buttons of a code block, tiny icons.
  const MEDIA = 'figure, [data-testid*="media" i], [class*="media" i], [data-node-type*="media" i]';
  const IN_TEXT = 'p, li, h1, h2, h3, h4, h5, h6, [class*="code-block" i], [data-testid*="code-block" i]';
  const isIcon = (img) => { const r = img.getBoundingClientRect(); return r.width > 0 && r.width <= 20 && r.height <= 20; };
  function controls(root) {
    const inside = (c, sel) => { const m = c.closest(sel); return !!m && root.contains(m); };
    return [...root.querySelectorAll(CONTROLS)].filter((c) => {
      if (c.tagName === 'IMG' && (isContentImg(c) || isIcon(c))) return false;
      if (inside(c, MEDIA) || inside(c, IN_TEXT)) return false;
      return ![...c.querySelectorAll('img')].some(isContentImg);
    });
  }

  // Text of the block with an [image N] label where each picture sits, so Claude gets them in order.
  function readBlock(el) {
    const imgs = contentImages(el);
    if (!imgs.length) return { text: el.innerText.trim(), imgs };
    const marks = imgs.map((img, i) => {
      const s = document.createElement('span');
      s.setAttribute(MARK_ATTR, '');
      s.textContent = ` [image ${i + 1}] `;
      img.before(s);
      return s;
    });
    try { return { text: el.innerText.trim(), imgs }; } finally { marks.forEach((s) => s.remove()); }
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // Longest side for Claude: bigger costs time and tokens for nothing
  const fit = (w, h, max = 1568) => { const k = Math.min(1, max / Math.max(w, h)); return [Math.round(w * k), Math.round(h * k)]; };

  // JPEG (base64) of a picture: straight from the page when allowed, otherwise the background downloads it.
  async function grabImage(img) {
    try { if (!img.complete || !img.naturalWidth) await Promise.race([img.decode(), sleep(4000)]); } catch {}
    if (img.naturalWidth) {
      try {
        const [w, h] = fit(img.naturalWidth, img.naturalHeight);
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        return c.toDataURL('image/jpeg', 0.85).split(',')[1];
      } catch {} // picture from another site: the canvas is locked
    }
    const src = srcOf(img);
    if (!/^https?:/.test(src)) return null;
    const res = await send({ type: 'fetchImage', url: src }, 20_000);
    return res?.ok ? res.data : null;
  }

  async function grabImages(imgs) {
    const datas = await Promise.all(imgs.map((img) => grabImage(img).catch(() => null)));
    return datas.map((data, i) => (data ? { n: i + 1, data } : null)).filter(Boolean);
  }

  // "Message" block: long enough, not a list of messages.
  function isCandidate(el, minLen) {
    if (el.closest(SKIP_SELECTOR)) return false;
    const len = el.textContent.length;
    if (len < minLen) return false;
    // (choosing between a block and its children happens in findCandidates, not here:
    //  a <ul> holding 90% of the message must not make the message disappear)
    if (el.querySelectorAll(CONTROLS).length > 4 && controls(el).length > 4) return false; // a thread, not a message
    // list of messages: several children with text AND controls (avatar, timestamp, reactions)
    const wrappers = [...el.children].filter((c) => c.textContent.length >= 80 && c.querySelector(CONTROLS) && controls(c).length);
    if (wrappers.length >= 2) return false;
    if (el.querySelector('[contenteditable="true"], textarea, input')) return false;
    return true;
  }

  function findCandidates(root, minLen) {
    const found = [];
    const els = root.matches?.(CONTAINER_SELECTOR) ? [root, ...root.querySelectorAll(CONTAINER_SELECTOR)] : root.querySelectorAll(CONTAINER_SELECTOR);
    for (const el of els) if (isCandidate(el, minLen)) found.push(el);
    const len = new Map(found.map((e) => [e, e.textContent.length]));
    return found.filter((el) => {
      // a descendant holds most of the text: it is the real block
      if (found.some((o) => o !== el && el.contains(o) && len.get(o) >= 0.6 * len.get(el))) return false;
      // just a piece (code block, quote...) of a bigger block
      if (found.some((a) => a !== el && a.contains(el) && len.get(el) < 0.6 * len.get(a))) return false;
      return true;
    });
  }

  // ---------------- visibility ----------------
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        io.unobserve(e.target);
        handleVisible(e.target);
      }
    },
    { rootMargin: '200px 0px' },
  );


  const waiting = new WeakSet();

  async function handleVisible(el) {
    if (!el.isConnected || !activeHere() || settings.manual || waiting.has(el)) return;
    waiting.add(el);
    try { await processBlock(el); } finally { waiting.delete(el); }
  }

  async function processBlock(el) {
    // wait for the text to settle (message being streamed / edited)
    let block = readBlock(el);
    for (;;) {
      await sleep(1200);
      if (!el.isConnected) return;
      const now = readBlock(el);
      if (now.text === block.text) break;
      block = now;
    }
    const { text } = block;
    const sig = signature(text);
    if (processed.get(el) === sig || dismissed.has(sig)) return;
    processed.set(el, sig);
    if (text.length < settings.minChars) return;
    const score = aiScore(el, text);
    if (score >= settings.threshold) return runSummary(el, block, sig, true);
    // Grey zone: Claude decides itself (AI wall of text or not) and summarizes in the same call.
    if (settings.verifyDoubtful && score >= Math.max(2, settings.threshold - 3) && text.length >= 300) {
      const images = await grabImages(block.imgs);
      const res = await send({ type: 'summarize', text, images, mode: 'verify' }, 120_000);
      if (!res?.ok || res.data.notAi || !el.isConnected || dismissed.has(sig)) return;
      attachBox(el, sig, true, () => runSummary(el, block, sig, true), lengthCtl(el, block, sig, lengthNow()))
        .render(res.data.summary, block.imgs.map(srcOf));
    }
  }

  // Message to the background with a time limit: a lost response no longer blocks the box.
  function send(msg, ms) {
    // Extension reloaded or updated while the page stayed open: this script is cut off, its messages go nowhere
    if (!api.runtime?.id) return Promise.resolve({ ok: false, error: L('err_reload') });
    const timeout = new Promise((r) => setTimeout(() => r({ ok: false, error: L('err_timeout') }), ms));
    const why = (e) => {
      const m = String(e?.message || e);
      return /context invalidated|receiving end does not exist|message port closed/i.test(m) && !api.runtime?.id ? L('err_reload') : m;
    };
    let call;
    try { call = Promise.resolve(api.runtime.sendMessage(msg)).catch((e) => ({ ok: false, error: why(e) })); }
    catch (e) { call = Promise.resolve({ ok: false, error: why(e) }); }
    return Promise.race([call, timeout]);
  }

  // TL;DR length, picked in the box: remembered for the next ones, this box is redone at once
  const LENGTHS = ['short', 'normal', 'long'];
  const lengthNow = () => (LENGTHS.includes(settings?.length) ? settings.length : 'normal');
  const lengthCtl = (el, block, sig, value) => ({
    value,
    change(v, folded) {
      if (settings) settings.length = v;
      Promise.resolve(api.storage.sync.set({ length: v })).catch(() => {});
      runSummary(el, block, sig, folded, v);
    },
  });

  async function runSummary(el, block, sig, autoFold, length = lengthNow()) {
    const retry = () => {
      dismissed.delete(sig);
      const fresh = readBlock(el);
      runSummary(el, fresh.text ? fresh : block, sig, autoFold, length);
    };
    // pictures first: once the message is folded, lazy-loaded ones would never load
    const images = await grabImages(block.imgs);
    const srcs = block.imgs.map(srcOf);
    const { text } = block;
    const box = attachBox(el, sig, autoFold, retry, lengthCtl(el, block, sig, length));
    // 1) instant local cache, 2) otherwise call Claude (the host also has a disk cache)
    const peek = await send({ type: 'peekCache', text, images, length }, 5000);
    if (peek?.ok && peek.data) return box.render(peek.data.summary, srcs);
    box.loading();
    const res = await send({ type: 'summarize', text, images, length }, 120_000).catch((e) => ({ ok: false, error: String(e?.message || e) }));
    if (res?.ok) box.render(res.data.summary, srcs);
    else box.error(res?.error || 'erreur inconnue');
  }

  // ---------------- clicks: caught at window level, before the site's handlers ----------------
  // Google Chat / Jira capture clicks on message rows: without this our buttons don't respond.
  const actions = new WeakMap(); // button (inside a shadow root) -> function
  const ourHosts = new WeakSet(); // shadow hosts of our boxes / pill
  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick']) {
    window.addEventListener(type, (e) => {
      const path = e.composedPath();
      if (!path.some((n) => ourHosts.has(n))) return;
      e.stopImmediatePropagation();
      if (type !== 'click') return;
      e.preventDefault();
      const btn = path.find((n) => actions.has(n));
      if (btn) actions.get(btn)();
    }, true);
  }

  // ---------------- UI ----------------
  // inline logo (data URI): no web-accessible resource that sites could detect
  const LOGO = 'data:image/svg+xml,' + encodeURIComponent("<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 128 128\" width=\"128\" height=\"128\"><rect x=\"4\" y=\"4\" width=\"120\" height=\"120\" rx=\"30\" fill=\"#d97757\"/><g transform=\"rotate(-8 50 56)\"><rect x=\"20\" y=\"12\" width=\"60\" height=\"86\" rx=\"9\" fill=\"#faf9f5\"/><g stroke=\"#d97757\" stroke-width=\"5\" stroke-linecap=\"round\" opacity=\".55\"><line x1=\"31\" y1=\"27\" x2=\"69\" y2=\"27\"/><line x1=\"31\" y1=\"38\" x2=\"64\" y2=\"38\"/><line x1=\"31\" y1=\"49\" x2=\"69\" y2=\"49\"/><line x1=\"31\" y1=\"60\" x2=\"58\" y2=\"60\"/><line x1=\"31\" y1=\"71\" x2=\"67\" y2=\"71\"/><line x1=\"31\" y1=\"82\" x2=\"52\" y2=\"82\"/></g></g><circle cx=\"86\" cy=\"86\" r=\"30\" fill=\"#f4dccb\" stroke=\"#faf9f5\" stroke-width=\"5\"/><path d=\"M70 80 q6 5 12 0\" fill=\"none\" stroke=\"#5a2e1f\" stroke-width=\"4\" stroke-linecap=\"round\"/><path d=\"M90 80 q6 5 12 0\" fill=\"none\" stroke=\"#5a2e1f\" stroke-width=\"4\" stroke-linecap=\"round\"/><path d=\"M74 98 q4 -4 8 0 t8 0 t8 0\" fill=\"none\" stroke=\"#5a2e1f\" stroke-width=\"4\" stroke-linecap=\"round\"/><path d=\"M108 64 q5 8 0 11 q-5 -3 0 -11z\" fill=\"#8fc1e3\"/><g transform=\"translate(103 24)\" stroke=\"#faf9f5\" stroke-width=\"5\" stroke-linecap=\"round\"><line x1=\"0\" y1=\"-12\" x2=\"0\" y2=\"12\"/><line x1=\"-12\" y1=\"0\" x2=\"12\" y2=\"0\"/><line x1=\"-8.5\" y1=\"-8.5\" x2=\"8.5\" y2=\"8.5\"/><line x1=\"-8.5\" y1=\"8.5\" x2=\"8.5\" y2=\"-8.5\"/></g></svg>");
  const CSS = `
    :host { all: initial; display: block; margin: 2px 0 8px; }
    :host(.folded) { margin: 0; }
    .box { font: 13.5px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: inherit; cursor: default;
      background: rgba(217,119,87,.07); border: 1px solid rgba(217,119,87,.32); border-radius: 12px; padding: 7px 12px 9px; }
    .head { display: flex; align-items: center; gap: 7px; font-weight: 650; font-size: 12px; letter-spacing: .2px; color: #c2603f; margin-bottom: 3px; }
    .tag { font-weight: 400; font-size: 11px; opacity: .6; }
    .logo { width: 16px; height: 16px; border-radius: 4px; flex: none; }
    .sp { flex: 1; }
    button { all: unset; cursor: pointer; font-size: 11px; opacity: .75; padding: 2px 6px; border-radius: 4px; }
    button:hover { opacity: 1; background: rgba(217,119,87,.15); }
    ul { margin: 2px 0 0; padding-inline-start: 18px; } li { margin: 2px 0; } li::marker { color: #d97757; }
    p { margin: 0 0 3px; }
    code { font: .9em/1.3 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; padding: 1px 5px; border-radius: 5px;
      background: rgba(0,0,0,.08); border: 1px solid rgba(0,0,0,.08); white-space: break-spaces; overflow-wrap: anywhere; }
    @media (prefers-color-scheme: dark) { code { background: rgba(255,255,255,.1); border-color: rgba(255,255,255,.12); } }
    .thumbs { display: flex; flex-wrap: wrap; gap: 6px; margin: 5px 0 4px; }
    .thumbs img { height: 72px; max-width: 180px; object-fit: cover; border-radius: 6px; cursor: zoom-in;
      border: 1px solid rgba(217,119,87,.35); background: #fff; }
    .thumbs img.big { height: auto; max-width: 100%; object-fit: contain; cursor: zoom-out; }
    .len { display: inline-flex; align-items: center; gap: 3px; font-weight: 600; }
    .len::after { content: "▾"; font-size: 9px; opacity: .7; }
    .muted { opacity: .7; font-style: italic; margin-top: 4px; }
    .err { color: #c0392b; margin-top: 4px; white-space: pre-wrap; }
    .retry { color: #c2603f; font-weight: 600; margin-top: 4px; display: inline-block; }
    @media (prefers-color-scheme: dark) { .box { background: rgba(217,119,87,.12); border-color: rgba(217,119,87,.4); } .head, .retry { color: #e8957a; } .err { color: #ff8a80; } }
  `;

  // Length menu: its own host on top of the page (like the pill), so no site container can clip, move or hide it
  const MENU_CSS = `
    :host { all: initial; position: fixed; z-index: 2147483647; top: 0; left: 0; }
    button { all: unset; cursor: pointer; }
    button:hover { background: rgba(217,119,87,.15); }
    .menu { display: flex; flex-direction: column; min-width: 200px; padding: 4px;
      font: 12.5px/1.3 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #3d3929; background: #faf9f5;
      border: 1px solid rgba(217,119,87,.4); border-radius: 10px; box-shadow: 0 4px 18px rgba(0,0,0,.16); }
    .menu .title { font-size: 11px; font-weight: 600; color: #c2603f; padding: 4px 8px 3px; }
    .menu button { display: flex; align-items: baseline; gap: 8px; padding: 6px 8px; font-size: 12.5px; border-radius: 6px; }
    .menu .hint { font-size: 11px; opacity: .6; }
    .menu .ck { margin-inline-start: auto; padding-inline-start: 10px; color: #d97757; visibility: hidden; }
    .menu [aria-checked="true"] { font-weight: 600; }
    .menu [aria-checked="true"] .ck { visibility: visible; }
    @media (prefers-color-scheme: dark) { .menu { background: #262624; color: #e8e6dc; border-color: rgba(217,119,87,.5); } .menu .title { color: #e8957a; } }
  `;
  let openMenu = null; // { host, close }

  function showLengthMenu(anchor, len, folded) {
    openMenu?.close();
    const mhost = document.createElement('div');
    mhost.setAttribute(BOX_ATTR, '');
    ourHosts.add(mhost);
    const shadow = mhost.attachShadow({ mode: 'open' });
    shadow.innerHTML = `<style>${MENU_CSS}</style><div class="menu" role="menu"><div class="title"></div></div>`;
    const menu = shadow.querySelector('.menu');
    if (isRtl()) menu.dir = 'rtl';
    shadow.querySelector('.title').textContent = L('len_title');
    const close = () => {
      mhost.remove();
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', close);
      if (openMenu?.host === mhost) openMenu = null;
    };
    for (const v of LENGTHS) {
      const b = document.createElement('button');
      b.setAttribute('role', 'menuitemradio');
      b.setAttribute('aria-checked', String(v === len.value));
      b.innerHTML = '<span class="name"></span><span class="hint"></span><span class="ck">✓</span>';
      b.querySelector('.name').textContent = L(`len_${v}`);
      b.querySelector('.hint').textContent = L(`len_${v}_hint`);
      actions.set(b, () => { close(); if (v !== len.value) len.change(v, folded); });
      menu.append(b);
    }
    document.documentElement.append(mhost);
    const r = anchor.getBoundingClientRect();
    const w = menu.offsetWidth, h = menu.offsetHeight;
    mhost.style.left = `${Math.max(8, Math.min(r.right - w, innerWidth - w - 8))}px`;
    mhost.style.top = `${r.bottom + 4 + h > innerHeight ? Math.max(8, r.top - h - 4) : r.bottom + 4}px`;
    // outside clicks never reach our action handler, so listen for them here
    const onDown = (e) => { const p = e.composedPath(); if (!p.includes(mhost) && !p.includes(anchor)) close(); };
    // close only when the button really moved: sites fire scroll events on their own (Jira)
    const onScroll = () => { const n = anchor.getBoundingClientRect(); if (!anchor.isConnected || Math.abs(n.top - r.top) > 20) close(); };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', close);
    openMenu = { host: mhost, close, anchor };
  }

  function attachBox(el, sig, autoFold = true, retry = null, len = null) {
    el.previousElementSibling?.hasAttribute?.(BOX_ATTR) && el.previousElementSibling.remove();
    const host = document.createElement('div');
    host.setAttribute(BOX_ATTR, '');
    ourHosts.add(host);
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `<style>${CSS}</style><div class="box"><div class="head"><img class="logo" src="${LOGO}" alt="">TL;DR <span class="tag"></span><span class="sp"></span>
      <button class="len"></button><button class="fold"></button><button class="close">✕</button></div><div class="body" dir="auto"></div></div>`;
    shadow.querySelector('.close').title = L('box_close');
    shadow.querySelector('.box').style.color = getComputedStyle(el).color;
    if (isRtl()) shadow.querySelector('.head').dir = 'rtl';
    const body = shadow.querySelector('.body');
    const tag = shadow.querySelector('.tag');
    const fold = shadow.querySelector('.fold');

    let folded = false;
    let waitTimer = null;
    const setFolded = (v) => {
      folded = v;
      el.style.display = folded ? 'none' : '';
      host.classList.toggle('folded', folded);
      fold.textContent = folded ? L('box_unfold') : L('box_fold');
    };
    actions.set(fold, () => setFolded(!folded));
    actions.set(shadow.querySelector('.close'), () => {
      dismissed.add(sig);
      setFolded(false);
      host.remove();
    });

    // length menu: Express / Normal / Detailed
    const lenBtn = shadow.querySelector('.len');
    if (!len) lenBtn.remove();
    else {
      lenBtn.textContent = L(`len_${len.value}`);
      lenBtn.title = L('len_title');
      actions.set(lenBtn, () => (openMenu?.anchor === lenBtn ? openMenu.close() : showLengthMenu(lenBtn, len, folded)));
    }

    el.parentNode.insertBefore(host, el);
    setFolded(!!autoFold); // wall of text folded by default, the TL;DR takes its place
    return {
      loading() {
        const d = document.createElement('div'); d.className = 'muted'; d.textContent = L('box_loading');
        body.replaceChildren(d);
        // never a silent wait: seconds after 5 s, a retry button after 20 s
        const t0 = Date.now();
        clearInterval(waitTimer);
        waitTimer = setInterval(() => {
          if (!host.isConnected) return clearInterval(waitTimer);
          const sec = Math.round((Date.now() - t0) / 1000);
          if (sec >= 5) d.textContent = `${L('box_loading')} ${sec} s`;
          if (sec >= 20 && retry && !body.querySelector('.retry')) {
            const b = document.createElement('button'); b.className = 'retry'; b.textContent = L('box_retry');
            actions.set(b, () => { clearInterval(waitTimer); retry(); });
            body.append(b);
          }
        }, 1000);
      },
      render(summary, srcs = []) {
        clearInterval(waitTimer);
        body.replaceChildren(renderSummary(summary, srcs));
      },
      error(msg) {
        clearInterval(waitTimer);
        setFolded(false); // no summary: give the text back
        const d = document.createElement('div'); d.className = 'err'; d.textContent = msg;
        body.replaceChildren(d);
        if (retry) {
          const b = document.createElement('button'); b.className = 'retry'; b.textContent = L('box_retry');
          actions.set(b, retry);
          body.append(b);
        }
      },
    };
  }

  // `code` becomes real inline code (commands, paths, names), the rest stays plain text.
  // [image N] labels are taken out and returned: the picture goes under the line.
  function fillInline(node, text) {
    const refs = [];
    text = text.replace(/\s*\[(?:image|img)\s*(\d+)\]/gi, (_, n) => { refs.push(Number(n)); return ''; }).trim();
    text.split(/`([^`\n]+)`/).forEach((part, i) => {
      if (!part) return;
      if (i % 2) { const c = document.createElement('code'); c.textContent = part; node.append(c); }
      else node.append(part);
    });
    return refs;
  }

  // Thumbnails of the message's own pictures (already loaded by the page); click to enlarge.
  function thumbs(nums, srcs) {
    const row = document.createElement('div');
    row.className = 'thumbs';
    for (const n of nums) {
      const img = document.createElement('img');
      img.src = srcs[n - 1];
      img.alt = `image ${n}`;
      actions.set(img, () => img.classList.toggle('big'));
      row.append(img);
    }
    return row;
  }

  function renderSummary(summary, srcs = []) {
    const used = new Set();
    // each picture shown once, in the order of the TL;DR
    const place = (node, refs) => {
      const nums = refs.filter((n) => srcs[n - 1] && !used.has(n));
      nums.forEach((n) => used.add(n));
      if (nums.length) node.append(thumbs(nums, srcs));
    };
    const frag = document.createDocumentFragment();
    const lines = summary.split('\n').map((l) => l.trim()).filter(Boolean);
    const BULLET = /^([-*•]|\d+[.)])\s+/;
    let ul = null;
    for (const line of lines) {
      const text = line.replace(BULLET, '').replace(/\*\*/g, '').replace(/^```\w*$/, '');
      if (!text) continue;
      // bullets go in a list, plain sentences stay plain text
      if (BULLET.test(line) && lines.length > 1) {
        if (!ul) { ul = document.createElement('ul'); frag.append(ul); }
        const li = document.createElement('li');
        place(li, fillInline(li, text));
        ul.append(li);
      } else {
        ul = null;
        const p = document.createElement('p');
        place(p, fillInline(p, text));
        frag.append(p);
      }
    }
    // pictures the TL;DR did not mention: still there, at the end, in the message's order
    place(frag, srcs.map((_, i) => i + 1));
    return frag;
  }

  // ---------------- on-demand TL;DR button (option) ----------------
  // A single floating pill follows the hovered message: nothing is injected into each message.
  const BUTTON_MIN = 280; // below this (a few lines), a TL;DR is pointless
  const buttonable = new WeakSet();
  let pill = null, pillBtn = null, pillTarget = null, hideTimer = null;

  const PILL_CSS = `
    :host { all: initial; position: fixed; z-index: 2147483647; top: 0; left: 0; display: none; }
    button { all: unset; cursor: pointer; display: inline-flex; align-items: center; gap: 5px;
      font: 600 12px/1 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; letter-spacing: .2px;
      padding: 6px 11px 6px 9px; border-radius: 999px; color: #c96442; background: #faf9f5;
      border: 1px solid rgba(217,119,87,.45); box-shadow: 0 1px 3px rgba(0,0,0,.12), 0 4px 12px rgba(217,119,87,.15);
      opacity: 0; transform: translateY(2px); transition: opacity .15s, transform .15s, background .15s, color .15s; }
    :host(.on) button { opacity: 1; transform: none; }
    button:hover { background: #d97757; color: #fff; border-color: #d97757; }
    .logo { width: 16px; height: 16px; border-radius: 4px; }
    @media (prefers-color-scheme: dark) { button { background: #262624; color: #e8957a; border-color: rgba(217,119,87,.5); } }
  `;

  function ensurePill() {
    if (pill) return;
    pill = document.createElement('div');
    pill.setAttribute(BOX_ATTR, '');
    ourHosts.add(pill);
    const shadow = pill.attachShadow({ mode: 'open' });
    shadow.innerHTML = `<style>${PILL_CSS}</style><button><img class="logo" src="${LOGO}" alt="">TL;DR</button>`;
    pillBtn = shadow.querySelector('button');
    pillBtn.title = L('pill_title');
    actions.set(pillBtn, () => {
      const el = pillTarget;
      hidePill();
      if (!el?.isConnected) return;
      const block = readBlock(el);
      const sig = signature(block.text);
      processed.set(el, sig);
      dismissed.delete(sig);
      runSummary(el, block, sig, true);
    });
    pill.addEventListener('mouseenter', () => clearTimeout(hideTimer));
    pill.addEventListener('mouseleave', () => scheduleHide());
    document.documentElement.append(pill);
  }

  function showPill(el) {
    ensurePill();
    clearTimeout(hideTimer);
    pillTarget = el;
    const r = el.getBoundingClientRect();
    pill.style.display = 'block';
    const w = pillBtn.offsetWidth || 70;
    const h = pillBtn.offsetHeight || 26;
    // just below the bottom-right corner: sites put their own hover toolbars at the top right (Google Chat, Jira).
    // For a message taller than the screen, stick to the bottom of the screen instead.
    pill.style.top = `${Math.max(4, Math.min(r.bottom + 4, innerHeight - h - 8))}px`;
    pill.style.left = `${Math.min(Math.max(4, r.right - w), innerWidth - w - 8)}px`;
    requestAnimationFrame(() => pill.classList.add('on'));
  }

  function hidePill() {
    if (!pill) return;
    pill.classList.remove('on');
    pill.style.display = 'none';
    pillTarget = null;
  }
  const scheduleHide = () => { clearTimeout(hideTimer); hideTimer = setTimeout(hidePill, 250); };

  document.addEventListener('mouseover', (e) => {
    if (!(settings?.showButton || settings?.manual) || !activeHere()) return;
    const path = e.composedPath();
    if (pill && path.includes(pill)) return;
    // never on a message that already has a TL;DR: hovering its box, the folded message, or a wrapper around them
    if (path.some((n) => n instanceof Element && n !== pill && n.hasAttribute(BOX_ATTR))) return scheduleHide();
    const el = path.find((n) => n instanceof Element && buttonable.has(n));
    const hasBox = el && (el.previousElementSibling?.hasAttribute?.(BOX_ATTR) || el.querySelector(`[${BOX_ATTR}]`));
    if (!el || hasBox || el.innerText.trim().length < BUTTON_MIN) return scheduleHide();
    if (el !== pillTarget || pill?.style.display === 'none') showPill(el);
    else clearTimeout(hideTimer);
  }, { passive: true });
  window.addEventListener('scroll', () => pillTarget && hidePill(), { passive: true, capture: true });

  // ---------------- reactive scan ----------------
  let pendingRoots = new Set([document.body]);
  let scanTimer = null;

  function scheduleScan(root) {
    pendingRoots.add(root || document.body);
    clearTimeout(scanTimer);
    scanTimer = setTimeout(scan, 300);
  }

  function scan() {
    if (!settings || !activeHere()) { pendingRoots.clear(); return; }
    const roots = [...pendingRoots].filter((r) => r.isConnected);
    pendingRoots = new Set();
    const withButton = settings.showButton || settings.manual;
    const minLen = withButton ? Math.min(BUTTON_MIN, settings.minChars) : settings.minChars;
    // go up a little: a mutation inside a message must re-evaluate the whole message
    const expanded = new Set(roots.map((r) => (r === document.body ? r : r.parentElement?.parentElement || r)));
    for (const root of expanded) {
      for (const el of findCandidates(root, minLen)) {
        buttonable.add(el);
        if (settings.manual) continue; // manual: TL;DR only on a click on the button
        if (el.textContent.length < settings.minChars) continue;
        if (el.previousElementSibling?.hasAttribute?.(BOX_ATTR)) continue; // already has its TL;DR
        if (processed.get(el) === signature(readBlock(el).text)) continue;
        io.observe(el);
      }
    }
  }

  let lastHref = location.href;
  new MutationObserver((muts) => {
    // SPA navigation (Jira /jira -> /browse): rescan the whole page, the allowlist may now match
    if (location.href !== lastHref) { lastHref = location.href; scheduleScan(document.body); }
    for (const m of muts) {
      // our own [image N] labels, added and removed in the same instant
      if (m.type === 'childList' && [...m.addedNodes, ...m.removedNodes].every((n) => n.nodeType === 1 && n.hasAttribute(MARK_ATTR))) continue;
      const t = m.target.nodeType === 1 ? m.target : m.target.parentElement;
      if (!t || t.closest(`[${BOX_ATTR}]`) || ourHosts.has(t)) continue;
      scheduleScan(t);
    }
  }).observe(document.documentElement, { childList: true, subtree: true, characterData: true });

  // ---------------- manual selection (context menu) ----------------
  api.runtime.onMessage.addListener((msg) => {
    if (msg.type !== 'tldrSelection') return;
    const sel = window.getSelection();
    const anchor = sel?.rangeCount ? sel.getRangeAt(0).commonAncestorContainer : document.body;
    const el = anchor.nodeType === 1 ? anchor : anchor.parentElement;
    runSummary(el, { text: msg.text, imgs: [] }, `sel:${msg.text.length}:${msg.text.slice(0, 40)}`, false);
  });

  loadSettings().then(() => scheduleScan());
})();
