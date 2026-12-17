# Marginalia Recall for Obsidian

[![CI](https://github.com/nqnhat369/obsidian-marginalia-recall/actions/workflows/ci.yml/badge.svg)](https://github.com/nqnhat369/obsidian-marginalia-recall/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/nqnhat369/obsidian-marginalia-recall)](https://github.com/nqnhat369/obsidian-marginalia-recall/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-amber.svg)](./LICENSE)

Turn passive reading into lasting understanding with a **4-strategy deep reading & active recall workflow** built directly on plain-text Markdown callouts (`> [!margin]`) and native Anki sync—zero external runtime dependencies, 100% offline-first.

---

## The 4-Strategy Deep Reading Loop

Most readers forget 90% of a book within a week because working memory overflows while skimming line after line. **Marginalia Recall** turns every Markdown book, article, transcript, or physical book note into an active memory system:

1. **Prepare Attention — Focus Studio**  
   A 60-second SVG visual gaze timer paired with guided **3-phase physiological sighs** (*deep nasal inhale → short top-up nasal inhale → long mouth exhale*) and optional **soft Web Audio chime cues** so you can keep your eyes focused or closed.
2. **Progressive Marginalia — Jeffrey Kaplan Method & Quick Symbols**  
   Summarize each paragraph in **one sentence** inside a standard `> [!margin]` callout (automatically floated into a dedicated right margin rail on wide reading panes that contain `[!margin]` notes). Includes a **live 1-sentence & anti-copy coach** (with optional **Strict Kaplan Mode** in Settings and `Ctrl/Cmd + Shift + Enter` quick override), cursor-aware **Merge 2 → 1** rollups, persistent draft recovery, a dedicated **Concrete Everyday Example** field (`- **Example:**`, inspired by Kaplan's *Economics / Beach Sand* technique), and **1-tap quick margin symbols** so 6 months later you can scan the margin in 10 seconds without rereading a single paragraph.
3. **Active Recall — Fog of War, Margin Digest & Pop Quiz**  
   - **Per-Pane Fog of War**: Blur the source text in the active pane while keeping your `[!margin]` rail sharp (and side notes unobstructed). Click or press `Enter` on any blurred block to verify, and track progress with the floating **Fog Recall HUD**.
   - **Margin-Only Digest & Weighted Pop Quiz**: Filter by quick symbol (`★` Core, `→` Action, `?` Verify) to review only your 1-sentence margin chain without rereading the book (with 1-click **Copy Digest as Markdown**), or run a **Surprise Pop Quiz** with `Still foggy` / `Clear recall` rating so trickier ideas resurface more often.
   - **Book Library & Chapter Chain Gate**: Organizes multi-book vaults, split chapter files, intro/unassigned notes, standalone web/video transcripts, and physical paper books with live search, progress meters, and chapter accordions. Opening Chapter `N` prompts you to recall Chapters `1..N-1` first and lets you compare side-by-side or save your recall back to `chapter_summary:`.
4. **Spaced Repetition — Direct AnkiConnect Sync**  
   Push `[!margin]` notes straight to your local Anki Desktop app with automatic hierarchical decks (`Books::<Book Title>::Chapter <N>`), inline Markdown formatting, `obsidian://open` deep links, `changeDeck` sync on rename, and hidden `%%anki:<id>%%` + deterministic sync tags so edits update existing cards without duplicates.

---

## Quick Margin Symbols (10-Second Scan)

Tap any symbol chip in the Popup Modal or Right-Sidebar Margin Pad to tag a margin note (`> [!margin] ★ Paragraph 3`), then filter by symbol in **Margin Digest** or **Library Search**:

| Symbol | Meaning | Use For |
|---|---|---|
| **`★`** | **Core** | Core thesis of the paragraph or chapter |
| **`?`** | **Verify** | Unclear point, skepticism, or claim to fact-check |
| **`!`** | **Insight** | Memorable insight, surprise, or quotable line |
| **`→`** | **Action** | Actionable takeaway to apply immediately |
| **`e.g.`** | **Example** | Illustrative example supporting the point above (also parses `VD`) |

---

## Capture Modes (Desktop & Mobile)

Choose your preferred capture flow in **Settings → Marginalia Recall → Capture mode**:
- **Popup modal (Default)** — Editorial card layout with full-width auto-growing inputs, persistent draft recovery, live Kaplan coach, and `Ctrl/Cmd + Enter` submit.
- **Right sidebar (Margin Pad)** — Keep your book text unobstructed on the left while capturing margin notes on the right; click any prior note to jump straight to its line.
- **Auto-detect device** — Uses the Right Sidebar on Desktop and Popup on Mobile (`Platform.isMobile`).

---

## Frontmatter Structure (Optional)

Organize multi-file books anywhere in your vault—no rigid folder structure required:

```yaml
---
book: "[[Outliers]]"
chapter: 2
part: 1
summary: "Bill Gates combined math talent with rare 8th-grade access to computers, logging 10,000 hours before founding Microsoft."
chapter_summary: "Rare early-access opportunities and 10,000 hours of deliberate practice separate outliers from peers."
---
```

- **Standalone notes (web clips, podcast/video transcripts)**: Omit `book:`—they appear automatically under *Standalone / Web / Video*.
- **Intro / Unassigned book notes**: Include `book:` without `chapter:`—they appear in a separate *Intro / Unassigned* group instead of Chapter 1.
- **Physical paper books**: Create a note with `book:` and `chapter:` containing only `> [!margin] Page ...` callouts. The plugin detects it as a **Paper** book automatically.

---

## Installation

### Option 1: Install via BRAT (Recommended for Beta Testing)
1. Install the **BRAT** community plugin in Obsidian.
2. Open **BRAT → Add Beta plugin** and enter:
   ```text
   nqnhat369/obsidian-marginalia-recall
   ```
3. Enable **Marginalia Recall** in **Settings → Community plugins**.

### Option 2: Manual Install from GitHub Releases
1. Download `main.js`, `manifest.json`, and `styles.css` from the [Latest Release](https://github.com/nqnhat369/obsidian-marginalia-recall/releases/latest).
2. Place them in `<Your Vault>/.obsidian/plugins/marginalia-recall/`.
3. Reload plugins and enable **Marginalia Recall**.

### AnkiConnect Setup (Optional, for Strategy 4)
1. In **Anki Desktop**, go to **Tools → Add-ons → Get Add-ons...**
2. Enter code **`2055492159`** (AnkiConnect) and restart Anki.
3. In Obsidian → **Settings → Marginalia Recall** → click **Test connection**.

---

## Development

```bash
npm install
npm test        # Run core unit tests (Node 22 native strip-types)
npm run build   # Type-check and bundle main.js
```

### Releasing a New Version
1. Update `version` in `manifest.json`, `package.json`, and `versions.json`.
2. Commit and push a semver tag **without** a `v` prefix (required by Obsidian):
   ```bash
   git tag 3.2.1 && git push origin 3.2.1
   ```
3. GitHub Actions automatically runs tests, builds `main.js`, and publishes the GitHub Release with `main.js`, `manifest.json`, and `styles.css`.

## License

MIT — see [LICENSE](./LICENSE).
