import { ItemView, setIcon, WorkspaceLeaf } from "obsidian";
import type MarginaliaRecallPlugin from "./main";
import {
  computeBookProgress,
  computeCopyOverlap,
  COPY_THRESHOLD,
  countSentences,
  countWords,
  defaultLocationLabel,
  filterLibraryIndex,
  formatMarginCallout,
  getLockedPriorChapters,
  getMergePair,
  validateMarginDraft,
  type BookTree,
  type MarginComposerDraft,
  type MarginSymbol,
  type NoteDescriptor
} from "./core";
import {
  attachAutoGrow,
  createKbd,
  renderKaplanGuideBox,
  renderSymbolPicker,
  shortcutModLabel
} from "./modals";

export const BOOK_VIEW_TYPE = "marginalia-recall-book-view";
export type SidebarTab = "margin" | "library";

export interface PendingMarginSource {
  path: string;
  text: string;
}

export class BookLibraryView extends ItemView {
  private plugin: MarginaliaRecallPlugin;
  private activeTab: SidebarTab = "library";
  private lastRenderedTab: SidebarTab | null = null;
  private focusPending = false;
  private searchQuery = "";
  private expandedChapters = new Set<string>();
  private pendingSource: PendingMarginSource | null = null;
  private renderSeq = 0;
  private readonly uid = Math.random().toString(36).slice(2, 7);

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

