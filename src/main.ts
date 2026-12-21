import { RangeSetBuilder, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView } from "@codemirror/view";
import { debounce, MarkdownView, normalizePath, Notice, Platform, Plugin, setIcon, stringifyYaml, TFile, WorkspaceLeaf } from "obsidian";
import { syncCardToAnki } from "./anki";
import { BOOK_VIEW_TYPE, BookLibraryView, type PendingMarginSource, type SidebarTab } from "./book-view";
import {
  applyAnkiIdUpdates,
  applyAutoLabelEditsToMarkdown,
  buildDeckName,
  buildLibraryIndex,
  collectMarginLineSet,
  computeAnchorFingerprint,
  computeAutoLabelEdits,
  computeMinimalLineReplacement,
  DEFAULT_SETTINGS,
  deserializeDraftMap,
  detectPaperBookNote,
  displayTitleFromBookKey,
  extractNoteParagraphs,
  extractPrecedingParagraph,
  findActiveParagraphAtLine,
  findMarginBlocksInRange,
  findParagraphRangeForSnippet,
  findSafeInsertLine,
  formatMarginCallout,
  getLockedPriorChapters,
  getPriorMarginBlocks,
  hasMarginCallout,
  inferChapterNumber,
  insertMarginIntoMarkdown,
  iterLinesHasMarginCallout,
  latestCondensedSentence,
  mergeDraftRecord,
  migrateQuizProgressPath,
  normalizeBookKey,
  normalizeNfc,
  normalizeWikiTarget,
  parseMarginBlocks,
  parsePositiveInt,
  quizStateKey,
  removeMarginBlockDetailed,
  renameDraftKey,
  replaceMarginBlockDetailed,
  resolveCaptureMode,
  resolveMarginAnchor,
  resolveSourceInsertLine,
  serializeDraftMap,
  shouldSyncToAnki,
  stripInlineMarkdown,
  updateQuizRecallState,
  upsertDraftWithLimit,
  type AnkiIdUpdate,
  type BookTree,
  type ChapterGroup,
  type DigestEntry,
  type FormatMarginInput,
  type LibraryIndex,
  type MarginBlock,
  type MarginComposerDraft,
  type MarginaliaSettings,
  type NoteDescriptor,
  type NoteParagraph,
  type QuizRecallState
} from "./core";
import {
  AddMarginaliaModal,
  AnkiSyncPreviewModal,
  ChapterGateModal,
  CondenseLevelModal,
  FocusSessionModal,
  isImeComposing,
  MarkBookChapterModal,
  ReviewDigestModal
} from "./modals";
import { SelectionPopover } from "./selection-popover";
import { MarginaliaSettingTab } from "./settings";

interface ActivePassageRange {
  startLine: number;
  endLine: number;
}

interface ActivePassageState {
  path: string;
  text: string;
  startLine: number | null;
  endLine: number | null;
  anchored: boolean;
}

const setActivePassageEffect = StateEffect.define<ActivePassageRange | null>();
const setFlashAnchorEffect = StateEffect.define<ActivePassageRange | null>();

interface FogCmState {
  active: boolean;
  revealed: Set<number>;
  focusLine: number | null;
  deco: DecorationSet;
}

const setFogCmEffect = StateEffect.define<{
  active: boolean;
  revealed: Set<number>;
  focusLine: number | null;
}>();

function buildFogDecorations(
  doc: { lines: number; line: (n: number) => { from: number }; iterLines: () => Iterable<string> },
  active: boolean,
  revealed: Set<number>,
  focusLine: number | null
): DecorationSet {
  if (!active) return Decoration.none;
  const marginLines = collectMarginLineSet(doc.iterLines());
  const lineNums = new Set<number>([...marginLines, ...revealed]);
  if (focusLine !== null) lineNums.add(focusLine);
  const sorted = Array.from(lineNums)
    .filter((n) => n >= 1 && n <= doc.lines)
    .sort((a, b) => a - b);
  if (sorted.length === 0) return Decoration.none;
  const builder = new RangeSetBuilder<Decoration>();
  for (const ln of sorted) {
    const classes: string[] = [];
    const isMarginLine = marginLines.has(ln);
    if (isMarginLine) classes.push("mr-fog-margin-line");
    else if (revealed.has(ln)) classes.push("mr-fog-revealed");
    if (focusLine === ln && !isMarginLine) classes.push("mr-fog-focus");
    if (classes.length === 0) continue;
    const pos = doc.line(ln).from;
    builder.add(pos, pos, Decoration.line({ class: classes.join(" ") }));
  }
  return builder.finish();
}

// Blocks user typing via EditorView.editable (allows programmatic editor.replaceRange!) and renders Fog decorations natively in CM6
const fogCmField = StateField.define<FogCmState>({
  create: () => ({ active: false, revealed: new Set<number>(), focusLine: null, deco: Decoration.none }),
  update(state, tr) {
    for (const eff of tr.effects) {
      if (eff.is(setFogCmEffect)) {
        const revealed = new Set(eff.value.revealed);
        const deco = buildFogDecorations(tr.state.doc, eff.value.active, revealed, eff.value.focusLine);
        return { active: eff.value.active, revealed, focusLine: eff.value.focusLine, deco };
      }
    }
    if (tr.docChanged && state.active) {
      return { ...state, deco: state.deco.map(tr.changes) };
    }
    return state;
  },
  provide: (f) => [
    EditorView.decorations.from(f, (s) => s.deco),
    EditorView.editable.from(f, (s) => !s.active)
  ]
});

const activePassageField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    for (const eff of tr.effects) {
      if (eff.is(setActivePassageEffect)) {
        if (!eff.value) return Decoration.none;
        const { doc } = tr.state;
        const from = Math.max(1, Math.min(doc.lines, eff.value.startLine + 1));
        const to = Math.max(from, Math.min(doc.lines, eff.value.endLine + 1));
        const builder = new RangeSetBuilder<Decoration>();
        for (let ln = from; ln <= to; ln++) {
          const classes = ["mr-active-passage"];
          if (ln === from) classes.push("mr-active-passage-start");
          if (ln === to) classes.push("mr-active-passage-end");
          const linePos = doc.line(ln).from;
          builder.add(linePos, linePos, Decoration.line({ class: classes.join(" ") }));
        }
        return builder.finish();
      }
    }
    return tr.docChanged ? deco.map(tr.changes) : deco;
  },
  provide: (f) => EditorView.decorations.from(f)
});

const flashAnchorField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    for (const eff of tr.effects) {
      if (eff.is(setFlashAnchorEffect)) {
        if (!eff.value) return Decoration.none;
        const { doc } = tr.state;
        const from = Math.max(1, Math.min(doc.lines, eff.value.startLine + 1));
        const to = Math.max(from, Math.min(doc.lines, eff.value.endLine + 1));
        const builder = new RangeSetBuilder<Decoration>();
        for (let ln = from; ln <= to; ln++) {
          const linePos = doc.line(ln).from;
          builder.add(linePos, linePos, Decoration.line({ class: "mr-anchor-flash" }));
        }
        return builder.finish();
      }
    }
    return tr.docChanged ? deco.map(tr.changes) : deco;
  },
  provide: (f) => EditorView.decorations.from(f)
});

export interface CaptureContext {
  allBlocks: MarginBlock[];
  priorBlocks: MarginBlock[];
  sourceParagraph: string;
  safeInsertLine: number | null;
  passageStartLine: number | null;
  passageEndLine: number | null;
  passageAnchored: boolean;
}

export default class MarginaliaRecallPlugin extends Plugin {
  settings: MarginaliaSettings = { ...DEFAULT_SETTINGS };
  private fogLeaves = new Set<WorkspaceLeaf>();
  private fogRevealedLines = new WeakMap<WorkspaceLeaf, Set<number>>();
  private fogLeafFiles = new WeakMap<WorkspaceLeaf, string>();
  private fogCursorLine = new WeakMap<WorkspaceLeaf, number>();
  private fogRibbonEl: HTMLElement | null = null;
  private focusModalOpen = false;
  private lastMarkdownFile: TFile | null = null;
  private lastMarkdownLeaf: WorkspaceLeaf | null = null;
  private fogHudEl: HTMLElement | null = null;
  private isSyncingAnki = false;
  private draftMap = new Map<string, MarginComposerDraft>();
  private marginParseCache = new Map<string, { sig: string; promise: Promise<MarginBlock[]> }>();
  private noteDescriptors = new Map<string, NoteDescriptor>();
  private indexInitialized = false;
  private indexInitPromise: Promise<void> | null = null;
  private indexEpoch = 0;
  private metadataResolved = false;
  private metadataResolvedWaiters: Array<() => void> = [];
  private dirtyFiles = new Set<TFile>();
  private settingsDirty = false;
  private saveQueue: Promise<void> = Promise.resolve();
  private selectionPopover: SelectionPopover | null = null;
  private activePassage: ActivePassageState | null = null;
  private activePassageObservers = new Map<WorkspaceLeaf, MutationObserver>();
  private activePassageRaf: number | null = null;
  private flashAnchorTimer: number | null = null;
  private flashAnchorView: EditorView | null = null;
  private selectionSyncTimer: number | null = null;
  private pendingSelectionView: EditorView | null = null;
  private lastPreviewClick: { path: string; el: HTMLElement; text: string } | null = null;
  private pendingGateFile: TFile | null = null;
  private promptedGatePaths = new Set<string>();
  private pluginDocs = new Set<Document>();
  private debouncedSaveSettings = debounce(() => {
    void this.flushSettingsSave().catch((err) => {
      console.error("Marginalia Recall: could not save settings", err);
    });
  }, 500, true);
  private debouncedSaveDraftsToStorage = debounce(() => {
    this.persistDraftsToLocalStorage();
  }, 500, true);
  private debouncedFlushDirty = debounce(() => {
    void this.flushDirtyFiles().catch((err) => {
      console.error("Marginalia Recall: could not refresh changed notes", err);
    });
  }, 600, true);
  private debouncedSyncLayout = debounce(() => {
    void this.syncAllMarginLayoutClasses().catch((err) => {
      console.error("Marginalia Recall: could not sync margin layout", err);
    });
  }, 150, true);
  private debouncedGateCheck = debounce(() => {
    const file = this.pendingGateFile;
    this.pendingGateFile = null;
    if (file) {
      void this.maybeCheckVaultWideChapterGate(file).catch((err) => {
        console.error("Marginalia Recall: could not check chapter gate", err);
      });
    }
  }, 200, true);

