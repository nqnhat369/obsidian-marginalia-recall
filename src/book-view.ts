import { debounce, ItemView, Notice, Platform, setIcon, TFile, WorkspaceLeaf } from "obsidian";
import type MarginaliaRecallPlugin from "./main";
import {
  computeActiveNoteQuickStats,
  computeAnchorFingerprint,
  computeBookProgress,
  computeCopyOverlap,
  COPY_THRESHOLD,
  countSentences,
  countWords,
  defaultLocationLabel,
  detectInlineSymbolPrefix,
  filterLibraryIndex,
  formatMarginAnkiClipboard,
  formatMarginCallout,
  formatRollupLabel,
  formatRollupRange,
  getLockedPriorChapters,
  getRollupSources,
  isClusterBoundary,
  MARGIN_SYMBOLS,
  marginBlocksEqual,
  normalizeNfc,
  resolveMarginAnchor,
  validateMarginDraft,
  type ActiveNoteQuickStats,
  type BookTree,
  type MarginBlock,
  type MarginComposerDraft,
  type MarginSymbol,
  type NoteDescriptor,
  type NoteParagraph
} from "./core";
import {
  attachAutoGrow,
  ConfirmModal,
  isImeComposing,
  renderKaplanGuideBox,
  renderSymbolPicker,
  shortcutModLabel,
  type SymbolPickerHandle
} from "./modals";

export const BOOK_VIEW_TYPE = "marginalia-recall-book-view";
export type SidebarTab = "margin" | "library";

export interface PendingMarginSource {
  path: string;
  text: string;
  startLine?: number;
  endLine?: number;
  anchored?: boolean;
  fromSelection?: boolean;
}

const EMPTY_STATS: ActiveNoteQuickStats = {
  totalMargins: 0,
  questionCount: 0,
  unsyncedAnkiCount: 0,
  syncedAnkiCount: 0,
  syncableAnkiCount: 0
};

function draftHasUserContent(d: MarginComposerDraft | undefined): boolean {
  return Boolean(
    d &&
      (d.symbol ||
        d.title?.trim() ||
        d.cumulative.trim() ||
        d.current.trim() ||
        d.example.trim() ||
        d.reflection.trim() ||
        d.question.trim())
  );
}

export class BookLibraryView extends ItemView {
  private plugin: MarginaliaRecallPlugin;
  private activeTab: SidebarTab = "library";
  private lastRenderedTab: SidebarTab | null = null;
  private focusPending = false;
  private searchQuery = "";
  private expandedChapters = new Set<string>();
  private pendingSource: PendingMarginSource | null = null;
  private lastSavedKey: string | null = null;
  private lastSavedTimer: number | null = null;
  private focusTimer: number | null = null;
  private cancelSearchDebounce: (() => void) | null = null;
  private renderSeq = 0;
  private readonly uid = Math.random().toString(36).slice(2, 7);

  // Saved Margins UI & diffing state
  private activeSymbolFilter: MarginSymbol | "all" = "all";
  private densityOverride: "compact" | "expanded" | null = null;
  private expandedMarginKeys = new Set<string>();
  private activeParagraphIndex: number | null = null;
  private activeSyncedParagraph: NoteParagraph | null = null;
  private lastRenderedFilePath: string | null = null;
  private lastRenderedBlocks: MarginBlock[] = [];
  private lastRenderedParagraphs: NoteParagraph[] = [];
  private lastRenderedAnchorStatuses: string[] = [];
  private latestQuickStats: ActiveNoteQuickStats = EMPTY_STATS;

  // Live DOM refs for in-place updates (prevents scroll jank & double-renders)
  private focusModeBtn: HTMLButtonElement | null = null;
  private fogModeBtn: HTMLButtonElement | null = null;
  private quizModeBtn: HTMLButtonElement | null = null;
  private quizModeLabelEl: HTMLElement | null = null;
  private ankiModeBtn: HTMLButtonElement | null = null;
  private ankiModeLabelEl: HTMLElement | null = null;
  private noteMetaEl: HTMLElement | null = null;
  private savedMarginsHostEl: HTMLElement | null = null;
  private activeTitleInputEl: HTMLInputElement | null = null;
  private isComposerEmptyFn: (() => boolean) | null = null;
  private userEditedTitle = false;