  async render(): Promise<void> {
    const seq = ++this.renderSeq;
    const container = this.containerEl.children[1] as HTMLElement;
    const preserveScroll = this.lastRenderedTab === this.activeTab;
    const prevScrollTop = preserveScroll ? container.scrollTop : 0;
    const prevTimelineTop = preserveScroll
      ? (container.querySelector<HTMLElement>(".mr-timeline")?.scrollTop ?? 0)
      : 0;
    this.lastRenderedTab = this.activeTab;

    container.empty();
    container.addClass("mr-sidebar");

    // Accessible Segmented Tab Switcher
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

    // Unified 4-Column Quick Action Dock
    const quickBar = container.createDiv({ cls: "mr-quick-bar" });
    this.createActionButton(
      quickBar,
      "eye",
      "Focus",
      "Start Focus Session (60s gaze + physiological sigh)",
      () => this.plugin.openFocusSession()
    );

    const fogBtn = this.createActionButton(
      quickBar,
      "cloud-fog",
      this.plugin.isFogActive() ? "Fog On" : "Fog",
      "Toggle Fog of War active recall mode",
      () => {
        this.plugin.toggleFogOfWar();
      }
    );
    fogBtn.setAttr("aria-pressed", String(this.plugin.isFogActive()));

    this.createActionButton(
      quickBar,
      "help-circle",
      "Quiz",
      "Open Margin Digest & Surprise Pop Quiz",
      () => {
        void this.plugin.openReviewDigestModal("quiz");
      }
    );

    this.createActionButton(
      quickBar,
      "upload-cloud",
      "Anki",
      "Sync [!margin] notes from the active note to Anki",
      () => {
        void this.plugin.syncActiveNoteToAnki();
      }
    );

    const panel = container.createDiv({ cls: "mr-tab-panel" });
    panel.setAttr("role", "tabpanel");

    if (this.activeTab === "margin") {
      await this.renderMarginPad(panel, seq);
    } else {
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

  private async renderMarginPad(container: HTMLElement, seq: number): Promise<void> {
    const file = this.plugin.getTargetMarkdownFile();
    if (!file) {
      this.renderEmptyCard(
        container,
        "file-text",
        "No Active Note",
        "Open any Markdown note on the left to read and capture progressive margin notes."
      );
      return;
    }

    if (this.pendingSource && this.pendingSource.path !== file.path) {
      this.pendingSource = null;
    }
    const usingSelection = Boolean(
      this.pendingSource && this.pendingSource.path === file.path && this.pendingSource.text
    );
    const ctx = await this.plugin.getCaptureContextForFile(
      file,
      usingSelection ? this.pendingSource!.text : undefined
    );
    if (seq !== this.renderSeq) return;

    const blocks = ctx.allBlocks;
    const priorBlocks = ctx.priorBlocks;
    const nextIndex = priorBlocks.length + 1;
    const savedDraft = this.plugin.getDraft(file.path);
    const needsCumulative = priorBlocks.length >= 2 || Boolean(savedDraft?.cumulative.trim());
    const strict = this.plugin.settings.strictKaplanMode;
    const sourceParagraph = ctx.sourceParagraph;
    const mergePair = getMergePair(priorBlocks);
    const syncedCount = blocks.filter((b) => Boolean(b.ankiId)).length;
    const defaultTitle = defaultLocationLabel(nextIndex, sourceParagraph);

    // Active Note Banner
    const noteCard = container.createDiv({ cls: "mr-active-note-card" });
    const noteTop = noteCard.createDiv({ cls: "mr-active-note-top" });
    const noteIcon = noteTop.createSpan({ cls: "mr-btn-icon mr-note-icon" });
    noteIcon.setAttr("aria-hidden", "true");
    setIcon(noteIcon, "file-text");
    const noteName = noteTop.createSpan({ cls: "mr-active-note-title", text: file.basename });
    noteName.setAttr("title", file.path);
    noteTop.createSpan({
      cls: "mr-note-meta",
      text:
        syncedCount > 0
          ? `${blocks.length} · ${syncedCount} Anki`
          : `${blocks.length} ${blocks.length === 1 ? "note" : "notes"}`
    });

    if (blocks.length > 0) {
      const timeline = container.createDiv({ cls: "mr-timeline" });
      for (const b of blocks) {
        const item = timeline.createDiv({ cls: "mr-timeline-card" });
        item.setAttr("role", "button");
        item.setAttr("tabindex", "0");
        item.setAttr("aria-label", `Jump to ${b.title}`);

        const head = item.createDiv({ cls: "mr-timeline-head" });
        const titleWrap = head.createDiv({ cls: "mr-title-with-sym" });
        if (b.symbol) {
          titleWrap.createSpan({ cls: "mr-sym-badge", text: b.symbol });
        }
        titleWrap.createSpan({ cls: "mr-timeline-tag", text: b.title });

        const rightMeta = head.createDiv({ cls: "mr-item-actions" });
        if (b.ankiId) {
          const syncBadge = rightMeta.createSpan({ cls: "mr-anki-chip" });
          syncBadge.setAttr("title", "Synced to Anki");
          syncBadge.setAttr("aria-label", "Synced to Anki");
          const checkIcon = syncBadge.createSpan({ cls: "mr-btn-icon" });
          checkIcon.setAttr("aria-hidden", "true");
          setIcon(checkIcon, "check");
        }
        const editBtn = rightMeta.createEl("button", {
          cls: "mr-mini-btn mr-icon-mini-btn mr-timeline-edit-btn"
        });
        editBtn.setAttr("type", "button");
        editBtn.setAttr("aria-label", "Edit margin note");
        editBtn.setAttr("title", "Edit margin note");
        setIcon(editBtn, "pencil");
        editBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          void this.plugin.openEditMarginaliaModal(file, b);
        });

        if (b.cumulative) {
          item.createDiv({ cls: "mr-timeline-cum", text: `Rollup: ${b.cumulative}` });
        }
        item.createDiv({ cls: "mr-timeline-cur", text: b.current });
        if (b.example) {
          item.createDiv({ cls: "mr-digest-example", text: `Example: ${b.example}` });
        }
        if (b.reflection) {
          item.createDiv({ cls: "mr-timeline-ref", text: b.reflection });
        }

        const jump = () => {
          void this.plugin.jumpToLineInFile(file, b.startLine);
        };
        item.addEventListener("click", jump);
        item.addEventListener("keydown", (ev: KeyboardEvent) => {
          if (ev.target !== item) return;
          if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            jump();
          }
        });
      }
    }

