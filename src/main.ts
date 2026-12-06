import { debounce, MarkdownView, Notice, Platform, Plugin, setIcon, TFile, WorkspaceLeaf } from "obsidian";
import { syncCardToAnki } from "./anki";
import { BOOK_VIEW_TYPE, BookLibraryView, type PendingMarginSource, type SidebarTab } from "./book-view";
import {
  applyAnkiIdUpdates,
  buildLibraryIndex,
  DEFAULT_SETTINGS,
  detectPaperBookNote,
  displayTitleFromBookKey,
  extractPrecedingParagraph,
  findInsertLineAfterSnippet,
  findMarginBlocksInRange,
  getLockedPriorChapters,
  inferChapterNumber,
  latestCondensedSentence,
  normalizeWikiTarget,
  parseMarginBlocks,
  parsePositiveInt,
  replaceMarginBlock,
  resolveCaptureMode,
  shouldSyncToAnki,
  type AnkiIdUpdate,
  type BookTree,
  type ChapterGroup,
  type DigestEntry,
  type FormatMarginInput,
  type LibraryIndex,
  type MarginBlock,
  type MarginaliaSettings,
  type NoteDescriptor
} from "./core";
import {
  AddMarginaliaModal,
  ChapterGateModal,
  CondenseLevelModal,
  FocusSessionModal,
  ReviewDigestModal
} from "./modals";
import { SelectionPopover } from "./selection-popover";
import { MarginaliaSettingTab } from "./settings";

export default class MarginaliaRecallPlugin extends Plugin {
  settings: MarginaliaSettings = { ...DEFAULT_SETTINGS };
  private fogActive = false;
  private lastMarkdownFile: TFile | null = null;
  private lastMarkdownLeaf: WorkspaceLeaf | null = null;
  private fogHudEl: HTMLElement | null = null;
  private isSyncingAnki = false;
  private marginParseCache = new Map<string, { mtime: number; promise: Promise<MarginBlock[]> }>();
  private selectionPopover: SelectionPopover | null = null;
  private promptedGatePaths = new Set<string>();

