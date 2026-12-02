#!/usr/bin/env python3
"""Builds the README screenshots: the same page without and with the real extension script.
TL;DRs come from summaries.json (real output of the host). Run: python3 docs/src/build.py"""
import html, json, os, re, subprocess
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
SRC = os.path.join(ROOT, 'docs', 'src'); OUT = os.path.join(ROOT, 'docs')
M = json.load(open(os.path.join(SRC, 'messages.json')))
S = json.load(open(os.path.join(SRC, 'summaries.json')))
I18N = open(os.path.join(ROOT, 'extension', 'i18n.js')).read()
CONTENT = open(os.path.join(ROOT, 'extension', 'content.js')).read()
LOGO = 'data:image/svg+xml;base64,' + __import__('base64').b64encode(open(os.path.join(ROOT, 'extension/icons/logo.svg'), 'rb').read()).decode()
CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

def md(text):
    """Tiny markdown -> HTML, enough to look like a chat or a tracker comment."""
    out, lst = [], None
    for raw in text.split('\n'):
        line = html.escape(raw)
        line = re.sub(r'\*\*(.+?)\*\*', r'<b>\1</b>', line)
        line = re.sub(r'`(.+?)`', r'<code>\1</code>', line)
        m = re.match(r'^(- |\d+\. )(.*)', line)
        if m:
            tag = 'ul' if m.group(1) == '- ' else 'ol'
            if lst != tag:
                if lst: out.append(f'</{lst}>')
                out.append(f'<{tag}>'); lst = tag
            out.append(f'<li>{m.group(2)}</li>'); continue
        if lst: out.append(f'</{lst}>'); lst = None
        out.append(f'<p>{line}</p>' if line.strip() else '')
    if lst: out.append(f'</{lst}>')
    return ''.join(out)

def stub(summary, lang='en'):
    # headless screenshots never report elements as visible: say everything observed is on screen
    return """<script>
window.IntersectionObserver=class{constructor(cb){this.cb=cb}observe(el){setTimeout(()=>this.cb([{target:el,isIntersecting:true,intersectionRatio:1}],this),0)}unobserve(){}disconnect(){}takeRecords(){return[]}};
const SUM=%s;
globalThis.chrome={storage:{onChanged:{addListener(){}}},runtime:{onMessage:{addListener(){}},sendMessage:async(m)=>{
 if(m.type==='settings')return{ok:true,data:{enabled:true,model:'haiku',minChars:400,threshold:6,sites:[''],showButton:false,verifyDoubtful:true,lang:'%s',summaryLang:'ui',customPrompt:''}};
 if(m.type==='summarize')return{ok:true,data:{summary:SUM,cached:false}};
 return{ok:true,data:null};}}};
</script>""" % (json.dumps(summary), lang)

CHAT_CSS = """body{margin:0;background:#1f1f1f;color:#e3e3e3;font:14px/1.5 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;padding:20px 22px}
.msg{display:flex;gap:12px;margin-bottom:16px}.av{width:34px;height:34px;border-radius:50%;flex:none;display:grid;place-items:center;color:#fff;font-weight:700;font-size:13px}
.name{font-size:13px;color:#c4c7c5;margin-bottom:4px}.name small{color:#8e918f;margin-left:4px}
.bubble{background:#333537;border-radius:18px;padding:8px 14px}.text p{margin:0 0 6px}.text ul,.text ol{margin:0 0 6px;padding-left:22px}
.text code{background:#111;border-radius:4px;padding:0 5px;font-size:12.5px}"""
JIRA_CSS = """body{margin:0;background:#fff;color:#172b4d;font:14px/1.55 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;padding:20px 24px}
.issue{font-size:12px;color:#5e6c84;margin-bottom:4px}.title{font-size:20px;font-weight:600;margin:0 0 14px}
.h{font-size:13px;font-weight:600;color:#5e6c84;margin:0 0 10px;border-bottom:1px solid #ebecf0;padding-bottom:8px}
.msg{display:flex;gap:12px;margin-bottom:18px}.av{width:32px;height:32px;border-radius:50%;flex:none;display:grid;place-items:center;color:#fff;font-weight:700;font-size:12px}
.name{font-size:13px;margin-bottom:4px}.name b{font-weight:600}.name small{color:#5e6c84;margin-left:6px}
.text p{margin:0 0 8px}.text ul,.text ol{margin:0 0 8px;padding-left:22px}.text code{background:#f4f5f7;border-radius:3px;padding:1px 4px;font-size:12.5px}"""

