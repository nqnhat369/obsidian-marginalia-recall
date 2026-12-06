import { App, Modal, Notice, setIcon } from "obsidian";
import {
  computeCopyOverlap,
  COPY_THRESHOLD,
  countSentences,
  countWords,
  defaultLocationLabel,
  filterDigestBySymbol,
  formatDigestMarkdown,
  formatMarginCallout,
  getMergePair,
  MARGIN_SYMBOLS,
  pickPopQuizItem,
  type ChapterGroup,
  type DigestEntry,
  type FormatMarginInput,
  type MarginBlock,
  type MarginSymbol,
  validateMarginDraft
} from "./core";

export function attachAutoGrow(ta: HTMLTextAreaElement, maxPx = 260): void {
  const resize = () => {
    ta.style.height = "auto";
    ta.style.height = `${Math.min(Math.max(ta.scrollHeight, 44), maxPx)}px`;
    ta.style.overflowY = ta.scrollHeight > maxPx ? "auto" : "hidden";
  };
  ta.addClass("mr-autogrow");
  ta.addEventListener("input", resize);
  window.setTimeout(resize, 0);
}

export function renderSymbolPicker(
  parent: HTMLElement,
  initial: MarginSymbol | undefined,
  onChange: (symbol: MarginSymbol | undefined) => void
): void {
  let active = initial;
  const bar = parent.createDiv({ cls: "mr-symbol-bar" });
  bar.setAttr("role", "group");
  bar.setAttr("aria-label", "Quick margin symbol");

  const buttons: Array<{ symbol: MarginSymbol; btn: HTMLButtonElement }> = [];

  for (const meta of MARGIN_SYMBOLS) {
    const btn = bar.createEl("button", { cls: "mr-symbol-chip" });
    btn.setAttr("type", "button");
    btn.setAttr("title", `${meta.symbol} ${meta.label} — ${meta.hint}`);
    btn.setAttr("aria-pressed", String(active === meta.symbol));
    btn.createSpan({ cls: "mr-symbol-glyph", text: meta.symbol });
    btn.createSpan({ cls: "mr-symbol-name", text: meta.label });

    btn.addEventListener("click", () => {
      active = active === meta.symbol ? undefined : meta.symbol;
      for (const item of buttons) {
        item.btn.setAttr("aria-pressed", String(active === item.symbol));
      }
      onChange(active);
    });
    buttons.push({ symbol: meta.symbol, btn });
  }
}

function createModalHeader(
  parent: HTMLElement,
  iconName: string,
  kicker: string,
  title: string,
  subtitle?: string
): void {
  const head = parent.createDiv({ cls: "mr-editorial-header" });
  const topRow = head.createDiv({ cls: "mr-kicker-row" });
  const iconWrap = topRow.createSpan({ cls: "mr-kicker-icon" });
  iconWrap.setAttr("aria-hidden", "true");
  setIcon(iconWrap, iconName);
  topRow.createSpan({ cls: "mr-kicker-text", text: kicker });
  head.createEl("h2", { cls: "mr-editorial-title", text: title });
  if (subtitle) {
    head.createEl("p", { cls: "mr-editorial-sub", text: subtitle });
  }
}

// ─── Strategy 1: Focus Session Studio (SVG Ring + 3-Phase Huberman Sigh) ───
export class FocusSessionModal extends Modal {
  private gazeSeconds: number;
  private sighTotal: number;
  private timerId: number | null = null;
  private rafId: number | null = null;
  private onFinish?: () => void;

  constructor(app: App, gazeSeconds: number, sighTotal: number, onFinish?: () => void) {
    super(app);
    this.gazeSeconds = gazeSeconds;
    this.sighTotal = sighTotal;
    this.onFinish = onFinish;
  }

