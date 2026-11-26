import { App, Modal, setIcon } from "obsidian";
import {
  countWords,
  formatMarginCallout,
  type ChapterGroup,
  type FormatMarginInput,
  type MarginBlock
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

// ─── Strategy 2: Editorial Marginalia Capture Modal ───
export class AddMarginaliaModal extends Modal {
  private priorBlocks: MarginBlock[];
  private onSubmit: (calloutMarkdown: string) => void;

  constructor(app: App, priorBlocks: MarginBlock[], onSubmit: (calloutMarkdown: string) => void) {
    super(app);
    this.priorBlocks = priorBlocks;
    this.onSubmit = onSubmit;
  }

  onOpen(): void {
    const { contentEl, modalEl } = this;
    modalEl.addClass("mr-modal-shell");
    contentEl.empty();
    contentEl.addClass("mr-modal");

    const nextIndex = this.priorBlocks.length + 1;
    const needsCumulative = this.priorBlocks.length >= 2;

    createModalHeader(
      contentEl,
      "feather",
      `Strategy 2 • Jeffrey Kaplan Method`,
      `Margin Note — Paragraph ${nextIndex}`,
      needsCumulative
        ? `Merge Paragraphs 1–${nextIndex - 1} into one sentence, then distill Paragraph ${nextIndex} in one sentence.`
        : "Pause 30 seconds to compress the core idea into your own words and free working memory."
    );

    // Accessible focusable error summary (ui-ux-pro-max WCAG form validation rule)
    const errorBanner = contentEl.createDiv({ cls: "mr-error-summary mr-hidden" });
    errorBanner.setAttr("role", "alert");
    errorBanner.setAttr("tabindex", "-1");

    // Collapsible prior notes context drawer
    if (this.priorBlocks.length > 0) {
      const details = contentEl.createEl("details", { cls: "mr-context-drawer" });
      if (needsCumulative) details.open = true;
      const summary = details.createEl("summary", {
        cls: "mr-context-summary",
        text: `Prior margin notes (${this.priorBlocks.length}) — review to condense`
      });
      summary.setAttr("aria-label", `Review ${this.priorBlocks.length} prior margin notes`);
      const list = details.createDiv({ cls: "mr-context-list" });
      for (const b of this.priorBlocks.slice(-5)) {
        const item = list.createDiv({ cls: "mr-context-item" });
        item.createSpan({ cls: "mr-context-tag", text: b.title });
        const body = b.cumulative ? `${b.cumulative} → ${b.current}` : b.current;
        item.createSpan({ cls: "mr-context-text", text: body });
      }
    }

    const form = contentEl.createDiv({ cls: "mr-editorial-form" });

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
    titleInput.value = `Paragraph ${nextIndex}`;
    titleInput.placeholder = "e.g. Paragraph 3, 07:45, Page 72";

    let cumInput: HTMLTextAreaElement | null = null;
    if (needsCumulative) {
      const cumGroup = form.createDiv({ cls: "mr-field-card" });
      const cumHead = cumGroup.createDiv({ cls: "mr-field-head" });
      const cumLabel = cumHead.createEl("label", {
        cls: "mr-field-label",
        text: `Sentence 1 • Cumulative Rollup (1–${nextIndex - 1})`
      });
      cumLabel.setAttr("for", "mr-input-cum");
      const cumCount = cumHead.createSpan({ cls: "mr-word-counter", text: "0 words" });

      cumInput = cumGroup.createEl("textarea", { cls: "mr-editorial-textarea" });
      cumInput.id = "mr-input-cum";
      cumInput.rows = 2;
      cumInput.placeholder =
        "Condense all previous margin summaries into a single cohesive sentence...";
      attachAutoGrow(cumInput);
      cumInput.addEventListener("input", () => {
        const w = countWords(cumInput!.value);
        cumCount.setText(`${w} ${w === 1 ? "word" : "words"}`);
        cumCount.toggleClass("is-warn", w > 38);
      });
    }

    // Required Current Paragraph Summary
    const curGroup = form.createDiv({ cls: "mr-field-card is-primary-card" });
    const curHead = curGroup.createDiv({ cls: "mr-field-head" });
    const curLabel = curHead.createEl("label", {
      cls: "mr-field-label",
      text: needsCumulative
        ? `Sentence 2 • Current Paragraph ${nextIndex} (Required)`
        : `Core Summary • Paragraph ${nextIndex} (Required)`
    });
    curLabel.setAttr("for", "mr-input-current");
    const curCount = curHead.createSpan({ cls: "mr-word-counter", text: "0 words" });

    const curInput = curGroup.createEl("textarea", { cls: "mr-editorial-textarea" });
    curInput.id = "mr-input-current";
    curInput.rows = 2;
    curInput.placeholder =
      "Distill the 5–10 sentences you just read into one sharp sentence or keyword chain...";
    curInput.setAttr("aria-describedby", "mr-current-error");
    attachAutoGrow(curInput);

    const curInlineErr = curGroup.createDiv({
      cls: "mr-inline-error mr-hidden"
    });
    curInlineErr.id = "mr-current-error";

    curInput.addEventListener("input", () => {
      const w = countWords(curInput.value);
      curCount.setText(`${w} ${w === 1 ? "word" : "words"}`);
      curCount.toggleClass("is-warn", w > 35);
      if (w > 0) {
        curGroup.removeClass("has-error");
        curInlineErr.addClass("mr-hidden");
        errorBanner.addClass("mr-hidden");
      }
    });

    // Optional Collapsible / Clean Secondary Prompts (Reflection + Anki Question)
    const extrasGrid = form.createDiv({ cls: "mr-extras-stack" });

    const refGroup = extrasGrid.createDiv({ cls: "mr-field-card" });
    const refLabel = refGroup.createEl("label", {
      cls: "mr-field-label",
      text: "Dialogue with the Author — Reflection / Critique (Optional)"
    });
    refLabel.setAttr("for", "mr-input-ref");
    const refInput = refGroup.createEl("textarea", { cls: "mr-editorial-textarea" });
    refInput.id = "mr-input-ref";
    refInput.rows = 2;
    refInput.placeholder = "Do you agree or disagree? Connect this idea to your own life or another thinker...";
    attachAutoGrow(refInput);

    const qGroup = extrasGrid.createDiv({ cls: "mr-field-card" });
    const qLabel = qGroup.createEl("label", {
      cls: "mr-field-label",
      text: "Anki Front-Card Prompt (Optional)"
    });
    qLabel.setAttr("for", "mr-input-q");
    const qInput = qGroup.createEl("textarea", { cls: "mr-editorial-textarea" });
    qInput.id = "mr-input-q";
    qInput.rows = 2;
    qInput.placeholder = "Write a question that forces your future self to recall this summary...";
    attachAutoGrow(qInput);

    const submit = () => {
      if (!curInput.value.trim()) {
        const msg = "Summarize the current paragraph in at least one sentence or keyword phrase before saving.";
        errorBanner.empty();
        errorBanner.removeClass("mr-hidden");
        const errLink = errorBanner.createEl("a", {
          cls: "mr-error-link",
          text: msg,
          href: "#mr-input-current"
        });
        errLink.addEventListener("click", (ev) => {
          ev.preventDefault();
          curInput.focus();
        });
        curGroup.addClass("has-error");
        curInlineErr.setText(msg);
        curInlineErr.removeClass("mr-hidden");
        errorBanner.focus();
        return;
      }

      const payload: FormatMarginInput = {
        index: nextIndex,
        title: titleInput.value,
        cumulative: cumInput?.value ?? "",
        current: curInput.value,
        reflection: refInput.value,
        question: qInput.value
      };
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
    [titleInput, cumInput, curInput, refInput, qInput].forEach((el) => {
      if (el) bindShortcut(el);
    });

    const footer = contentEl.createDiv({ cls: "mr-modal-footer" });
    footer.createSpan({ cls: "mr-kbd-hint", text: "Tip: Press Ctrl/Cmd + Enter to insert" });

    const actions = footer.createDiv({ cls: "mr-modal-actions" });
    const cancelBtn = actions.createEl("button", { cls: "mr-btn mr-btn-ghost", text: "Cancel" });
    cancelBtn.setAttr("type", "button");
    cancelBtn.addEventListener("click", () => this.close());

    const saveBtn = actions.createEl("button", {
      cls: "mr-btn mr-btn-primary",
      text: "Insert [!margin]"
    });
    saveBtn.setAttr("type", "button");
    saveBtn.addEventListener("click", submit);

    window.setTimeout(() => (cumInput ?? curInput).focus(), 30);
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