  async onload(): Promise<void> {
    await this.loadSettings();

    this.registerView(BOOK_VIEW_TYPE, (leaf) => new BookLibraryView(leaf, this));

    this.addRibbonIcon("book-open-check", "Marginalia Recall: Open library & margin pad", () => {
      void this.activateBookView();
    });

    this.addRibbonIcon("cloud-fog", "Marginalia Recall: Toggle Fog of War (active recall)", () => {
      this.toggleFogOfWar();
    });

    // Command 1: Focus Session (Strategy 1)
    this.addCommand({
      id: "start-focus-session",
      name: "1. Start focus session (60s gaze & physiological sigh)",
      callback: () => this.openFocusSession()
    });

    // Command 2: Add progressive marginalia (Strategy 2 — respects popup / sidebar / auto setting)
    this.addCommand({
      id: "add-progressive-marginalia",
      name: "2. Add progressive marginalia note [!margin]",
      callback: () => {
        void this.triggerAddMarginalia();
      }
    });

    // Command 2a: Open Margin Pad directly in right sidebar
    this.addCommand({
      id: "open-margin-pad",
      name: "2a. Open margin pad in right sidebar",
      callback: () => {
        const file = this.getTargetMarkdownFile();
        const snapshot = file ? this.captureEditorSelection(file) : undefined;
        void this.activateBookView(
          "margin",
          true,
          file && snapshot ? { path: file.path, text: snapshot } : undefined
        );
      }
    });

    // Command 3: Condense current file into frontmatter summary
    this.addCommand({
      id: "condense-current-note",
      name: "2b. Condense current note into one summary sentence",
      checkCallback: (checking) => {
        const file = this.getTargetMarkdownFile();
        if (!file) return false;
        if (!checking) void this.condenseCurrentNote(file);
        return true;
      }
    });

    // Command 4: Fog of War toggle (Strategy 3)
    this.addCommand({
      id: "toggle-fog-of-war",
      name: "3. Toggle Fog of War (blur source text for active recall)",
      callback: () => this.toggleFogOfWar()
    });

    // Command 5: Open Book View sidebar
    this.addCommand({
      id: "open-book-view",
      name: "3b. Open book library sidebar",
      callback: () => {
        void this.activateBookView("library", false);
      }
    });

    // Command 5b: Margin-Only Digest & Pop Quiz (Kaplan 2-hour review)
    this.addCommand({
      id: "open-review-digest",
      name: "3c. Open margin digest & pop quiz (Kaplan rapid review)",
      callback: () => {
        void this.openReviewDigestModal("digest");
      }
    });

    // Command 6: Sync active note to Anki (Strategy 4)
    this.addCommand({
      id: "sync-active-note-to-anki",
      name: "4. Sync active note's [!margin] notes to Anki",
      callback: () => {
        void this.syncActiveNoteToAnki();
      }
    });

    // Command 7: Auto-tag active note as book chapter (sets book/chapter/part frontmatter)
    this.addCommand({
      id: "mark-as-book-chapter",
      name: "5. Mark active note as book chapter (auto frontmatter)",
      checkCallback: (checking) => {
        const file = this.getTargetMarkdownFile();
        if (!file) return false;
        if (!checking) void this.markNoteAsBookChapter(file);
        return true;
      }
    });

    // Reading View PostProcessor: Fog of War click/keyboard reveal + Anki badge on [!margin] callouts
    this.registerMarkdownPostProcessor((el, ctx) => {
      const marginCallouts = el.matches('.callout[data-callout="margin"]')
        ? [el]
        : Array.from(el.querySelectorAll<HTMLElement>('.callout[data-callout="margin"]'));
      if (marginCallouts.length > 0 && ctx.sourcePath) {
        const file = this.app.vault.getAbstractFileByPath(ctx.sourcePath);
        if (file instanceof TFile) {
          const calloutInfos = marginCallouts.map((calloutEl) => ({
            calloutEl,
            info: ctx.getSectionInfo(calloutEl) ?? ctx.getSectionInfo(el)
          }));
          void this.getParsedBlocks(file).then((parsed) => {
            const rangeIndexMap = new Map<string, number>();
            const stripMd = (s: string) => s.replace(/[*_~`]+/g, "").trim();
            calloutInfos.forEach(({ calloutEl, info }) => {
              if (!calloutEl.isConnected || calloutEl.querySelector(".mr-callout-anki-badge")) return;
              const titleEl = calloutEl.querySelector(".callout-title-inner");
              const titleText = titleEl?.textContent?.trim() ?? "";

              let matched: MarginBlock | undefined;
              if (info) {
                const exactStart = parsed.find((b) => b.startLine === info.lineStart);
                const inRange = findMarginBlocksInRange(parsed, info.lineStart, info.lineEnd);
                const rangeKey = `${info.lineStart}:${info.lineEnd}`;
                const localIdx = rangeIndexMap.get(rangeKey) ?? 0;
                rangeIndexMap.set(rangeKey, localIdx + 1);
                if (inRange.length === 1) {
                  matched = inRange[0];
                } else if (exactStart && localIdx === 0) {
                  matched = exactStart;
                } else {
                  matched = inRange[localIdx];
                }
              } else if (titleText) {
                const titleMatches = parsed.filter((b) => {
                  const fullTitle = b.symbol ? `${b.symbol} ${b.title}` : b.title;
                  return (
                    fullTitle === titleText ||
                    b.title === titleText ||
                    stripMd(fullTitle) === titleText ||
                    stripMd(b.title) === titleText
                  );
                });
                if (titleMatches.length === 1) {
                  matched = titleMatches[0];
                }
              }

              if (matched?.ankiId && titleEl?.parentElement) {
                const badge = titleEl.parentElement.createSpan({
                  cls: "mr-callout-anki-badge",
                  text: "Anki ✓"
                });
                badge.setAttr("title", `Synced to Anki (#${matched.ankiId})`);
              }
            });
          });
        }
      }

      const blocks = el.querySelectorAll<HTMLElement>("p, li, h1, h2, h3, h4, blockquote:not(.callout)");
      blocks.forEach((node) => {
        if (node.closest('.callout[data-callout="margin"]')) return;
        node.addClass("mr-fog-target");
        if (this.fogActive) node.setAttr("tabindex", "0");
        const toggleReveal = (ev: Event) => {
          if (!this.fogActive) return;
          ev.stopPropagation();
          node.classList.toggle("is-revealed");
          this.updateFogHud();
        };
        node.addEventListener("click", toggleReveal);
        node.addEventListener("keydown", (ev: KeyboardEvent) => {
          if (this.fogActive && (ev.key === "Enter" || ev.key === " ")) {
            ev.preventDefault();
            node.classList.toggle("is-revealed");
            this.updateFogHud();
          }
        });
      });
    });

    // Live Preview click-to-reveal handler
    this.registerDomEvent(document, "click", (ev: MouseEvent) => {
      if (!this.fogActive) return;
      const target = ev.target as HTMLElement | null;
      if (target?.closest(".mr-fog-hud")) return;
      const line = target?.closest(".cm-line") as HTMLElement | null;
      if (line && !line.closest(".cm-callout")) {
        line.classList.toggle("is-revealed");
        this.updateFogHud();
      }
    });

    // Fog of War keyboard navigation: J / K cycles .mr-fog-target blocks, Space / Enter reveals
    this.registerDomEvent(document, "keydown", (ev: KeyboardEvent) => {
      if (!this.fogActive || ev.defaultPrevented || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      const active = document.activeElement as HTMLElement | null;
      if (
        active &&
        (active.tagName === "INPUT" ||
          active.tagName === "TEXTAREA" ||
          active.tagName === "SELECT" ||
          active.isContentEditable ||
          active.closest(".modal, .mr-sidebar"))
      ) {
        return;
      }

      const target = this.getActiveFogTarget();
      if (!target || target.mode !== "preview") return;
      const nodes = Array.from(
        target.scope.querySelectorAll<HTMLElement>(".markdown-preview-view .mr-fog-target")
      );
      if (nodes.length === 0) return;

      const key = ev.key.toLowerCase();
      if (key === "j" || key === "k") {
        ev.preventDefault();
        const curIdx = active ? nodes.indexOf(active) : -1;
        const nextIdx =
          key === "j"
            ? curIdx < 0
              ? 0
              : Math.min(nodes.length - 1, curIdx + 1)
            : curIdx <= 0
              ? 0
              : curIdx - 1;
        const nextNode = nodes[nextIdx];
        if (nextNode) {
          nextNode.focus({ preventScroll: true });
          nextNode.scrollIntoView({ block: "center", behavior: "smooth" });
        }
      } else if ((ev.key === " " || ev.key === "Enter") && active && !nodes.includes(active)) {
        // When no specific fog block is focused yet, Space/Enter reveals the first unrevealed block
        const firstHidden = nodes.find((n) => !n.classList.contains("is-revealed"));
        if (firstHidden) {
          ev.preventDefault();
          firstHidden.classList.add("is-revealed");
          firstHidden.focus({ preventScroll: true });
          firstHidden.scrollIntoView({ block: "center", behavior: "smooth" });
          this.updateFogHud();
        }
      }
    });

    // Editor context menu: Add [!margin] note (uses selection snapshot as sourceParagraph if present)
    this.registerEvent(
      this.app.workspace.on("editor-menu", (menu, editor, info) => {
        if (!(info instanceof MarkdownView) || !info.file) return;
        const selected = editor.getSelection().trim();
        menu.addItem((item) =>
          item
            .setTitle("Add [!margin] note")
            .setIcon("feather")
            .onClick(() => {
              this.lastMarkdownLeaf = info.leaf;
              this.lastMarkdownFile = info.file;
              void this.triggerAddMarginalia(selected || undefined);
            })
        );
      })
    );

    this.registerEvent(
      this.app.workspace.on("file-open", (file) => {
        if (file instanceof TFile && file.extension === "md") {
          void this.maybeCheckVaultWideChapterGate(file);
        }
      })
    );

    this.registerEvent(
      this.app.workspace.on("active-leaf-change", (leaf) => {
        this.selectionPopover?.hide();
        const view = leaf?.view;
        if (leaf && view instanceof MarkdownView && view.file) {
          this.lastMarkdownLeaf = leaf;
          this.lastMarkdownFile = view.file;
          void this.refreshBookViews(true);
        }
        if (this.fogActive) this.updateFogHud();
      })
    );

    this.registerEvent(
      this.app.workspace.on("layout-change", () => {
        this.selectionPopover?.hide();
        if (this.fogActive) this.updateFogHud();
      })
    );

    const debouncedRefresh = debounce(() => {
      void this.refreshBookViews(true);
    }, 1000, true);

    this.registerEvent(
      this.app.metadataCache.on("changed", (file) => {
        this.marginParseCache.delete(file.path);
        debouncedRefresh();
      })
    );

    this.registerEvent(
      this.app.vault.on("modify", (file) => {
        this.marginParseCache.delete(file.path);
      })
    );

    this.registerEvent(
      this.app.vault.on("delete", (file) => {
        this.marginParseCache.delete(file.path);
        this.promptedGatePaths.delete(file.path);
      })
    );

    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        this.marginParseCache.delete(oldPath);
        this.marginParseCache.delete(file.path);
        this.promptedGatePaths.delete(oldPath);
      })
    );

    this.selectionPopover = new SelectionPopover(this);
    this.selectionPopover.refresh();

    this.addSettingTab(new MarginaliaSettingTab(this.app, this));
  }

  onunload(): void {
    document.body.classList.remove("mr-fog-of-war");
    document.querySelectorAll(".mr-fog-target[tabindex]").forEach((el) => el.removeAttribute("tabindex"));
    document.querySelectorAll(".is-revealed").forEach((el) => el.classList.remove("is-revealed"));
    this.destroyFogHud();
    this.selectionPopover?.destroy();
    this.selectionPopover = null;
    this.lastMarkdownLeaf = null;
    this.marginParseCache.clear();
    this.promptedGatePaths.clear();
  }

  refreshSelectionPopover(): void {
    this.selectionPopover?.refresh();
  }

  private findMarkdownLeaf(file: TFile | null): WorkspaceLeaf | undefined {
    if (!file) return undefined;
    const activeView = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (activeView && activeView.file?.path === file.path) {
      return activeView.leaf;
    }

    const leaves = this.app.workspace.getLeavesOfType("markdown");
    if (
      this.lastMarkdownLeaf &&
      leaves.includes(this.lastMarkdownLeaf) &&
      this.lastMarkdownLeaf.view instanceof MarkdownView &&
      this.lastMarkdownLeaf.view.file?.path === file.path
    ) {
      return this.lastMarkdownLeaf;
    }

    return (
      leaves.find(
        (l) => l.view instanceof MarkdownView && l.view.file?.path === file.path && l.view.getMode() === "source"
      ) ?? leaves.find((l) => l.view instanceof MarkdownView && l.view.file?.path === file.path)
    );
  }

  private getParsedBlocks(file: TFile): Promise<MarginBlock[]> {
    const mtime = file.stat.mtime;
    const cached = this.marginParseCache.get(file.path);
    if (cached && cached.mtime === mtime) {
      return cached.promise;
    }
    const promise = this.app.vault
      .cachedRead(file)
      .then((raw) => parseMarginBlocks(raw))
      .catch((err) => {
        this.marginParseCache.delete(file.path);
        throw err;
      });
    if (this.marginParseCache.size >= 200) {
      const oldestKey = this.marginParseCache.keys().next().value;
      if (oldestKey !== undefined) this.marginParseCache.delete(oldestKey);
    }
    this.marginParseCache.set(file.path, { mtime, promise });
    return promise;
  }

  private getActiveFogTarget(): { scope: HTMLElement; mode: "preview" | "source" } | null {
    const activeView = this.app.workspace.getActiveViewOfType(MarkdownView);
    const view =
      activeView ??
      (() => {
        const leaf = this.findMarkdownLeaf(this.getTargetMarkdownFile());
        return leaf?.view instanceof MarkdownView ? leaf.view : null;
      })();
    if (!view) return null;
    return { scope: view.containerEl, mode: view.getMode() };
  }

  isFogActive(): boolean {
    return this.fogActive;
  }

  getTargetMarkdownFile(): TFile | null {
    const active = this.app.workspace.getActiveFile();
    if (active && active.extension === "md") {
      this.lastMarkdownFile = active;
      return active;
    }
    return this.lastMarkdownFile;
  }

  toggleFogOfWar(): void {
    this.fogActive = !this.fogActive;
    document.body.classList.toggle("mr-fog-of-war", this.fogActive);
    const fogTargets = document.querySelectorAll(".mr-fog-target");
    if (!this.fogActive) {
      fogTargets.forEach((el) => el.removeAttribute("tabindex"));
      document.querySelectorAll(".is-revealed").forEach((el) => el.classList.remove("is-revealed"));
      this.destroyFogHud();
    } else {
      fogTargets.forEach((el) => el.setAttribute("tabindex", "0"));
      this.mountFogHud();
      this.updateFogHud();
    }
    new Notice(
      this.fogActive
        ? "Fog of War active: speak ideas aloud from [!margin] clues, click blurred blocks to verify."
        : "Fog of War exited."
    );
    void this.refreshBookViews();
  }

  private mountFogHud(): void {
    this.destroyFogHud();
    const hud = document.body.createDiv({ cls: "mr-fog-hud" });
    hud.setAttr("role", "region");
    hud.setAttr("aria-label", "Fog of War recall controls");

    const statusWrap = hud.createDiv({ cls: "mr-fog-hud-status" });
    const iconSpan = statusWrap.createSpan({ cls: "mr-btn-icon" });
    iconSpan.setAttr("aria-hidden", "true");
    setIcon(iconSpan, "cloud-fog");
    const countSpan = statusWrap.createSpan({ cls: "mr-fog-hud-count", text: "Fog mode" });
    countSpan.setAttr("aria-live", "polite");

    const resetBtn = hud.createEl("button", { cls: "mr-hud-btn", text: "Re-blur" });
    resetBtn.setAttr("type", "button");
    resetBtn.addEventListener("click", () => {
      const target = this.getActiveFogTarget();
      target?.scope.querySelectorAll(".is-revealed").forEach((el) => el.classList.remove("is-revealed"));
      this.updateFogHud();
    });

    const revealAllBtn = hud.createEl("button", { cls: "mr-hud-btn", text: "Reveal all" });
    revealAllBtn.setAttr("type", "button");
    revealAllBtn.addEventListener("click", () => {
      const target = this.getActiveFogTarget();
      target?.scope
        .querySelectorAll(".markdown-preview-view .mr-fog-target, .markdown-source-view.mod-cm6 .cm-line:not(.cm-callout *)")
        .forEach((el) => el.classList.add("is-revealed"));
      this.updateFogHud();
    });

    const exitBtn = hud.createEl("button", { cls: "mr-hud-btn is-exit", text: "Exit" });
    exitBtn.setAttr("type", "button");
    exitBtn.addEventListener("click", () => this.toggleFogOfWar());

    this.fogHudEl = hud;
  }

  private updateFogHud(): void {
    if (!this.fogHudEl) return;
    const countEl = this.fogHudEl.querySelector(".mr-fog-hud-count");
    if (!countEl) return;
    const target = this.getActiveFogTarget();
    if (!target) {
      countEl.textContent = "Fog recall active";
      return;
    }
    const { scope, mode } = target;
    if (mode === "preview") {
      const previewTargets = scope.querySelectorAll(".markdown-preview-view .mr-fog-target");
      if (previewTargets.length > 0) {
        const revealed = scope.querySelectorAll(".markdown-preview-view .mr-fog-target.is-revealed").length;
        countEl.textContent = `Fog recall • ${revealed}/${previewTargets.length} verified`;
        return;
      }
    }
    const revealedLines = scope.querySelectorAll(".markdown-source-view.mod-cm6 .cm-line.is-revealed").length;
    countEl.textContent = revealedLines > 0 ? `Fog recall • ${revealedLines} revealed` : "Fog recall active";
  }

  private destroyFogHud(): void {
    if (this.fogHudEl) {
      this.fogHudEl.remove();
      this.fogHudEl = null;
    }
  }

  openFocusSession(): void {
    new FocusSessionModal(
      this.app,
      this.settings.gazeSeconds,
      this.settings.sighCount,
      () => new Notice("Full attention engaged — begin deep reading and margin notes!")
    ).open();
  }

  private captureEditorSelection(file: TFile): string | undefined {
    const mdLeaf = this.findMarkdownLeaf(file);
    if (mdLeaf?.view instanceof MarkdownView) {
      if (mdLeaf.view.getMode() === "source") {
        const selected = mdLeaf.view.editor.getSelection().trim();
        return selected.length > 0 ? selected : undefined;
      }
      if (mdLeaf.view.getMode() === "preview") {
        const domSel = window.getSelection();
        const previewRoot = mdLeaf.view.contentEl.querySelector(".markdown-preview-view");
        const anchorNode = domSel?.anchorNode ?? null;
        if (domSel && !domSel.isCollapsed && previewRoot && anchorNode && previewRoot.contains(anchorNode)) {
          const text = domSel.toString().trim();
          return text.length > 0 ? text : undefined;
        }
      }
    }
    return undefined;
  }

  private getEffectiveCursorLine(view: MarkdownView): number {
    const from = view.editor.getCursor("from");
    const to = view.editor.getCursor("to");
    return to.line > from.line && to.ch === 0 ? to.line - 1 : to.line;
  }

  async getPrecedingParagraphForFile(file: TFile): Promise<string> {
    const content = await this.app.vault.cachedRead(file);
    const mdLeaf = this.findMarkdownLeaf(file);

    if (mdLeaf && mdLeaf.view instanceof MarkdownView && mdLeaf.view.getMode() === "source") {
      const cursorLine = this.getEffectiveCursorLine(mdLeaf.view);
      return extractPrecedingParagraph(content, cursorLine);
    }
    const lineCount = content.split(/\r?\n/).length;
    return extractPrecedingParagraph(content, Math.max(0, lineCount - 1));
  }

  async triggerAddMarginalia(selectionOverride?: string): Promise<void> {
    const file = this.getTargetMarkdownFile();
    if (!file) {
      new Notice("Open a Markdown note before adding a marginalia note.");
      return;
    }

    const snapshot = selectionOverride?.trim() || this.captureEditorSelection(file);
    const resolved = resolveCaptureMode(this.settings.captureMode, Platform.isMobile);
    if (resolved === "sidebar") {
      await this.activateBookView(
        "margin",
        true,
        snapshot ? { path: file.path, text: snapshot } : null
      );
      return;
    }

    const content = await this.app.vault.cachedRead(file);
    const priorBlocks = parseMarginBlocks(content);
    const sourceParagraph = snapshot ?? (await this.getPrecedingParagraphForFile(file));
    new AddMarginaliaModal(
      this.app,
      priorBlocks,
      (calloutMarkdown) => {
        void this.insertMarginaliaIntoFile(file, calloutMarkdown, snapshot);
      },
      {
        strictKaplan: this.settings.strictKaplanMode,
        sourceParagraph,
        sourceFromSelection: Boolean(snapshot)
      }
    ).open();
  }

  async openEditMarginaliaModal(file: TFile, targetBlock: MarginBlock): Promise<void> {
    const content = await this.app.vault.cachedRead(file);
    const allBlocks = parseMarginBlocks(content);
    const liveBlock =
      allBlocks.find(
        (b) =>
          (targetBlock.ankiId && b.ankiId === targetBlock.ankiId) ||
          (b.index === targetBlock.index && b.current === targetBlock.current)
      ) ?? targetBlock;
    const priorBlocks = allBlocks.slice(0, Math.max(0, liveBlock.index - 1));
    const sourceParagraph = extractPrecedingParagraph(content, Math.max(0, liveBlock.startLine - 1));

    new AddMarginaliaModal(
      this.app,
      priorBlocks,
      () => {},
      {
        strictKaplan: this.settings.strictKaplanMode,
        sourceParagraph,
        initialBlock: liveBlock,
        onSubmitPayload: (updatedPayload: FormatMarginInput) => {
          void (async () => {
            await this.app.vault.process(file, (latest) =>
              replaceMarginBlock(latest, liveBlock.index, updatedPayload, {
                expectedCurrent: liveBlock.current
              })
            );
            this.marginParseCache.delete(file.path);
            new Notice("Updated [!margin] note.");
            await this.refreshBookViews();
          })();
        }
      }
    ).open();
  }

  async openReviewDigestModal(
    initialTab: "digest" | "quiz" = "digest",
    specificBook?: BookTree
  ): Promise<void> {
    const entries: DigestEntry[] = [];
    let titleText = "Library Review";

    if (specificBook) {
      titleText = specificBook.bookTitle;
      for (const ch of specificBook.chapters) {
        for (const part of ch.parts) {
          for (const b of part.margins) {
            entries.push({
              key: `${part.path}:${b.index}`,
              section: `Chapter ${ch.chapter} — ${part.basename}`,
              notePath: part.path,
              block: b
            });
          }
        }
      }
    } else {
      const activeFile = this.getTargetMarkdownFile();
      if (activeFile) {
        const raw = await this.app.vault.cachedRead(activeFile);
        const blocks = parseMarginBlocks(raw);
        if (blocks.length > 0) {
          titleText = activeFile.basename;
          for (const b of blocks) {
            entries.push({
              key: `${activeFile.path}:${b.index}`,
              section: activeFile.basename,
              notePath: activeFile.path,
              block: b
            });
          }
        }
      }

      // Fall back to full library if active note has no [!margin] notes
      if (entries.length === 0) {
        const lib = await this.scanLibrary();
        for (const book of lib.books) {
          for (const ch of book.chapters) {
            for (const part of ch.parts) {
              for (const b of part.margins) {
                entries.push({
                  key: `${part.path}:${b.index}`,
                  section: `${book.bookTitle} • Ch. ${ch.chapter}`,
                  notePath: part.path,
                  block: b
                });
              }
            }
          }
        }
        for (const note of lib.standalone) {
          for (const b of note.margins) {
            entries.push({
              key: `${note.path}:${b.index}`,
              section: note.basename,
              notePath: note.path,
              block: b
            });
          }
        }
      }
    }

    new ReviewDigestModal(
      this.app,
      titleText,
      entries,
      initialTab,
      (notePath, line) => {
        const target = this.app.vault.getAbstractFileByPath(notePath);
        if (target instanceof TFile) {
          void this.jumpToLineInFile(target, line);
        }
      },
      (entry) => {
        const target = this.app.vault.getAbstractFileByPath(entry.notePath);
        if (target instanceof TFile) {
          void this.openEditMarginaliaModal(target, entry.block);
        }
      }
    ).open();
  }

  async insertMarginaliaIntoFile(
    file: TFile,
    calloutMarkdown: string,
    sourceSnippet?: string
  ): Promise<void> {
    const mdLeaf = this.findMarkdownLeaf(file);

    if (mdLeaf && mdLeaf.view instanceof MarkdownView && mdLeaf.view.getMode() === "source") {
      const editor = mdLeaf.view.editor;
      const targetLine = this.getEffectiveCursorLine(mdLeaf.view);
      const lineText = editor.getLine(targetLine);
      const insertPos = { line: targetLine, ch: lineText.length };
      const prefix = lineText.trim().length > 0 ? "\n\n" : "\n";
      editor.replaceRange(`${prefix}${calloutMarkdown}\n`, insertPos);
    } else if (sourceSnippet) {
      let anchored = false;
      await this.app.vault.process(file, (raw) => {
        const anchorLine = findInsertLineAfterSnippet(raw, sourceSnippet);
        if (anchorLine === null) return raw;
        anchored = true;
        const lines = raw.split(/\r?\n/);
        lines.splice(anchorLine + 1, 0, "", ...calloutMarkdown.split("\n"));
        return lines.join("\n");
      });
      if (!anchored) {
        await this.app.vault.append(file, `\n\n${calloutMarkdown}\n`);
      }
    } else {
      await this.app.vault.append(file, `\n\n${calloutMarkdown}\n`);
    }
    this.marginParseCache.delete(file.path);
    new Notice("Inserted [!margin] note.");
    await this.refreshBookViews();
  }

  async jumpToLineInFile(file: TFile, line: number): Promise<void> {
    const mdLeaf = this.findMarkdownLeaf(file);
    const leaf = mdLeaf ?? this.app.workspace.getLeaf(false);
    await leaf.openFile(file, { eState: { line } });
  }

  async condenseCurrentNote(file: TFile): Promise<void> {
    const raw = await this.app.vault.cachedRead(file);
    const margins = parseMarginBlocks(raw);
    const cache = this.app.metadataCache.getFileCache(file);
    const currentSummary = String(cache?.frontmatter?.[this.settings.summaryField] ?? "");

    const items = margins.map((m) => ({
      label: m.title,
      text: m.cumulative ? `[Cumulative] ${m.cumulative} → ${m.current}` : m.current
    }));

    new CondenseLevelModal(
      this.app,
      `Condense note: ${file.basename}`,
      items,
      currentSummary || latestCondensedSentence(margins),
      async (summary) => {
        await this.app.fileManager.processFrontMatter(file, (fm) => {
          fm[this.settings.summaryField] = summary;
        });
        new Notice("Saved note summary to frontmatter.");
        await this.refreshBookViews();
      }
    ).open();
  }

  condenseChapterModal(book: BookTree, chapter: ChapterGroup): void {
    const items = chapter.parts.map((p) => ({
      label: p.basename,
      text: p.summary || latestCondensedSentence(p.margins)
    }));
    const targetPath = chapter.parts[0]?.path;
    if (!targetPath) return;

    new CondenseLevelModal(
      this.app,
      `Condense Chapter ${chapter.chapter} — ${book.bookTitle}`,
      items,
      chapter.summary ?? "",
      async (summary) => {
        const file = this.app.vault.getAbstractFileByPath(targetPath);
        if (file instanceof TFile) {
          await this.app.fileManager.processFrontMatter(file, (fm) => {
            fm[this.settings.summaryField] = summary;
          });
          new Notice(`Saved summary for Chapter ${chapter.chapter}.`);
          await this.refreshBookViews();
        }
      }
    ).open();
  }

  condenseBookModal(book: BookTree): void {
    const items = book.chapters.map((c) => ({
      label: `Chapter ${c.chapter}`,
      text: c.summary ?? ""
    }));

    new CondenseLevelModal(
      this.app,
      `Condense entire book: ${book.bookTitle}`,
      items,
      book.summary ?? "",
      async (summary) => {
        const existing = book.rootNotePath
          ? this.app.vault.getAbstractFileByPath(book.rootNotePath)
          : null;
        const safeName = book.bookTitle.replace(/[\\/:*?"<>|]+/g, "-").trim() || "Book Summary";
        const rootFile: TFile =
          existing instanceof TFile
            ? existing
            : await this.app.vault.create(`${safeName}.md`, `# ${book.bookTitle}\n`);
        await this.app.fileManager.processFrontMatter(rootFile, (fm) => {
          fm[this.settings.summaryField] = summary;
        });
        new Notice(`Saved book summary for '${book.bookTitle}' to ${rootFile.path}.`);
        await this.refreshBookViews();
      }
    ).open();
  }

  getUnlockedChapter(bookKey: string): number {
    return this.settings.unlockedChapters?.[bookKey] ?? 1;
  }

  private async maybeCheckVaultWideChapterGate(file: TFile): Promise<void> {
    if (!this.settings.enforceChapterGate || !this.settings.enforceChapterGateVaultWide) return;
    if (document.querySelector(".modal.mr-modal-shell")) return;

    const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
    const rawBook = normalizeWikiTarget(fm?.[this.settings.bookField]);
    const targetChapter = parsePositiveInt(fm?.[this.settings.chapterField]);
    if (!rawBook || !targetChapter || targetChapter <= 1) return;

    const bookKey = rawBook.toLowerCase();
    const unlockedUpTo = this.getUnlockedChapter(bookKey);
    if (targetChapter <= unlockedUpTo) return;
    if (this.promptedGatePaths.has(file.path)) return;

    // Scan only notes belonging to the same book rather than the entire vault
    const siblings: NoteDescriptor[] = [];
    for (const candidate of this.app.vault.getMarkdownFiles()) {
      const cFm = this.app.metadataCache.getFileCache(candidate)?.frontmatter;
      const cBook = normalizeWikiTarget(cFm?.[this.settings.bookField]);
      if (!cBook || cBook.toLowerCase() !== bookKey) continue;
      const ch = parsePositiveInt(cFm?.[this.settings.chapterField]);
      const pt = parsePositiveInt(cFm?.[this.settings.partField]);
      const summary =
        typeof cFm?.[this.settings.summaryField] === "string"
          ? cFm[this.settings.summaryField].trim()
          : undefined;
      const margins = await this.getParsedBlocks(candidate);
      siblings.push({
        path: candidate.path,
        basename: candidate.basename,
        book: cBook,
        chapter: ch,
        part: pt,
        summary,
        isPaperBook: false,
        margins
      });
    }

    const index = buildLibraryIndex(siblings);
    const book = index.books.find((b) => b.bookKey === bookKey);
    if (!book) return;

    const lockedPriors = getLockedPriorChapters(book, targetChapter, unlockedUpTo);
    if (lockedPriors.length === 0) return;

    this.promptedGatePaths.add(file.path);
    new ChapterGateModal(this.app, book.bookTitle, targetChapter, lockedPriors, async () => {
      this.settings.unlockedChapters[book.bookKey] = Math.max(unlockedUpTo, targetChapter);
      await this.saveSettings();
      await this.refreshBookViews();
    }).open();
  }

  openChapterPartWithGate(book: BookTree, targetChapter: number, notePath: string): void {
    const unlockedUpTo = this.getUnlockedChapter(book.bookKey);
    const lockedPriors = this.settings.enforceChapterGate
      ? getLockedPriorChapters(book, targetChapter, unlockedUpTo)
      : [];

    if (lockedPriors.length === 0) {
      void this.openNoteByPath(notePath);
      return;
    }

    this.promptedGatePaths.add(notePath);
    new ChapterGateModal(this.app, book.bookTitle, targetChapter, lockedPriors, async () => {
      this.settings.unlockedChapters[book.bookKey] = Math.max(unlockedUpTo, targetChapter);
      await this.saveSettings();
      await this.openNoteByPath(notePath);
      await this.refreshBookViews();
    }).open();
  }

  async openNoteByPath(path: string): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (file instanceof TFile) {
      await this.app.workspace.getLeaf(false).openFile(file);
    }
  }

  async scanLibrary(): Promise<LibraryIndex> {
    const files = this.app.vault.getMarkdownFiles();
    const descriptors: NoteDescriptor[] = [];

    for (const file of files) {
      const cache = this.app.metadataCache.getFileCache(file);
      const fm = cache?.frontmatter;
      const book = normalizeWikiTarget(fm?.[this.settings.bookField]);
      const chapter = parsePositiveInt(fm?.[this.settings.chapterField]);
      const part = parsePositiveInt(fm?.[this.settings.partField]);
      const summary = typeof fm?.[this.settings.summaryField] === "string"
        ? fm[this.settings.summaryField].trim()
        : undefined;

      // Skip disk read when metadataCache confirms no book/summary and no callout/blockquote section
      const sections = cache?.sections;
      const mayHaveCallout =
        !sections || sections.some((s) => s.type === "callout" || s.type === "blockquote");
      if (!book && !summary && !mayHaveCallout) continue;

      const raw = await this.app.vault.cachedRead(file);
      const hasMargin = raw.includes("[!margin]");
      if (!book && !hasMargin && !summary) continue;

      const margins = hasMargin ? await this.getParsedBlocks(file) : [];
      const isPaperBook = detectPaperBookNote(raw, margins);

      descriptors.push({
        path: file.path,
        basename: file.basename,
        book,
        chapter,
        part,
        summary,
        isPaperBook,
        margins
      });
    }

    return buildLibraryIndex(descriptors);
  }

  async markNoteAsBookChapter(file: TFile): Promise<void> {
    const parentName = file.parent?.name?.trim();
    const bookName = parentName || file.basename;
    const siblings = (file.parent?.children ?? []).filter(
      (c): c is TFile => c instanceof TFile && c.extension === "md" && c.path !== file.path
    );
    const siblingChapters: number[] = [];
    const partsByChapter = new Map<number, number[]>();

    for (const sib of siblings) {
      const fm = this.app.metadataCache.getFileCache(sib)?.frontmatter;
      const ch = parsePositiveInt(fm?.[this.settings.chapterField]);
      if (ch !== undefined) {
        siblingChapters.push(ch);
        const pt = parsePositiveInt(fm?.[this.settings.partField]);
        if (pt !== undefined) {
          const list = partsByChapter.get(ch) ?? [];
          list.push(pt);
          partsByChapter.set(ch, list);
        }
      }
    }

    const chapter = inferChapterNumber(file.basename, siblingChapters);
    const existingParts = partsByChapter.get(chapter) ?? [];
    const nextPart =
      siblingChapters.includes(chapter) || existingParts.length > 0
        ? Math.max(1, ...existingParts) + 1
        : undefined;

    await this.app.fileManager.processFrontMatter(file, (fm) => {
      fm[this.settings.bookField] = `[[${bookName}]]`;
      fm[this.settings.chapterField] = chapter;
      if (nextPart !== undefined) fm[this.settings.partField] = nextPart;
    });

    const partSuffix = nextPart !== undefined ? `, Part ${nextPart}` : "";
    new Notice(`Tagged as "${bookName}" — Chapter ${chapter}${partSuffix}.`);
    await this.refreshBookViews();
  }

  async syncActiveNoteToAnki(): Promise<void> {
    if (this.isSyncingAnki) {
      new Notice("Anki sync is already in progress.");
      return;
    }

    this.isSyncingAnki = true;
    let targetFile: TFile | null = null;
    let createdCount = 0;
    let updatedCount = 0;
    const idUpdates: AnkiIdUpdate[] = [];

    try {
      const file = this.getTargetMarkdownFile();
      if (!file) {
        new Notice("Open a Markdown note containing [!margin] notes before syncing to Anki.");
        return;
      }
      targetFile = file;

      const initialContent = await this.app.vault.cachedRead(file);
      const margins = parseMarginBlocks(initialContent);
      if (margins.length === 0) {
        new Notice("No `> [!margin]` callouts found in this note to sync.");
        return;
      }

      const selective = this.settings.ankiSelectiveSync;
      const toSync = margins.filter((b) => shouldSyncToAnki(b, selective));
      const skippedCount = margins.filter((b) => Boolean(b.current)).length - toSync.length;

      if (toSync.length === 0) {
        new Notice(
          "Selective Anki sync: no [!margin] notes have a Question or ★ / ! / → symbol. Tag a note or disable Selective sync in Settings."
        );
        return;
      }

      const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
      const rawBook = normalizeWikiTarget(fm?.[this.settings.bookField]);
      const bookTitle = rawBook ? displayTitleFromBookKey(rawBook) : undefined;
      const chapter = parsePositiveInt(fm?.[this.settings.chapterField]);
      const vaultName = this.app.vault.getName();
      const ensuredDecks = new Set<string>();

      for (const block of toSync) {
        const result = await syncCardToAnki(
          this.settings.ankiConnectUrl,
          {
            block,
            vaultName,
            notePath: file.path,
            noteTitle: file.basename,
            bookTitle,
            chapter,
            deckPrefix: this.settings.ankiDeckPrefix,
            modelName: this.settings.ankiModelName,
            frontField: this.settings.ankiFrontField,
            backField: this.settings.ankiBackField
          },
          ensuredDecks
        );

        if (result.created) createdCount++;
        else updatedCount++;

        if (result.ankiId !== block.ankiId) {
          idUpdates.push({
            index: block.index,
            ankiId: result.ankiId,
            expectedCurrent: block.current,
            previousAnkiId: block.ankiId
          });
        }
      }

      const skipNote = skippedCount > 0 ? `, skipped ${skippedCount} non-key` : "";
      new Notice(
        `AnkiConnect: Created ${createdCount}, updated ${updatedCount}${skipNote}.`
      );
    } catch (err) {
      new Notice(
        `AnkiConnect sync failed (${this.settings.ankiConnectUrl}): ${(err as Error).message}. Make sure Anki Desktop is running with AnkiConnect.`
      );
    } finally {
      try {
        // Flush any newly assigned Anki IDs onto the latest note text so partial failures never duplicate cards
        if (idUpdates.length > 0 && targetFile) {
          let skippedUpdates: AnkiIdUpdate[] = [];
          await this.app.vault.process(targetFile, (latest) => {
            const applied = applyAnkiIdUpdates(latest, idUpdates);
            skippedUpdates = applied.skipped;
            return applied.text;
          });
          this.marginParseCache.delete(targetFile.path);
          if (skippedUpdates.length > 0) {
            new Notice(
              `AnkiConnect warning: ${skippedUpdates.length} synced [!margin] note(s) changed during sync, so their Anki ID was not written back. Re-syncing may create duplicate cards.`
            );
          }
        }
        if (createdCount > 0 || updatedCount > 0) {
          await this.refreshBookViews();
        }
      } finally {
        this.isSyncingAnki = false;
      }
    }
  }

  async activateBookView(
    tab?: SidebarTab,
    focusInput = false,
    pendingSource?: PendingMarginSource | null
  ): Promise<void> {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(BOOK_VIEW_TYPE)[0];
    if (!leaf) {
      const rightLeaf = workspace.getRightLeaf(false);
      if (!rightLeaf) return;
      leaf = rightLeaf;
      await leaf.setViewState({ type: BOOK_VIEW_TYPE, active: true });
    }
    await workspace.revealLeaf(leaf);
    if (tab && leaf.view instanceof BookLibraryView) {
      await leaf.view.setTab(tab, focusInput, pendingSource);
    }
  }

  async refreshBookViews(skipIfFocused = false): Promise<void> {
    const leaves = this.app.workspace.getLeavesOfType(BOOK_VIEW_TYPE);
    for (const leaf of leaves) {
      if (leaf.view instanceof BookLibraryView) {
        if (skipIfFocused && leaf.view.hasFocusedComposerInput()) continue;
        await leaf.view.render();
      }
    }
  }

  async loadSettings(): Promise<void> {
    const raw = (await this.loadData()) as Partial<MarginaliaSettings> | null;
    this.settings = Object.assign({}, DEFAULT_SETTINGS, raw ?? {});
    if (!this.settings.unlockedChapters || typeof this.settings.unlockedChapters !== "object") {
      this.settings.unlockedChapters = {};
    }
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }
}