  async onload(): Promise<void> {
    this.pluginDocs.add(document);
    document.body.classList.add("mr-plugin");
    this.registerEvent(
      this.app.workspace.on("window-open", (_wsWin, win) => {
        this.pluginDocs.add(win.document);
        win.document.body.classList.add("mr-plugin");
      })
    );
    this.registerEvent(
      this.app.workspace.on("window-close", (_wsWin, win) => {
        win.document.body.classList.remove("mr-plugin");
        this.pluginDocs.delete(win.document);
      })
    );
    await this.loadSettings();
    this.hydrateDraftMap();
    this.metadataResolved = this.app.workspace.layoutReady;
    this.registerEvent(
      this.app.metadataCache.on("resolved", () => {
        this.markMetadataResolved();
      })
    );

    const selectionSyncExt = EditorView.updateListener.of((update) => {
      if (!update.selectionSet || update.docChanged) return;
      this.scheduleEditorSelectionSync(update.view);
    });

    this.registerEditorExtension([activePassageField, fogCmField, flashAnchorField, selectionSyncExt]);
    this.registerView(BOOK_VIEW_TYPE, (leaf) => new BookLibraryView(leaf, this));

    this.addRibbonIcon("book-open-check", "Marginalia Recall: Open margin pad & library", () => {
      void this.activateBookView();
    });

    this.fogRibbonEl = this.addRibbonIcon("cloud-fog", "Marginalia Recall: Toggle Fog of War", () => {
      this.toggleFogOfWar();
    });
    this.syncFogRibbonIcon();

    // Command IDs preserved for existing user hotkeys; names follow Obsidian verb conventions
    this.addCommand({
      id: "start-focus-session",
      name: "Start focus session",
      callback: () => this.openFocusSession()
    });

    this.addCommand({
      id: "add-progressive-marginalia",
      name: "Add margin note",
      callback: () => {
        void this.triggerAddMarginalia();
      }
    });

    this.addCommand({
      id: "open-margin-pad",
      name: "Open margin pad",
      callback: () => {
        const file = this.getTargetMarkdownFile();
        if (!file) {
          this.clearActivePassage();
          void this.activateBookView("margin", true, null);
          return;
        }
        void (async () => {
          const anchor = await this.captureAnchorSnippet(file);
          await this.openMarginPadForFile(file, anchor.text);
        })();
      }
    });

    this.addCommand({
      id: "condense-current-note",
      name: "Condense current note into summary",
      checkCallback: (checking) => {
        const file = this.getTargetMarkdownFile();
        if (!file) return false;
        if (!checking) void this.condenseCurrentNote(file);
        return true;
      }
    });

    this.addCommand({
      id: "toggle-fog-of-war",
      name: "Toggle Fog of War",
      callback: () => this.toggleFogOfWar()
    });

    this.addCommand({
      id: "open-book-view",
      name: "Open book library",
      callback: () => {
        void this.activateBookView("library", false);
      }
    });

    this.addCommand({
      id: "open-review-digest",
      name: "Open margin digest and pop quiz",
      callback: () => {
        void this.openReviewDigestModal("digest");
      }
    });

    this.addCommand({
      id: "sync-active-note-to-anki",
      name: "Sync active note to Anki",
      callback: () => {
        void this.syncActiveNoteToAnki();
      }
    });

    this.addCommand({
      id: "mark-as-book-chapter",
      name: "Mark active note as book chapter",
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

      const blocks = el.querySelectorAll<HTMLElement>(
        'p, li, h1, h2, h3, h4, h5, h6, blockquote:not(.callout), .callout:not([data-callout="margin"]), table, pre, .math-block, mjx-container[display="true"], img'
      );
      blocks.forEach((node) => {
        if (node.closest('.callout[data-callout="margin"]')) return;
        if (node.parentElement?.closest(".mr-fog-target")) return;
        node.addClass("mr-fog-target");
        if (this.fogLeaves.size > 0) {
          queueMicrotask(() => {
            if (node.isConnected && node.closest(".mr-fog-of-war")) {
              node.setAttr("tabindex", "0");
            }
          });
        }
      });
    });

    // Single delegated click-to-reveal handler for both Reading View and Live Preview (zero per-node listeners)
    this.registerDomEvent(document, "click", (ev: MouseEvent) => {
      if (this.fogLeaves.size === 0) return;
      const target = ev.target as HTMLElement | null;
      if (target?.closest(".mr-fog-hud")) return;
      if (target?.closest('.callout[data-callout="margin"]')) return;
      const fogScope = target?.closest(".mr-fog-of-war") as HTMLElement | null;
      if (!fogScope) return;

      const fogLeaf = this.findFogLeafByScope(fogScope);
      if (!fogLeaf || !(fogLeaf.view instanceof MarkdownView)) return;
      const view = fogLeaf.view;

      if (view.getMode() === "preview") {
        const previewBlock = target?.closest(".mr-fog-target") as HTMLElement | null;
        if (previewBlock) {
          ev.stopPropagation();
          previewBlock.classList.toggle("mr-fog-revealed");
          this.updateFogHud();
        }
        return;
      }

      const embed = target?.closest(".cm-embed-block") as HTMLElement | null;
      if (embed && !embed.querySelector('.callout[data-callout="margin"]')) {
        const revealedNow = embed.classList.toggle("mr-fog-revealed");
        const lineNum = this.getCmLineNumber(view, embed);
        const set = this.fogRevealedLines.get(fogLeaf);
        if (lineNum !== null && set) {
          if (revealedNow) set.add(lineNum);
          else set.delete(lineNum);
          this.syncLeafFogCm(fogLeaf);
        }
        this.updateFogHud();
        return;
      }

      const line = target?.closest(".cm-line") as HTMLElement | null;
      if (line && !line.closest(".cm-callout") && !line.classList.contains("mr-fog-margin-line")) {
        const lineNum = this.getCmLineNumber(view, line);
        const set = this.fogRevealedLines.get(fogLeaf);
        if (lineNum !== null && set) {
          if (set.has(lineNum)) set.delete(lineNum);
          else set.add(lineNum);
          this.fogCursorLine.set(fogLeaf, lineNum);
          this.syncLeafFogCm(fogLeaf);
        } else {
          line.classList.toggle("mr-fog-revealed");
        }
        this.updateFogHud();
      }
    });

    // Delegated Fog of War keyboard navigation (Reading View + Live Preview) & Esc exit
    this.registerDomEvent(document, "keydown", (ev: KeyboardEvent) => {
      if (this.fogLeaves.size === 0 || ev.defaultPrevented || isImeComposing(ev) || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      const active = document.activeElement as HTMLElement | null;
      const inFogCm = Boolean(active?.closest(".mr-fog-of-war .cm-content"));
      if (
        active &&
        (active.tagName === "INPUT" ||
          active.tagName === "TEXTAREA" ||
          active.tagName === "SELECT" ||
          active.tagName === "BUTTON" ||
          active.tagName === "A" ||
          (active.isContentEditable && !inFogCm) ||
          active.closest('.modal, .mr-sidebar, [role="button"]'))
      ) {
        return;
      }

      const fogLeaf = this.getActiveFogLeaf();
      if (!fogLeaf || !(fogLeaf.view instanceof MarkdownView)) return;

      if (ev.key === "Escape") {
        ev.preventDefault();
        this.toggleFogOfWar(fogLeaf);
        return;
      }

      const key = ev.key.toLowerCase();
      if (fogLeaf.view.getMode() === "source") {
        const cmNodes = Array.from(
          fogLeaf.view.containerEl.querySelectorAll<HTMLElement>(
            ".markdown-source-view.mod-cm6 .cm-line:not(.cm-callout *):not(.mr-fog-margin-line)"
          )
        ).filter((el) => (el.textContent ?? "").trim().length > 0);
        if (cmNodes.length === 0) return;

        const curLine = this.fogCursorLine.get(fogLeaf);
        const curIdx =
          curLine !== undefined
            ? cmNodes.findIndex((el) => this.getCmLineNumber(fogLeaf.view as MarkdownView, el) === curLine)
            : -1;

        if (key === "j" || key === "k") {
          ev.preventDefault();
          ev.stopPropagation();
          const nextIdx =
            key === "j"
              ? curIdx < 0
                ? 0
                : Math.min(cmNodes.length - 1, curIdx + 1)
              : curIdx <= 0
                ? 0
                : curIdx - 1;
          const target = cmNodes[nextIdx];
          if (target) {
            const ln = this.getCmLineNumber(fogLeaf.view, target);
            if (ln !== null) {
              this.fogCursorLine.set(fogLeaf, ln);
              this.syncLeafFogCm(fogLeaf);
            }
            target.scrollIntoView({ block: "center", behavior: "smooth" });
          }
        } else if (ev.key === " " || ev.key === "Enter") {
          ev.preventDefault();
          ev.stopPropagation();
          const target =
            (curIdx >= 0 ? cmNodes[curIdx] : null) ??
            cmNodes.find((n) => !n.classList.contains("mr-fog-revealed") && n.getBoundingClientRect().bottom > 0) ??
            cmNodes.find((n) => !n.classList.contains("mr-fog-revealed"));
          if (target) {
            const ln = this.getCmLineNumber(fogLeaf.view, target);
            const set = this.fogRevealedLines.get(fogLeaf);
            if (ln !== null && set) {
              if (set.has(ln)) set.delete(ln);
              else set.add(ln);
              this.fogCursorLine.set(fogLeaf, ln);
              this.syncLeafFogCm(fogLeaf);
            }
            target.scrollIntoView({ block: "center", behavior: "smooth" });
            this.updateFogHud();
          }
        }
        return;
      }

      const nodes = Array.from(
        fogLeaf.view.containerEl.querySelectorAll<HTMLElement>(".markdown-preview-view .mr-fog-target")
      );
      if (nodes.length === 0) return;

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
      } else if (ev.key === " " || ev.key === "Enter") {
        if (active && nodes.includes(active)) {
          ev.preventDefault();
          ev.stopPropagation();
          active.classList.toggle("mr-fog-revealed");
          this.updateFogHud();
          return;
        }
        const inViewHidden = nodes.find(
          (n) => !n.classList.contains("mr-fog-revealed") && n.getBoundingClientRect().bottom > 0
        );
        const firstHidden = inViewHidden ?? nodes.find((n) => !n.classList.contains("mr-fog-revealed"));
        if (firstHidden) {
          ev.preventDefault();
          firstHidden.classList.add("mr-fog-revealed");
          firstHidden.focus({ preventScroll: true });
          firstHidden.scrollIntoView({ block: "center", behavior: "smooth" });
          this.updateFogHud();
        }
      }
    });

    // Editor context menu: Add margin note
    this.registerEvent(
      this.app.workspace.on("editor-menu", (menu, editor, info) => {
        if (!(info instanceof MarkdownView) || !info.file) return;
        const selected = editor.getSelection().trim();
        menu.addItem((item) =>
          item
            .setTitle("Add margin note")
            .setIcon("feather")
            .onClick(() => {
              this.lastMarkdownLeaf = info.leaf;
              this.lastMarkdownFile = info.file;
              void this.triggerAddMarginalia(selected || undefined);
            })
        );
      })
    );

    // File Explorer context menu (P2-2)
    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) => {
        if (!(file instanceof TFile) || file.extension !== "md") return;
        menu.addItem((item) =>
          item
            .setTitle("Mark as book chapter")
            .setIcon("book-marked")
            .onClick(() => {
              void this.markNoteAsBookChapter(file);
            })
        );
        menu.addItem((item) =>
          item
            .setTitle("Open margin digest")
            .setIcon("scroll-text")
            .onClick(() => {
              void this.openReviewDigestModal("digest", undefined, file);
            })
        );
      })
    );

    this.registerDomEvent(document, "click", (evt: MouseEvent) => {
      const target = evt.target;
      if (!(target instanceof Element) || target.closest('.modal, .mr-sidebar, .callout[data-callout="margin"]')) {
        return;
      }
      const previewEl = target.closest(".markdown-preview-view");
      if (!(previewEl instanceof HTMLElement)) return;
      const blockEl = target.closest("p, li, blockquote, h1, h2, h3, h4, h5, h6, td, th, pre");
      if (!(blockEl instanceof HTMLElement) || !previewEl.contains(blockEl) || blockEl.closest('.callout[data-callout="margin"]')) {
        return;
      }
      let path: string | undefined;
      for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
        if (leaf.view instanceof MarkdownView && leaf.view.contentEl.contains(previewEl)) {
          path = leaf.view.file?.path;
          break;
        }
      }
      if (!path) return;
      const text = (blockEl.textContent ?? "").replace(/\s+/g, " ").trim();
      if (text.length >= 2) {
        this.lastPreviewClick = { path, el: blockEl, text };
      }
    });

    this.app.workspace.onLayoutReady(() => {
      this.markMetadataResolved();
      this.debouncedSyncLayout();
    });

    this.registerEvent(
      this.app.workspace.on("file-open", (file) => {
        if (file instanceof TFile && file.extension === "md") {
          if (this.activePassage && this.activePassage.path !== file.path) {
            this.clearActivePassage();
            void this.refreshMarginPadViews();
          } else if (this.activePassage) {
            this.scheduleActivePassageHighlight();
          }
          for (const fogLeaf of this.fogLeaves) {
            if (fogLeaf.view instanceof MarkdownView && fogLeaf.view.file?.path === file.path) {
              if (this.fogLeafFiles.get(fogLeaf) !== file.path) {
                this.fogRevealedLines.get(fogLeaf)?.clear();
                this.fogCursorLine.delete(fogLeaf);
                fogLeaf.view.containerEl
                  .querySelectorAll(".mr-fog-revealed")
                  .forEach((node) => node.classList.remove("mr-fog-revealed"));
                this.fogLeafFiles.set(fogLeaf, file.path);
                this.syncLeafFogCm(fogLeaf);
              }
            }
          }
          this.debouncedSyncLayout();
          this.pendingGateFile = file;
          this.debouncedGateCheck();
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
          const curPath = view.file.path;
          if (this.fogLeaves.has(leaf) && this.fogLeafFiles.get(leaf) !== curPath) {
            this.fogRevealedLines.get(leaf)?.clear();
            this.fogCursorLine.delete(leaf);
            view.containerEl
              .querySelectorAll(".mr-fog-revealed")
              .forEach((node) => node.classList.remove("mr-fog-revealed"));
            this.fogLeafFiles.set(leaf, curPath);
            this.syncLeafFogCm(leaf);
          }
          void this.syncLeafMarginLayout(leaf);
          if (this.activePassage) {
            if (this.activePassage.path !== curPath) {
              this.clearActivePassage();
              void this.refreshMarginPadViews();
            } else {
              this.scheduleActivePassageHighlight();
            }
          }
          if (this.fogLeaves.size > 0) {
            void this.refreshBookViews(true);
          } else {
            void this.refreshMarginPadViews(true);
          }
        }
        this.syncFogHud();
      })
    );

    this.registerEvent(
      this.app.workspace.on("layout-change", () => {
        this.selectionPopover?.hide();
        this.debouncedSyncLayout();
        for (const fogLeaf of this.fogLeaves) {
          if (fogLeaf.view instanceof MarkdownView) {
            if (fogLeaf.view.getMode() === "source") {
              this.syncLeafFogCm(fogLeaf);
            } else {
              fogLeaf.view.containerEl
                .querySelectorAll(".mr-fog-target")
                .forEach((node) => node.setAttribute("tabindex", "0"));
            }
          }
        }
        if (this.activePassage) this.scheduleActivePassageHighlight();
        this.syncFogHud();
      })
    );

    this.registerEvent(
      this.app.metadataCache.on("changed", (file) => {
        if (!(file instanceof TFile) || file.extension !== "md") return;
        this.marginParseCache.delete(file.path);
        this.dirtyFiles.add(file);
        this.debouncedFlushDirty();
      })
    );

    this.registerEvent(
      this.app.vault.on("modify", (file) => {
        this.marginParseCache.delete(file.path);
        if (file instanceof TFile && file.extension === "md") {
          this.dirtyFiles.add(file);
          this.debouncedFlushDirty();
          if (this.activePassage?.path === file.path) this.scheduleActivePassageHighlight();
        }
      })
    );

    this.registerEvent(
      this.app.vault.on("delete", (file) => {
        this.marginParseCache.delete(file.path);
        this.promptedGatePaths.delete(file.path);
        if (this.lastMarkdownFile?.path === file.path) this.lastMarkdownFile = null;
        if (this.lastPreviewClick?.path === file.path) this.lastPreviewClick = null;
        if (this.activePassage?.path === file.path) {
          this.clearActivePassage();
          void this.refreshMarginPadViews();
        }
        const removedFromIndex = this.noteDescriptors.delete(file.path);
        let settingsChanged = false;
        let draftsChanged = false;
        if (this.draftMap.delete(file.path)) {
          draftsChanged = true;
        }
        if (this.settings.drafts[file.path]) {
          delete this.settings.drafts[file.path];
          settingsChanged = true;
          draftsChanged = true;
        }
        if (draftsChanged) this.persistDraftsToLocalStorage();
        if (migrateQuizProgressPath(this.settings.quizProgress, file.path, null)) {
          settingsChanged = true;
        }
        if (settingsChanged) this.scheduleSaveSettings();
        if (removedFromIndex) {
          void this.refreshBookViews(true);
        }
      })
    );

    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        this.marginParseCache.delete(oldPath);
        this.marginParseCache.delete(file.path);
        this.promptedGatePaths.delete(oldPath);
        if (this.lastPreviewClick?.path === oldPath) this.lastPreviewClick = null;
        if (this.activePassage?.path === oldPath) {
          this.clearActivePassage();
          void this.refreshMarginPadViews();
        }
        let settingsChanged = false;
        let draftsChanged = renameDraftKey(this.draftMap, oldPath, file.path);
        if (this.settings.drafts[oldPath]) {
          this.settings.drafts[file.path] =
            this.draftMap.get(file.path) ?? this.settings.drafts[oldPath];
          delete this.settings.drafts[oldPath];
          settingsChanged = true;
          draftsChanged = true;
        } else if (draftsChanged) {
          const moved = this.draftMap.get(file.path);
          if (moved) this.settings.drafts[file.path] = moved;
          settingsChanged = true;
        }
        if (draftsChanged) this.persistDraftsToLocalStorage();
        if (migrateQuizProgressPath(this.settings.quizProgress, oldPath, file.path)) {
          settingsChanged = true;
        }
        if (settingsChanged) this.scheduleSaveSettings();
        const hadOld = this.noteDescriptors.delete(oldPath);
        if (file instanceof TFile && file.extension === "md") {
          this.dirtyFiles.add(file);
          this.debouncedFlushDirty();
        } else if (hadOld) {
          void this.refreshBookViews(true);
        }
      })
    );

    this.selectionPopover = this.addChild(new SelectionPopover(this));
    this.selectionPopover.refresh();

    this.addSettingTab(new MarginaliaSettingTab(this.app, this));
  }

  onunload(): void {
    this.debouncedSaveSettings.cancel();
    this.debouncedSaveDraftsToStorage.cancel();
    this.persistDraftsToLocalStorage();
    this.debouncedFlushDirty.cancel();
    this.debouncedSyncLayout.cancel();
    this.debouncedGateCheck.cancel();
    if (this.selectionSyncTimer !== null) {
      window.clearTimeout(this.selectionSyncTimer);
      this.selectionSyncTimer = null;
    }
    this.pendingSelectionView = null;
    this.clearFlashAnchor();
    this.pendingGateFile = null;
    this.lastPreviewClick = null;
    this.markMetadataResolved();
    for (const doc of this.pluginDocs) {
      doc.body?.classList.remove("mr-plugin");
    }
    this.pluginDocs.clear();
    this.clearActivePassage();
    for (const leaf of this.fogLeaves) {
      this.clearLeafFogCm(leaf);
    }
    this.fogLeaves.clear();
    document.querySelectorAll(".mr-fog-focus").forEach((el) => el.classList.remove("mr-fog-focus"));
    document.querySelectorAll(".mr-fog-of-war").forEach((el) => el.classList.remove("mr-fog-of-war"));
    document.querySelectorAll(".mr-has-margins").forEach((el) => el.classList.remove("mr-has-margins"));
    document.querySelectorAll(".mr-fog-target[tabindex]").forEach((el) => el.removeAttribute("tabindex"));
    document.querySelectorAll(".mr-fog-revealed").forEach((el) => el.classList.remove("mr-fog-revealed"));
    document.querySelectorAll(".mr-anchor-flash").forEach((el) => el.classList.remove("mr-anchor-flash"));
    this.destroyFogHud();
    this.selectionPopover = null;
    this.lastMarkdownLeaf = null;
    this.marginParseCache.clear();
    this.noteDescriptors.clear();
    this.dirtyFiles.clear();
    this.promptedGatePaths.clear();
    void this.flushSettingsSave().catch((err) => {
      console.error("Marginalia Recall: could not save settings on unload", err);
    });
  }

  refreshSelectionPopover(): void {
    this.selectionPopover?.refresh();
  }

  syncFogRibbonIcon(): void {
    this.fogRibbonEl?.toggleClass("mr-hidden", !this.settings.showFogRibbonIcon);
  }

  private syncLeafFogCm(leaf: WorkspaceLeaf): void {
    if (!(leaf.view instanceof MarkdownView)) return;
    const active = this.fogLeaves.has(leaf);
    const revealed = active ? (this.fogRevealedLines.get(leaf) ?? new Set<number>()) : new Set<number>();
    const focusLine = active ? (this.fogCursorLine.get(leaf) ?? null) : null;
    this.getEditorCmView(leaf.view)?.dispatch({
      effects: setFogCmEffect.of({ active, revealed, focusLine })
    });
  }

  private clearLeafFogCm(leaf: WorkspaceLeaf): void {
    if (!(leaf.view instanceof MarkdownView)) return;
    this.getEditorCmView(leaf.view)?.dispatch({
      effects: setFogCmEffect.of({ active: false, revealed: new Set<number>(), focusLine: null })
    });
  }

  private async updateFrontMatterSafely(
    file: TFile,
    updater: (fm: Record<string, unknown>) => void,
    fallbackClipboardText?: string
  ): Promise<boolean> {
    try {
      await this.app.fileManager.processFrontMatter(file, updater);
      return true;
    } catch (err) {
      let extra = "";
      if (fallbackClipboardText) {
        try {
          await navigator.clipboard.writeText(fallbackClipboardText);
          extra = " Your text was copied to clipboard.";
        } catch {
          // ignore clipboard failures
        }
      }
      new Notice(
        `Could not update frontmatter in ${normalizeNfc(file.basename)} (check YAML syntax): ${(err as Error).message}.${extra}`,
        8000
      );
      return false;
    }
  }

  focusTargetEditor(file?: TFile | null): void {
    const targetFile = file ?? this.getTargetMarkdownFile();
    const leaf = targetFile ? this.findMarkdownLeaf(targetFile) : this.getTargetMarkdownLeaf();
    if (!leaf) return;
    this.app.workspace.setActiveLeaf(leaf, { focus: true });
    if (leaf.view instanceof MarkdownView && leaf.view.getMode() === "source") {
      leaf.view.editor.focus();
    }
  }

  private async replaceFileTextPreservingUndo(
    file: TFile,
    transform: (raw: string) => { text: string; changed: boolean }
  ): Promise<{ changed: boolean; liveRaw?: string }> {
    const mdLeaf = this.findMarkdownLeaf(file);
    if (mdLeaf && mdLeaf.view instanceof MarkdownView && mdLeaf.view.getMode() === "source") {
      const editor = mdLeaf.view.editor;
      const before = editor.getValue();
      const res = transform(before);
      if (!res.changed || res.text === before) return { changed: false };
      const diff = computeMinimalLineReplacement(before, res.text);
      if (diff) {
        editor.replaceRange(
          diff.text,
          { line: diff.fromLine, ch: diff.fromCh },
          { line: diff.toLine, ch: diff.toCh }
        );
      }
      return { changed: true, liveRaw: editor.getValue() };
    }
    let didChange = false;
    await this.app.vault.process(file, (raw) => {
      const res = transform(raw);
      didChange = res.changed;
      return res.changed ? res.text : raw;
    });
    return { changed: didChange };
  }

  getActivePassagePath(): string | null {
    return this.activePassage?.path ?? null;
  }

  private getEditorCmView(view: MarkdownView): EditorView | null {
    return (view.editor as unknown as { cm?: EditorView })?.cm ?? null;
  }

  clearActivePassage(): void {
    this.activePassage = null;
    if (this.activePassageRaf !== null) {
      window.cancelAnimationFrame(this.activePassageRaf);
      this.activePassageRaf = null;
    }
    for (const obs of this.activePassageObservers.values()) obs.disconnect();
    this.activePassageObservers.clear();
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      if (leaf.view instanceof MarkdownView) {
        this.getEditorCmView(leaf.view)?.dispatch({ effects: setActivePassageEffect.of(null) });
      }
    }
    document.querySelectorAll(".mr-active-passage").forEach((el) => {
      el.classList.remove("mr-active-passage", "mr-active-passage-start", "mr-active-passage-end");
    });
  }

  setActivePassage(passage: ActivePassageState | null): void {
    this.clearActivePassage();
    if (!passage || !passage.text.trim()) return;
    this.activePassage = passage;
    this.scheduleActivePassageHighlight();
  }

  async jumpToActivePassage(file: TFile): Promise<void> {
    const p = this.activePassage;
    if (!p || p.path !== file.path) return;
    if (!p.anchored || p.startLine === null) {
      new Notice("Active passage could not be anchored in this note — use the quoted text to locate it.");
      return;
    }
    await this.jumpToLineInFile(file, p.startLine);
    this.scheduleActivePassageHighlight();
    window.setTimeout(() => {
      if (this.activePassage) this.scheduleActivePassageHighlight();
    }, 80);
  }

  private scheduleActivePassageHighlight(): void {
    if (!this.activePassage) return;
    this.attachActivePassagePreviewObservers();
    if (this.activePassageRaf === null) {
      this.activePassageRaf = window.requestAnimationFrame(() => {
        this.activePassageRaf = null;
        this.applyActivePassageHighlight();
      });
    }
  }

  private attachActivePassagePreviewObservers(): void {
    const p = this.activePassage;
    for (const [leaf, obs] of Array.from(this.activePassageObservers.entries())) {
      if (
        !leaf.view.containerEl?.isConnected ||
        !(leaf.view instanceof MarkdownView) ||
        leaf.view.file?.path !== p?.path ||
        leaf.view.getMode() !== "preview"
      ) {
        obs.disconnect();
        this.activePassageObservers.delete(leaf);
      }
    }
    if (!p) return;
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      if (
        !(leaf.view instanceof MarkdownView) ||
        leaf.view.file?.path !== p.path ||
        leaf.view.getMode() !== "preview" ||
        this.activePassageObservers.has(leaf)
      ) {
        continue;
      }
      const obs = new MutationObserver(() => {
        if (this.activePassage) this.scheduleActivePassageHighlight();
      });
      obs.observe(leaf.view.contentEl, { childList: true, subtree: true });
      this.activePassageObservers.set(leaf, obs);
    }
  }

  private normalizePassageText(raw: string): string {
    return stripInlineMarkdown(raw);
  }

  private passageTextMatches(blockText: string, needle: string): boolean {
    const hay = this.normalizePassageText(blockText);
    if (!hay || !needle) return false;
    return hay === needle || (hay.includes(needle) && needle.length >= 8) || (needle.includes(hay) && hay.length >= 8);
  }

  private applyActivePassageHighlight(): void {
    const p = this.activePassage;
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      if (leaf.view instanceof MarkdownView) {
        this.getEditorCmView(leaf.view)?.dispatch({ effects: setActivePassageEffect.of(null) });
        leaf.view.containerEl
          .querySelectorAll(".markdown-preview-view .mr-active-passage")
          .forEach((el) => el.classList.remove("mr-active-passage"));
      }
    }
    if (!p) return;

    const needle = this.normalizePassageText(p.text);
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      if (!(leaf.view instanceof MarkdownView) || leaf.view.file?.path !== p.path) continue;
      if (leaf.view.getMode() === "source") {
        const cm = this.getEditorCmView(leaf.view);
        if (!cm) continue;
        let range: ActivePassageRange | null =
          p.anchored && p.startLine !== null && p.endLine !== null
            ? { startLine: p.startLine, endLine: p.endLine }
            : null;
        if (!range) {
          const found = findParagraphRangeForSnippet(cm.state.doc.toString(), p.text);
          if (found) range = found;
        }
        if (range) cm.dispatch({ effects: setActivePassageEffect.of(range) });
        continue;
      }
      if (!needle) continue;
      const previewEl = leaf.view.containerEl.querySelector(".markdown-preview-view");
      if (!previewEl) continue;
      previewEl
        .querySelectorAll(
          'p, li, h1, h2, h3, h4, h5, h6, blockquote:not(.callout), table, pre, .math-block, mjx-container[display="true"], img'
        )
        .forEach((el) => {
          if (el.closest('.callout[data-callout="margin"]')) return;
          if (this.passageTextMatches(el.textContent ?? "", needle)) {
            el.classList.add("mr-active-passage");
          }
        });
    }
  }

  async openMarginPadForFile(file: TFile, selectionText?: string): Promise<void> {
    const ctx = await this.getCaptureContextForFile(file, selectionText);
    const text = (selectionText || ctx.sourceParagraph).trim();
    if (text) {
      this.setActivePassage({
        path: file.path,
        text,
        startLine: ctx.passageStartLine,
        endLine: ctx.passageEndLine,
        anchored: ctx.passageAnchored
      });
    } else {
      this.clearActivePassage();
    }
    const pending: PendingMarginSource | null = text
      ? {
          path: file.path,
          text,
          startLine: ctx.passageStartLine ?? undefined,
          endLine: ctx.passageEndLine ?? undefined,
          anchored: ctx.passageAnchored,
          fromSelection: Boolean(selectionText?.trim())
        }
      : null;
    await this.activateBookView("margin", true, pending);
  }

  invalidateLibraryIndex(): void {
    this.indexEpoch++;
    this.noteDescriptors.clear();
    this.indexInitialized = false;
    this.indexInitPromise = null;
    this.dirtyFiles.clear();
  }

  private async syncLeafMarginLayout(leaf: WorkspaceLeaf): Promise<void> {
    if (!(leaf.view instanceof MarkdownView)) {
      leaf.view.containerEl?.classList.remove("mr-has-margins");
      return;
    }
    const view = leaf.view;
    const file = view.file;
    if (!file) {
      view.containerEl.classList.remove("mr-has-margins");
      return;
    }
    if (view.getMode() === "source") {
      const cm = this.getEditorCmView(view);
      const hasMargins = cm
        ? iterLinesHasMarginCallout(cm.state.doc.iterLines())
        : hasMarginCallout(view.editor.getValue());
      view.containerEl.classList.toggle("mr-has-margins", hasMargins);
      return;
    }
    try {
      const blocks = await this.getParsedBlocks(file);
      if (leaf.view instanceof MarkdownView && leaf.view.file?.path === file.path) {
        leaf.view.containerEl.classList.toggle("mr-has-margins", blocks.length > 0);
      }
    } catch {
      // Ignore transient read errors while files are mid-save
    }
  }

  private async syncLayoutForFile(file: TFile): Promise<void> {
    const leaves = this.app.workspace.getLeavesOfType("markdown");
    await Promise.all(
      leaves
        .filter((l) => l.view instanceof MarkdownView && l.view.file?.path === file.path)
        .map((l) => this.syncLeafMarginLayout(l))
    );
  }

  private async syncAllMarginLayoutClasses(): Promise<void> {
    const leaves = this.app.workspace.getLeavesOfType("markdown");
    await Promise.all(leaves.map((l) => this.syncLeafMarginLayout(l)));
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

  private getTargetMarkdownLeaf(): WorkspaceLeaf | null {
    const activeView = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (activeView) return activeView.leaf;
    return this.findMarkdownLeaf(this.getTargetMarkdownFile()) ?? null;
  }

  private findFogLeafByScope(scope: HTMLElement): WorkspaceLeaf | undefined {
    for (const leaf of this.fogLeaves) {
      if (leaf.view.containerEl === scope) return leaf;
    }
    return undefined;
  }

  private getActiveFogLeaf(): WorkspaceLeaf | null {
    const leaf = this.getTargetMarkdownLeaf();
    return leaf && this.fogLeaves.has(leaf) ? leaf : null;
  }

  private getParsedBlocks(file: TFile): Promise<MarginBlock[]> {
    const sig = `${file.stat.mtime}:${file.stat.size}`;
    const cached = this.marginParseCache.get(file.path);
    if (cached && cached.sig === sig) {
      // Refresh LRU position
      this.marginParseCache.delete(file.path);
      this.marginParseCache.set(file.path, cached);
      return cached.promise;
    }
    const promise = this.app.vault
      .cachedRead(file)
      .then((raw) => parseMarginBlocks(raw))
      .catch((err) => {
        this.marginParseCache.delete(file.path);
        throw err;
      });
    if (this.marginParseCache.size >= 500) {
      const oldestKey = this.marginParseCache.keys().next().value;
      if (oldestKey !== undefined) this.marginParseCache.delete(oldestKey);
    }
    this.marginParseCache.set(file.path, { sig, promise });
    return promise;
  }

  private getCmLineNumber(view: MarkdownView, el: HTMLElement): number | null {
    try {
      const cm = (
        view.editor as unknown as {
          cm?: {
            posAtDOM?: (node: Node) => number;
            state?: { doc?: { lineAt?: (pos: number) => { number: number } } };
          };
        }
      ).cm;
      if (!cm?.posAtDOM || !cm.state?.doc?.lineAt) return null;
      const pos = cm.posAtDOM(el);
      return cm.state.doc.lineAt(pos).number;
    } catch {
      return null;
    }
  }



  isFogActive(leaf?: WorkspaceLeaf | null): boolean {
    const target = leaf !== undefined ? leaf : this.getTargetMarkdownLeaf();
    return Boolean(target && this.fogLeaves.has(target));
  }

  getTargetMarkdownFile(): TFile | null {
    const active = this.app.workspace.getActiveFile();
    if (active && active.extension === "md") {
      this.lastMarkdownFile = active;
      return active;
    }
    return this.lastMarkdownFile;
  }

  toggleFogOfWar(explicitLeaf?: WorkspaceLeaf): void {
    const leaf = explicitLeaf ?? this.getTargetMarkdownLeaf();
    if (!leaf || !(leaf.view instanceof MarkdownView)) {
      new Notice("Open a Markdown note before enabling Fog of War.");
      return;
    }

    const view = leaf.view;
    const enabling = !this.fogLeaves.has(leaf);

    if (enabling) {
      this.fogLeaves.add(leaf);
      this.fogRevealedLines.set(leaf, new Set());
      this.fogLeafFiles.set(leaf, view.file?.path ?? "");
      view.containerEl.addClass("mr-fog-of-war");
      view.containerEl.querySelectorAll(".mr-fog-target").forEach((el) => el.setAttribute("tabindex", "0"));
      this.syncLeafFogCm(leaf);
    } else {
      this.fogLeaves.delete(leaf);
      this.clearLeafFogCm(leaf);
      this.fogRevealedLines.delete(leaf);
      this.fogLeafFiles.delete(leaf);
      this.fogCursorLine.delete(leaf);
      view.containerEl.removeClass("mr-fog-of-war");
      view.containerEl.querySelectorAll(".mr-fog-target").forEach((el) => el.removeAttribute("tabindex"));
      view.containerEl.querySelectorAll(".mr-fog-revealed").forEach((el) => el.classList.remove("mr-fog-revealed"));
      view.containerEl.querySelectorAll(".mr-fog-focus").forEach((el) => el.classList.remove("mr-fog-focus"));
    }

    this.syncFogHud();
    new Notice(
      enabling
        ? "Fog of War active (read-only): use j/k & Space or click blocks to reveal. Esc to exit."
        : "Fog of War exited."
    );
    void this.refreshBookViews();
  }

  private syncFogHud(): void {
    for (const leaf of Array.from(this.fogLeaves)) {
      if (!leaf.view.containerEl?.isConnected) {
        this.fogLeaves.delete(leaf);
      }
    }

    const activeFogLeaf = this.getActiveFogLeaf();
    if (!activeFogLeaf) {
      this.destroyFogHud();
      return;
    }
    if (!this.fogHudEl) {
      this.mountFogHud();
    }
    this.updateFogHud();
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
      const leaf = this.getActiveFogLeaf();
      if (!leaf) return;
      this.fogRevealedLines.get(leaf)?.clear();
      this.fogCursorLine.delete(leaf);
      leaf.view.containerEl.querySelectorAll(".mr-fog-revealed").forEach((el) => el.classList.remove("mr-fog-revealed"));
      this.syncLeafFogCm(leaf);
      this.updateFogHud();
    });

    const revealAllBtn = hud.createEl("button", { cls: "mr-hud-btn", text: "Reveal all" });
    revealAllBtn.setAttr("type", "button");
    revealAllBtn.addEventListener("click", () => {
      const leaf = this.getActiveFogLeaf();
      if (!leaf || !(leaf.view instanceof MarkdownView)) return;
      const view = leaf.view;
      view.containerEl
        .querySelectorAll(
          '.markdown-preview-view .mr-fog-target, .markdown-source-view.mod-cm6 .cm-line:not(.cm-callout *):not(.mr-fog-margin-line), .markdown-source-view.mod-cm6 .cm-embed-block:not(:has(.callout[data-callout="margin"]))'
        )
        .forEach((el) => el.classList.add("mr-fog-revealed"));

      if (view.getMode() === "source") {
        const revealed = this.fogRevealedLines.get(leaf);
        if (revealed) {
          const marginBlocks = parseMarginBlocks(view.editor.getValue());
          const marginLines = new Set<number>();
          for (const mb of marginBlocks) {
            for (let ln = mb.startLine; ln <= mb.endLine; ln++) marginLines.add(ln + 1);
          }
          const totalLines = view.editor.lineCount();
          for (let ln = 1; ln <= totalLines; ln++) {
            if (!marginLines.has(ln)) revealed.add(ln);
          }
          this.syncLeafFogCm(leaf);
        }
      }
      this.updateFogHud();
    });

    const exitBtn = hud.createEl("button", { cls: "mr-hud-btn is-exit", text: "Exit" });
    exitBtn.setAttr("type", "button");
    exitBtn.addEventListener("click", () => {
      const leaf = this.getActiveFogLeaf();
      if (leaf) this.toggleFogOfWar(leaf);
    });

    this.fogHudEl = hud;
  }

  private updateFogHud(): void {
    if (!this.fogHudEl) return;
    const countEl = this.fogHudEl.querySelector(".mr-fog-hud-count");
    if (!countEl) return;
    const leaf = this.getActiveFogLeaf();
    if (!leaf || !(leaf.view instanceof MarkdownView)) {
      countEl.textContent = "Fog recall active";
      return;
    }
    const scope = leaf.view.containerEl;
    const mode = leaf.view.getMode();
    if (mode === "preview") {
      const previewTargets = scope.querySelectorAll(".markdown-preview-view .mr-fog-target");
      if (previewTargets.length > 0) {
        const revealed = scope.querySelectorAll(".markdown-preview-view .mr-fog-target.mr-fog-revealed").length;
        countEl.textContent = `Fog recall • ${revealed}/${previewTargets.length} verified`;
        return;
      }
    }
    const revealedCount = this.fogRevealedLines.get(leaf)?.size ?? 0;
    countEl.textContent = revealedCount > 0 ? `Fog recall • ${revealedCount} revealed` : "Fog recall active";
  }

  private destroyFogHud(): void {
    if (this.fogHudEl) {
      this.fogHudEl.remove();
      this.fogHudEl = null;
    }
  }

  isFocusActive(): boolean {
    return this.focusModalOpen;
  }

  openFocusSession(): void {
    new FocusSessionModal(
      this.app,
      this.settings.gazeSeconds,
      this.settings.sighCount,
      () => new Notice("Full attention engaged — begin deep reading and margin notes!"),
      this.settings.focusSound,
      (enabled) => {
        this.settings.focusSound = enabled;
        void this.saveSettings();
      },
      (open) => {
        this.focusModalOpen = open;
        void this.refreshBookViews(true);
      }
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
        const domSel = mdLeaf.view.containerEl.win?.getSelection() ?? window.getSelection();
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

  private async readLiveMarkdown(file: TFile): Promise<string> {
    const mdLeaf = this.findMarkdownLeaf(file);
    if (mdLeaf?.view instanceof MarkdownView && mdLeaf.view.getMode() === "source") {
      return mdLeaf.view.editor.getValue();
    }
    return this.app.vault.cachedRead(file);
  }

  async getCaptureContextForFile(file: TFile, selectionText?: string): Promise<CaptureContext> {
    const content = await this.readLiveMarkdown(file);
    const allBlocks = parseMarginBlocks(content);
    const trimmedSelection = selectionText?.trim() ?? "";
    const mdLeaf = this.findMarkdownLeaf(file);

    if (mdLeaf && mdLeaf.view instanceof MarkdownView && mdLeaf.view.getMode() === "source") {
      const cursorLine = this.getEffectiveCursorLine(mdLeaf.view);
      const safeInsertLine = findSafeInsertLine(content, cursorLine);
      const priorBlocks = getPriorMarginBlocks(allBlocks, safeInsertLine);
      const sourceParagraph = trimmedSelection || extractPrecedingParagraph(content, safeInsertLine);
      let passageStartLine: number | null = null;
      let passageEndLine: number | null = null;
      let passageAnchored = false;

      if (trimmedSelection) {
        const editor = mdLeaf.view.editor;
        const liveSel = editor.getSelection().trim();
        if (liveSel && liveSel === trimmedSelection) {
          const from = editor.getCursor("from");
          const to = editor.getCursor("to");
          let endLine = to.line;
          if (endLine > from.line && to.ch === 0) endLine -= 1;
          passageStartLine = from.line;
          passageEndLine = Math.max(from.line, endLine);
          passageAnchored = true;
        }
      }
      if (!passageAnchored) {
        const found = findParagraphRangeForSnippet(content, sourceParagraph);
        if (found) {
          passageStartLine = found.startLine;
          passageEndLine = found.endLine;
          passageAnchored = true;
        }
      }
      return {
        allBlocks,
        priorBlocks,
        sourceParagraph,
        safeInsertLine,
        passageStartLine,
        passageEndLine,
        passageAnchored
      };
    }

    if (trimmedSelection) {
      const range = findParagraphRangeForSnippet(content, trimmedSelection);
      const anchorLine = range?.endLine ?? null;
      const priorBlocks = anchorLine !== null ? getPriorMarginBlocks(allBlocks, anchorLine) : allBlocks;
      return {
        allBlocks,
        priorBlocks,
        sourceParagraph: trimmedSelection,
        safeInsertLine: anchorLine,
        passageStartLine: range?.startLine ?? null,
        passageEndLine: range?.endLine ?? null,
        passageAnchored: Boolean(range)
      };
    }

    const lineCount = content.split(/\r?\n/).length;
    const sourceParagraph = extractPrecedingParagraph(content, Math.max(0, lineCount - 1));
    const range = findParagraphRangeForSnippet(content, sourceParagraph);
    return {
      allBlocks,
      priorBlocks: allBlocks,
      sourceParagraph,
      safeInsertLine: null,
      passageStartLine: range?.startLine ?? null,
      passageEndLine: range?.endLine ?? null,
      passageAnchored: Boolean(range)
    };
  }

  async getPrecedingParagraphForFile(file: TFile): Promise<string> {
    const ctx = await this.getCaptureContextForFile(file);
    return ctx.sourceParagraph;
  }

  private getDraftStorageKey(): string {
    return `marginalia-recall:drafts:v5:${this.app.vault.getName()}`;
  }

  private hydrateDraftMap(): void {
    this.draftMap.clear();
    const mergeEntry = (path: string, entry: MarginComposerDraft | undefined) => {
      const merged = mergeDraftRecord(this.draftMap.get(path), entry);
      if (merged) this.draftMap.set(path, merged);
    };

    for (const [path, entry] of Object.entries(this.settings.drafts ?? {})) {
      mergeEntry(path, entry);
    }

    try {
      const raw = window.localStorage.getItem(this.getDraftStorageKey());
      const fromStorage = deserializeDraftMap(raw);
      for (const [path, entry] of fromStorage.entries()) {
        mergeEntry(path, entry);
      }
    } catch {
      // Ignore localStorage unavailability
    }

    this.settings.drafts = Object.fromEntries(this.draftMap.entries());
  }

  private persistDraftsToLocalStorage(): void {
    try {
      const key = this.getDraftStorageKey();
      if (this.draftMap.size === 0) {
        window.localStorage.removeItem(key);
        return;
      }
      window.localStorage.setItem(key, serializeDraftMap(this.draftMap));
    } catch {
      // Ignore storage quota or private-mode errors
    }
  }

  getDraft(filePath: string): MarginComposerDraft | undefined {
    return this.draftMap.get(filePath) ?? this.settings.drafts?.[filePath];
  }

  setDraft(filePath: string, draft: MarginComposerDraft): void {
    const evicted = upsertDraftWithLimit(this.draftMap, filePath, draft, 50);
    const stored = this.draftMap.get(filePath);
    if (stored) {
      this.settings.drafts[filePath] = stored;
    } else {
      delete this.settings.drafts[filePath];
    }
    for (const k of evicted) {
      delete this.settings.drafts[k];
    }
    this.debouncedSaveDraftsToStorage();
    this.scheduleSaveSettings();
  }

  clearDraft(filePath: string): void {
    const hadMap = this.draftMap.delete(filePath);
    const hadSettings = Boolean(this.settings.drafts?.[filePath]);
    if (hadSettings) {
      delete this.settings.drafts[filePath];
    }
    if (hadMap || hadSettings) {
      this.debouncedSaveDraftsToStorage.cancel();
      this.persistDraftsToLocalStorage();
      this.scheduleSaveSettings();
    }
  }

  async getLiveBlocksForFile(file: TFile): Promise<{
    raw: string;
    blocks: MarginBlock[];
    paragraphs: NoteParagraph[];
  }> {
    const raw = await this.readLiveMarkdown(file);
    return {
      raw,
      blocks: parseMarginBlocks(raw),
      paragraphs: extractNoteParagraphs(raw)
    };
  }

  private scheduleEditorSelectionSync(cmView: EditorView): void {
    this.pendingSelectionView = cmView;
    if (this.selectionSyncTimer !== null) {
      window.clearTimeout(this.selectionSyncTimer);
    }
    this.selectionSyncTimer = window.setTimeout(() => {
      this.selectionSyncTimer = null;
      const target = this.pendingSelectionView;
      this.pendingSelectionView = null;
      if (target) this.runEditorSelectionSync(target);
    }, 150);
  }

  private runEditorSelectionSync(cmView: EditorView): void {
    const activeTarget = this.getTargetMarkdownFile();
    if (!activeTarget) return;
    let owningView: MarkdownView | null = null;
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      if (leaf.view instanceof MarkdownView && this.getEditorCmView(leaf.view) === cmView) {
        owningView = leaf.view;
        break;
      }
    }
    if (!owningView || owningView.file?.path !== activeTarget.path) return;
    const head = cmView.state.selection.main.head;
    const cursorLine0 = cmView.state.doc.lineAt(head).number - 1;
    const paragraphs = extractNoteParagraphs(cmView.state.doc.toString());
    const activePara = findActiveParagraphAtLine(paragraphs, cursorLine0);

    for (const leaf of this.app.workspace.getLeavesOfType(BOOK_VIEW_TYPE)) {
      if (leaf.view instanceof BookLibraryView && leaf.view.getActiveTab() === "margin") {
        leaf.view.syncActiveParagraph(activeTarget.path, activePara, paragraphs);
      }
    }
  }

  private clearFlashAnchor(): void {
    if (this.flashAnchorTimer !== null) {
      window.clearTimeout(this.flashAnchorTimer);
      this.flashAnchorTimer = null;
    }
    if (this.flashAnchorView) {
      try {
        this.flashAnchorView.dispatch({ effects: setFlashAnchorEffect.of(null) });
      } catch {
        // Ignore destroyed editor view
      }
      this.flashAnchorView = null;
    }
  }

  async jumpToMarginAnchor(file: TFile, block: MarginBlock): Promise<void> {
    const raw = await this.readLiveMarkdown(file);
    const paragraphs = extractNoteParagraphs(raw);
    const resolved = resolveMarginAnchor(block, paragraphs);
    const targetRange: ActivePassageRange = resolved.paragraph
      ? { startLine: resolved.paragraph.startLine, endLine: resolved.paragraph.endLine }
      : { startLine: block.startLine, endLine: block.startLine };

    const mdLeaf = this.findMarkdownLeaf(file);
    const leaf = mdLeaf ?? this.app.workspace.getLeaf(false);
    await leaf.openFile(file, { eState: { line: targetRange.startLine } });
    this.app.workspace.setActiveLeaf(leaf, { focus: true });

    if (leaf.view instanceof MarkdownView) {
      if (leaf.view.getMode() === "source") {
        const cm = this.getEditorCmView(leaf.view);
        if (cm) {
          this.clearFlashAnchor();
          const lineNo = Math.max(1, Math.min(cm.state.doc.lines, targetRange.startLine + 1));
          const pos = cm.state.doc.line(lineNo).from;
          cm.dispatch({
            effects: [
              setFlashAnchorEffect.of(targetRange),
              EditorView.scrollIntoView(pos, { y: "center" })
            ]
          });
          this.flashAnchorView = cm;
          this.flashAnchorTimer = window.setTimeout(() => {
            this.clearFlashAnchor();
          }, 1250);
        }
      } else if (leaf.view.getMode() === "preview" && resolved.paragraph) {
        const needle = stripInlineMarkdown(resolved.paragraph.text);
        if (needle) {
          const previewEl = leaf.view.containerEl.querySelector(".markdown-preview-view");
          previewEl
            ?.querySelectorAll("p, li, blockquote:not(.callout)")
            .forEach((el) => {
              if (el.closest('.callout[data-callout="margin"]')) return;
              if (this.passageTextMatches(el.textContent ?? "", needle)) {
                el.classList.remove("mr-anchor-flash");
                void (el as HTMLElement).offsetWidth;
                el.classList.add("mr-anchor-flash");
                window.setTimeout(() => el.classList.remove("mr-anchor-flash"), 1250);
              }
            });
        }
      }
    }
  }

  async deleteMarginBlock(file: TFile, block: MarginBlock): Promise<boolean> {
    const res = await this.replaceFileTextPreservingUndo(file, (latest) => {
      const removed = removeMarginBlockDetailed(latest, block.index, {
        expectedCurrent: block.current
      });
      return { text: removed.text, changed: removed.replaced };
    });
    if (!res.changed) {
      new Notice("Could not delete: the margin note changed or was already removed.");
      return false;
    }
    this.marginParseCache.delete(file.path);
    await this.indexSingleFile(file, res.liveRaw);
    await this.syncLayoutForFile(file);
    new Notice("Deleted margin note (Undo with Ctrl/Cmd+Z).");
    await this.refreshBookViews(false, true);
    return true;
  }

  getQuizRecallState(): Record<string, QuizRecallState> {
    return this.settings.quizProgress ?? {};
  }

  recordQuizRecall(entry: DigestEntry, outcome: "clear" | "foggy"): QuizRecallState {
    const key = quizStateKey(entry.notePath, entry.block);
    const next = updateQuizRecallState(this.settings.quizProgress[key], outcome);
    this.settings.quizProgress[key] = next;
    const keys = Object.keys(this.settings.quizProgress);
    if (keys.length > 2000) {
      keys
        .sort(
          (a, b) =>
            (this.settings.quizProgress[a]?.lastReviewedAt ?? 0) -
            (this.settings.quizProgress[b]?.lastReviewedAt ?? 0)
        )
        .slice(0, keys.length - 2000)
        .forEach((k) => delete this.settings.quizProgress[k]);
    }
    this.scheduleSaveSettings();
    return next;
  }

  getGateDraft(bookKey: string): string {
    const key = normalizeBookKey(bookKey) ?? bookKey;
    return this.settings.gateDrafts?.[key] ?? "";
  }

  setGateDraft(bookKey: string, text: string): void {
    const key = normalizeBookKey(bookKey) ?? bookKey;
    if (text.trim()) {
      this.settings.gateDrafts[key] = text;
    } else {
      delete this.settings.gateDrafts[key];
    }
    this.scheduleSaveSettings();
  }

  clearGateDraft(bookKey: string): void {
    const key = normalizeBookKey(bookKey) ?? bookKey;
    if (this.settings.gateDrafts?.[key] !== undefined) {
      delete this.settings.gateDrafts[key];
      this.scheduleSaveSettings();
    }
  }

  private scheduleSaveSettings(): void {
    this.settingsDirty = true;
    this.debouncedSaveSettings();
  }

  private enqueueSaveData(): Promise<void> {
    const snapshot = JSON.parse(JSON.stringify(this.settings)) as MarginaliaSettings;
    const task = this.saveQueue.then(() => this.saveData(snapshot));
    this.saveQueue = task.catch(() => {});
    return task;
  }

  async flushSettingsSave(): Promise<void> {
    if (!this.settingsDirty) {
      await this.saveQueue;
      return;
    }
    this.settingsDirty = false;
    try {
      await this.enqueueSaveData();
    } catch (err) {
      this.settingsDirty = true;
      throw err;
    }
  }

  private async captureReadingViewPassage(file: TFile): Promise<string | undefined> {
    const mdLeaf = this.findMarkdownLeaf(file);
    if (!mdLeaf || !(mdLeaf.view instanceof MarkdownView) || mdLeaf.view.getMode() !== "preview") {
      return undefined;
    }
    const previewEl = mdLeaf.view.containerEl.querySelector(".markdown-preview-view");
    if (!(previewEl instanceof HTMLElement)) return undefined;

    const raw = await this.readLiveMarkdown(file);
    const candidates: string[] = [];
    const pushCandidate = (text: string | null | undefined) => {
      const cleaned = (text ?? "").replace(/\s+/g, " ").trim();
      if (cleaned.length >= 2 && !candidates.includes(cleaned)) candidates.push(cleaned);
    };

    if (
      this.lastPreviewClick &&
      this.lastPreviewClick.path === file.path &&
      this.lastPreviewClick.el.isConnected &&
      previewEl.contains(this.lastPreviewClick.el)
    ) {
      pushCandidate(this.lastPreviewClick.text);
    }

    const viewRect = previewEl.getBoundingClientRect();
    const visible = Array.from(
      previewEl.querySelectorAll("p, li, blockquote, h1, h2, h3, h4, h5, h6, td, th, pre")
    )
      .filter(
        (el): el is HTMLElement =>
          el instanceof HTMLElement &&
          !el.closest('.callout[data-callout="margin"]') &&
          !el.parentElement?.closest("li, blockquote")
      )
      .map((el) => ({ el, rect: el.getBoundingClientRect() }))
      .filter(({ rect }) => rect.height > 0 && rect.bottom > viewRect.top + 8 && rect.top < viewRect.bottom - 8)
      .sort((a, b) => Math.abs(a.rect.top - (viewRect.top + 48)) - Math.abs(b.rect.top - (viewRect.top + 48)));

    for (const { el } of visible.slice(0, 6)) {
      pushCandidate(el.textContent);
    }
    for (const cand of candidates) {
      if (findParagraphRangeForSnippet(raw, cand)) return cand;
    }
    return undefined;
  }

  private async captureAnchorSnippet(file: TFile): Promise<{ text?: string; fromSelection: boolean }> {
    const selected = this.captureEditorSelection(file);
    if (selected) return { text: selected, fromSelection: true };
    return { text: await this.captureReadingViewPassage(file), fromSelection: false };
  }

  private applyAutoLabelEditsToEditor(editor: MarkdownView["editor"]): void {
    const edits = computeAutoLabelEdits(editor.getValue());
    if (edits.length === 0) return;
    const lineCount = editor.lineCount();
    const changes = [...edits]
      .sort((a, b) => b.line - a.line)
      .filter((e) => e.line >= 0 && e.line < lineCount)
      .map((e) => ({
        from: { line: e.line, ch: 0 },
        to: { line: e.line, ch: editor.getLine(e.line).length },
        text: e.to
      }));
    if (changes.length > 0) {
      editor.transaction({ changes }, "reindex auto margin labels");
    }
  }

  async triggerAddMarginalia(selectionOverride?: string): Promise<void> {
    const file = this.getTargetMarkdownFile();
    if (!file) {
      new Notice("Open a Markdown note before adding a marginalia note.");
      return;
    }

    const explicit = selectionOverride?.trim();
    const selected = explicit ? undefined : this.captureEditorSelection(file);
    const snapshot = explicit || selected || (await this.captureReadingViewPassage(file));
    const fromSelection = Boolean(explicit || selected);
    const resolved = resolveCaptureMode(this.settings.captureMode, Platform.isMobile);
    if (resolved === "sidebar") {
      await this.openMarginPadForFile(file, snapshot);
      return;
    }

    const ctx = await this.getCaptureContextForFile(file, snapshot);
    const passageText = (snapshot || ctx.sourceParagraph).trim();
    if (passageText) {
      this.setActivePassage({
        path: file.path,
        text: passageText,
        startLine: ctx.passageStartLine,
        endLine: ctx.passageEndLine,
        anchored: ctx.passageAnchored
      });
    } else {
      this.clearActivePassage();
    }
    const anchorEndLine = ctx.passageAnchored && ctx.passageEndLine !== null ? ctx.passageEndLine : undefined;
    new AddMarginaliaModal(
      this.app,
      ctx.priorBlocks,
      (calloutMarkdown) =>
        this.insertMarginaliaIntoFile(file, calloutMarkdown, {
          sourceSnippet: snapshot || ctx.sourceParagraph.trim() || undefined,
          anchorEndLine
        }),
      {
        strictKaplan: this.settings.strictKaplanMode,
        sourceParagraph: ctx.sourceParagraph,
        sourceFromSelection: fromSelection,
        existingTitles: ctx.allBlocks.map((b) => b.title),
        initialDraft: this.getDraft(file.path),
        onDraftChange: (draft) => {
          if (draft) this.setDraft(file.path, draft);
          else this.clearDraft(file.path);
        },
        onClose: () => {
          if (this.activePassage?.path === file.path) this.clearActivePassage();
        }
      }
    ).open();
  }

  async openEditMarginaliaModal(file: TFile, targetBlock: MarginBlock): Promise<void> {
    const content = await this.readLiveMarkdown(file);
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
        existingTitles: allBlocks.map((b) => b.title),
        initialBlock: liveBlock,
        onSubmitPayload: async (updatedPayload: FormatMarginInput): Promise<boolean> => {
          const editRes = await this.replaceFileTextPreservingUndo(file, (latest) => {
            const res = replaceMarginBlockDetailed(latest, liveBlock.index, updatedPayload, {
              expectedCurrent: liveBlock.current
            });
            return { text: res.text, changed: res.replaced };
          });
          if (!editRes.changed) {
            const fallbackCallout = formatMarginCallout({
              ...updatedPayload,
              index: liveBlock.index,
              ankiId: liveBlock.ankiId
            });
            try {
              await navigator.clipboard.writeText(fallbackCallout);
              new Notice(
                "Could not save: the note changed while editing. Your edited [!margin] text was copied to clipboard.",
                8000
              );
            } catch {
              new Notice(
                "Could not save: the note changed while editing and the target [!margin] block no longer matches.",
                8000
              );
            }
            return false;
          }
          this.marginParseCache.delete(file.path);
          await this.indexSingleFile(file, editRes.liveRaw);
          await this.syncLayoutForFile(file);
          new Notice("Updated margin note.");
          await this.refreshBookViews();
          return true;
        }
      }
    ).open();
  }

  async openReviewDigestModal(
    initialTab: "digest" | "quiz" = "digest",
    specificBook?: BookTree,
    specificFile?: TFile
  ): Promise<void> {
    const entries: DigestEntry[] = [];
    let titleText = "All library notes";

    if (specificBook) {
      titleText = normalizeNfc(specificBook.bookTitle);
      for (const note of specificBook.unassigned ?? []) {
        for (const b of note.margins) {
          entries.push({
            key: `${note.path}:${b.index}`,
            section: normalizeNfc(`Intro / Unassigned — ${note.basename}`),
            notePath: note.path,
            block: b
          });
        }
      }
      for (const ch of specificBook.chapters) {
        for (const part of ch.parts) {
          for (const b of part.margins) {
            entries.push({
              key: `${part.path}:${b.index}`,
              section: normalizeNfc(`Chapter ${ch.chapter} — ${part.basename}`),
              notePath: part.path,
              block: b
            });
          }
        }
      }
    } else {
      const activeFile = specificFile ?? this.getTargetMarkdownFile();
      if (activeFile) {
        const raw = await this.readLiveMarkdown(activeFile);
        const blocks = parseMarginBlocks(raw);
        if (blocks.length > 0 || specificFile) {
          titleText = normalizeNfc(activeFile.basename);
          for (const b of blocks) {
            entries.push({
              key: `${activeFile.path}:${b.index}`,
              section: normalizeNfc(activeFile.basename),
              notePath: activeFile.path,
              block: b
            });
          }
        }
      }

      if (!specificFile && entries.length === 0) {
        titleText = "All library notes";
        const lib = await this.scanLibrary();
        for (const book of lib.books) {
          for (const note of book.unassigned ?? []) {
            for (const b of note.margins) {
              entries.push({
                key: `${note.path}:${b.index}`,
                section: normalizeNfc(`${book.bookTitle} • Intro`),
                notePath: note.path,
                block: b
              });
            }
          }
          for (const ch of book.chapters) {
            for (const part of ch.parts) {
              for (const b of part.margins) {
                entries.push({
                  key: `${part.path}:${b.index}`,
                  section: normalizeNfc(`${book.bookTitle} • Ch. ${ch.chapter}`),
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
              section: normalizeNfc(note.basename),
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
      },
      this.getQuizRecallState(),
      (entry, outcome) => this.recordQuizRecall(entry, outcome)
    ).open();
  }

  async insertMarginaliaIntoFile(
    file: TFile,
    calloutMarkdown: string,
    opts?:
      | string
      | { sourceSnippet?: string; anchorEndLine?: number; label?: string; beforeRefresh?: () => void }
  ): Promise<boolean> {
    const parsedOpts = typeof opts === "string" ? { sourceSnippet: opts } : (opts ?? {});
    const sourceSnippet = parsedOpts.sourceSnippet;
    const anchorEndLine = parsedOpts.anchorEndLine;
    const labelText = parsedOpts.label?.trim() ? ` ${normalizeNfc(parsedOpts.label.trim())}` : "";

    const mdLeaf = this.findMarkdownLeaf(file);
    let noticeMsg = `Saved margin${labelText}.`;
    let liveRaw: string | undefined;

    try {
      if (mdLeaf && mdLeaf.view instanceof MarkdownView && mdLeaf.view.getMode() === "source") {
        const editor = mdLeaf.view.editor;
        const docText = editor.getValue();
        if (docText.trim().length === 0) {
          editor.replaceRange(`${calloutMarkdown}\n`, { line: 0, ch: 0 });
          if (this.fogLeaves.has(mdLeaf)) this.syncLeafFogCm(mdLeaf);
          noticeMsg = `Saved margin${labelText} in note.`;
        } else {
          const { targetLine, anchoredToPassage } = resolveSourceInsertLine(
            docText,
            anchorEndLine,
            sourceSnippet,
            this.getEffectiveCursorLine(mdLeaf.view)
          );
          const safeLine = findSafeInsertLine(docText, targetLine);
          const lineText = editor.getLine(safeLine);
          const hasNextLine = safeLine + 1 < editor.lineCount();
          const nextLineText = hasNextLine ? editor.getLine(safeLine + 1) : "";
          const insertPos = { line: safeLine, ch: lineText.length };
          const prefix = lineText.trim().length > 0 ? "\n\n" : "\n";
          const suffix = !hasNextLine || nextLineText.trim().length > 0 ? "\n" : "";
          editor.replaceRange(`${prefix}${calloutMarkdown}${suffix}`, insertPos);
          this.applyAutoLabelEditsToEditor(editor);
          if (this.fogLeaves.has(mdLeaf)) this.syncLeafFogCm(mdLeaf);
          noticeMsg = anchoredToPassage
            ? `Saved margin${labelText} below focused passage.`
            : `Saved margin${labelText} at cursor.`;
        }
        liveRaw = editor.getValue();
      } else {
        let outcome = "appended" as "anchored" | "fallback" | "appended";
        let updatedRaw: string | undefined;
        await this.app.vault.process(file, (raw) => {
          const res = insertMarginIntoMarkdown(raw, calloutMarkdown, sourceSnippet);
          outcome = res.outcome;
          updatedRaw = applyAutoLabelEditsToMarkdown(res.text);
          return updatedRaw;
        });
        liveRaw = updatedRaw;
        noticeMsg =
          outcome === "anchored"
            ? `Saved margin${labelText} below selected passage.`
            : outcome === "fallback"
              ? `Could not locate passage — appended margin${labelText} at end of note.`
              : `Saved margin${labelText} at end of note.`;
      }
    } catch (err) {
      new Notice(`Could not save margin note: ${(err as Error).message}`, 6000);
      return false;
    }

    this.clearActivePassage();
    this.marginParseCache.delete(file.path);
    await this.indexSingleFile(file, liveRaw);
    await this.syncLayoutForFile(file);
    new Notice(noticeMsg);
    parsedOpts.beforeRefresh?.();
    await this.refreshBookViews(false, true);
    if (this.settings.returnFocusAfterSave) {
      this.focusTargetEditor(file);
    }
    return true;
  }

  async jumpToLineInFile(file: TFile, line: number): Promise<void> {
    const mdLeaf = this.findMarkdownLeaf(file);
    const leaf = mdLeaf ?? this.app.workspace.getLeaf(false);
    await leaf.openFile(file, { eState: { line } });
  }

  async condenseCurrentNote(file: TFile): Promise<void> {
    const raw = await this.readLiveMarkdown(file);
    const margins = parseMarginBlocks(raw);
    const cache = this.app.metadataCache.getFileCache(file);
    const currentSummary = String(cache?.frontmatter?.[this.settings.summaryField] ?? "");

    const items = margins.map((m) => ({
      label: m.title,
      text: m.cumulative ? `[Cluster rollup] ${m.cumulative} → ${m.current}` : m.current
    }));

    new CondenseLevelModal(
      this.app,
      `Condense note: ${normalizeNfc(file.basename)}`,
      items,
      currentSummary || latestCondensedSentence(margins),
      async (summary): Promise<boolean> => {
        const ok = await this.updateFrontMatterSafely(
          file,
          (fm) => {
            fm[this.settings.summaryField] = summary;
          },
          summary
        );
        if (!ok) return false;
        await this.indexSingleFile(file);
        new Notice("Saved note summary to frontmatter.");
        await this.refreshBookViews();
        return true;
      }
    ).open();
  }

  async saveChapterSummary(chapter: ChapterGroup, summary: string): Promise<boolean> {
    const targetPath = chapter.parts[0]?.path;
    if (!targetPath) return false;
    const file = this.app.vault.getAbstractFileByPath(targetPath);
    if (!(file instanceof TFile)) return false;
    const ok = await this.updateFrontMatterSafely(
      file,
      (fm) => {
        fm[this.settings.chapterSummaryField] = summary;
      },
      summary
    );
    if (!ok) return false;
    await this.indexSingleFile(file);
    await this.refreshBookViews();
    return true;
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
      `Condense Chapter ${chapter.chapter} — ${normalizeNfc(book.bookTitle)}`,
      items,
      chapter.summary ?? "",
      async (summary): Promise<boolean> => {
        const ok = await this.saveChapterSummary(chapter, summary);
        if (!ok) return false;
        new Notice(`Saved summary for Chapter ${chapter.chapter}.`);
        return true;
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
      `Condense entire book: ${normalizeNfc(book.bookTitle)}`,
      items,
      book.summary ?? "",
      async (summary): Promise<boolean> => {
        const safeName = book.bookTitle.replace(/[\\/:*?"<>|]+/g, "-").trim() || "Book Summary";
        const fallbackPath = normalizePath(`${safeName}.md`);
        const existingByRoot = book.rootNotePath
          ? this.app.vault.getAbstractFileByPath(book.rootNotePath)
          : null;
        const existingByName =
          existingByRoot instanceof TFile
            ? existingByRoot
            : this.app.vault.getAbstractFileByPath(fallbackPath);

        let rootFile: TFile;
        if (existingByName instanceof TFile) {
          rootFile = existingByName;
          const ok = await this.updateFrontMatterSafely(
            rootFile,
            (fm) => {
              fm[this.settings.summaryField] = summary;
            },
            summary
          );
          if (!ok) return false;
        } else {
          try {
            const yaml = stringifyYaml({ [this.settings.summaryField]: summary });
            rootFile = await this.app.vault.create(
              fallbackPath,
              `---\n${yaml}---\n\n# ${book.bookTitle}\n`
            );
          } catch (err) {
            try {
              await navigator.clipboard.writeText(summary);
            } catch {
              // ignore
            }
            new Notice(
              `Could not create book note ${fallbackPath}: ${(err as Error).message}. Summary copied to clipboard.`,
              8000
            );
            return false;
          }
        }
        await this.indexSingleFile(rootFile);
        new Notice(`Saved book summary for '${normalizeNfc(book.bookTitle)}' to ${normalizeNfc(rootFile.path)}.`);
        await this.refreshBookViews();
        return true;
      }
    ).open();
  }

  getUnlockedChapter(bookKey: string): number {
    const key = normalizeBookKey(bookKey) ?? bookKey;
    return this.settings.unlockedChapters?.[key] ?? 1;
  }

  private async maybeCheckVaultWideChapterGate(file: TFile): Promise<void> {
    if (!this.settings.enforceChapterGate || !this.settings.enforceChapterGateVaultWide) return;
    if (document.querySelector(".modal.mr-modal-shell")) return;

    const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
    const bookKey = normalizeBookKey(fm?.[this.settings.bookField]);
    const targetChapter = parsePositiveInt(fm?.[this.settings.chapterField]);
    if (!bookKey || !targetChapter || targetChapter <= 1) return;

    const unlockedUpTo = this.getUnlockedChapter(bookKey);
    if (targetChapter <= unlockedUpTo) return;
    if (this.promptedGatePaths.has(file.path)) return;

    let siblings: NoteDescriptor[];
    if (this.indexInitialized) {
      siblings = Array.from(this.noteDescriptors.values()).filter(
        (d) => normalizeBookKey(d.book) === bookKey
      );
    } else {
      // Scan metadataCache first; read disk in parallel only for siblings missing a frontmatter summary
      const matched = this.app.vault
        .getMarkdownFiles()
        .map((candidate) => {
          const cFm = this.app.metadataCache.getFileCache(candidate)?.frontmatter;
          const cBook = normalizeWikiTarget(cFm?.[this.settings.bookField]);
          return cBook && normalizeBookKey(cBook) === bookKey ? { candidate, cFm, cBook } : null;
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      siblings = await Promise.all(
        matched.map(async ({ candidate, cFm, cBook }) => {
          const ch = parsePositiveInt(cFm?.[this.settings.chapterField]);
          const pt = parsePositiveInt(cFm?.[this.settings.partField]);
          const summary =
            typeof cFm?.[this.settings.summaryField] === "string"
              ? normalizeNfc(cFm[this.settings.summaryField].trim())
              : undefined;
          const chapterSummary =
            typeof cFm?.[this.settings.chapterSummaryField] === "string"
              ? normalizeNfc(cFm[this.settings.chapterSummaryField].trim())
              : undefined;
          const margins = summary || chapterSummary ? [] : await this.getParsedBlocks(candidate);
          return {
            path: candidate.path,
            basename: normalizeNfc(candidate.basename),
            book: cBook,
            chapter: ch,
            part: pt,
            summary,
            chapterSummary,
            isPaperBook: false,
            margins
          };
        })
      );
    }

    const index = buildLibraryIndex(siblings);
    const book = index.books.find((b) => b.bookKey === bookKey);
    if (!book) return;

    const lockedPriors = getLockedPriorChapters(book, targetChapter, unlockedUpTo);
    if (lockedPriors.length === 0) return;

    this.promptedGatePaths.add(file.path);
    new ChapterGateModal(
      this.app,
      book.bookTitle,
      targetChapter,
      lockedPriors,
      async (): Promise<boolean> => {
        const prev = this.settings.unlockedChapters[book.bookKey];
        this.settings.unlockedChapters[book.bookKey] = Math.max(unlockedUpTo, targetChapter);
        if (!(await this.saveSettings())) {
          if (prev === undefined) delete this.settings.unlockedChapters[book.bookKey];
          else this.settings.unlockedChapters[book.bookKey] = prev;
          return false;
        }
        this.clearGateDraft(book.bookKey);
        await this.refreshBookViews();
        return true;
      },
      {
        initialDraft: this.getGateDraft(book.bookKey),
        onDraftChange: (text) => this.setGateDraft(book.bookKey, text),
        onOverwriteChapterSummary: async (ch, newSummary) => {
          if (!(await this.saveChapterSummary(ch, newSummary))) {
            throw new Error("Frontmatter save failed");
          }
        }
      }
    ).open();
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

    new ChapterGateModal(
      this.app,
      book.bookTitle,
      targetChapter,
      lockedPriors,
      async (): Promise<boolean> => {
        const prev = this.settings.unlockedChapters[book.bookKey];
        this.settings.unlockedChapters[book.bookKey] = Math.max(unlockedUpTo, targetChapter);
        if (!(await this.saveSettings())) {
          if (prev === undefined) delete this.settings.unlockedChapters[book.bookKey];
          else this.settings.unlockedChapters[book.bookKey] = prev;
          return false;
        }
        this.promptedGatePaths.add(notePath);
        this.clearGateDraft(book.bookKey);
        await this.openNoteByPath(notePath);
        await this.refreshBookViews();
        return true;
      },
      {
        initialDraft: this.getGateDraft(book.bookKey),
        onDraftChange: (text) => this.setGateDraft(book.bookKey, text),
        onOverwriteChapterSummary: async (ch, newSummary) => {
          if (!(await this.saveChapterSummary(ch, newSummary))) {
            throw new Error("Frontmatter save failed");
          }
        }
      }
    ).open();
  }

  async openNoteByPath(path: string): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (file instanceof TFile) {
      await this.app.workspace.getLeaf(false).openFile(file);
    }
  }

  private descriptorsEqual(a: NoteDescriptor | undefined, b: NoteDescriptor): boolean {
    if (!a) return false;
    if (
      a.path !== b.path ||
      a.basename !== b.basename ||
      a.book !== b.book ||
      a.chapter !== b.chapter ||
      a.part !== b.part ||
      a.summary !== b.summary ||
      a.chapterSummary !== b.chapterSummary ||
      a.isPaperBook !== b.isPaperBook ||
      a.margins.length !== b.margins.length
    ) {
      return false;
    }
    for (let i = 0; i < a.margins.length; i++) {
      const ma = a.margins[i];
      const mb = b.margins[i];
      if (
        ma.title !== mb.title ||
        ma.symbol !== mb.symbol ||
        ma.current !== mb.current ||
        ma.cumulative !== mb.cumulative ||
        ma.example !== mb.example ||
        ma.reflection !== mb.reflection ||
        ma.question !== mb.question ||
        ma.ankiId !== mb.ankiId ||
        ma.anchorFingerprint !== mb.anchorFingerprint ||
        ma.startLine !== mb.startLine ||
        ma.endLine !== mb.endLine
      ) {
        return false;
      }
    }
    return true;
  }

  private async indexSingleFile(
    file: TFile,
    rawOverride?: string,
    expectedEpoch?: number
  ): Promise<boolean> {
    const isCurrentEpoch = () => expectedEpoch === undefined || expectedEpoch === this.indexEpoch;
    if (!isCurrentEpoch()) return false;

    const cache = this.app.metadataCache.getFileCache(file);
    const fm = cache?.frontmatter;
    const book = normalizeWikiTarget(fm?.[this.settings.bookField]);
    const chapter = parsePositiveInt(fm?.[this.settings.chapterField]);
    const part = parsePositiveInt(fm?.[this.settings.partField]);
    const summary =
      typeof fm?.[this.settings.summaryField] === "string"
        ? normalizeNfc(fm[this.settings.summaryField].trim())
        : undefined;
    const chapterSummary =
      typeof fm?.[this.settings.chapterSummaryField] === "string"
        ? normalizeNfc(fm[this.settings.chapterSummaryField].trim())
        : undefined;

    // Skip disk read when metadataCache confirms no book/summary and no callout/blockquote section
    const sections = cache?.sections;
    const mayHaveCallout =
      !sections || sections.some((s) => s.type === "callout" || s.type === "blockquote");
    if (rawOverride === undefined && !book && !summary && !chapterSummary && !mayHaveCallout) {
      return isCurrentEpoch() ? this.noteDescriptors.delete(file.path) : false;
    }

    let raw: string;
    if (rawOverride !== undefined) {
      raw = rawOverride;
    } else {
      try {
        raw = await this.app.vault.cachedRead(file);
      } catch {
        return isCurrentEpoch() ? this.noteDescriptors.delete(file.path) : false;
      }
    }
    if (!isCurrentEpoch()) return false;

    const hasMargin = hasMarginCallout(raw);
    if (!book && !hasMargin && !summary && !chapterSummary) {
      return isCurrentEpoch() ? this.noteDescriptors.delete(file.path) : false;
    }

    const margins = hasMargin
      ? rawOverride !== undefined
        ? parseMarginBlocks(rawOverride)
        : await this.getParsedBlocks(file)
      : [];
    if (!isCurrentEpoch()) return false;
    const isPaperBook = detectPaperBookNote(raw, margins);

    const nextDesc: NoteDescriptor = {
      path: file.path,
      basename: normalizeNfc(file.basename),
      book,
      chapter,
      part,
      summary,
      chapterSummary,
      isPaperBook,
      margins
    };
    const prev = this.noteDescriptors.get(file.path);
    if (this.descriptorsEqual(prev, nextDesc)) {
      return false;
    }
    this.noteDescriptors.set(file.path, nextDesc);
    return true;
  }

  private markMetadataResolved(): void {
    this.metadataResolved = true;
    for (const resolve of this.metadataResolvedWaiters.splice(0)) {
      resolve();
    }
  }

  private waitForMetadataResolved(timeoutMs = 1500): Promise<void> {
    if (this.metadataResolved) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const done = () => {
        window.clearTimeout(timer);
        resolve();
      };
      const timer = window.setTimeout(() => {
        const idx = this.metadataResolvedWaiters.indexOf(done);
        if (idx >= 0) this.metadataResolvedWaiters.splice(idx, 1);
        resolve();
      }, timeoutMs);
      this.metadataResolvedWaiters.push(done);
    });
  }

  private async flushDirtyFiles(): Promise<void> {
    const files = Array.from(this.dirtyFiles);
    this.dirtyFiles.clear();
    if (files.length === 0) return;

    let indexChanged = false;
    const dirtyPaths = new Set<string>();
    for (const file of files) {
      dirtyPaths.add(file.path);
      const changed = await this.indexSingleFile(file);
      if (changed) indexChanged = true;
      await this.syncLayoutForFile(file);
    }

    if (indexChanged) {
      await this.refreshBookViews(true);
      return;
    }

    const leaves = this.app.workspace.getLeavesOfType(BOOK_VIEW_TYPE);
    const activeTarget = this.getTargetMarkdownFile();
    for (const leaf of leaves) {
      if (
        leaf.view instanceof BookLibraryView &&
        leaf.view.getActiveTab() === "margin" &&
        activeTarget &&
        dirtyPaths.has(activeTarget.path)
      ) {
        const synced = await leaf.view.syncMarginPadInPlace();
        if (!synced && !leaf.view.hasFocusedComposerInput()) {
          await leaf.view.render();
        }
      }
    }
  }

  async scanLibrary(): Promise<LibraryIndex> {
    if (!this.indexInitialized) {
      if (!this.metadataResolved) {
        await this.waitForMetadataResolved();
      }
      if (!this.indexInitPromise) {
        const epoch = this.indexEpoch;
        this.indexInitPromise = (async () => {
          const files = this.app.vault.getMarkdownFiles();
          const BATCH = 20;
          for (let i = 0; i < files.length; i += BATCH) {
            if (this.indexEpoch !== epoch) return;
            const slice = files.slice(i, i + BATCH);
            await Promise.all(slice.map((f) => this.indexSingleFile(f, undefined, epoch)));
            if (i + BATCH < files.length && this.indexEpoch === epoch) {
              await new Promise<void>((r) => window.setTimeout(r, 0));
            }
          }
          if (this.indexEpoch === epoch) {
            this.indexInitialized = true;
          }
        })().finally(() => {
          if (this.indexEpoch === epoch) {
            this.indexInitPromise = null;
          }
        });
      }
      await this.indexInitPromise;
    }

    return buildLibraryIndex(Array.from(this.noteDescriptors.values()));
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

    new MarkBookChapterModal(
      this.app,
      { book: bookName, chapter, part: nextPart, atVaultRoot: !parentName },
      (confirmed) => {
        void (async () => {
          const ok = await this.updateFrontMatterSafely(file, (fm) => {
            fm[this.settings.bookField] = `[[${confirmed.book}]]`;
            fm[this.settings.chapterField] = confirmed.chapter;
            if (confirmed.part !== undefined) fm[this.settings.partField] = confirmed.part;
            else delete fm[this.settings.partField];
          });
          if (!ok) return;
          await this.indexSingleFile(file);
          const partSuffix = confirmed.part !== undefined ? `, Part ${confirmed.part}` : "";
          new Notice(`Tagged as "${normalizeNfc(confirmed.book)}" — Chapter ${confirmed.chapter}${partSuffix}.`);
          await this.refreshBookViews();
        })();
      }
    ).open();
  }

  async syncActiveNoteToAnki(): Promise<void> {
    if (Platform.isMobile) {
      new Notice("AnkiConnect requires Anki Desktop (localhost). Use Margin Digest or Pop Quiz on Mobile.");
      return;
    }
    if (this.isSyncingAnki) {
      new Notice("Anki sync is already in progress.");
      return;
    }

    const file = this.getTargetMarkdownFile();
    if (!file) {
      new Notice("Open a Markdown note containing margin notes before syncing to Anki.");
      return;
    }

    const initialContent = await this.readLiveMarkdown(file);
    const margins = parseMarginBlocks(initialContent);
    if (margins.length === 0) {
      new Notice("No margin notes found in this note to sync.");
      return;
    }

    const selective = this.settings.ankiSelectiveSync;
    const toSync = margins.filter((b) => shouldSyncToAnki(b, selective));
    const skippedCount = margins.filter((b) => Boolean(b.current)).length - toSync.length;
    if (toSync.length === 0) {
      new Notice(
        "Selective Anki sync: no margin notes have a Recall question or ★ / ! / → symbol. Tag a note or disable Selective sync in Settings."
      );
      return;
    }

    const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
    const rawBook = normalizeWikiTarget(fm?.[this.settings.bookField]);
    const bookTitle = rawBook ? displayTitleFromBookKey(rawBook) : undefined;
    const chapter = parsePositiveInt(fm?.[this.settings.chapterField]);
    const deckName = buildDeckName(this.settings.ankiDeckPrefix, bookTitle, chapter);

    new AnkiSyncPreviewModal(
      this.app,
      {
        noteTitle: file.basename,
        deckName,
        toCreate: toSync.filter((b) => !b.ankiId),
        toUpdate: toSync.filter((b) => Boolean(b.ankiId)),
        skippedCount
      },
      () => {
        void this.executeAnkiSync(file, toSync, skippedCount, bookTitle, chapter);
      }
    ).open();
  }

  private async executeAnkiSync(
    file: TFile,
    toSync: MarginBlock[],
    skippedCount: number,
    bookTitle?: string,
    chapter?: number
  ): Promise<void> {
    if (this.isSyncingAnki) return;
    this.isSyncingAnki = true;
    let createdCount = 0;
    let updatedCount = 0;
    const idUpdates: AnkiIdUpdate[] = [];

    try {
      const vaultName = this.app.vault.getName();
      const ensuredDecks = new Set<string>();

      for (const block of toSync) {
        const result = await syncCardToAnki(
          this.settings.ankiConnectUrl,
          {
            block,
            vaultName,
            notePath: file.path,
            noteTitle: normalizeNfc(file.basename),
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
      new Notice(`AnkiConnect: Created ${createdCount}, updated ${updatedCount}${skipNote}.`);
    } catch (err) {
      new Notice(
        `AnkiConnect sync failed (${this.settings.ankiConnectUrl}): ${(err as Error).message}. Make sure Anki Desktop is running with AnkiConnect.`
      );
    } finally {
      try {
        if (idUpdates.length > 0) {
          let skippedUpdates: AnkiIdUpdate[] = [];
          const writeRes = await this.replaceFileTextPreservingUndo(file, (latest) => {
            const applied = applyAnkiIdUpdates(latest, idUpdates);
            skippedUpdates = applied.skipped;
            return { text: applied.text, changed: applied.text !== latest };
          });
          this.marginParseCache.delete(file.path);
          await this.indexSingleFile(file, writeRes.liveRaw);
          if (skippedUpdates.length > 0) {
            new Notice(
              `AnkiConnect warning: ${skippedUpdates.length} synced margin note(s) changed during sync, so their Anki ID was not written back.`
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
    let created = false;
    if (!leaf) {
      const rightLeaf = workspace.getRightLeaf(false);
      if (!rightLeaf) return;
      leaf = rightLeaf;
      created = true;
      await leaf.setViewState({ type: BOOK_VIEW_TYPE, active: true });
    }
    await workspace.revealLeaf(leaf);
    if (leaf.view instanceof BookLibraryView) {
      const targetTab = tab ?? (created ? (this.getTargetMarkdownFile() ? "margin" : "library") : undefined);
      if (targetTab) {
        await leaf.view.setTab(targetTab, focusInput, pendingSource);
      }
    }
  }

  async refreshMarginPadViews(skipIfFocused = false, forceFullRender = false): Promise<void> {
    const leaves = this.app.workspace.getLeavesOfType(BOOK_VIEW_TYPE);
    for (const leaf of leaves) {
      if (leaf.view instanceof BookLibraryView && leaf.view.getActiveTab() === "margin") {
        if (!forceFullRender) {
          const synced = await leaf.view.syncMarginPadInPlace();
          if (synced) continue;
        }
        if (skipIfFocused && leaf.view.hasFocusedComposerInput()) continue;
        await leaf.view.render();
      }
    }
  }

  async refreshBookViews(skipIfFocused = false, forceFullRender = false): Promise<void> {
    const leaves = this.app.workspace.getLeavesOfType(BOOK_VIEW_TYPE);
    for (const leaf of leaves) {
      if (leaf.view instanceof BookLibraryView) {
        if (!forceFullRender && leaf.view.getActiveTab() === "margin") {
          const synced = await leaf.view.syncMarginPadInPlace();
          if (synced) continue;
        }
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
    if (!this.settings.drafts || typeof this.settings.drafts !== "object") {
      this.settings.drafts = {};
    }
    if (!this.settings.quizProgress || typeof this.settings.quizProgress !== "object") {
      this.settings.quizProgress = {};
    }
    if (!this.settings.gateDrafts || typeof this.settings.gateDrafts !== "object") {
      this.settings.gateDrafts = {};
    }

    const normUnlocked: Record<string, number> = {};
    for (const [k, v] of Object.entries(this.settings.unlockedChapters)) {
      const key = normalizeBookKey(k);
      if (key) normUnlocked[key] = Math.max(normUnlocked[key] ?? 1, Number(v) || 1);
    }
    this.settings.unlockedChapters = normUnlocked;

    const normGateDrafts: Record<string, string> = {};
    for (const [k, v] of Object.entries(this.settings.gateDrafts)) {
      const key = normalizeBookKey(k);
      if (!key) continue;
      const val = String(v ?? "");
      const existing = normGateDrafts[key];
      if (existing === undefined || (!existing.trim() && val.trim())) {
        normGateDrafts[key] = val;
      }
    }
    this.settings.gateDrafts = normGateDrafts;
  }

  async saveSettings(): Promise<boolean> {
    this.settingsDirty = true;
    try {
      await this.flushSettingsSave();
      return true;
    } catch (err) {
      console.error("Marginalia Recall: could not save settings", err);
      new Notice("Could not save Marginalia Recall settings. Try again.");
      return false;
    }
  }
}
