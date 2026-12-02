#!/usr/bin/env bash
# Connects the browser extension to Claude Code on this machine (or removes the link).
# Usage: ./install.sh              install
#        ./install.sh --check      find out why the popup says the host is unreachable
#        ./install.sh --uninstall  uninstall
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
NAME="claude_tldr"
FIREFOX_ID="claude-tldr@local"
CHROME_ID="mfpfpcjmjlnmdloienficpfhkgedpekf" # fixed by the "key" field of the manifest

ok()   { printf '  \033[32m✓\033[0m %s\n' "$*"; }
fail() { printf '  \033[31m✗\033[0m %s\n' "$*"; exit 1; }

case "$(uname)" in
  Darwin)
    FF_DIRS=("$HOME/Library/Application Support/Mozilla/NativeMessagingHosts"
             "$HOME/Library/Application Support/LibreWolf/NativeMessagingHosts"
             "$HOME/Library/Application Support/zen/NativeMessagingHosts")
    CH_DIRS=("$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts"
             "$HOME/Library/Application Support/Chromium/NativeMessagingHosts"
             "$HOME/Library/Application Support/BraveSoftware/Brave-Browser/NativeMessagingHosts"
             "$HOME/Library/Application Support/Microsoft Edge/NativeMessagingHosts"
             "$HOME/Library/Application Support/Arc/User Data/NativeMessagingHosts"
             "$HOME/Library/Application Support/Google/Chrome Beta/NativeMessagingHosts"
             "$HOME/Library/Application Support/Google/Chrome Canary/NativeMessagingHosts"
             "$HOME/Library/Application Support/Vivaldi/NativeMessagingHosts"
             "$HOME/Library/Application Support/com.operasoftware.Opera/NativeMessagingHosts") ;;
  Linux)
    FF_DIRS=("$HOME/.mozilla/native-messaging-hosts"
             "$HOME/.librewolf/native-messaging-hosts"
             "$HOME/.zen/native-messaging-hosts")
    CH_DIRS=("$HOME/.config/google-chrome/NativeMessagingHosts"
             "$HOME/.config/chromium/NativeMessagingHosts"
             "$HOME/.config/BraveSoftware/Brave-Browser/NativeMessagingHosts"
             "$HOME/.config/microsoft-edge/NativeMessagingHosts"
             "$HOME/.config/vivaldi/NativeMessagingHosts"
             "$HOME/.config/opera/NativeMessagingHosts") ;;
  *) fail "Unsupported OS (macOS and Linux only)" ;;
esac

# The host is copied here, outside the repo: browsers can always run it, wherever the repo lives
# (macOS won't let a browser run files from ~/Documents, ~/Desktop or ~/Downloads).
if [[ "$(uname)" == Darwin ]]; then HOST_DIR="$HOME/Library/Application Support/claude-tldr"
else HOST_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/claude-tldr"; fi
WRAPPER="$HOST_DIR/tldr_host.sh"

if [[ "${1:-}" == "--uninstall" ]]; then
  for d in "${FF_DIRS[@]}" "${CH_DIRS[@]}"; do rm -f "$d/$NAME.json"; done
  rm -rf "$HOST_DIR"
  rm -f "$DIR/host/tldr_host.sh" # left by older versions
  ok "Uninstalled. The cache is still in ~/.cache/claude-tldr (delete it if you like)."
  exit 0
fi

if [[ "${1:-}" == "--check" ]]; then
  echo "Claude TL;DR: checking"
  warn() { printf '  \033[33m!\033[0m %s\n' "$*"; }
  found=0
  for d in "${FF_DIRS[@]}" "${CH_DIRS[@]}"; do
    f="$d/$NAME.json"
    [[ -f "$f" ]] || continue
    found=1
    p="$(sed -n 's/.*"path": *"\(.*\)".*/\1/p' "$f")"
    if [[ -x "$p" ]]; then ok "$f"; else warn "$f points to $p, which is missing: run ./install.sh again"; fi
  done
  (( found )) || warn "No browser registration found: run ./install.sh"
  grep -q "$HOST_DIR" "${FF_DIRS[0]}/$NAME.json" 2>/dev/null || warn "Registration from an older version: run ./install.sh again"
  cmp -s "$DIR/host/tldr_host.js" "$HOST_DIR/tldr_host.js" || warn "Installed host is out of date: run ./install.sh again"
  [[ -e /snap/bin/firefox ]] && warn "Snap Firefox detected: it may not be allowed to start local programs. Use the .deb or Mozilla's own build if the popup stays red"
  if [[ -x "$WRAPPER" ]]; then
    echo "  Talking to the host like a browser would..."
    "$(command -v node)" -e '
      const {spawn}=require("child_process");
      const p=spawn(process.argv[1]); const b=Buffer.from(JSON.stringify({type:"status"})); const h=Buffer.alloc(4); h.writeUInt32LE(b.length);
      p.stdin.write(Buffer.concat([h,b])); let o=Buffer.alloc(0), e="";
      const done=(m,c)=>{console.log(m); p.kill(); process.exit(c);};
      setTimeout(()=>done("  host did not answer within 20 s"+(e?": "+e.trim():""),1),20000);
      p.stderr.on("data",d=>e+=d);
      p.stdout.on("data",d=>{o=Buffer.concat([o,d]); if(o.length>=4&&o.length>=4+o.readUInt32LE(0)){const r=JSON.parse(o.subarray(4,4+o.readUInt32LE(0)));
        done(r.ok ? "  host OK, Claude "+(r.loggedIn?"signed in":"NOT signed in: run claude auth login") : "  host error: "+r.error, r.ok&&r.loggedIn?0:1);}});
      p.on("exit",c=>done("  host exited (code "+c+")"+(e?": "+e.trim():""),1));
    ' "$WRAPPER" && ok "Host works. If the popup is still red, reload the extension, then send the error shown in the popup"
  else
    warn "Host not installed: run ./install.sh"
  fi
  exit 0