def chat_page(body_msgs, script=''):
    msgs = ''.join(f'<div class="msg"><div class="av" style="background:{c}">{n[0]}</div><div><div class="name">{n}<small>{t}</small></div>'
                   f'<div class="bubble"><div class="text">{md(x)}</div></div></div></div>' for n, c, t, x in body_msgs)
    return f'<!doctype html><html><head><meta charset="utf-8"><style>{CHAT_CSS}</style>{script}</head><body>{msgs}</body></html>'

def jira_page(body_msgs, script=''):
    msgs = ''.join(f'<div class="msg"><div class="av" style="background:{c}">{n[0]}</div><div><div class="name"><b>{n}</b><small>{t}</small></div>'
                   f'<div class="text">{md(x)}</div></div></div>' for n, c, t, x in body_msgs)
    return (f'<!doctype html><html><head><meta charset="utf-8"><style>{JIRA_CSS}</style>{script}</head><body>'
            f'<div class="issue">SHOP-482 · Bug</div><div class="title">Checkout fails for some EU customers</div><div class="h">Activity</div>{msgs}</body></html>')

def with_ext(page, summary, lang='en'):
    return page.replace('</head>', stub(summary, lang) + '</head>').replace('</body>', f'<script>{I18N}</script><script>{CONTENT}</script></body>')

FRAME_CSS = """*{box-sizing:border-box}body{margin:0;width:1600px;height:900px;background:#f3eee6;font-family:-apple-system,'Segoe UI',Roboto,sans-serif;color:#1f1e1d;overflow:hidden;position:relative}
body::before{content:"";position:absolute;inset:0;background:radial-gradient(900px 500px at 85% 0%,rgba(217,119,87,.2),transparent 70%),radial-gradient(700px 500px at 0% 100%,rgba(217,119,87,.12),transparent 70%)}
.top{position:relative;display:flex;align-items:center;gap:16px;padding:38px 60px 0}.top img{width:54px;height:54px}
.top h1{margin:0;font:600 36px/1.05 ui-serif,Georgia,serif;letter-spacing:-.6px}.top p{margin:6px 0 0;font-size:19px;color:#6f6b66}.top p b{color:#c2603f}
.cols{position:relative;display:grid;grid-template-columns:1fr 70px 1fr;padding:26px 60px 0}
.lbl{display:flex;justify-content:space-between;align-items:baseline;margin:0 6px 10px;font-size:14px;color:#6f6b66}
.lbl span{font-weight:800;letter-spacing:3px;text-transform:uppercase;color:#8a847d}.right .lbl span{color:#c2603f}
.win{position:relative;border-radius:18px;overflow:hidden;box-shadow:0 18px 44px rgba(31,30,29,.22);height:680px;background:#1f1f1f}
.win.light{background:#fff}.win img{width:100%;display:block}
.fade{position:absolute;left:0;right:0;bottom:0;height:150px;display:flex;align-items:flex-end;justify-content:center;padding-bottom:18px;font-style:italic;font-size:15px}
.dark .fade{background:linear-gradient(transparent,#1f1f1f 78%);color:#9a9692}.light .fade{background:linear-gradient(transparent,#fff 78%);color:#8a847d}
.arrow{align-self:center;justify-self:center;width:52px;height:52px;border-radius:50%;background:#d97757;color:#fff;display:grid;place-items:center;font-size:26px;box-shadow:0 8px 20px rgba(217,119,87,.45)}
.chip.off{background:rgba(31,30,29,.06);color:#8a847d;font-weight:500}.chip{display:inline-block;margin:0 6px 10px;padding:5px 11px;border-radius:999px;background:rgba(217,119,87,.14);color:#c2603f;font-size:13.5px;font-weight:600}"""