  constructor(leaf: WorkspaceLeaf, plugin: MarginaliaRecallPlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType(): string {
    return BOOK_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "Marginalia Recall";
  }

  getIcon(): string {
    return "book-open-check";
  }

  getActiveTab(): SidebarTab {
    return this.activeTab;
  }

  async onOpen(): Promise<void> {
    await this.render();
  }

  async onClose(): Promise<void> {
    if (this.lastSavedTimer !== null) {
      window.clearTimeout(this.lastSavedTimer);
      this.lastSavedTimer = null;
    }
    if (this.focusTimer !== null) {
      window.clearTimeout(this.focusTimer);
      this.focusTimer = null;
    }
    this.cancelSearchDebounce?.();
    this.cancelSearchDebounce = null;
    this.pendingSource = null;
    this.clearLiveRefs();
    this.plugin.clearActivePassage();
  }

  private clearLiveRefs(): void {
    this.focusModeBtn = null;
    this.fogModeBtn = null;
    this.quizModeBtn = null;
    this.quizModeLabelEl = null;
    this.ankiModeBtn = null;
    this.ankiModeLabelEl = null;
    this.noteMetaEl = null;
    this.savedMarginsHostEl = null;
    this.activeTitleInputEl = null;
    this.isComposerEmptyFn = null;
    this.activeSyncedParagraph = null;
  }

  async setTab(
    tab: SidebarTab,
    focusInput = false,
    pendingSource?: PendingMarginSource | null
  ): Promise<void> {
    this.activeTab = tab;
    this.focusPending = focusInput;
    if (pendingSource !== undefined) {
      this.pendingSource = pendingSource;
    }
    await this.render();
  }

  private updateModeBarUI(stats: ActiveNoteQuickStats): void {
    this.latestQuickStats = stats;

    if (this.focusModeBtn) {
      this.focusModeBtn.setAttr("aria-pressed", String(this.plugin.isFocusActive()));
    }
    if (this.fogModeBtn) {
      this.fogModeBtn.setAttr("aria-pressed", String(this.plugin.isFogActive()));
    }

    if (this.quizModeBtn && this.quizModeLabelEl) {
      const qCount = stats.questionCount;
      this.quizModeLabelEl.setText(qCount > 0 ? `Quiz · ${qCount}` : "Quiz · 0");
      this.quizModeBtn.toggleClass("is-dimmed", qCount === 0);
      const quizDesc =
        qCount > 0
          ? `Start Pop Quiz (${qCount} recall ${qCount === 1 ? "question" : "questions"} in active note)`
          : stats.totalMargins > 0
            ? "0 recall questions yet — click to quiz from existing summaries"
            : "0 recall questions in active note";
      this.quizModeBtn.setAttr("aria-label", quizDesc);
      this.quizModeBtn.setAttr("title", quizDesc);
    }

    if (this.ankiModeBtn && this.ankiModeLabelEl) {
      const { unsyncedAnkiCount, syncedAnkiCount, syncableAnkiCount } = stats;
      if (unsyncedAnkiCount > 0) {
        this.ankiModeLabelEl.setText(`Anki · ${unsyncedAnkiCount}`);
        this.ankiModeBtn.removeClass("is-synced", "is-dimmed");
        const desc = `Sync ${unsyncedAnkiCount} unsynced ${unsyncedAnkiCount === 1 ? "card" : "cards"} to Anki`;
        this.ankiModeBtn.setAttr("aria-label", desc);
        this.ankiModeBtn.setAttr("title", desc);
      } else if (syncedAnkiCount > 0) {
        this.ankiModeLabelEl.setText("Anki ✓");
        this.ankiModeBtn.addClass("is-synced");
        this.ankiModeBtn.removeClass("is-dimmed");
        const desc = `All ${syncedAnkiCount} Anki ${syncedAnkiCount === 1 ? "card" : "cards"} synced`;
        this.ankiModeBtn.setAttr("aria-label", desc);
        this.ankiModeBtn.setAttr("title", desc);
      } else {
        this.ankiModeLabelEl.setText("Anki");
        this.ankiModeBtn.removeClass("is-synced");
        this.ankiModeBtn.toggleClass("is-dimmed", syncableAnkiCount === 0);
        const desc = "Preview and sync margin notes from the active note to Anki";
        this.ankiModeBtn.setAttr("aria-label", desc);
        this.ankiModeBtn.setAttr("title", desc);
      }
    }
  }

  private handleQuizModeClick(): void {
    const stats = this.latestQuickStats;
    if (stats.questionCount === 0) {
      if (stats.totalMargins > 0) {
        new ConfirmModal(this.app, {
          kicker: "Pop Quiz",
          title: "No recall questions yet",
          message: `This note has 0 explicit Q prompts, but ${stats.totalMargins} saved ${
            stats.totalMargins === 1 ? "summary" : "summaries"
          }. Start a Pop Quiz from your existing summaries instead?`,
          confirmLabel: "Quiz from summaries",
          cancelLabel: "Not now",
          iconName: "help-circle",
          onConfirm: () => {
            void this.plugin.openReviewDigestModal("quiz");
          }
        }).open();
        return;
      }
      new Notice("Add a margin note first to start a Pop Quiz.");
      return;
    }
    void this.plugin.openReviewDigestModal("quiz");
  }

  async render(): Promise<void> {
    const seq = ++this.renderSeq;
    const container = this.containerEl.children[1] as HTMLElement;
    const preserveScroll = this.lastRenderedTab === this.activeTab;
    const prevScrollTop = preserveScroll ? container.scrollTop : 0;
    const prevTimelineTop = preserveScroll
      ? (container.querySelector<HTMLElement>(".mr-timeline")?.scrollTop ?? 0)
      : 0;
    this.lastRenderedTab = this.activeTab;

    this.clearLiveRefs();
    container.empty();
    container.addClass("mr-root", "mr-sidebar");

    // Compact left-aligned underline tabs
    const tabBar = container.createDiv({ cls: "mr-segmented" });
    tabBar.setAttr("role", "tablist");
    tabBar.setAttr("aria-label", "Marginalia Recall views");

    const marginTabBtn = tabBar.createEl("button", { cls: "mr-seg-btn" });
    marginTabBtn.setAttr("type", "button");
    marginTabBtn.setAttr("role", "tab");
    marginTabBtn.setAttr("aria-selected", String(this.activeTab === "margin"));
    const mIcon = marginTabBtn.createSpan({ cls: "mr-btn-icon" });
    mIcon.setAttr("aria-hidden", "true");
    setIcon(mIcon, "pen-line");
    marginTabBtn.createSpan({ text: "Margin Pad" });
    marginTabBtn.addEventListener("click", () => {
      void this.setTab("margin", true);
    });

    const libTabBtn = tabBar.createEl("button", { cls: "mr-seg-btn" });
    libTabBtn.setAttr("type", "button");
    libTabBtn.setAttr("role", "tab");
    libTabBtn.setAttr("aria-selected", String(this.activeTab === "library"));
    const lIcon = libTabBtn.createSpan({ cls: "mr-btn-icon" });
    lIcon.setAttr("aria-hidden", "true");
    setIcon(lIcon, "library");
    libTabBtn.createSpan({ text: "Library" });
    libTabBtn.addEventListener("click", () => {
      void this.setTab("library", false);
    });

    // Grouped Mode Bar: [Focus] [Fog] | [Quiz · N] [Anki · N / ✓]
    const quickBar = container.createDiv({ cls: "mr-quick-bar" });
    quickBar.setAttr("role", "toolbar");
    quickBar.setAttr("aria-label", "Reading and recall modes");

    const phaseOne = quickBar.createDiv({ cls: "mr-mode-group" });
    this.focusModeBtn = this.createActionButton(
      phaseOne,
      "eye",
      "Focus",
      "Start Focus Session (60s gaze + physiological sigh)",
      () => this.plugin.openFocusSession()
    );
    this.focusModeBtn.setAttr("aria-pressed", String(this.plugin.isFocusActive()));

    this.fogModeBtn = this.createActionButton(
      phaseOne,
      "cloud-fog",
      "Fog",
      "Toggle Fog of War active recall mode",
      () => {
        this.plugin.toggleFogOfWar();
      }
    );
    this.fogModeBtn.setAttr("aria-pressed", String(this.plugin.isFogActive()));

    const divider = quickBar.createSpan({ cls: "mr-mode-divider" });
    divider.setAttr("aria-hidden", "true");

    const phaseTwo = quickBar.createDiv({ cls: "mr-mode-group" });
    this.quizModeBtn = this.createActionButton(
      phaseTwo,
      "help-circle",
      "Quiz · 0",
      "Open Pop Quiz",
      () => this.handleQuizModeClick()
    );
    this.quizModeLabelEl = this.quizModeBtn.querySelector(".mr-action-label");

    if (!Platform.isMobile) {
      this.ankiModeBtn = this.createActionButton(
        phaseTwo,
        "upload-cloud",
        "Anki",
        "Preview and sync margin notes from the active note to Anki",
        () => {
          void this.plugin.syncActiveNoteToAnki();
        }
      );
      this.ankiModeLabelEl = this.ankiModeBtn.querySelector(".mr-action-label");
    }

    const panel = container.createDiv({ cls: "mr-tab-panel" });
    panel.setAttr("role", "tabpanel");

    if (this.activeTab === "margin") {
      await this.renderMarginPad(panel, seq);
    } else {
      this.lastRenderedFilePath = null;
      const activeFile = this.plugin.getTargetMarkdownFile();
      if (activeFile) {
        const live = await this.plugin.getLiveBlocksForFile(activeFile);
        if (seq !== this.renderSeq) return;
        this.updateModeBarUI(
          computeActiveNoteQuickStats(live.blocks, this.plugin.settings.ankiSelectiveSync)
        );
      } else {
        this.updateModeBarUI(EMPTY_STATS);
      }
      await this.renderLibrary(panel, seq);
    }

    if (seq !== this.renderSeq) return;
    if (prevScrollTop > 0 || prevTimelineTop > 0) {
      window.requestAnimationFrame(() => {
        if (seq !== this.renderSeq) return;
        if (prevScrollTop > 0) container.scrollTop = prevScrollTop;
        const timelineEl = container.querySelector<HTMLElement>(".mr-timeline");
        if (timelineEl && prevTimelineTop > 0) timelineEl.scrollTop = prevTimelineTop;
      });
    }
  }

  /**
   * Diffs live parsed margins and updates mode counters + Saved Margins in place
   * without resetting composer focus or scrolling. Returns `false` if a full render is required.
   */
  async syncMarginPadInPlace(): Promise<boolean> {
    if (this.activeTab !== "margin") return false;
    const file = this.plugin.getTargetMarkdownFile();
    if (!file || file.path !== this.lastRenderedFilePath || !this.savedMarginsHostEl?.isConnected) {
      return false;
    }

    const live = await this.plugin.getLiveBlocksForFile(file);
    if (this.activeTab !== "margin" || file.path !== this.lastRenderedFilePath || !this.savedMarginsHostEl?.isConnected) {
      return false;
    }

    const stats = computeActiveNoteQuickStats(live.blocks, this.plugin.settings.ankiSelectiveSync);
    this.updateModeBarUI(stats);
    this.updateActiveNoteMeta(live.blocks);

    const nextStatuses = live.blocks.map((b) => resolveMarginAnchor(b, live.paragraphs).status);
    const statusesSame =
      nextStatuses.length === this.lastRenderedAnchorStatuses.length &&
      nextStatuses.every((st, idx) => st === this.lastRenderedAnchorStatuses[idx]);

    if (marginBlocksEqual(this.lastRenderedBlocks, live.blocks) && statusesSame) {
      return true;
    }

    const container = this.containerEl.children[1] as HTMLElement;
    const prevScrollTop = container.scrollTop;
    this.lastRenderedBlocks = live.blocks;
    this.lastRenderedParagraphs = live.paragraphs;
    this.lastRenderedAnchorStatuses = nextStatuses;
    this.renderSavedMarginsSection(this.savedMarginsHostEl, file, live.blocks, live.paragraphs);
    window.requestAnimationFrame(() => {
      if (container.isConnected) container.scrollTop = prevScrollTop;
    });
    return true;
  }

  /**
   * 2-way Note -> Margin sync: updates P{n} ONLY if composer is empty, highlights matching
   * timeline node in Clay, and scrolls it gently into view without touching note text.
   */
  syncActiveParagraph(
    filePath: string,
    activePara: NoteParagraph | null,
    paragraphs: readonly NoteParagraph[]
  ): void {
    if (this.activeTab !== "margin" || filePath !== this.lastRenderedFilePath) return;

    const nextParaIndex = activePara?.index ?? null;
    const paraChanged = nextParaIndex !== this.activeParagraphIndex;
    this.activeParagraphIndex = nextParaIndex;
    this.activeSyncedParagraph = activePara;

    // Auto-fill P{n} strictly when composer is empty and title was not manually edited
    if (
      activePara &&
      this.activeTitleInputEl?.isConnected &&
      this.isComposerEmptyFn?.() &&
      !this.userEditedTitle &&
      !this.pendingSource?.fromSelection
    ) {
      const nextLabel = `P${activePara.index}`;
      if (this.activeTitleInputEl.value !== nextLabel) {
        this.activeTitleInputEl.value = nextLabel;
      }
    }

    if (!this.savedMarginsHostEl?.isConnected) return;

    const cards = Array.from(
      this.savedMarginsHostEl.querySelectorAll<HTMLElement>(".mr-timeline-card")
    );
    let matchedCard: HTMLElement | null = null;
    for (const card of cards) {
      const pAttr = card.dataset.paraIndex;
      const isMatch = nextParaIndex !== null && pAttr === String(nextParaIndex);
      card.toggleClass("is-active-para", isMatch);
      if (isMatch && !matchedCard) matchedCard = card;
    }

    // Refresh unlinked/anchor indicators lazily only if paragraph count shifted significantly
    if (paragraphs.length !== this.lastRenderedParagraphs.length) {
      this.lastRenderedParagraphs = [...paragraphs];
    }

    if (paraChanged && matchedCard) {
      matchedCard.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }

  private updateActiveNoteMeta(blocks: readonly MarginBlock[]): void {
    if (!this.noteMetaEl) return;
    const syncedCount = blocks.filter((b) => Boolean(b.ankiId)).length;
    this.noteMetaEl.setText(
      syncedCount > 0
        ? `${blocks.length} · ${syncedCount} Anki`
        : `${blocks.length} ${blocks.length === 1 ? "note" : "notes"}`
    );
  }

  private async renderMarginPad(container: HTMLElement, seq: number): Promise<void> {
    const file = this.plugin.getTargetMarkdownFile();
    if (!file) {
      this.lastRenderedFilePath = null;
      this.updateModeBarUI(EMPTY_STATS);
      this.renderEmptyCard(
        container,
        "file-text",
        "No active note",
        "Open a Markdown note to read it and add margin notes here."
      );
      return;
    }

    if (this.pendingSource && this.pendingSource.path !== file.path) {
      this.pendingSource = null;
    }
    if (this.plugin.getActivePassagePath() && this.plugin.getActivePassagePath() !== file.path) {
      this.plugin.clearActivePassage();
    }

    const usingSelection = Boolean(
      this.pendingSource && this.pendingSource.path === file.path && this.pendingSource.text
    );
    const [ctx, live] = await Promise.all([
      this.plugin.getCaptureContextForFile(file, usingSelection ? this.pendingSource!.text : undefined),
      this.plugin.getLiveBlocksForFile(file)
    ]);
    if (seq !== this.renderSeq) return;

    const blocks = ctx.allBlocks;
    const paragraphs = live.paragraphs;
    const priorBlocks = ctx.priorBlocks;
    const nextIndex = priorBlocks.length + 1;
    const savedDraft = this.plugin.getDraft(file.path);
    const strict = this.plugin.settings.strictKaplanMode;
    const forceRollup = strict && isClusterBoundary(priorBlocks.length);
    const canOfferRollup = priorBlocks.length >= 2 && !forceRollup;
    const sourceParagraph = ctx.sourceParagraph;
    const rollupSources = getRollupSources(priorBlocks);
    const defaultTitle = defaultLocationLabel(
      nextIndex,
      sourceParagraph,
      blocks.map((b) => b.title)
    );
    const rollupTitle = formatRollupLabel(rollupSources);

    if (this.lastRenderedFilePath !== file.path) {
      this.activeSymbolFilter = "all";
      this.densityOverride = null;
      this.expandedMarginKeys.clear();
      this.activeParagraphIndex = null;
      this.activeSyncedParagraph = null;
      this.userEditedTitle = Boolean(savedDraft?.title?.trim());
    } else {
      this.userEditedTitle = Boolean(savedDraft?.title?.trim());
    }

    this.lastRenderedFilePath = file.path;
    this.lastRenderedBlocks = blocks;
    this.lastRenderedParagraphs = paragraphs;
    this.lastRenderedAnchorStatuses = blocks.map(
      (b) => resolveMarginAnchor(b, paragraphs).status
    );
    this.updateModeBarUI(
      computeActiveNoteQuickStats(blocks, this.plugin.settings.ankiSelectiveSync)
    );

    // Compact Active Note Header
    const noteCard = container.createDiv({ cls: "mr-active-note-card" });
    const noteTop = noteCard.createDiv({ cls: "mr-active-note-top" });
    const noteIcon = noteTop.createSpan({ cls: "mr-btn-icon mr-note-icon" });
    noteIcon.setAttr("aria-hidden", "true");
    setIcon(noteIcon, "file-text");
    const noteName = noteTop.createSpan({
      cls: "mr-active-note-title",
      text: normalizeNfc(file.basename)
    });
    noteName.setAttr("title", normalizeNfc(file.path));
    this.noteMetaEl = noteTop.createSpan({ cls: "mr-note-meta" });
    this.updateActiveNoteMeta(blocks);

    // Draft initialization
    const draft: MarginComposerDraft = savedDraft
      ? { ...savedDraft }
      : {
          cumulative: "",
          current: "",
          example: "",
          reflection: "",
          question: "",
          updatedAt: Date.now()
        };
    const hasDraftContent = draftHasUserContent(savedDraft);

    // Compressed Composer Card (~80-90px vertical savings)
    const composer = container.createDiv({ cls: "mr-composer-card" });

    // Single Top Toolbar Row: Clay dot · Symbols · Editable P1 · Clear · ?
    const topRow = composer.createDiv({ cls: "mr-composer-top" });
    const draftDot = topRow.createSpan({
      cls: hasDraftContent ? "mr-composer-dot is-unsaved" : "mr-composer-dot"
    });
    draftDot.setAttr("aria-hidden", "true");
    if (hasDraftContent) draftDot.setAttr("title", "Unsaved draft");

    if (strict) topRow.createSpan({ cls: "mr-badge", text: "Strict" });

    let selectedSymbol: MarginSymbol | undefined = draft.symbol;
    let symbolPickerHandle: SymbolPickerHandle | null = null;
    let saveDraft = () => {};

    symbolPickerHandle = renderSymbolPicker(
      topRow,
      draft.symbol,
      (sym) => {
        selectedSymbol = sym;
        draft.symbol = sym;
        saveDraft();
      },
      true
    );

    const titleInput = topRow.createEl("input", {
      cls: "mr-input-pill mr-loc-compact is-sidebar-loc",
      type: "text"
    });
    titleInput.id = `mr-pad-loc-${this.uid}`;
    titleInput.value = normalizeNfc(draft.title || defaultTitle);
    titleInput.setAttr("aria-label", "Location label");
    titleInput.setAttr("title", "Location label (editable)");
    this.activeTitleInputEl = titleInput;
    titleInput.addEventListener("input", () => {
      this.userEditedTitle = titleInput.value.trim().length > 0 && titleInput.value !== defaultTitle;
      draft.title = titleInput.value;
      saveDraft();
    });

    const clearComposerBtn = topRow.createEl("button", {
      cls: hasDraftContent || usingSelection
        ? "mr-draft-discard mr-clear-btn"
        : "mr-draft-discard mr-clear-btn mr-hidden",
      text: "Clear"
    });
    clearComposerBtn.setAttr("type", "button");
    clearComposerBtn.setAttr("title", "Clear current draft and pinned passage");

    const padHelpBtn = topRow.createEl("button", { cls: "mr-help-btn", text: "?" });
    padHelpBtn.setAttr("type", "button");
    padHelpBtn.setAttr("aria-expanded", "false");
    padHelpBtn.setAttr("aria-label", "Kaplan guide and keyboard shortcuts");
    padHelpBtn.setAttr("title", "Kaplan guide and keyboard shortcuts");

    const padGuideBox = renderKaplanGuideBox(composer, true);
    padHelpBtn.addEventListener("click", () => {
      const open = padGuideBox.hasClass("mr-hidden");
      padGuideBox.toggleClass("mr-hidden", !open);
      padHelpBtn.setAttr("aria-expanded", String(open));
    });

    const resetComposer = () => {
      this.plugin.clearDraft(file.path);
      this.userEditedTitle = false;
      if (this.pendingSource) {
        this.pendingSource = null;
        this.plugin.clearActivePassage();
      }
      void this.render();
    };
    clearComposerBtn.addEventListener("click", resetComposer);

    if (usingSelection) {
      const anchored =
        this.pendingSource?.anchored ?? typeof this.pendingSource?.startLine === "number";
      const passageCard = composer.createDiv({
        cls: anchored ? "mr-passage-card" : "mr-passage-card is-unanchored"
      });
      const passageHead = passageCard.createDiv({ cls: "mr-passage-head" });
      passageHead.createSpan({
        cls: "mr-kicker-text",
        text: this.pendingSource?.fromSelection ? "Selected passage" : "Focused passage"
      });
      passageHead.createSpan({ cls: "mr-note-meta", text: `${countWords(sourceParagraph)}w` });
      const quoteText = normalizeNfc(sourceParagraph);
      const quote = passageCard.createDiv({ cls: "mr-passage-quote", text: quoteText });
      quote.setAttr("title", anchored ? "Click to jump to this passage" : quoteText);
      if (anchored) {
        quote.setAttr("role", "button");
        quote.setAttr("tabindex", "0");
        const jumpPassage = () => void this.plugin.jumpToActivePassage(file);
        quote.addEventListener("click", jumpPassage);
        quote.addEventListener("keydown", (ev: KeyboardEvent) => {
          if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            jumpPassage();
          }
        });
      }
      const pActions = passageCard.createDiv({ cls: "mr-passage-actions" });
      if (anchored) {
        const jumpBtn = pActions.createEl("button", {
          cls: "mr-mini-btn mr-passage-jump",
          text: "Jump to passage"
        });
        jumpBtn.setAttr("type", "button");
        jumpBtn.addEventListener("click", () => {
          void this.plugin.jumpToActivePassage(file);
        });
      } else {
        pActions.createSpan({ cls: "mr-badge is-unanchored", text: "Passage unanchored" });
      }
      const clearPinBtn = pActions.createEl("button", { cls: "mr-source-chip-clear", text: "×" });
      clearPinBtn.setAttr("type", "button");
      clearPinBtn.setAttr("aria-label", "Unpin active passage");
      clearPinBtn.setAttr("title", "Unpin active passage");
      clearPinBtn.addEventListener("click", () => {
        this.pendingSource = null;
        this.plugin.clearActivePassage();
        void this.render();
      });
    } else if (sourceParagraph) {
      const previewEl = composer.createDiv({
        cls: "mr-source-preview",
        text: normalizeNfc(sourceParagraph)
      });
      previewEl.setAttr("title", "Source paragraph used for anti-copy check");
    }

    const hasDraftSnapshot = (): boolean => {
      const customTitle =
        draft.title?.trim() && draft.title !== defaultTitle ? draft.title : undefined;
      return Boolean(
        draft.symbol ||
          customTitle ||
          draft.cumulative.trim() ||
          draft.current.trim() ||
          draft.example.trim() ||
          draft.reflection.trim() ||
          draft.question.trim()
      );
    };

    saveDraft = () => {
      const customTitle =
        draft.title?.trim() && draft.title !== defaultTitle ? draft.title : undefined;
      const hasContent = hasDraftSnapshot();
      draftDot.toggleClass("is-unsaved", hasContent);
      if (hasContent) draftDot.setAttr("title", "Unsaved draft");
      else draftDot.removeAttribute("title");
      clearComposerBtn.toggleClass("mr-hidden", !hasContent && !usingSelection);
      if (!hasContent) {
        this.plugin.clearDraft(file.path);
        return;
      }
      this.plugin.setDraft(file.path, {
        ...draft,
        title: customTitle,
        updatedAt: Date.now()
      });
    };

    this.isComposerEmptyFn = () => !hasDraftSnapshot();

    const errorMsg = composer.createDiv({ cls: "mr-inline-error mr-hidden" });
    errorMsg.setAttr("role", "alert");

    const updateCoach = (el: HTMLElement, text: string, checkCopy: boolean) => {
      const words = countWords(text);
      const sentences = countSentences(text);
      const overlap = checkCopy && sourceParagraph ? computeCopyOverlap(text, sourceParagraph) : 0;
      const warnings: string[] = [];
      if (sentences > 1) warnings.push(`${sentences}s (aim 1)`);
      if (overlap >= COPY_THRESHOLD) warnings.push(`${Math.round(overlap * 100)}% copied`);
      if (warnings.length > 0) {
        el.setText(warnings.join(" · "));
        el.addClass("is-warn");
      } else {
        el.setText(`${words}w`);
        el.removeClass("is-warn");
      }
    };

    // Primary Summary Textarea (no label above; inline bottom-right 0w counter)
    const curId = `mr-pad-cur-${this.uid}`;
    const curGroup = composer.createDiv({ cls: "mr-field-flat is-primary-field" });
    const summaryWrap = curGroup.createDiv({ cls: "mr-summary-wrap" });
    const curInput = summaryWrap.createEl("textarea", {
      cls: "mr-editorial-textarea mr-flat-textarea is-main-input"
    });
    curInput.id = curId;
    curInput.rows = 3;
    curInput.setAttr("aria-label", "Summary (required)");
    curInput.placeholder = "Summarize the core idea in 1 sentence, in your own words...";
    curInput.value = draft.current;
    attachAutoGrow(curInput, 180);

    const curCoach = summaryWrap.createSpan({ cls: "mr-word-counter mr-summary-counter", text: "0w" });
    if (draft.current) updateCoach(curCoach, draft.current, true);

    let curComposing = false;
    const handleSummaryInput = () => {
      if (!curComposing) {
        const prefix = detectInlineSymbolPrefix(curInput.value);
        if (prefix) {
          const caret = curInput.selectionStart ?? prefix.strippedLength;
          selectedSymbol = prefix.symbol;
          draft.symbol = prefix.symbol;
          symbolPickerHandle?.setSymbol(prefix.symbol);
          curInput.value = prefix.rest;
          const nextCaret = Math.max(0, caret - prefix.strippedLength);
          curInput.setSelectionRange(nextCaret, nextCaret);
        }
      }
      draft.current = curInput.value;
      saveDraft();
      updateCoach(curCoach, curInput.value, true);
      if (countWords(curInput.value) > 0) errorMsg.addClass("mr-hidden");
    };
    curInput.addEventListener("compositionstart", () => {
      curComposing = true;
    });
    curInput.addEventListener("compositionend", () => {
      curComposing = false;
      handleSummaryInput();
    });
    curInput.addEventListener("input", handleSummaryInput);

    const renderRollupSources = (parent: HTMLElement) => {
      if (rollupSources.length === 0) return;
      const box = parent.createDiv({ cls: "mr-rollup-sources" });
      box.createDiv({
        cls: "mr-rollup-sources-head",
        text: "Original summaries (rewrite from these)"
      });
      for (const b of rollupSources) {
        const row = box.createDiv({ cls: "mr-merge-row" });
        row.createSpan({ cls: "mr-context-tag", text: normalizeNfc(b.title) });
        row.createSpan({ cls: "mr-context-text", text: normalizeNfc(b.current) });
      }
    };

    const buildRollupField = (parent: HTMLElement, isRequired: boolean): HTMLTextAreaElement => {
      const cumId = `mr-pad-cum-${this.uid}`;
      const cumHead = parent.createDiv({ cls: "mr-field-head" });
      const cumLbl = cumHead.createEl("label", {
        cls: "mr-pad-label is-secondary-label",
        text: `${rollupTitle}${isRequired ? " *" : ""}`
      });
      cumLbl.setAttr("for", cumId);
      const cumCoach = cumHead.createSpan({ cls: "mr-word-counter", text: "0w" });
      parent.createDiv({
        cls: "mr-field-hint",
        text: "Combine the original summaries above into one connecting sentence."
      });
      renderRollupSources(parent);

      const ta = parent.createEl("textarea", { cls: "mr-editorial-textarea mr-flat-textarea" });
      ta.id = cumId;
      ta.rows = 2;
      ta.placeholder = "Fuse the original summaries into 1 connecting sentence...";
      ta.value = draft.cumulative;
      attachAutoGrow(ta, 180);
      if (draft.cumulative) updateCoach(cumCoach, ta.value, false);
      ta.addEventListener("input", () => {
        draft.cumulative = ta.value;
        saveDraft();
        updateCoach(cumCoach, ta.value, false);
        errorMsg.addClass("mr-hidden");
      });
      return ta;
    };

    let cumInput: HTMLTextAreaElement | null = null;
    if (forceRollup) {
      const cumGroup = composer.createDiv({ cls: "mr-field-flat is-secondary-field" });
      cumInput = buildRollupField(cumGroup, true);
    }

    // Compact "+ Context" disclosure toggle (left-aligned, adjacent hint)
    const hasOptionalDraft = Boolean(
      (!forceRollup && draft.cumulative.trim()) ||
        draft.example.trim() ||
        draft.reflection.trim() ||
        draft.question.trim()
    );
    const contextWrap = composer.createDiv({ cls: "mr-more-context" });
    const contextToggle = contextWrap.createEl("button", { cls: "mr-more-toggle" });
    contextToggle.setAttr("type", "button");
    contextToggle.setAttr("aria-expanded", String(hasOptionalDraft));
    contextToggle.setAttr("title", "Toggle optional context fields (Alt+M)");
    const contextLabel = contextToggle.createSpan({
      text: hasOptionalDraft ? "− Context" : "+ Context"
    });
    contextToggle.createSpan({
      cls: "mr-more-hint",
      text: canOfferRollup ? "Rollup · Example · Takeaway · Q" : "Example · Takeaway · Q"
    });

    const contextPanel = contextWrap.createDiv({
      cls: hasOptionalDraft ? "mr-more-panel is-open" : "mr-more-panel mr-hidden"
    });
    const setContextOpen = (open: boolean) => {
      contextPanel.toggleClass("mr-hidden", !open);
      contextPanel.toggleClass("is-open", open);
      contextLabel.setText(open ? "− Context" : "+ Context");
      contextToggle.setAttr("aria-expanded", String(open));
    };
    contextToggle.addEventListener("click", () => {
      setContextOpen(contextPanel.hasClass("mr-hidden"));
    });

    const pillBar = contextPanel.createDiv({ cls: "mr-extra-pills" });
    const extrasGrid = contextPanel.createDiv({ cls: "mr-extras-stack" });

    if (canOfferRollup) {
      const hasCum = draft.cumulative.trim().length > 0;
      const cumPill = pillBar.createEl("button", { cls: "mr-extra-pill" });
      cumPill.setAttr("type", "button");
      const setCumPill = (active: boolean) => {
        cumPill.setText(`${active ? "−" : "+"} Rollup`);
        cumPill.setAttr("aria-pressed", String(active));
      };
      setCumPill(hasCum);

      const cumGroup = extrasGrid.createDiv({
        cls: hasCum
          ? "mr-field-flat is-secondary-field mr-reveal-anim"
          : "mr-field-flat is-secondary-field mr-hidden"
      });
      cumInput = buildRollupField(cumGroup, false);
      cumPill.addEventListener("click", () => {
        const open = cumGroup.hasClass("mr-hidden");
        cumGroup.toggleClass("mr-hidden", !open);
        cumGroup.toggleClass("mr-reveal-anim", open);
        setCumPill(open);
        if (open) cumInput?.focus();
      });
    }

    const createProgressiveField = (
      pillName: string,
      labelText: string,
      id: string,
      initialVal: string,
      hint: string,
      placeholder: string
    ): HTMLTextAreaElement => {
      const hasInitial = initialVal.trim().length > 0;
      const pill = pillBar.createEl("button", { cls: "mr-extra-pill" });
      pill.setAttr("type", "button");
      pill.setAttr("aria-label", `Show or hide ${labelText}`);
      pill.setAttr("title", hint);
      const setPill = (active: boolean) => {
        pill.setText(`${active ? "−" : "+"} ${pillName}`);
        pill.setAttr("aria-pressed", String(active));
      };
      setPill(hasInitial);

      const group = extrasGrid.createDiv({
        cls: hasInitial
          ? "mr-field-flat is-secondary-field mr-reveal-anim"
          : "mr-field-flat is-secondary-field mr-hidden"
      });
      const lbl = group.createEl("label", {
        cls: "mr-pad-label is-secondary-label",
        text: labelText
      });
      lbl.setAttr("for", id);
      const ta = group.createEl("textarea", { cls: "mr-editorial-textarea mr-flat-textarea" });
      ta.id = id;
      ta.rows = 2;
      ta.placeholder = placeholder;
      ta.value = initialVal;
      attachAutoGrow(ta, 140);

      pill.addEventListener("click", () => {
        const open = group.hasClass("mr-hidden");
        group.toggleClass("mr-hidden", !open);
        group.toggleClass("mr-reveal-anim", open);
        setPill(open);
        if (open) ta.focus();
      });

      return ta;
    };

    const exInput = createProgressiveField(
      "Example",
      "Example",
      `mr-pad-ex-${this.uid}`,
      draft.example,
      "Concrete everyday example to anchor memory.",
      "1 concrete everyday example..."
    );
    exInput.addEventListener("input", () => {
      draft.example = exInput.value;
      saveDraft();
    });

    const refInput = createProgressiveField(
      "Takeaway",
      "Takeaway",
      `mr-pad-ref-${this.uid}`,
      draft.reflection,
      "Personal connection, doubt, or lesson learned.",
      "Your connection, doubt, or lesson..."
    );
    refInput.addEventListener("input", () => {
      draft.reflection = refInput.value;
      saveDraft();
    });

    const qInput = createProgressiveField(
      "Q",
      "Recall question (Q)",
      `mr-pad-q-${this.uid}`,
      draft.question,
      "Front-of-card prompt for Pop Quiz & Anki.",
      "Self-test prompt for Pop Quiz / Anki..."
    );
    qInput.addEventListener("input", () => {
      draft.question = qInput.value;
      saveDraft();
    });

    const areContextFieldsEmpty = () =>
      (!cumInput || !cumInput.value.trim()) &&
      !exInput.value.trim() &&
      !refInput.value.trim() &&
      !qInput.value.trim();

    let saving = false;
    let saveBtn: HTMLButtonElement | null = null;
    const setSaveBusy = (busy: boolean) => {
      saving = busy;
      if (!saveBtn) return;
      saveBtn.disabled = busy;
      const labelSpan = saveBtn.querySelector(".mr-cta-label");
      if (labelSpan) labelSpan.setText(busy ? "Saving..." : "Save");
    };

    const submit = async (forceOverride = false) => {
      if (saving) return;
      const err = validateMarginDraft({
        cumulative: cumInput?.value ?? "",
        current: curInput.value,
        needsCumulative: forceRollup,
        strict,
        sourceParagraph,
        forceOverride
      });
      if (err) {
        errorMsg.empty();
        errorMsg.createSpan({ text: err.message });
        if (strict && curInput.value.trim().length > 0) {
          const overrideBtn = errorMsg.createEl("button", {
            cls: "mr-override-btn",
            text: `Save anyway (${Platform.isMacOS ? "⌘" : "Ctrl"}+Shift+↵)`
          });
          overrideBtn.setAttr("type", "button");
          overrideBtn.addEventListener("click", () => {
            void submit(true);
          });
        }
        errorMsg.removeClass("mr-hidden");
        (err.field === "cumulative" && cumInput ? cumInput : curInput).focus();
        return;
      }

      const effectiveSource = usingSelection
        ? sourceParagraph
        : this.activeSyncedParagraph?.text || sourceParagraph;
      const anchorFingerprint = effectiveSource
        ? computeAnchorFingerprint(effectiveSource)
        : undefined;
      const callout = formatMarginCallout({
        index: nextIndex,
        title: titleInput.value,
        symbol: selectedSymbol,
        cumulative: cumInput?.value ?? "",
        cumulativeRange: formatRollupRange(rollupSources),
        current: curInput.value,
        example: exInput.value,
        reflection: refInput.value,
        question: qInput.value,
        anchorFingerprint: anchorFingerprint || undefined
      });
      const snippetForAnchor = usingSelection ? sourceParagraph : undefined;
      const anchorEndLine =
        usingSelection && this.pendingSource?.anchored ? this.pendingSource.endLine : undefined;
      const savedLabel = titleInput.value.trim() || defaultTitle;
      const savedKey = `${file.path}::${nextIndex}`;

      setSaveBusy(true);
      try {
        const ok = await this.plugin.insertMarginaliaIntoFile(file, callout, {
          sourceSnippet: snippetForAnchor,
          anchorEndLine,
          label: savedLabel,
          beforeRefresh: () => {
            this.lastSavedKey = savedKey;
            if (this.lastSavedTimer !== null) window.clearTimeout(this.lastSavedTimer);
            this.lastSavedTimer = window.setTimeout(() => {
              this.lastSavedTimer = null;
              if (this.lastSavedKey === savedKey) this.lastSavedKey = null;
            }, 1200);
            this.plugin.clearDraft(file.path);
            this.userEditedTitle = false;
            this.activeSyncedParagraph = null;
            this.pendingSource = null;
            this.focusPending = !this.plugin.settings.returnFocusAfterSave;
          }
        });
        if (!ok) {
          setSaveBusy(false);
          return;
        }
      } catch {
        setSaveBusy(false);
      }
    };

    // Keyboard-first composer hotkeys (all guarded against Vietnamese IME composition)
    composer.addEventListener("keydown", (ev: KeyboardEvent) => {
      if (isImeComposing(ev)) return;

      if ((ev.ctrlKey || ev.metaKey) && ev.key === "Enter") {
        ev.preventDefault();
        void submit(ev.shiftKey);
        return;
      }

      if (ev.altKey && !ev.ctrlKey && !ev.metaKey) {
        const digitMatch = ev.code.match(/^Digit([1-5])$/);
        const idxStr = digitMatch ? digitMatch[1] : ev.key >= "1" && ev.key <= "5" ? ev.key : null;
        if (idxStr) {
          const meta = MARGIN_SYMBOLS[Number(idxStr) - 1];
          if (meta) {
            ev.preventDefault();
            selectedSymbol = selectedSymbol === meta.symbol ? undefined : meta.symbol;
            draft.symbol = selectedSymbol;
            symbolPickerHandle?.setSymbol(selectedSymbol);
            saveDraft();
          }
          return;
        }
        if (ev.code === "KeyM" || ev.key.toLowerCase() === "m") {
          ev.preventDefault();
          setContextOpen(contextPanel.hasClass("mr-hidden"));
          return;
        }
      }

      if (ev.key === "Escape") {
        ev.preventDefault();
        if (!padGuideBox.hasClass("mr-hidden")) {
          padGuideBox.addClass("mr-hidden");
          padHelpBtn.setAttr("aria-expanded", "false");
          return;
        }
        if (!contextPanel.hasClass("mr-hidden") && areContextFieldsEmpty()) {
          setContextOpen(false);
          curInput.focus();
          return;
        }
        this.plugin.focusTargetEditor(file);
      }
    });

    // Primary Carbon Ink CTA: "Save" with borderless muted Ctrl ↵
    saveBtn = composer.createEl("button", {
      cls: "mr-btn mr-btn-primary mr-full-btn"
    });
    saveBtn.createSpan({ cls: "mr-cta-label", text: "Save" });
    saveBtn.createSpan({ cls: "mr-cta-shortcut", text: `${shortcutModLabel()} ↵` });
    saveBtn.setAttr("type", "button");
    saveBtn.addEventListener("click", () => {
      void submit(false);
    });

    if (this.focusPending) {
      this.focusPending = false;
      if (this.focusTimer !== null) window.clearTimeout(this.focusTimer);
      this.focusTimer = window.setTimeout(() => {
        this.focusTimer = null;
        if (curInput.isConnected) curInput.focus();
      }, 30);
    }

    // Saved Margins Section Host (swapped in-place on diff)
    this.savedMarginsHostEl = container.createDiv({ cls: "mr-saved-margins-host" });
    this.renderSavedMarginsSection(this.savedMarginsHostEl, file, blocks, paragraphs);
  }

  private renderSavedMarginsSection(
    host: HTMLElement,
    file: TFile,
    blocks: readonly MarginBlock[],
    paragraphs: readonly NoteParagraph[]
  ): void {
    host.empty();
    if (blocks.length === 0) return;

    const savedSection = host.createDiv({ cls: "mr-saved-margins" });
    const presentSymbols = new Set<MarginSymbol>();
    for (const b of blocks) {
      if (b.symbol) presentSymbols.add(b.symbol);
    }
    if (this.activeSymbolFilter !== "all" && !presentSymbols.has(this.activeSymbolFilter)) {
      this.activeSymbolFilter = "all";
    }

    const isCompact =
      this.densityOverride !== null ? this.densityOverride === "compact" : blocks.length > 8;

    const savedHead = savedSection.createDiv({ cls: "mr-saved-head" });
    savedHead.createSpan({ cls: "mr-saved-title", text: `Saved margins (${blocks.length})` });

    const densityBtn = savedHead.createEl("button", {
      cls: "mr-density-toggle",
      text: isCompact ? "Compact" : "Expanded"
    });
    densityBtn.setAttr("type", "button");
    densityBtn.setAttr(
      "title",
      isCompact ? "Switch to expanded cards" : "Switch to compact list"
    );
    densityBtn.setAttr("aria-pressed", String(isCompact));
    densityBtn.addEventListener("click", () => {
      this.densityOverride = isCompact ? "expanded" : "compact";
      this.expandedMarginKeys.clear();
      this.renderSavedMarginsSection(host, file, blocks, paragraphs);
    });

    // Dynamic Symbol Filter: All + ONLY symbols present in current note
    if (presentSymbols.size > 0) {
      const filterRow = savedSection.createDiv({ cls: "mr-saved-filters" });
      filterRow.setAttr("role", "group");
      filterRow.setAttr("aria-label", "Filter saved margins by symbol");

      const allBtn = filterRow.createEl("button", {
        cls: "mr-filter-pill",
        text: "All"
      });
      allBtn.setAttr("type", "button");
      allBtn.setAttr("aria-pressed", String(this.activeSymbolFilter === "all"));
      allBtn.addEventListener("click", () => {
        this.activeSymbolFilter = "all";
        this.renderSavedMarginsSection(host, file, blocks, paragraphs);
      });

      for (const meta of MARGIN_SYMBOLS) {
        if (!presentSymbols.has(meta.symbol)) continue;
        const count = blocks.filter((b) => b.symbol === meta.symbol).length;
        const btn = filterRow.createEl("button", { cls: "mr-filter-pill" });
        btn.setAttr("type", "button");
        btn.setAttr("aria-pressed", String(this.activeSymbolFilter === meta.symbol));
        btn.setAttr("title", `${meta.label} (${count})`);
        btn.createSpan({ cls: "mr-sym-glyph", text: meta.symbol });
        btn.createSpan({ cls: "mr-filter-count", text: String(count) });
        btn.addEventListener("click", () => {
          this.activeSymbolFilter =
            this.activeSymbolFilter === meta.symbol ? "all" : meta.symbol;
          this.renderSavedMarginsSection(host, file, blocks, paragraphs);
        });
      }
    }

    const visibleBlocks =
      this.activeSymbolFilter === "all"
        ? blocks
        : blocks.filter((b) => b.symbol === this.activeSymbolFilter);

    const timeline = savedSection.createDiv({
      cls: isCompact ? "mr-timeline is-compact" : "mr-timeline"
    });

    for (const b of visibleBlocks) {
      const itemKey = `${file.path}::${b.index}`;
      const isJustSaved = this.lastSavedKey === itemKey;
      const isItemExpanded = !isCompact || this.expandedMarginKeys.has(itemKey);
      const resolved = resolveMarginAnchor(b, paragraphs);
      const isActivePara =
        this.activeParagraphIndex !== null &&
        resolved.paragraph?.index === this.activeParagraphIndex;

      const cardClasses = ["mr-timeline-card"];
      if (isJustSaved) cardClasses.push("is-just-saved");
      if (isActivePara) cardClasses.push("is-active-para");
      if (!isItemExpanded) cardClasses.push("is-collapsed");

      const item = timeline.createDiv({ cls: cardClasses.join(" ") });
      if (resolved.paragraph) {
        item.dataset.paraIndex = String(resolved.paragraph.index);
      }

      const head = item.createDiv({ cls: "mr-timeline-head" });
      const tagBtn = head.createEl("button", { cls: "mr-timeline-tag-btn" });
      tagBtn.setAttr("type", "button");
      tagBtn.setAttr(
        "aria-label",
        `Jump to paragraph for ${normalizeNfc(b.title)}`
      );
      tagBtn.setAttr(
        "title",
        resolved.status === "unlinked"
          ? "Original paragraph was removed or rewritten"
          : "Jump to linked paragraph in note"
      );
      if (b.symbol) {
        tagBtn.createSpan({ cls: "mr-timeline-sym", text: b.symbol });
      }
      tagBtn.createSpan({ cls: "mr-timeline-tag", text: normalizeNfc(b.title) });
      tagBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        void this.plugin.jumpToMarginAnchor(file, b);
      });

      if (resolved.status === "unlinked") {
        head.createSpan({ cls: "mr-unlinked-badge", text: "Unlinked" });
      }

      const rightMeta = head.createDiv({ cls: "mr-item-actions" });
      if (b.ankiId) {
        const syncBadge = rightMeta.createSpan({ cls: "mr-anki-chip" });
        syncBadge.setAttr("title", "Synced to Anki");
        syncBadge.setAttr("aria-label", "Synced to Anki");
        const checkIcon = syncBadge.createSpan({ cls: "mr-btn-icon" });
        checkIcon.setAttr("aria-hidden", "true");
        setIcon(checkIcon, "check");
      }

      const hoverActions = rightMeta.createDiv({ cls: "mr-timeline-hover-actions" });
      const editBtn = hoverActions.createEl("button", {
        cls: "mr-mini-btn mr-icon-mini-btn"
      });
      editBtn.setAttr("type", "button");
      editBtn.setAttr("aria-label", "Edit margin note");
      editBtn.setAttr("title", "Edit margin note");
      setIcon(editBtn, "pencil");
      editBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        void this.plugin.openEditMarginaliaModal(file, b);
      });

      const copyAnkiBtn = hoverActions.createEl("button", {
        cls: "mr-mini-btn mr-icon-mini-btn"
      });
      copyAnkiBtn.setAttr("type", "button");
      copyAnkiBtn.setAttr("aria-label", "Copy for Anki");
      copyAnkiBtn.setAttr("title", "Copy Q/A for Anki");
      setIcon(copyAnkiBtn, "copy");
      copyAnkiBtn.addEventListener("click", async (ev) => {
        ev.stopPropagation();
        try {
          await navigator.clipboard.writeText(formatMarginAnkiClipboard(b));
          new Notice("Copied margin note for Anki.");
        } catch {
          new Notice("Could not access clipboard.");
        }
      });

      const delBtn = hoverActions.createEl("button", {
        cls: "mr-mini-btn mr-icon-mini-btn is-danger"
      });
      delBtn.setAttr("type", "button");
      delBtn.setAttr("aria-label", "Delete margin note");
      delBtn.setAttr("title", "Delete margin note");
      setIcon(delBtn, "trash-2");
      delBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        new ConfirmModal(this.app, {
          kicker: "Delete margin",
          title: `Delete ${normalizeNfc(b.title)}?`,
          message: "This removes the [!margin] callout from your note. You can restore it with Undo (Ctrl/Cmd+Z).",
          confirmLabel: "Delete",
          cancelLabel: "Cancel",
          iconName: "trash-2",
          danger: true,
          onConfirm: async () => {
            await this.plugin.deleteMarginBlock(file, b);
          }
        }).open();
      });

      // Summary (always visible)
      item.createDiv({ cls: "mr-timeline-cur", text: normalizeNfc(b.current) });

      if (!isItemExpanded) {
        // Compact micro-indicators row
        const indicators: Array<{ label: string; isClay?: boolean }> = [];
        if (b.cumulative) indicators.push({ label: "Rollup" });
        if (b.example) indicators.push({ label: "Ex" });
        if (b.reflection) indicators.push({ label: "Tk" });
        if (b.question) indicators.push({ label: "Q", isClay: true });
        if (indicators.length > 0) {
          const metaRow = item.createDiv({ cls: "mr-compact-meta" });
          indicators.forEach((ind, idx) => {
            if (idx > 0) metaRow.createSpan({ cls: "mr-compact-sep", text: "·" });
            metaRow.createSpan({
              cls: ind.isClay ? "mr-compact-tag is-clay" : "mr-compact-tag",
              text: ind.label
            });
          });
        }
      } else {
        // Expanded details: Rollup Soft Stone banner + indented secondary fields
        if (b.cumulative) {
          const cumEl = item.createDiv({ cls: "mr-timeline-cum" });
          cumEl.createSpan({ cls: "mr-rollup-label", text: "Cluster rollup" });
          cumEl.createSpan({ text: normalizeNfc(b.cumulative) });
        }
        if (b.example || b.reflection || b.question) {
          const fields = item.createDiv({ cls: "mr-timeline-fields" });
          if (b.example) {
            const row = fields.createDiv({ cls: "mr-timeline-field" });
            row.createSpan({ cls: "mr-field-k", text: "Example" });
            row.createSpan({ cls: "mr-field-v", text: normalizeNfc(b.example) });
          }
          if (b.reflection) {
            const row = fields.createDiv({ cls: "mr-timeline-field is-takeaway" });
            row.createSpan({ cls: "mr-field-k", text: "Takeaway" });
            row.createSpan({ cls: "mr-field-v", text: normalizeNfc(b.reflection) });
          }
          if (b.question) {
            const row = fields.createDiv({ cls: "mr-timeline-field is-question" });
            row.createSpan({ cls: "mr-field-k is-clay", text: "Q" });
            row.createSpan({ cls: "mr-field-v", text: normalizeNfc(b.question) });
          }
        }
      }

      if (isCompact) {
        item.setAttr("role", "button");
        item.setAttr("tabindex", "0");
        item.setAttr("aria-expanded", String(isItemExpanded));
        const toggleExpand = () => {
          if (this.expandedMarginKeys.has(itemKey)) this.expandedMarginKeys.delete(itemKey);
          else this.expandedMarginKeys.add(itemKey);
          this.renderSavedMarginsSection(host, file, blocks, paragraphs);
        };
        item.addEventListener("click", toggleExpand);
        item.addEventListener("keydown", (ev: KeyboardEvent) => {
          if (ev.target !== item) return;
          if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            toggleExpand();
          }
        });
      }
    }
  }

  hasFocusedComposerInput(): boolean {
    const active = document.activeElement;
    return Boolean(
      active &&
        this.containerEl.contains(active) &&
        (active.tagName === "TEXTAREA" || active.tagName === "INPUT")
    );
  }

  private async renderLibrary(container: HTMLElement, seq: number): Promise<void> {
    const fullLibrary = await this.plugin.scanLibrary();
    if (seq !== this.renderSeq) return;

    if (fullLibrary.books.length === 0 && fullLibrary.standalone.length === 0) {
      this.renderEmptyCard(
        container,
        "book-open",
        "No notes yet",
        'Add book: "[[Book Title]]" and chapter: 1 to any note\'s frontmatter, or save your first margin note.'
      );
      return;
    }

    // Live Search Bar
    const searchWrap = container.createDiv({ cls: "mr-search-wrap" });
    const searchIcon = searchWrap.createSpan({ cls: "mr-search-icon" });
    searchIcon.setAttr("aria-hidden", "true");
    setIcon(searchIcon, "search");
    const searchInput = searchWrap.createEl("input", {
      cls: "mr-search-input",
      type: "search"
    });
    searchInput.placeholder = "Search notes and books...";
    searchInput.setAttr("aria-label", "Filter library");
    searchInput.value = this.searchQuery;

    const resultsContainer = container.createDiv({ cls: "mr-library-results" });
    const PAGE_SIZE = 50;
    let bookLimit = PAGE_SIZE;
    let standaloneLimit = PAGE_SIZE;

    const renderFiltered = () => {
      resultsContainer.empty();
      const filtered = filterLibraryIndex(fullLibrary, this.searchQuery);

      if (filtered.books.length === 0 && filtered.standalone.length === 0) {
        resultsContainer.createDiv({
          cls: "mr-editorial-sub",
          text: `No notes matching "${normalizeNfc(this.searchQuery)}".`
        });
        return;
      }

      if (filtered.books.length > 0) {
        resultsContainer.createEl("h4", {
          cls: "mr-section-title",
          text: `Bookshelf (${filtered.books.length})`
        });
        for (const book of filtered.books.slice(0, bookLimit)) {
          this.renderBookCard(resultsContainer, book);
        }
        if (filtered.books.length > bookLimit) {
          const moreBooks = resultsContainer.createEl("button", {
            cls: "mr-btn mr-btn-ghost mr-full-btn",
            text: `Show more books (${filtered.books.length - bookLimit} remaining)`
          });
          moreBooks.setAttr("type", "button");
          moreBooks.addEventListener("click", () => {
            bookLimit += PAGE_SIZE;
            renderFiltered();
          });
        }
      }

      if (filtered.standalone.length > 0) {
        resultsContainer.createEl("h4", {
          cls: "mr-section-title",
          text: `Standalone / web / video (${filtered.standalone.length})`
        });
        for (const note of filtered.standalone.slice(0, standaloneLimit)) {
          this.renderNoteRow(resultsContainer, note);
        }
        if (filtered.standalone.length > standaloneLimit) {
          const moreNotes = resultsContainer.createEl("button", {
            cls: "mr-btn mr-btn-ghost mr-full-btn",
            text: `Show more notes (${filtered.standalone.length - standaloneLimit} remaining)`
          });
          moreNotes.setAttr("type", "button");
          moreNotes.addEventListener("click", () => {
            standaloneLimit += PAGE_SIZE;
            renderFiltered();
          });
        }
      }
    };

    this.cancelSearchDebounce?.();
    const debouncedFilter = debounce(() => {
      bookLimit = PAGE_SIZE;
      standaloneLimit = PAGE_SIZE;
      renderFiltered();
    }, 180, true);
    this.cancelSearchDebounce = () => debouncedFilter.cancel();

    let searchComposing = false;
    searchInput.addEventListener("compositionstart", () => {
      searchComposing = true;
    });
    searchInput.addEventListener("compositionend", () => {
      searchComposing = false;
      this.searchQuery = searchInput.value;
      debouncedFilter();
    });
    searchInput.addEventListener("input", () => {
      if (searchComposing) return;
      this.searchQuery = searchInput.value;
      debouncedFilter();
    });

    renderFiltered();
  }

  private renderEmptyCard(
    parent: HTMLElement,
    iconName: string,
    title: string,
    body: string
  ): void {
    const empty = parent.createDiv({ cls: "mr-empty-card" });
    const iconBox = empty.createDiv({ cls: "mr-empty-icon" });
    iconBox.setAttr("aria-hidden", "true");
    setIcon(iconBox, iconName);
    empty.createEl("strong", { text: title });
    empty.createEl("p", { cls: "mr-editorial-sub", text: body });
  }

  private createActionButton(
    parent: HTMLElement,
    iconName: string,
    label: string,
    ariaLabel: string,
    onClick: () => void
  ): HTMLButtonElement {
    const btn = parent.createEl("button", { cls: "mr-action-btn" });
    btn.setAttr("type", "button");
    btn.setAttr("aria-label", ariaLabel);
    btn.setAttr("title", ariaLabel);
    const iconSpan = btn.createSpan({ cls: "mr-btn-icon" });
    iconSpan.setAttr("aria-hidden", "true");
    setIcon(iconSpan, iconName);
    btn.createSpan({ cls: "mr-action-label", text: label });
    btn.addEventListener("click", onClick);
    return btn;
  }

  private renderBookCard(parent: HTMLElement, book: BookTree): void {
    const progress = computeBookProgress(book);
    const bookTitle = normalizeNfc(book.bookTitle);
    const card = parent.createDiv({ cls: "mr-book-card" });

    const titleRow = card.createDiv({ cls: "mr-book-title-row" });
    const titleBtn = titleRow.createEl("button", { cls: "mr-book-title-btn" });
    titleBtn.setAttr("type", "button");
    const bookIcon = titleBtn.createSpan({ cls: "mr-btn-icon" });
    bookIcon.setAttr("aria-hidden", "true");
    setIcon(bookIcon, "book-marked");
    titleBtn.createSpan({ text: bookTitle });
    titleBtn.addEventListener("click", () => {
      if (book.rootNotePath) {
        void this.plugin.openNoteByPath(book.rootNotePath);
      } else {
        this.plugin.condenseBookModal(book);
      }
    });

    const bookActions = titleRow.createDiv({ cls: "mr-book-card-actions" });
    const digestBookBtn = bookActions.createEl("button", {
      cls: "mr-mini-btn",
      text: "Digest"
    });
    digestBookBtn.setAttr("type", "button");
    digestBookBtn.setAttr("aria-label", `Open Margin Digest for ${bookTitle}`);
    digestBookBtn.addEventListener("click", () => {
      void this.plugin.openReviewDigestModal("digest", book);
    });

    const condenseBookBtn = bookActions.createEl("button", {
      cls: "mr-mini-btn",
      text: "Synthesize"
    });
    condenseBookBtn.setAttr("type", "button");
    condenseBookBtn.setAttr("aria-label", `Synthesize book summary for ${bookTitle}`);
    condenseBookBtn.addEventListener("click", () => this.plugin.condenseBookModal(book));

    // Reading & Anki Progress Meter
    const statsRow = card.createDiv({ cls: "mr-book-stats" });
    statsRow.createSpan({
      text: `${progress.summarizedChapters}/${progress.totalChapters} ch condensed · ${progress.totalNotes} notes`
    });
    if (progress.syncedNotes > 0) {
      statsRow.createSpan({ cls: "mr-anki-stat", text: `${progress.syncedNotes} in Anki` });
    }

    const barTrack = card.createDiv({ cls: "mr-progress-track" });
    const barFill = barTrack.createDiv({ cls: "mr-progress-fill" });
    barFill.style.width = `${progress.percent}%`;

    if (book.summary) {
      card.createEl("blockquote", { cls: "mr-book-thesis", text: normalizeNfc(book.summary) });
    }

    const unlockedUpTo = this.plugin.getUnlockedChapter(book.bookKey);

    // Chapter Accordion List (plus Intro / Unassigned notes)
    const chList = card.createDiv({ cls: "mr-chapter-accordion" });
    const unassigned = book.unassigned ?? [];
    if (unassigned.length > 0) {
      const unId = `${book.bookKey}::unassigned`;
      const isUnExpanded = this.expandedChapters.has(unId) || Boolean(this.searchQuery.trim());
      const unItem = chList.createDiv({
        cls: `mr-chapter-item${isUnExpanded ? " is-open" : ""}`
      });

      const unHeader = unItem.createDiv({ cls: "mr-chapter-header" });
      const unToggle = unHeader.createEl("button", { cls: "mr-chapter-toggle" });
      unToggle.setAttr("type", "button");
      unToggle.setAttr("aria-expanded", String(isUnExpanded));

      const uIcon = unToggle.createSpan({ cls: "mr-btn-icon" });
      uIcon.setAttr("aria-hidden", "true");
      setIcon(uIcon, isUnExpanded ? "chevron-down" : "chevron-right");

      unToggle.createSpan({ cls: "mr-chapter-label", text: "Intro / Unassigned" });
      unToggle.createSpan({ cls: "mr-chapter-count", text: `${unassigned.length}n` });

      const unBody = unItem.createDiv({ cls: `mr-chapter-body${isUnExpanded ? "" : " mr-hidden"}` });
      for (const note of unassigned) {
        const noteBtn = unBody.createEl("button", { cls: "mr-part-btn" });
        noteBtn.setAttr("type", "button");
        const pIcon = noteBtn.createSpan({ cls: "mr-btn-icon" });
        pIcon.setAttr("aria-hidden", "true");
        setIcon(pIcon, note.isPaperBook ? "book" : "file-text");
        noteBtn.createSpan({ cls: "mr-part-name", text: normalizeNfc(note.basename) });
        noteBtn.createSpan({ cls: "mr-part-meta", text: `${note.margins.length}` });
        noteBtn.addEventListener("click", () => {
          void this.plugin.openNoteByPath(note.path);
        });
      }

      unToggle.addEventListener("click", () => {
        if (this.expandedChapters.has(unId)) this.expandedChapters.delete(unId);
        else this.expandedChapters.add(unId);
        const nowOpen = this.expandedChapters.has(unId);
        unToggle.setAttr("aria-expanded", String(nowOpen));
        unItem.toggleClass("is-open", nowOpen);
        unBody.toggleClass("mr-hidden", !nowOpen);
        uIcon.empty();
        setIcon(uIcon, nowOpen ? "chevron-down" : "chevron-right");
      });
    }

    for (const ch of book.chapters) {
      const lockedPriors = this.plugin.settings.enforceChapterGate
        ? getLockedPriorChapters(book, ch.chapter, unlockedUpTo)
        : [];
      const isLocked = lockedPriors.length > 0;
      const chId = `${book.bookKey}::${ch.chapter}`;
      const isExpanded = this.expandedChapters.has(chId) || Boolean(this.searchQuery.trim());

      const chItem = chList.createDiv({
        cls: `mr-chapter-item${isLocked ? " is-locked" : ""}${isExpanded ? " is-open" : ""}`
      });

      const chHeader = chItem.createDiv({ cls: "mr-chapter-header" });
      const toggleBtn = chHeader.createEl("button", { cls: "mr-chapter-toggle" });
      toggleBtn.setAttr("type", "button");
      toggleBtn.setAttr("aria-expanded", String(isExpanded));

      const stateIcon = toggleBtn.createSpan({ cls: "mr-btn-icon" });
      stateIcon.setAttr("aria-hidden", "true");
      setIcon(stateIcon, isLocked ? "lock" : isExpanded ? "chevron-down" : "chevron-right");

      toggleBtn.createSpan({
        cls: "mr-chapter-label",
        text: `Chapter ${ch.chapter}`
      });
      toggleBtn.createSpan({
        cls: "mr-chapter-count",
        text: `${ch.parts.length}p`
      });

      if (ch.parts.some((p) => p.isPaperBook)) {
        toggleBtn.createSpan({ cls: "mr-badge", text: "Paper" });
      }
      if (ch.summary && !ch.hasChapterSummary) {
        toggleBtn.createSpan({
          cls: "mr-badge is-temporary",
          text: "Preview",
          title: "Showing preview summary — click Rollup to save a chapter summary"
        });
      }

      const condenseChBtn = chHeader.createEl("button", {
        cls: "mr-mini-btn",
        text: "Rollup"
      });
      condenseChBtn.setAttr("type", "button");
      condenseChBtn.setAttr("aria-label", `Condense Chapter ${ch.chapter}`);
      condenseChBtn.addEventListener("click", () => this.plugin.condenseChapterModal(book, ch));

      const body = chItem.createDiv({ cls: `mr-chapter-body${isExpanded ? "" : " mr-hidden"}` });
      if (ch.summary) {
        if (!ch.hasChapterSummary) {
          const sourceLabel = ch.summarySource === "part" ? "note/part summary" : "margin summary";
          body.createEl("p", {
            cls: "mr-temp-summary-note",
            text: `Preview only (from ${sourceLabel}) — click Rollup to save a chapter summary.`
          });
        }
        body.createEl("p", { cls: "mr-chapter-summary", text: normalizeNfc(ch.summary) });
      }

      for (const part of ch.parts) {
        const partBtn = body.createEl("button", { cls: "mr-part-btn" });
        partBtn.setAttr("type", "button");
        const pIcon = partBtn.createSpan({ cls: "mr-btn-icon" });
        pIcon.setAttr("aria-hidden", "true");
        setIcon(pIcon, part.isPaperBook ? "book" : "file-text");
        partBtn.createSpan({
          cls: "mr-part-name",
          text: normalizeNfc(`${part.part ? `Part ${part.part}: ` : ""}${part.basename}`)
        });
        partBtn.createSpan({ cls: "mr-part-meta", text: `${part.margins.length}` });
        partBtn.addEventListener("click", () => {
          this.plugin.openChapterPartWithGate(book, ch.chapter, part.path);
        });
      }

      toggleBtn.addEventListener("click", () => {
        if (this.expandedChapters.has(chId)) this.expandedChapters.delete(chId);
        else this.expandedChapters.add(chId);
        const nowOpen = this.expandedChapters.has(chId);
        toggleBtn.setAttr("aria-expanded", String(nowOpen));
        chItem.toggleClass("is-open", nowOpen);
        body.toggleClass("mr-hidden", !nowOpen);
        stateIcon.empty();
        setIcon(stateIcon, isLocked ? "lock" : nowOpen ? "chevron-down" : "chevron-right");
      });
    }
  }

  private renderNoteRow(parent: HTMLElement, note: NoteDescriptor): void {
    const row = parent.createDiv({ cls: "mr-standalone-card" });
    const btn = row.createEl("button", { cls: "mr-standalone-btn" });
    btn.setAttr("type", "button");
    const icon = btn.createSpan({ cls: "mr-btn-icon" });
    icon.setAttr("aria-hidden", "true");
    setIcon(icon, "file-text");
    btn.createSpan({ cls: "mr-standalone-title", text: normalizeNfc(note.basename) });
    btn.createSpan({ cls: "mr-badge", text: `${note.margins.length}` });
    btn.addEventListener("click", () => {
      void this.plugin.openNoteByPath(note.path);
    });
    if (note.summary) {
      row.createEl("p", { cls: "mr-chapter-summary", text: normalizeNfc(note.summary) });
    }
  }
}