fi

echo "Claude TL;DR: installing"

# 1. requirements
NODE="$(command -v node || true)"
[[ -n "$NODE" ]] || fail "Node.js not found. Install it: https://nodejs.org (v18 or later)"
NODE_MAJOR="$("$NODE" -p 'process.versions.node.split(".")[0]')"
(( NODE_MAJOR >= 18 )) || fail "Node.js $NODE_MAJOR is too old, v18 or later is required"
ok "Node.js v$("$NODE" -v | tr -d v)"

CLAUDE="$(command -v claude || true)"
[[ -n "$CLAUDE" ]] || fail "Claude Code not found. Install it: https://claude.com/claude-code"
ok "Claude Code $("$CLAUDE" --version 2>/dev/null | head -1)"

if "$CLAUDE" auth status --json 2>/dev/null | grep -q '"loggedIn": *true'; then
  ok "Signed in to Claude"
else
  fail "Claude Code is not signed in. Run: claude auth login   then run ./install.sh again"
fi

# 2. host launcher (browsers start it with a minimal PATH, so absolute paths are baked in)
mkdir -p "$HOST_DIR"
cp "$DIR/host/tldr_host.js" "$HOST_DIR/tldr_host.js"
rm -f "$DIR/host/tldr_host.sh" # left by older versions
cat > "$WRAPPER" <<EOF
#!/bin/bash
export PATH="$(dirname "$CLAUDE"):$(dirname "$NODE"):/usr/bin:/bin:/usr/sbin:/sbin"
export CLAUDE_BIN="$CLAUDE"
exec "$NODE" "$HOST_DIR/tldr_host.js" "\$@"
EOF
chmod +x "$WRAPPER"

# 3. register the host with each browser
write_manifest() { # $1 = file, $2 = allowed_* line
  mkdir -p "$(dirname "$1")"
  cat > "$1" <<EOF
{
  "name": "$NAME",
  "description": "Claude TL;DR native host",
  "path": "$WRAPPER",
  "type": "stdio",
  $2
}
EOF
}

for i in "${!FF_DIRS[@]}"; do
  d="${FF_DIRS[$i]}"
  (( i == 0 )) || [[ -d "$(dirname "$d")" ]] || continue # Firefox always, forks only if installed
  write_manifest "$d/$NAME.json" "\"allowed_extensions\": [\"$FIREFOX_ID\"]"
  label="$(basename "$(dirname "$d")")"; [[ "$label" == "Mozilla" || "$label" == ".mozilla" ]] && label="Firefox"
  ok "$label"
done

for d in "${CH_DIRS[@]}"; do
  [[ -d "$(dirname "$d")" ]] || continue # browser not installed
  write_manifest "$d/$NAME.json" "\"allowed_origins\": [\"chrome-extension://$CHROME_ID/\"]"
  label="$(basename "$(dirname "$d")")"
  [[ "$label" == "User Data" ]] && label="$(basename "$(dirname "$(dirname "$d")")")" # Arc
  ok "$label"
done

cat <<EOF

All set. Now load the extension in your browser:

  Firefox: open about:debugging#/runtime/this-firefox
           → "Load Temporary Add-on…"
           → pick $DIR/extension/manifest.json

  Chrome:  open chrome://extensions → turn on "Developer mode"
           → "Load unpacked" → pick $DIR/extension

After a git pull, run ./install.sh again to update the host.
EOF