  onOpen(): void {
    const { contentEl, modalEl } = this;
    modalEl.addClass("mr-modal-shell", "mr-focus-shell");
    contentEl.empty();
    contentEl.addClass("mr-modal");

    createModalHeader(
      contentEl,
      "eye",
      "Strategy 1 • Neuro-Focus Protocol",
      "Prepare Your Attention",
      "Put distractions away. Lock your eyes onto the anchor point with minimal blinking—mental focus follows visual focus."
    );

    const stage = contentEl.createDiv({ cls: "mr-focus-studio" });
    const ringContainer = stage.createDiv({ cls: "mr-ring-wrap" });

    const svgNS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("viewBox", "0 0 160 160");
    svg.setAttribute("class", "mr-ring-svg");
    svg.setAttribute("aria-hidden", "true");

    const radius = 66;
    const circumference = 2 * Math.PI * radius;

    const trackCircle = document.createElementNS(svgNS, "circle");
    trackCircle.setAttribute("cx", "80");
    trackCircle.setAttribute("cy", "80");
    trackCircle.setAttribute("r", String(radius));
    trackCircle.setAttribute("class", "mr-ring-track");

    const progressCircle = document.createElementNS(svgNS, "circle");
    progressCircle.setAttribute("cx", "80");
    progressCircle.setAttribute("cy", "80");
    progressCircle.setAttribute("r", String(radius));
    progressCircle.setAttribute("class", "mr-ring-progress");
    progressCircle.style.strokeDasharray = `${circumference}`;
    progressCircle.style.strokeDashoffset = "0";

    svg.appendChild(trackCircle);
    svg.appendChild(progressCircle);
    ringContainer.appendChild(svg);

    const centerAnchor = ringContainer.createDiv({ cls: "mr-ring-center" });
    const halo = centerAnchor.createDiv({ cls: "mr-breath-halo" });
    halo.setAttr("aria-hidden", "true");
    const dot = centerAnchor.createDiv({ cls: "mr-focus-dot" });
    dot.setAttr("aria-label", "Visual gaze anchor");

    const readout = stage.createDiv({ cls: "mr-focus-readout" });
    const timerDisplay = readout.createDiv({
      cls: "mr-focus-timer",
      text: `${this.gazeSeconds}s`
    });
    const phaseDisplay = readout.createDiv({
      cls: "mr-focus-phase",
      text: "Ready for fixed-point visual gaze"
    });
    phaseDisplay.setAttr("aria-live", "polite");

    const pills = stage.createDiv({ cls: "mr-sigh-pills" });
    const pillEls: HTMLElement[] = [];
    for (let i = 1; i <= this.sighTotal; i++) {
      pillEls.push(
        pills.createSpan({
          cls: "mr-sigh-pill",
          text: `Sigh ${i}`
        })
      );
    }

    const actions = contentEl.createDiv({ cls: "mr-modal-actions" });
    const gazeBtn = actions.createEl("button", {
      cls: "mr-btn mr-btn-primary",
      text: `Start ${this.gazeSeconds}s Gaze`
    });
    gazeBtn.setAttr("type", "button");

    const sighBtn = actions.createEl("button", {
      cls: "mr-btn mr-btn-secondary",
      text: `Physiological Sigh (${this.sighTotal}x)`
    });
    sighBtn.setAttr("type", "button");

    const beginBtn = actions.createEl("button", {
      cls: "mr-btn mr-btn-ghost",
      text: "Skip to Reading"
    });
    beginBtn.setAttr("type", "button");

    const setRingProgress = (fraction: number) => {
      const clamped = Math.max(0, Math.min(1, fraction));
      progressCircle.style.strokeDashoffset = `${circumference * (1 - clamped)}`;
    };

    gazeBtn.addEventListener("click", () => {
      this.clearTimers();
      halo.className = "mr-breath-halo";
      dot.className = "mr-focus-dot is-gazing";
      pillEls.forEach((p) => p.removeClass("is-active", "is-done"));

      const totalMs = this.gazeSeconds * 1000;
      const startTs = performance.now();
      phaseDisplay.setText("Hold your gaze steady on the center dot...");

      const tick = (now: number) => {
        const elapsed = now - startTs;
        const remainingSec = Math.max(0, Math.ceil((totalMs - elapsed) / 1000));
        timerDisplay.setText(`${remainingSec}s`);
        setRingProgress(1 - elapsed / totalMs);

        if (elapsed < totalMs) {
          this.rafId = window.requestAnimationFrame(tick);
        } else {
          dot.removeClass("is-gazing");
          setRingProgress(1);
          timerDisplay.setText("Done");
          phaseDisplay.setText("Visual focus engaged. Continue with physiological sighs or begin reading.");
          sighBtn.focus();
        }
      };
      this.rafId = window.requestAnimationFrame(tick);
    });

    sighBtn.addEventListener("click", () => {
      this.clearTimers();
      dot.className = "mr-focus-dot";
      pillEls.forEach((p) => p.removeClass("is-active", "is-done"));
      let cycle = 0;

      const runCycle = () => {
        if (cycle >= this.sighTotal) {
          halo.className = "mr-breath-halo";
          setRingProgress(1);
          timerDisplay.setText("Calm");
          phaseDisplay.setText("Acetylcholine primed & nervous system settled. Begin deep reading.");
          beginBtn.setText("Begin Deep Reading");
          beginBtn.className = "mr-btn mr-btn-primary";
          beginBtn.focus();
          return;
        }

        const currentPill = pillEls[cycle];
        currentPill?.addClass("is-active");
        cycle++;
        setRingProgress(cycle / this.sighTotal);

        // Phase 1: Deep nasal inhale (2.4s)
        timerDisplay.setText(`${cycle}/${this.sighTotal}`);
        phaseDisplay.setText("1/3 • Deep inhale through your nose...");
        halo.className = "mr-breath-halo is-inhale-1";

        this.timerId = window.setTimeout(() => {
          // Phase 2: Short top-up nasal inhale (1.3s)
          phaseDisplay.setText("2/3 • Sharp top-up inhale through your nose (no pause)!");
          halo.className = "mr-breath-halo is-inhale-2";

          this.timerId = window.setTimeout(() => {
            // Phase 3: Extended mouth exhale (4.8s)
            phaseDisplay.setText("3/3 • Long, slow exhale through your mouth until lungs empty...");
            halo.className = "mr-breath-halo is-exhale";

            this.timerId = window.setTimeout(() => {
              currentPill?.removeClass("is-active");
              currentPill?.addClass("is-done");
              runCycle();
            }, 4800);
          }, 1300);
        }, 2400);
      };

      runCycle();
    });

    beginBtn.addEventListener("click", () => {
      this.close();
      this.onFinish?.();
    });
  }

  private clearTimers(): void {
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      window.clearTimeout(this.timerId);
      this.timerId = null;
    }
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  onClose(): void {
    this.clearTimers();
    this.contentEl.empty();
  }
}

export interface CaptureModalOptions {
  strictKaplan?: boolean;
  sourceParagraph?: string;
  sourceFromSelection?: boolean;
  initialBlock?: MarginBlock;
  onSubmitPayload?: (payload: FormatMarginInput) => void;
}