_n = [0]
def part(page_html, h):
    """Screenshots one side on its own (the content script does not run inside iframes here)."""
    _n[0] += 1
    name = f'_part{_n[0]}'
    p = os.path.join(SRC, f'{name}.html'); open(p, 'w').write(page_html)
    png = os.path.join(SRC, f'{name}.png')
    subprocess.run([CHROME, '--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=2',
                    f'--window-size=705,{h}', '--virtual-time-budget=10000', f'--screenshot={png}', f'file://{p}'],
                   stderr=subprocess.DEVNULL, stdout=subprocess.DEVNULL, check=True)
    os.remove(p)
    return f'file://{png}'

def frame(title, tagline, left_lbl, left_note, left_src, right_lbl, right_note, right_src, light=False, fade=None, chip=None, left_chip=None):
    theme = 'light' if light else 'dark'
    return f"""<!doctype html><html><head><meta charset="utf-8"><style>{FRAME_CSS}</style></head><body>
<div class="top"><img src="{LOGO}" alt=""><div><h1>{title}</h1><p>{tagline}</p></div></div>
<div class="cols"><div class="left"><div class="lbl"><span>{left_lbl}</span>{left_note}</div>{f'<div class="chip off">{left_chip}</div>' if left_chip else ''}
<div class="win {theme}"{' style="height:640px"' if left_chip else ''}><img src="{part(left_src, 640 if left_chip else 680)}" alt="">{f'<div class="fade">{fade}</div>' if fade else ''}</div></div>
<div class="arrow">→</div>
<div class="right"><div class="lbl"><span>{right_lbl}</span>{right_note}</div>{f'<div class="chip">{chip}</div>' if chip else ''}
<div class="win {theme}"{' style="height:640px"' if chip else ''}><img src="{part(right_src, 640 if chip else 680)}" alt=""></div></div></div></body></html>"""

def shot(name, page_html, w=1600, h=900):
    p = os.path.join(SRC, f'{name}.html'); open(p, 'w').write(page_html)
    png = os.path.join(OUT, f'{name}.png')
    subprocess.run([CHROME, '--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=2',
                    f'--window-size={w},{h}', '--virtual-time-budget=8000', f'--screenshot={png}', f'file://{p}'],
                   stderr=subprocess.DEVNULL, stdout=subprocess.DEVNULL, check=True)
    subprocess.run(['sips', '-Z', str(w), png], stdout=subprocess.DEVNULL, check=True)
    os.remove(p)
    for x in os.listdir(SRC):
        if x.startswith('_part'): os.remove(os.path.join(SRC, x))
    print('wrote', png)

alex = ('Alex', '#5b7bbf', '10:42')
sam = ('Sam', '#3f8f6b', '10:44')
chat_msgs = [(*alex, M['chat']), (*sam, 'nice, thanks! I\'ll look after lunch')]

# 1. hero: chat
shot('before-after', frame('Claude TL;DR', "Your coworker's Claude wrote <b>40 lines</b>. You read <b>3</b>.",
    'Before', '~2 min of your life', chat_page(chat_msgs),
    'After', '8 seconds · humans left alone', with_ext(chat_page(chat_msgs), S['chat']),
    fade='…and 25 more lines. Then "Don\'t hesitate to reach out!" 😊'))

# 2. issue tracker comment
jira_msgs = [('Priya', '#6554c0', 'commented 2 hours ago', M['jira'])]
shot('feature-tracker', frame('Works in issue trackers', 'Jira comments too. Add any other site from the popup.',
    'Before', 'a 1,300-character comment', jira_page(jira_msgs),
    'After', 'what you actually need', with_ext(jira_page(jira_msgs), S['jira']), light=True,
    fade='…and the estimate, and the test card number, and "let me know!"'))

# 3. custom instructions
one = [(*alex, M['chat'])]
shot('feature-instructions', frame('Your instructions', 'Tell Claude how you like your TL;DRs. It applies them to every one.',
    'Default', '', with_ext(chat_page(one), S['chat']),
    'With your instructions', '', with_ext(chat_page(one), S['custom']),
    chip='“One sentence max. Start with what I need to do, if anything.”', left_chip='No instructions'))