    // Clean Capture Composer (v3.4.1 — synced with Popup Modal & persistent drafts)
    const composer = container.createDiv({ cls: "mr-composer-card" });
    const compHead = composer.createDiv({ cls: "mr-composer-head" });
    compHead.createSpan({
      cls: "mr-kicker-text",
      text: strict ? "New Margin (Strict)" : "New Margin"
    });
    const padHelpBtn = compHead.createEl("button", { cls: "mr-help-btn", text: "?" });
    padHelpBtn.setAttr("type", "button");
    padHelpBtn.setAttr("aria-expanded", "false");
    padHelpBtn.setAttr("aria-label", "Kaplan method quick guide");
    padHelpBtn.setAttr("title", "Kaplan method quick guide");

    const padGuideBox = renderKaplanGuideBox(composer, true);
    padHelpBtn.addEventListener("click", () => {
      const open = padGuideBox.hasClass("mr-hidden");
      padGuideBox.toggleClass("mr-hidden", !open);
      padHelpBtn.setAttr("aria-expanded", String(open));
    });

    const hasDraftContent = Boolean(
      savedDraft &&
        (savedDraft.symbol ||
          savedDraft.title ||
          savedDraft.cumulative.trim() ||
          savedDraft.current.trim() ||
          savedDraft.example.trim() ||
          savedDraft.reflection.trim() ||
          savedDraft.question.trim())
    );
    if (hasDraftContent) {
      const draftBar = composer.createDiv({ cls: "mr-draft-bar" });
      draftBar.createSpan({ text: "Draft restored" });
      const discardBtn = draftBar.createEl("button", { cls: "mr-draft-discard", text: "Discard" });
      discardBtn.setAttr("type", "button");
      discardBtn.addEventListener("click", () => {
        this.plugin.clearDraft(file.path);
        void this.render();
      });
    }