// ─── Strategy 2: Editorial Marginalia Capture Modal (Jeffrey Kaplan v3.1) ───
export class AddMarginaliaModal extends Modal {
  private priorBlocks: MarginBlock[];
  private onSubmit: (calloutMarkdown: string) => void;
  private options: CaptureModalOptions;

  constructor(
    app: App,
    priorBlocks: MarginBlock[],
    onSubmit: (calloutMarkdown: string) => void,
    options: CaptureModalOptions = {}
  ) {
    super(app);
    this.priorBlocks = priorBlocks;
    this.onSubmit = onSubmit;
    this.options = options;
  }

  onOpen(): void {
    const { contentEl, modalEl } = this;
    modalEl.addClass("mr-modal-shell");
    contentEl.empty();
    contentEl.addClass("mr-modal");

    const initial = this.options.initialBlock;
    const isEditing = Boolean(initial);
    const nextIndex = initial ? initial.index : this.priorBlocks.length + 1;
    const needsCumulative = this.priorBlocks.length >= 2 || Boolean(initial?.cumulative);
    const strict = Boolean(this.options.strictKaplan);
    const sourceParagraph = this.options.sourceParagraph ?? "";
    const mergePair = getMergePair(this.priorBlocks);

    createModalHeader(
      contentEl,
      isEditing ? "pencil" : "feather",
      `Strategy 2 • Jeffrey Kaplan Method${strict ? " (Strict)" : ""}`,
      isEditing ? `Edit Margin Note — Paragraph ${nextIndex}` : `Margin Note — Paragraph ${nextIndex}`,
      needsCumulative
        ? `Merge the 2 prior ideas into ONE sentence (leave details out, decide what connects them), then summarize Paragraph ${nextIndex} in ONE sentence.`
        : "Summarize in your own words (1 sentence)—copying text skips semantic processing."
    );

    if (this.options.sourceFromSelection && sourceParagraph) {
      const srcChip = contentEl.createDiv({ cls: "mr-source-chip" });
      srcChip.createSpan({
        text: `Source: selection (${countWords(sourceParagraph)} words)`
      });
    }

    // Accessible focusable error summary
    const errorBanner = contentEl.createDiv({ cls: "mr-error-summary mr-hidden" });
    errorBanner.setAttr("role", "alert");
    errorBanner.setAttr("tabindex", "-1");

    // Focused Merge 2 -> 1 card (Kaplan Paragraph 3+ procedure)
    if (mergePair) {
      const mergeBox = contentEl.createDiv({ cls: "mr-merge-box" });
      mergeBox.createDiv({
        cls: "mr-kicker-text",
        text: `Merge these 2 into 1 sentence (leave details out — pick the connecting thread)`
      });
      const r1 = mergeBox.createDiv({ cls: "mr-merge-row" });
      r1.createSpan({ cls: "mr-context-tag", text: mergePair.priorLabel });
      r1.createSpan({ cls: "mr-context-text", text: mergePair.priorText });

      const r2 = mergeBox.createDiv({ cls: "mr-merge-row" });
      r2.createSpan({ cls: "mr-context-tag", text: mergePair.lastLabel });
      r2.createSpan({ cls: "mr-context-text", text: mergePair.lastText });
    } else if (this.priorBlocks.length > 0) {
      const details = contentEl.createEl("details", { cls: "mr-context-drawer" });
      const summary = details.createEl("summary", {
        cls: "mr-context-summary",
        text: `Prior margin note (${this.priorBlocks.length})`
      });
      summary.setAttr("aria-label", `Review ${this.priorBlocks.length} prior margin note`);
      const list = details.createDiv({ cls: "mr-context-list" });
      const b = this.priorBlocks[0];
      const item = list.createDiv({ cls: "mr-context-item" });
      item.createSpan({ cls: "mr-context-tag", text: b.title });
      item.createSpan({ cls: "mr-context-text", text: b.current });
    }

    const form = contentEl.createDiv({ cls: "mr-editorial-form" });

    // Quick Margin Symbol Picker (★ Core, ? Verify, ! Insight, → Action, e.g. Example)
    let selectedSymbol: MarginSymbol | undefined = initial?.symbol;
    const symWrap = form.createDiv({ cls: "mr-symbol-wrap" });
    symWrap.createSpan({ cls: "mr-field-label", text: "Quick margin symbol (optional — scan in 10s later)" });
    renderSymbolPicker(symWrap, initial?.symbol, (sym) => {
      selectedSymbol = sym;
    });

    // Row 1: Compact location chip input
    const metaRow = form.createDiv({ cls: "mr-field-inline" });
    const titleLabel = metaRow.createEl("label", {
      cls: "mr-field-label",
      text: "Location label"
    });
    titleLabel.setAttr("for", "mr-input-title");
    const titleInput = metaRow.createEl("input", {
      cls: "mr-input-pill",
      type: "text"
    });
    titleInput.id = "mr-input-title";
    titleInput.value = initial?.title ?? defaultLocationLabel(nextIndex, sourceParagraph);
    titleInput.placeholder = "e.g. Paragraph 3, 07:45, Page 72";

    const updateCoach = (el: HTMLElement, text: string, checkCopy: boolean) => {
      const words = countWords(text);
      const sentences = countSentences(text);
      const overlap = checkCopy && sourceParagraph ? computeCopyOverlap(text, sourceParagraph) : 0;
      const warnings: string[] = [];
      if (sentences > 1) warnings.push(`${sentences} sentences — aim for 1`);
      if (overlap >= COPY_THRESHOLD) warnings.push(`${Math.round(overlap * 100)}% copied — rephrase in your own words`);
      if (warnings.length > 0) {
        el.setText(warnings.join(" • "));
        el.addClass("is-warn");
      } else {
        el.setText(`${words} ${words === 1 ? "word" : "words"}`);
        el.removeClass("is-warn");
      }
      return { words, sentences, overlap };
    };

    let cumInput: HTMLTextAreaElement | null = null;
    let cumGroup: HTMLElement | null = null;
    if (needsCumulative) {
      cumGroup = form.createDiv({ cls: "mr-field-card" });
      const cumHead = cumGroup.createDiv({ cls: "mr-field-head" });
      const cumLabel = cumHead.createEl("label", {
        cls: "mr-field-label",
        text: `Sentence 1 • Cumulative Rollup 1–${Math.max(1, nextIndex - 1)}${strict ? " (Required)" : ""}`
      });
      cumLabel.setAttr("for", "mr-input-cum");
      const cumCoach = cumHead.createSpan({ cls: "mr-word-counter", text: "0 words" });

      cumInput = cumGroup.createEl("textarea", { cls: "mr-editorial-textarea" });
      cumInput.id = "mr-input-cum";
      cumInput.rows = 2;
      cumInput.value = initial?.cumulative ?? "";
      cumInput.placeholder =
        "Fuse everything above into ONE sentence—drop minor details and keep the core connection...";
      attachAutoGrow(cumInput);
      if (cumInput.value) updateCoach(cumCoach, cumInput.value, false);
      cumInput.addEventListener("input", () => {
        updateCoach(cumCoach, cumInput!.value, false);
        cumGroup?.removeClass("has-error");
        errorBanner.addClass("mr-hidden");
      });
    }

    // Required Current Paragraph Summary
    const curGroup = form.createDiv({ cls: "mr-field-card is-primary-card" });
    const curHead = curGroup.createDiv({ cls: "mr-field-head" });
    const curLabel = curHead.createEl("label", {
      cls: "mr-field-label",
      text: needsCumulative
        ? `Sentence 2 • Current Paragraph ${nextIndex} (Required, 1 sentence)`
        : `Core Summary • Paragraph ${nextIndex} (Required, 1 sentence)`
    });
    curLabel.setAttr("for", "mr-input-current");
    const curCoach = curHead.createSpan({ cls: "mr-word-counter", text: "0 words" });

    const curInput = curGroup.createEl("textarea", { cls: "mr-editorial-textarea" });
    curInput.id = "mr-input-current";
    curInput.rows = 2;
    curInput.value = initial?.current ?? "";
    curInput.placeholder =
      "Rephrase the central idea of this paragraph in ONE sentence of your own words...";
    curInput.setAttr("aria-describedby", "mr-current-error");
    attachAutoGrow(curInput);
    if (curInput.value) updateCoach(curCoach, curInput.value, true);

    const curInlineErr = curGroup.createDiv({
      cls: "mr-inline-error mr-hidden"
    });
    curInlineErr.id = "mr-current-error";

    curInput.addEventListener("input", () => {
      const { words } = updateCoach(curCoach, curInput.value, true);
      if (words > 0) {
        curGroup.removeClass("has-error");
        curInlineErr.addClass("mr-hidden");
        errorBanner.addClass("mr-hidden");
      }
    });

    // Concrete Everyday Example (Kaplan's "Economics / Beach Sand" technique)
    const extrasGrid = form.createDiv({ cls: "mr-extras-stack" });

    const exGroup = extrasGrid.createDiv({ cls: "mr-field-card" });
    const exLabel = exGroup.createEl("label", {
      cls: "mr-field-label",
      text: "Concrete Everyday Example — Think It Through (Optional)"
    });
    exLabel.setAttr("for", "mr-input-example");
    const exInput = exGroup.createEl("textarea", { cls: "mr-editorial-textarea" });
    exInput.id = "mr-input-example";
    exInput.rows = 2;
    exInput.value = initial?.example ?? "";
    exInput.placeholder =
      "Kaplan's 'Sand' trick: invent 1 real-life example (e.g. beach sand is scarce for glass & sandboxes) to lock this idea in for years...";
    attachAutoGrow(exInput);

    const refGroup = extrasGrid.createDiv({ cls: "mr-field-card" });
    const refLabel = refGroup.createEl("label", {
      cls: "mr-field-label",
      text: "Reflection / Critique (Optional)"
    });
    refLabel.setAttr("for", "mr-input-ref");
    const refInput = refGroup.createEl("textarea", { cls: "mr-editorial-textarea" });
    refInput.id = "mr-input-ref";
    refInput.rows = 2;
    refInput.value = initial?.reflection ?? "";
    refInput.placeholder = "Agree or disagree? Connect this idea to another book or experience...";
    attachAutoGrow(refInput);

    const qGroup = extrasGrid.createDiv({ cls: "mr-field-card" });
    const qLabel = qGroup.createEl("label", {
      cls: "mr-field-label",
      text: "Pop Quiz / Anki Front Question (Optional)"
    });
    qLabel.setAttr("for", "mr-input-q");
    const qInput = qGroup.createEl("textarea", { cls: "mr-editorial-textarea" });
    qInput.id = "mr-input-q";
    qInput.rows = 2;
    qInput.value = initial?.question ?? "";
    qInput.placeholder = "e.g. What is economics? (Forces active recall in Pop Quiz & Anki)";
    attachAutoGrow(qInput);

    const showError = (msg: string, targetEl: HTMLElement, fieldCard?: HTMLElement | null) => {
      errorBanner.empty();
      errorBanner.removeClass("mr-hidden");
      const errLink = errorBanner.createEl("a", {
        cls: "mr-error-link",
        text: msg,
        href: `#${targetEl.id}`
      });
      errLink.addEventListener("click", (ev) => {
        ev.preventDefault();
        targetEl.focus();
      });
      fieldCard?.addClass("has-error");
      if (targetEl === curInput) {
        curInlineErr.setText(msg);
        curInlineErr.removeClass("mr-hidden");
      }
      errorBanner.focus();
    };

    const submit = () => {
      const err = validateMarginDraft({
        cumulative: cumInput?.value ?? "",
        current: curInput.value,
        needsCumulative: this.priorBlocks.length >= 2,
        strict,
        sourceParagraph
      });
      if (err) {
        if (err.field === "cumulative" && cumInput) showError(err.message, cumInput, cumGroup);
        else showError(err.message, curInput, curGroup);
        return;
      }

      const payload: FormatMarginInput = {
        index: nextIndex,
        title: titleInput.value,
        symbol: selectedSymbol,
        cumulative: cumInput?.value ?? "",
        current: curInput.value,
        example: exInput.value,
        reflection: refInput.value,
        question: qInput.value,
        ankiId: initial?.ankiId
      };
      this.options.onSubmitPayload?.(payload);
      this.onSubmit(formatMarginCallout(payload));
      this.close();
    };

    const bindShortcut = (el: HTMLElement) => {
      el.addEventListener("keydown", (ev: KeyboardEvent) => {
        if ((ev.ctrlKey || ev.metaKey) && ev.key === "Enter") {
          ev.preventDefault();
          submit();
        }
      });
    };
    const inputs: Array<HTMLElement | null> = [titleInput, cumInput, curInput, exInput, refInput, qInput];
    inputs.forEach((el) => {
      if (el) bindShortcut(el);
    });

    const footer = contentEl.createDiv({ cls: "mr-modal-footer" });
    footer.createSpan({
      cls: "mr-kbd-hint",
      text: isEditing ? "Tip: Press Ctrl/Cmd + Enter to update" : "Tip: Press Ctrl/Cmd + Enter to insert"
    });

    const actions = footer.createDiv({ cls: "mr-modal-actions" });
    const cancelBtn = actions.createEl("button", { cls: "mr-btn mr-btn-ghost", text: "Cancel" });
    cancelBtn.setAttr("type", "button");
    cancelBtn.addEventListener("click", () => this.close());

    const saveBtn = actions.createEl("button", {
      cls: "mr-btn mr-btn-primary",
      text: isEditing ? "Update [!margin]" : "Insert [!margin]"
    });
    saveBtn.setAttr("type", "button");
    saveBtn.addEventListener("click", submit);

    window.setTimeout(() => (isEditing ? curInput : cumInput ?? curInput).focus(), 30);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

// ─── Fractal Rollup Modal: Condense File / Chapter / Book ───
export class CondenseLevelModal extends Modal {
  private heading: string;
  private items: Array<{ label: string; text: string }>;
  private initialSummary: string;
  private onSave: (summary: string) => void;

  constructor(
    app: App,
    heading: string,
    items: Array<{ label: string; text: string }>,
    initialSummary: string,
    onSave: (summary: string) => void
  ) {
    super(app);
    this.heading = heading;
    this.items = items;
    this.initialSummary = initialSummary;
    this.onSave = onSave;
  }

  onOpen(): void {
    const { contentEl, modalEl } = this;
    modalEl.addClass("mr-modal-shell");
    contentEl.empty();
    contentEl.addClass("mr-modal");

    createModalHeader(
      contentEl,
      "layers",
      "Fractal Condensation",
      this.heading,
      "Distill all child summaries below into one high-leverage sentence stored in `summary:` frontmatter."
    );

    const errorBanner = contentEl.createDiv({ cls: "mr-error-summary mr-hidden" });
    errorBanner.setAttr("role", "alert");
    errorBanner.setAttr("tabindex", "-1");

    const listWrap = contentEl.createDiv({ cls: "mr-context-list mr-rollup-list" });
    if (this.items.length === 0) {
      listWrap.createDiv({
        cls: "mr-editorial-sub",
        text: "No child margin summaries yet—you can still write a high-level takeaway below."
      });
    } else {
      for (const item of this.items) {
        const row = listWrap.createDiv({ cls: "mr-context-item" });
        row.createSpan({ cls: "mr-context-tag", text: item.label });
        row.createSpan({ cls: "mr-context-text", text: item.text || "(no summary yet)" });
      }
    }

    const card = contentEl.createDiv({ cls: "mr-field-card is-primary-card" });
    const head = card.createDiv({ cls: "mr-field-head" });
    const label = head.createEl("label", {
      cls: "mr-field-label",
      text: "Single Condensed Sentence"
    });
    label.setAttr("for", "mr-condense-textarea");
    const counter = head.createSpan({
      cls: "mr-word-counter",
      text: `${countWords(this.initialSummary)} words`
    });

    const ta = card.createEl("textarea", { cls: "mr-editorial-textarea" });
    ta.id = "mr-condense-textarea";
    ta.rows = 3;
    ta.value = this.initialSummary;
    ta.placeholder = "Synthesize the core thesis in your own words...";
    attachAutoGrow(ta);

    ta.addEventListener("input", () => {
      const w = countWords(ta.value);
      counter.setText(`${w} ${w === 1 ? "word" : "words"}`);
      if (w > 0) errorBanner.addClass("mr-hidden");
    });

    const submit = () => {
      if (!ta.value.trim()) {
        errorBanner.setText("Please write a summary sentence before saving.");
        errorBanner.removeClass("mr-hidden");
        errorBanner.focus();
        return;
      }
      this.onSave(ta.value.trim());
      this.close();
    };

    ta.addEventListener("keydown", (ev: KeyboardEvent) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key === "Enter") {
        ev.preventDefault();
        submit();
      }
    });

    const footer = contentEl.createDiv({ cls: "mr-modal-footer" });
    footer.createSpan({ cls: "mr-kbd-hint", text: "Ctrl/Cmd + Enter to save" });
    const actions = footer.createDiv({ cls: "mr-modal-actions" });
    const cancelBtn = actions.createEl("button", { cls: "mr-btn mr-btn-ghost", text: "Cancel" });
    cancelBtn.setAttr("type", "button");
    cancelBtn.addEventListener("click", () => this.close());

    const saveBtn = actions.createEl("button", { cls: "mr-btn mr-btn-primary", text: "Save Summary" });
    saveBtn.setAttr("type", "button");
    saveBtn.addEventListener("click", submit);

    window.setTimeout(() => ta.focus(), 30);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

// ─── Strategy 3: Chapter Chain Gate Modal (Movie Visualization & Active Recall) ───
export class ChapterGateModal extends Modal {
  private bookTitle: string;
  private targetChapter: number;
  private priorChapters: ChapterGroup[];
  private onUnlock: () => void;

  constructor(
    app: App,
    bookTitle: string,
    targetChapter: number,
    priorChapters: ChapterGroup[],
    onUnlock: () => void
  ) {
    super(app);
    this.bookTitle = bookTitle;
    this.targetChapter = targetChapter;
    this.priorChapters = priorChapters;
    this.onUnlock = onUnlock;
  }

  onOpen(): void {
    const { contentEl, modalEl } = this;
    modalEl.addClass("mr-modal-shell");
    contentEl.empty();
    contentEl.addClass("mr-modal");

    createModalHeader(
      contentEl,
      "film",
      `Strategy 3 • Chapter Chain Recall`,
      `Unlock Chapter ${this.targetChapter} — ${this.bookTitle}`,
      "Close your eyes and replay prior chapters like a vivid movie on a cinema screen, speaking the core ideas aloud before checking."
    );

    const card = contentEl.createDiv({ cls: "mr-field-card is-primary-card" });
    const label = card.createEl("label", {
      cls: "mr-field-label",
      text: `Recall Chapters 1–${this.targetChapter - 1} in your own words`
    });
    label.setAttr("for", "mr-gate-draft");
    const ta = card.createEl("textarea", { cls: "mr-editorial-textarea" });
    ta.id = "mr-gate-draft";
    ta.rows = 3;
    ta.placeholder = "Sketch quick keywords or speak aloud as if explaining to a friend or colleague...";
    attachAutoGrow(ta);

    const verifySection = contentEl.createDiv({ cls: "mr-verify-panel mr-hidden" });
    verifySection.createDiv({
      cls: "mr-field-label",
      text: "Prior Chapter Summaries (Self-Check)"
    });
    const list = verifySection.createDiv({ cls: "mr-context-list" });
    for (const ch of this.priorChapters) {
      const row = list.createDiv({ cls: "mr-context-item" });
      row.createSpan({ cls: "mr-context-tag", text: `Ch. ${ch.chapter}` });
      row.createSpan({
        cls: "mr-context-text",
        text: ch.summary ?? "(No chapter summary saved yet)"
      });
    }

    const statusHint = contentEl.createDiv({
      cls: "mr-inline-hint mr-hidden",
      text: "Review the summaries above, then click Unlock Chapter again to proceed."
    });
    statusHint.setAttr("aria-live", "polite");

    const actions = contentEl.createDiv({ cls: "mr-modal-actions" });
    const revealBtn = actions.createEl("button", {
      cls: "mr-btn mr-btn-secondary",
      text: "Reveal Prior Summaries"
    });
    revealBtn.setAttr("type", "button");

    const unlockBtn = actions.createEl("button", {
      cls: "mr-btn mr-btn-primary",
      text: `Unlock Chapter ${this.targetChapter}`
    });
    unlockBtn.setAttr("type", "button");

    revealBtn.addEventListener("click", () => {
      verifySection.removeClass("mr-hidden");
      revealBtn.disabled = true;
    });

    unlockBtn.addEventListener("click", () => {
      if (!ta.value.trim() && verifySection.hasClass("mr-hidden")) {
        verifySection.removeClass("mr-hidden");
        statusHint.removeClass("mr-hidden");
        revealBtn.disabled = true;
        return;
      }
      this.onUnlock();
      this.close();
    });

    window.setTimeout(() => ta.focus(), 30);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

// ─── Strategy 3c: 2-Hour Margin-Only Review Digest & Surprise Pop Quiz ───
export class ReviewDigestModal extends Modal {
  private titleText: string;
  private entries: DigestEntry[];
  private onJump: (notePath: string, line: number) => void;
  private onEdit?: (entry: DigestEntry) => void;
  private activeTab: "digest" | "quiz";
  private activeSymbol: MarginSymbol | "all" = "all";
  private hideSummaries = false;
  private currentQuiz: DigestEntry | null = null;
  private quizRevealed = false;

  constructor(
    app: App,
    titleText: string,
    entries: DigestEntry[],
    initialTab: "digest" | "quiz",
    onJump: (notePath: string, line: number) => void,
    onEdit?: (entry: DigestEntry) => void
  ) {
    super(app);
    this.titleText = titleText;
    this.entries = entries;
    this.activeTab = initialTab;
    this.onJump = onJump;
    this.onEdit = onEdit;
  }

  onOpen(): void {
    this.modalEl.addClass("mr-modal-shell");
    this.currentQuiz = pickPopQuizItem(this.entries);
    this.render();
  }

  private render(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("mr-modal");

    createModalHeader(
      contentEl,
      this.activeTab === "quiz" ? "help-circle" : "scroll-text",
      "Kaplan Rapid Review • No Rereading Needed",
      `${this.titleText} (${this.entries.length} margin ${this.entries.length === 1 ? "note" : "notes"})`,
      this.activeTab === "quiz"
        ? "Pop Quiz: pause, answer aloud in your own words, then reveal to check your summary and concrete example."
        : "Filter by quick symbol (★ Core, → Action, ? Verify) or skim your 1-sentence chain in 10 seconds."
    );

    // Segmented Tab Bar
    const tabBar = contentEl.createDiv({ cls: "mr-segmented" });
    tabBar.setAttr("role", "tablist");
    tabBar.setAttr("aria-label", "Review mode");

    const digestBtn = tabBar.createEl("button", { cls: "mr-seg-btn" });
    digestBtn.setAttr("type", "button");
    digestBtn.setAttr("role", "tab");
    digestBtn.setAttr("aria-selected", String(this.activeTab === "digest"));
    digestBtn.setText("Margin Digest");
    digestBtn.addEventListener("click", () => {
      this.activeTab = "digest";
      this.render();
    });

    const quizBtn = tabBar.createEl("button", { cls: "mr-seg-btn" });
    quizBtn.setAttr("type", "button");
    quizBtn.setAttr("role", "tab");
    quizBtn.setAttr("aria-selected", String(this.activeTab === "quiz"));
    quizBtn.setText("Pop Quiz (1 Question)");
    quizBtn.addEventListener("click", () => {
      this.activeTab = "quiz";
      if (!this.currentQuiz) this.currentQuiz = pickPopQuizItem(this.entries);
      this.render();
    });

    if (this.entries.length === 0) {
      contentEl.createEl("p", {
        cls: "mr-editorial-sub",
        text: "No [!margin] notes found in this scope yet."
      });
      return;
    }

    if (this.activeTab === "digest") {
      this.renderDigestTab(contentEl);
    } else {
      this.renderQuizTab(contentEl);
    }
  }

  private renderDigestTab(parent: HTMLElement): void {
    // 1-Tap Symbol Filter Pills
    const filterBar = parent.createDiv({ cls: "mr-symbol-bar" });
    filterBar.setAttr("role", "group");
    filterBar.setAttr("aria-label", "Filter digest by symbol");

    const allBtn = filterBar.createEl("button", { cls: "mr-symbol-chip" });
    allBtn.setAttr("type", "button");
    allBtn.setAttr("aria-pressed", String(this.activeSymbol === "all"));
    allBtn.setText(`All (${this.entries.length})`);
    allBtn.addEventListener("click", () => {
      this.activeSymbol = "all";
      this.render();
    });

    for (const meta of MARGIN_SYMBOLS) {
      const count = filterDigestBySymbol(this.entries, meta.symbol).length;
      const btn = filterBar.createEl("button", { cls: "mr-symbol-chip" });
      btn.setAttr("type", "button");
      btn.setAttr("title", `${meta.symbol} ${meta.label} — ${meta.hint}`);
      btn.setAttr("aria-pressed", String(this.activeSymbol === meta.symbol));
      btn.createSpan({ cls: "mr-symbol-glyph", text: meta.symbol });
      btn.createSpan({ cls: "mr-symbol-name", text: `${meta.label} (${count})` });
      btn.addEventListener("click", () => {
        this.activeSymbol = this.activeSymbol === meta.symbol ? "all" : meta.symbol;
        this.render();
      });
    }

    const visibleEntries = filterDigestBySymbol(this.entries, this.activeSymbol);

    const toolbar = parent.createDiv({ cls: "mr-digest-toolbar" });
    const hideBtn = toolbar.createEl("button", {
      cls: "mr-btn mr-btn-secondary",
      text: this.hideSummaries ? "Show All Summaries" : "Self-Test: Hide Summaries"
    });
    hideBtn.setAttr("type", "button");
    hideBtn.addEventListener("click", () => {
      this.hideSummaries = !this.hideSummaries;
      this.render();
    });

    const copyBtn = toolbar.createEl("button", {
      cls: "mr-btn mr-btn-primary",
      text: this.activeSymbol === "all" ? "Copy Digest as Markdown" : `Copy ${this.activeSymbol} as Markdown`
    });
    copyBtn.setAttr("type", "button");
    copyBtn.addEventListener("click", async () => {
      const titleSuffix = this.activeSymbol === "all" ? this.titleText : `${this.titleText} (${this.activeSymbol})`;
      const md = formatDigestMarkdown(titleSuffix, visibleEntries);
      try {
        await navigator.clipboard.writeText(md);
        new Notice("Copied Margin Digest as Markdown to clipboard.");
      } catch {
        new Notice("Could not access clipboard.");
      }
    });

    if (visibleEntries.length === 0) {
      parent.createEl("p", {
        cls: "mr-editorial-sub",
        text: `No margin notes tagged with ${this.activeSymbol} yet.`
      });
      return;
    }

    const list = parent.createDiv({ cls: "mr-digest-list" });
    let lastSection = "";

    for (const entry of visibleEntries) {
      if (entry.section && entry.section !== lastSection) {
        lastSection = entry.section;
        list.createEl("h4", { cls: "mr-section-title", text: entry.section });
      }

      const item = list.createDiv({ cls: "mr-digest-item" });
      const top = item.createDiv({ cls: "mr-digest-item-head" });
      const titleWrap = top.createDiv({ cls: "mr-title-with-sym" });
      if (entry.block.symbol) {
        titleWrap.createSpan({ cls: "mr-sym-badge", text: entry.block.symbol });
      }
      titleWrap.createSpan({ cls: "mr-context-tag", text: entry.block.title });

      const actionsWrap = top.createDiv({ cls: "mr-item-actions" });
      if (this.onEdit) {
        const editBtn = actionsWrap.createEl("button", { cls: "mr-mini-btn mr-icon-mini-btn" });
        editBtn.setAttr("type", "button");
        editBtn.setAttr("aria-label", "Edit margin note");
        editBtn.setAttr("title", "Edit margin note");
        setIcon(editBtn, "pencil");
        editBtn.addEventListener("click", () => {
          this.close();
          this.onEdit?.(entry);
        });
      }

      const jumpBtn = actionsWrap.createEl("button", { cls: "mr-mini-btn", text: "Jump" });
      jumpBtn.setAttr("type", "button");
      jumpBtn.addEventListener("click", () => {
        this.close();
        this.onJump(entry.notePath, entry.block.startLine);
      });

      const body = item.createDiv({
        cls: `mr-digest-body${this.hideSummaries ? " is-masked" : ""}`
      });
      if (this.hideSummaries) {
        const flipMask = () => body.toggleClass("is-masked", !body.hasClass("is-masked"));
        body.setAttr("tabindex", "0");
        body.setAttr("title", "Click or press Enter/Space to reveal");
        body.addEventListener("click", flipMask);
        body.addEventListener("keydown", (ev: KeyboardEvent) => {
          if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            flipMask();
          }
        });
      }

      if (entry.block.cumulative) {
        body.createDiv({ cls: "mr-timeline-cum", text: `Rollup: ${entry.block.cumulative}` });
      }
      body.createDiv({ cls: "mr-timeline-cur", text: entry.block.current });
      if (entry.block.example) {
        body.createDiv({ cls: "mr-digest-example", text: `Example: ${entry.block.example}` });
      }
    }
  }

  private renderQuizTab(parent: HTMLElement): void {
    const item = this.currentQuiz;
    if (!item) return;

    const card = parent.createDiv({ cls: "mr-quiz-card" });
    const symPrefix = item.block.symbol ? `${item.block.symbol} ` : "";
    card.createSpan({
      cls: "mr-kicker-text",
      text: `${item.section} • ${symPrefix}${item.block.title}`
    });

    const prompt =
      item.block.question ||
      `Without looking at the text, explain aloud the core idea of "${item.block.title}" (${item.section}).`;
    card.createEl("h3", { cls: "mr-quiz-prompt", text: prompt });

    if (!this.quizRevealed) {
      card.createEl("p", {
        cls: "mr-editorial-sub",
        text: "Pause for 10 seconds and say your answer out loud—including a concrete everyday example if you remember one."
      });
    } else {
      const ans = card.createDiv({ cls: "mr-quiz-answer" });
      if (item.block.cumulative) {
        ans.createDiv({ cls: "mr-timeline-cum", text: `Cumulative: ${item.block.cumulative}` });
      }
      ans.createDiv({ cls: "mr-timeline-cur", text: item.block.current });
      if (item.block.example) {
        ans.createDiv({ cls: "mr-digest-example", text: `Example: ${item.block.example}` });
      }
      if (item.block.reflection) {
        ans.createDiv({ cls: "mr-timeline-ref", text: `Reflection: ${item.block.reflection}` });
      }
    }

    const actions = parent.createDiv({ cls: "mr-modal-actions" });
    const jumpBtn = actions.createEl("button", { cls: "mr-btn mr-btn-ghost", text: "Open Source Note" });
    jumpBtn.setAttr("type", "button");
    jumpBtn.addEventListener("click", () => {
      this.close();
      this.onJump(item.notePath, item.block.startLine);
    });

    if (!this.quizRevealed) {
      const revealBtn = actions.createEl("button", {
        cls: "mr-btn mr-btn-primary",
        text: "Reveal Answer"
      });
      revealBtn.setAttr("type", "button");
      revealBtn.addEventListener("click", () => {
        this.quizRevealed = true;
        this.render();
      });
    } else {
      const nextBtn = actions.createEl("button", {
        cls: "mr-btn mr-btn-primary",
        text: "Next Pop Quiz Question"
      });
      nextBtn.setAttr("type", "button");
      nextBtn.addEventListener("click", () => {
        this.currentQuiz = pickPopQuizItem(this.entries, item.key);
        this.quizRevealed = false;
        this.render();
      });
    }
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
