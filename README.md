<p align="center"><img src="extension/icons/icon-128.png" width="96" alt=""></p>

<h1 align="center">Claude TL;DR</h1>

<p align="center"><i>Your coworker asked Claude. Claude answered with 47 lines. Your coworker pasted them into Jira.<br>
This extension folds them up and tells you what they meant.</i></p>

<p align="center"><img src="docs/before-after.png" alt="Before: a 40-line AI message. After: a 4-bullet TL;DR."></p>

## TL;DR

Spots AI walls of text in Google Chat and Jira (add any site from the popup), folds them, shows 3 bullet points instead. Summarized by **your** Claude (Claude Code), no API key.

## Install

You need Node 18+ and [Claude Code](https://claude.com/claude-code) signed in (`claude auth login`).

```bash
git clone https://github.com/jvnm-dev/claude-tldr.git && cd claude-tldr && ./install.sh
```

Then load the `extension/` folder:
- **Firefox**: `about:debugging#/runtime/this-firefox` → *Load Temporary Add-on* → `manifest.json`
- **Chrome & friends**: `chrome://extensions` → *Developer mode* → *Load unpacked*

The icon says "Connected to Claude"? Go read Jira in peace.

## Yes, but

- **Does it cost anything?** Your Claude quota. Haiku by default, it barely nibbles.
- **It doesn't work?** Run `./install.sh --check`, it tells you why. Otherwise, `~/.cache/claude-tldr/host.log`.
- **Uninstall?** `./install.sh --uninstall`. No hard feelings.

<sub>Yes, we used Claude to build a tool that summarizes what Claude writes. We are aware.</sub>