# 4. response language
fr = [('Camille', '#b8613e', '09:15', M['fr'])]
shot('feature-language', frame('Any language in, yours out', 'TL;DRs come in your language by default, or in the message\'s.',
    'Before', 'a French status update', chat_page(fr),
    'After', 'TL;DR in English', with_ext(chat_page(fr), S['fr'])))

# 5. settings popup, light and dark
def popup_page(dark):
    st = {"enabled": True, "model": "haiku", "minChars": 400, "threshold": 6, "sites": ["chat.google.com", "mail.google.com/chat", "*.atlassian.net/jira", "*.atlassian.net/browse"],
          "showButton": False, "verifyDoubtful": True, "lang": "en", "summaryLang": "ui", "customPrompt": "One sentence max. Start with what I need to do, if anything."}
    stub_p = ("<script>globalThis.chrome={tabs:{query:async()=>[{url:'https://chat.google.com/u/0/'}]},storage:{sync:{set:async()=>{}}},"
              "permissions:{contains:async()=>true,request:async()=>true},runtime:{sendMessage:async(m)=>m.type==='settings'?{ok:true,data:%s}:"
              "m.type==='status'?{ok:true,data:{loggedIn:true,loginExpiresAt:null,localCache:214,cacheEntries:388}}:{ok:true}}};</script>") % json.dumps(st)
    p = open(os.path.join(ROOT, 'extension', 'popup.html')).read()
    p = p.replace('<script src="i18n.js"></script>', stub_p + f'<script>{I18N}</script>')
    p = p.replace('<script src="popup.js"></script>', '<script>' + open(os.path.join(ROOT, 'extension', 'popup.js')).read() + '</script>')
    p = p.replace('src="icons/', 'src="file://' + os.path.join(ROOT, 'extension', 'icons') + '/')
    # pin the theme, whatever the OS running the build uses
    p = p.replace('@media (prefers-color-scheme: dark) {', '@media all {' if dark else '@media not all {')
    return p

def popup_shot(dark):
    _n[0] += 1
    name = f'_part{_n[0]}'
    p = os.path.join(SRC, f'{name}.html'); open(p, 'w').write(popup_page(dark))
    png = os.path.join(SRC, f'{name}.png')
    subprocess.run([CHROME, '--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=2',
                    '--window-size=340,1060', '--virtual-time-budget=4000', f'--screenshot={png}', f'file://{p}'],
                   stderr=subprocess.DEVNULL, stdout=subprocess.DEVNULL, check=True)
    os.remove(p)
    return f'file://{png}'

settings = f"""<!doctype html><html><head><meta charset="utf-8"><style>{FRAME_CSS}
.pops{{position:relative;display:flex;justify-content:center;gap:60px;padding:26px 60px 0}}
.pop{{width:340px;height:700px;border-radius:16px;overflow:hidden;box-shadow:0 18px 44px rgba(31,30,29,.25);background:#faf9f5}}
.pop img{{width:340px;display:block}}.pop.d{{background:#1f1e1d}}
.side{{align-self:center;max-width:430px;font-size:18px;line-height:1.6;color:#4a4642}}.side b{{color:#c2603f}}.side ul{{padding-left:20px;margin:0}}.side li{{margin:8px 0}}
</style></head><body>
<div class="top"><img src="{LOGO}" alt=""><div><h1>Simple settings</h1><p>One popup. Light or dark, 6 languages.</p></div></div>
<div class="pops"><div class="pop"><img src="{popup_shot(False)}" alt=""></div><div class="pop d"><img src="{popup_shot(True)}" alt=""></div>
<div class="side"><ul><li><b>Sites</b>: Google Chat and Jira out of the box, add any other.</li><li><b>Sensitivity</b>: how eager it is to fold.</li>
<li><b>Model</b>: Haiku (fast) or Sonnet (sharper).</li><li><b>Response language</b>: yours, the message's, or any.</li><li><b>Your instructions</b>: added to every TL;DR.</li></ul></div></div></body></html>"""
shot('feature-settings', settings)
