#!/usr/bin/env bash
# Connects the browser extension to Claude Code on this machine (or removes the link).
# Usage: ./install.sh              install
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
    FF_DIRS=("$HOME/Library/Application Support/Mozilla/NativeMessagingHosts")
    CH_DIRS=("$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts"
             "$HOME/Library/Application Support/Chromium/NativeMessagingHosts"
             "$HOME/Library/Application Support/BraveSoftware/Brave-Browser/NativeMessagingHosts"
             "$HOME/Library/Application Support/Microsoft Edge/NativeMessagingHosts"
             "$HOME/Library/Application Support/Arc/User Data/NativeMessagingHosts") ;;
  Linux)
    FF_DIRS=("$HOME/.mozilla/native-messaging-hosts")
    CH_DIRS=("$HOME/.config/google-chrome/NativeMessagingHosts"
             "$HOME/.config/chromium/NativeMessagingHosts"
             "$HOME/.config/BraveSoftware/Brave-Browser/NativeMessagingHosts"
             "$HOME/.config/microsoft-edge/NativeMessagingHosts") ;;
  *) fail "Unsupported OS (macOS and Linux only)" ;;
esac

if [[ "${1:-}" == "--uninstall" ]]; then
  for d in "${FF_DIRS[@]}" "${CH_DIRS[@]}"; do rm -f "$d/$NAME.json"; done
  rm -f "$DIR/host/tldr_host.sh"
  ok "Uninstalled. The cache is still in ~/.cache/claude-tldr (delete it if you like)."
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
WRAPPER="$DIR/host/tldr_host.sh"
cat > "$WRAPPER" <<EOF
#!/bin/bash
export PATH="$(dirname "$CLAUDE"):$(dirname "$NODE"):/usr/bin:/bin:/usr/sbin:/sbin"
export CLAUDE_BIN="$CLAUDE"
exec "$NODE" "$DIR/host/tldr_host.js" "\$@"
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

for d in "${FF_DIRS[@]}"; do
  write_manifest "$d/$NAME.json" "\"allowed_extensions\": [\"$FIREFOX_ID\"]"
done
ok "Firefox"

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

If you move this folder, run ./install.sh again.
EOF