    if (usingSelection) {
      const srcChip = composer.createDiv({ cls: "mr-source-chip" });
      srcChip.createSpan({
        text: `Selection · ${countWords(sourceParagraph)}w`
      });
      const clearBtn = srcChip.createEl("button", {
        cls: "mr-source-chip-clear",
        text: "×"
      });
      clearBtn.setAttr("type", "button");
      clearBtn.setAttr("aria-label", "Clear selection source");
      clearBtn.addEventListener("click", () => {
        this.pendingSource = null;
        void this.render();
      });
    } else if (sourceParagraph) {
      const previewEl = composer.createDiv({
        cls: "mr-source-preview",
        text: sourceParagraph
      });
      previewEl.setAttr("title", "Source paragraph used for anti-copy check");
    }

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
    const saveDraft = () => {
      const customTitle =
        draft.title?.trim() && draft.title !== defaultTitle ? draft.title : undefined;
      const hasContent = Boolean(
        draft.symbol ||
          customTitle ||
          draft.cumulative.trim() ||
          draft.current.trim() ||
          draft.example.trim() ||
          draft.reflection.trim() ||
          draft.question.trim()
      );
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

    // Compact 1-row Symbol Picker + Location Input
    let selectedSymbol: MarginSymbol | undefined = draft.symbol;
    const metaRow = composer.createDiv({ cls: "mr-meta-row is-sidebar-meta" });
    renderSymbolPicker(
      metaRow,
      draft.symbol,
      (sym) => {
        selectedSymbol = sym;
        draft.symbol = sym;
        saveDraft();
      },
      true
    );

    const titleInput = metaRow.createEl("input", {
      cls: "mr-input-pill mr-loc-compact is-sidebar-loc",
      type: "text"
    });
    titleInput.id = `mr-pad-loc-${this.uid}`;
    titleInput.value = draft.title || defaultTitle;
    titleInput.setAttr("aria-label", "Location label");
    titleInput.addEventListener("input", () => {
      draft.title = titleInput.value;
      saveDraft();
    });

    if (mergePair) {
      const mergeBox = composer.createDiv({ cls: "mr-merge-box" });
      const r1 = mergeBox.createDiv({ cls: "mr-merge-row" });
      r1.createSpan({ cls: "mr-context-tag", text: mergePair.priorLabel });
      r1.createSpan({ cls: "mr-context-text", text: mergePair.priorText });
      const r2 = mergeBox.createDiv({ cls: "mr-merge-row" });
      r2.createSpan({ cls: "mr-context-tag", text: mergePair.lastLabel });
      r2.createSpan({ cls: "mr-context-text", text: mergePair.lastText });
    }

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
        el.setText(warnings.join(" • "));
        el.addClass("is-warn");
      } else {
        el.setText(`${words}w`);
        el.removeClass("is-warn");
      }
    };

    let cumInput: HTMLTextAreaElement | null = null;
    if (needsCumulative) {
      const cumId = `mr-pad-cum-${this.uid}`;
      const cumRow = composer.createDiv({ cls: "mr-field-head" });
      const cumLbl = cumRow.createEl("label", {
        cls: "mr-pad-label",
        text: `Rollup 1–${Math.max(1, nextIndex - 1)}${strict ? " *" : ""}`
      });
      cumLbl.setAttr("for", cumId);
      const cumCoach = cumRow.createSpan({ cls: "mr-word-counter", text: "0w" });

      cumInput = composer.createEl("textarea", { cls: "mr-editorial-textarea mr-flat-textarea" });
      cumInput.id = cumId;
      cumInput.rows = 2;
      cumInput.placeholder = "Fuse the prior ideas above into 1 connecting sentence...";
      cumInput.value = draft.cumulative;
      attachAutoGrow(cumInput, 180);
      if (draft.cumulative) updateCoach(cumCoach, draft.cumulative, false);
      cumInput.addEventListener("input", () => {
        draft.cumulative = cumInput!.value;
        saveDraft();
        updateCoach(cumCoach, cumInput!.value, false);
        errorMsg.addClass("mr-hidden");
      });
    }

    const curId = `mr-pad-cur-${this.uid}`;
    const curRow = composer.createDiv({ cls: "mr-field-head" });
    const curLbl = curRow.createEl("label", {
      cls: "mr-pad-label",
      text: "Summary *"
    });
    curLbl.setAttr("for", curId);
    const curCoach = curRow.createSpan({ cls: "mr-word-counter", text: "0w" });

    const curInput = composer.createEl("textarea", {
      cls: "mr-editorial-textarea mr-flat-textarea is-main-input"
    });
    curInput.id = curId;
    curInput.rows = 3;
    curInput.placeholder = "Summarize the core idea in 1 sentence, in your own words...";
    curInput.value = draft.current;
    attachAutoGrow(curInput, 180);
    if (draft.current) updateCoach(curCoach, draft.current, true);
    curInput.addEventListener("input", () => {
      draft.current = curInput.value;
      saveDraft();
      updateCoach(curCoach, curInput.value, true);
      if (countWords(curInput.value) > 0) errorMsg.addClass("mr-hidden");
    });

    // Progressive Pill Toggles for optional fields (auto-expanded when populated)
    const extrasRow = composer.createDiv({ cls: "mr-extra-pills-row" });
    const pillBar = extrasRow.createDiv({ cls: "mr-extra-pills" });
    const extrasGrid = composer.createDiv({ cls: "mr-extras-stack" });

    const createProgressiveField = (
      pillText: string,
      labelText: string,
      id: string,
      initialVal: string,
      placeholder: string
    ): HTMLTextAreaElement => {
      const hasInitial = initialVal.trim().length > 0;
      const pill = pillBar.createEl("button", { cls: "mr-extra-pill", text: pillText });
      pill.setAttr("type", "button");
      pill.setAttr("aria-pressed", String(hasInitial));

      const group = extrasGrid.createDiv({
        cls: hasInitial ? "mr-field-flat" : "mr-field-flat mr-hidden"
      });
      const lbl = group.createEl("label", { cls: "mr-pad-label", text: labelText });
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
        pill.setAttr("aria-pressed", String(open));
        if (open) ta.focus();
      });

      return ta;
    };

    const exInput = createProgressiveField(
      "+ Example",
      "Example",
      `mr-pad-ex-${this.uid}`,
      draft.example,
      "1 concrete everyday example..."
    );
    exInput.addEventListener("input", () => {
      draft.example = exInput.value;
      saveDraft();
    });

    const refInput = createProgressiveField(
      "+ Reflection",
      "Reflection",
      `mr-pad-ref-${this.uid}`,
      draft.reflection,
      "Connection, skepticism, or takeaway..."
    );
    refInput.addEventListener("input", () => {
      draft.reflection = refInput.value;
      saveDraft();
    });

    const qInput = createProgressiveField(
      "+ Anki Q",
      "Anki Question",
      `mr-pad-q-${this.uid}`,
      draft.question,
      "Self-test prompt for Pop Quiz / Anki..."
    );
    qInput.addEventListener("input", () => {
      draft.question = qInput.value;
      saveDraft();
    });

    const submit = async (forceOverride = false) => {
      const err = validateMarginDraft({
        cumulative: cumInput?.value ?? "",
        current: curInput.value,
        needsCumulative: priorBlocks.length >= 2,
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
            text: "Save anyway (Ctrl+Shift+↵)"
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

      const callout = formatMarginCallout({
        index: nextIndex,
        title: titleInput.value,
        symbol: selectedSymbol,
        cumulative: cumInput?.value ?? "",
        current: curInput.value,
        example: exInput.value,
        reflection: refInput.value,
        question: qInput.value
      });
      const snippetForAnchor = usingSelection ? sourceParagraph : undefined;
      this.plugin.clearDraft(file.path);
      this.pendingSource = null;
      this.focusPending = true;
      await this.plugin.insertMarginaliaIntoFile(file, callout, snippetForAnchor);
    };

    const onKeyDown = (ev: KeyboardEvent) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key === "Enter") {
        ev.preventDefault();
        void submit(ev.shiftKey);
      }
    };
    const inputs: Array<HTMLElement | null> = [titleInput, cumInput, curInput, exInput, refInput, qInput];
    inputs.forEach((el) => {
      if (el) el.addEventListener("keydown", onKeyDown);
    });

    const saveBtn = composer.createEl("button", {
      cls: "mr-btn mr-btn-primary mr-full-btn"
    });
    saveBtn.createSpan({ text: "Save Margin" });
    createKbd(saveBtn, `${shortcutModLabel()}↵`, "is-on-accent");
    saveBtn.setAttr("type", "button");
    saveBtn.addEventListener("click", () => {
      void submit(false);
    });

    if (this.focusPending) {
      this.focusPending = false;
      window.setTimeout(() => (cumInput ?? curInput).focus(), 30);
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
        "Your Reading Library is Empty",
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
    searchInput.placeholder = "Filter books, chapters, notes...";
    searchInput.setAttr("aria-label", "Filter library");
    searchInput.value = this.searchQuery;

    const resultsContainer = container.createDiv({ cls: "mr-library-results" });

    const renderFiltered = () => {
      resultsContainer.empty();
      const filtered = filterLibraryIndex(fullLibrary, this.searchQuery);

      if (filtered.books.length === 0 && filtered.standalone.length === 0) {
        resultsContainer.createDiv({
          cls: "mr-editorial-sub",
          text: `No notes matching "${this.searchQuery}".`
        });
        return;
      }

      if (filtered.books.length > 0) {
        resultsContainer.createEl("h4", {
          cls: "mr-section-title",
          text: `Bookshelf (${filtered.books.length})`
        });
        for (const book of filtered.books) {
          this.renderBookCard(resultsContainer, book);
        }
      }

      if (filtered.standalone.length > 0) {
        resultsContainer.createEl("h4", {
          cls: "mr-section-title",
          text: `Standalone / Web / Video (${filtered.standalone.length})`
        });
        for (const note of filtered.standalone) {
          this.renderNoteRow(resultsContainer, note);
        }
      }
    };

    searchInput.addEventListener("input", () => {
      this.searchQuery = searchInput.value;
      renderFiltered();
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
    const iconSpan = btn.createSpan({ cls: "mr-btn-icon" });
    iconSpan.setAttr("aria-hidden", "true");
    setIcon(iconSpan, iconName);
    btn.createSpan({ text: label });
    btn.addEventListener("click", onClick);
    return btn;
  }

  private renderBookCard(parent: HTMLElement, book: BookTree): void {
    const progress = computeBookProgress(book);
    const card = parent.createDiv({ cls: "mr-book-card" });

    const titleRow = card.createDiv({ cls: "mr-book-title-row" });
    const titleBtn = titleRow.createEl("button", { cls: "mr-book-title-btn" });
    titleBtn.setAttr("type", "button");
    const bookIcon = titleBtn.createSpan({ cls: "mr-btn-icon" });
    bookIcon.setAttr("aria-hidden", "true");
    setIcon(bookIcon, "book-marked");
    titleBtn.createSpan({ text: book.bookTitle });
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
    digestBookBtn.setAttr("aria-label", `Open Margin Digest for ${book.bookTitle}`);
    digestBookBtn.addEventListener("click", () => {
      void this.plugin.openReviewDigestModal("digest", book);
    });

    const condenseBookBtn = bookActions.createEl("button", {
      cls: "mr-mini-btn",
      text: "Synthesize"
    });
    condenseBookBtn.setAttr("type", "button");
    condenseBookBtn.setAttr("aria-label", `Synthesize book summary for ${book.bookTitle}`);
    condenseBookBtn.addEventListener("click", () => this.plugin.condenseBookModal(book));

    // Reading & Anki Progress Meter
    const statsRow = card.createDiv({ cls: "mr-book-stats" });
    statsRow.createSpan({
      text: `${progress.summarizedChapters}/${progress.totalChapters} ch condensed • ${progress.totalNotes} notes`
    });
    if (progress.syncedNotes > 0) {
      statsRow.createSpan({ cls: "mr-anki-stat", text: `${progress.syncedNotes} in Anki` });
    }

    const barTrack = card.createDiv({ cls: "mr-progress-track" });
    const barFill = barTrack.createDiv({ cls: "mr-progress-fill" });
    barFill.style.width = `${progress.percent}%`;

    if (book.summary) {
      card.createEl("blockquote", { cls: "mr-book-thesis", text: book.summary });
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
        noteBtn.createSpan({ cls: "mr-part-name", text: note.basename });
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

      const condenseChBtn = chHeader.createEl("button", {
        cls: "mr-mini-btn",
        text: "Rollup"
      });
      condenseChBtn.setAttr("type", "button");
      condenseChBtn.setAttr("aria-label", `Condense Chapter ${ch.chapter}`);
      condenseChBtn.addEventListener("click", () => this.plugin.condenseChapterModal(book, ch));

      const body = chItem.createDiv({ cls: `mr-chapter-body${isExpanded ? "" : " mr-hidden"}` });
      if (ch.summary) {
        body.createEl("p", { cls: "mr-chapter-summary", text: ch.summary });
      }

      for (const part of ch.parts) {
        const partBtn = body.createEl("button", { cls: "mr-part-btn" });
        partBtn.setAttr("type", "button");
        const pIcon = partBtn.createSpan({ cls: "mr-btn-icon" });
        pIcon.setAttr("aria-hidden", "true");
        setIcon(pIcon, part.isPaperBook ? "book" : "file-text");
        partBtn.createSpan({
          cls: "mr-part-name",
          text: `${part.part ? `Part ${part.part}: ` : ""}${part.basename}`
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
    btn.createSpan({ cls: "mr-standalone-title", text: note.basename });
    btn.createSpan({ cls: "mr-badge", text: `${note.margins.length}` });
    btn.addEventListener("click", () => {
      void this.plugin.openNoteByPath(note.path);
    });
    if (note.summary) {
      row.createEl("p", { cls: "mr-chapter-summary", text: note.summary });
    }
  }
}
