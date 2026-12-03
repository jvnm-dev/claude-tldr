<p align="center"><img src="extension/icons/icon-128.png" width="96" alt=""></p>

<h1 align="center">Claude TL;DR</h1>

<p align="center"><i>Your coworker asked Claude. Claude answered with 47 lines. Your coworker pasted them into Jira.<br>
This extension folds them up and tells you what they meant.</i></p>

<p align="center"><img src="docs/before-after.png" alt="Before: a 40-line AI message in a chat. After: a 3-line TL;DR, and the short human reply below is left alone."></p>

## TL;DR

Spots AI walls of text in Google Chat and Jira (add any site from the popup), folds them, shows 3 bullet points instead. Humans are left alone. Summarized by **your** Claude (Claude Code), no API key.

## What it does

**Jira comments too.** The 1,300-character "detailed breakdown" becomes what you actually need.

<img src="docs/feature-tracker.png" alt="An issue tracker comment before and after: a long root-cause analysis folded into 3 bullets.">

**Screenshots too.** Pictures in the message are read by Claude, and each one shows up under the bullet it belongs to.

**Express, Normal or Detailed.** Pick the length right in the TL;DR box: a sentence, the gist, or every detail. It sticks for the next ones.

**Or only when you ask.** Manual mode: nothing gets folded, hover a message and click TL;DR.

**Your rules.** Tell it how you like your TL;DRs, it applies them to every one.

<img src="docs/feature-instructions.png" alt="The default TL;DR next to one written with the instruction: one sentence max, start with what I need to do.">

**Any language in, yours out.** By default the TL;DR speaks the extension's language. Or the message's, or any other.

<img src="docs/feature-language.png" alt="A French status update folded into an English TL;DR.">

**One popup.** Sites, sensitivity, model, language, your instructions.

<img src="docs/feature-settings.png" alt="The settings popup in light and dark themes.">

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
