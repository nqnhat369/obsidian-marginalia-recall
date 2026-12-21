import { App, Modal, Notice, Platform, setIcon } from "obsidian";
import {
  computeAnchorFingerprint,
  computeCopyOverlap,
  COPY_THRESHOLD,
  countSentences,
  countWords,
  defaultLocationLabel,
  filterDigestBySymbol,
  formatDigestMarkdown,
  formatMarginCallout,
  formatRollupLabel,
  formatRollupRange,
  getRollupSources,
  isClusterBoundary,
  MARGIN_SYMBOLS,
  normalizeNfc,
  pickPopQuizItem,
  quizStateKey,
  type ChapterGroup,
  type DigestEntry,
  type FormatMarginInput,
  type MarginBlock,
  type MarginComposerDraft,
  type MarginSymbol,
  type QuizRecallState,
  validateMarginDraft
} from "./core";

export function isImeComposing(ev: KeyboardEvent): boolean {
  return ev.isComposing || ev.keyCode === 229;
}

export function attachAutoGrow(ta: HTMLTextAreaElement, maxPx = 260): void {
  let rafId = 0;
  let composing = false;
  const measure = () => {
    rafId = 0;
    if (!ta.isConnected || composing) return;
    ta.style.height = "auto";
    ta.style.height = `${Math.min(Math.max(ta.scrollHeight, 46), maxPx)}px`;
    ta.style.overflowY = ta.scrollHeight > maxPx ? "auto" : "hidden";
  };
  const schedule = () => {
    if (composing) return;
    if (!rafId) rafId = window.requestAnimationFrame(measure);
  };
  ta.addClass("mr-autogrow");
  ta.addEventListener("compositionstart", () => {
    composing = true;
  });
  ta.addEventListener("compositionend", () => {
    composing = false;
    schedule();
  });
  ta.addEventListener("input", schedule);
  window.setTimeout(schedule, 0);
}

export function shortcutModLabel(): string {
  return Platform.isMacOS ? "⌘" : "Ctrl ";
}

export function createKbd(parent: HTMLElement, text: string, extraCls = ""): HTMLElement {
  return parent.createEl("kbd", { cls: extraCls ? `mr-kbd ${extraCls}` : "mr-kbd", text });
}

export interface SymbolPickerHandle {
  setSymbol: (sym: MarginSymbol | undefined) => void;
}

export function renderSymbolPicker(
  parent: HTMLElement,
  initial: MarginSymbol | undefined,
  onChange: (symbol: MarginSymbol | undefined) => void,
  compact = false
): SymbolPickerHandle {
  let active = initial;
  const bar = parent.createDiv({
    cls: compact ? "mr-symbol-bar is-segmented is-compact" : "mr-symbol-bar is-segmented"
  });
  bar.setAttr("role", "group");
  bar.setAttr("aria-label", "Quick margin symbol");

  const buttons: Array<{ symbol: MarginSymbol; btn: HTMLButtonElement }> = [];
  const syncUI = () => {
    for (const item of buttons) {
      item.btn.setAttr("aria-pressed", String(active === item.symbol));
    }
  };

  MARGIN_SYMBOLS.forEach((meta, idx) => {
    const btn = bar.createEl("button", { cls: "mr-symbol-chip" });
    btn.setAttr("type", "button");
    btn.setAttr("title", `${meta.symbol} ${meta.label} (Alt+${idx + 1}) — ${meta.hint}`);
    btn.setAttr("aria-label", `${meta.symbol} ${meta.label}`);
    btn.setAttr("aria-pressed", String(active === meta.symbol));
    btn.createSpan({ cls: "mr-symbol-glyph", text: meta.symbol });
    if (!compact) {
      btn.createSpan({ cls: "mr-symbol-name", text: meta.label });
    }

    btn.addEventListener("click", () => {
      active = active === meta.symbol ? undefined : meta.symbol;
      syncUI();
      onChange(active);
    });
    buttons.push({ symbol: meta.symbol, btn });
  });

  return {
    setSymbol: (sym: MarginSymbol | undefined) => {
      active = sym;
      syncUI();
    }
  };
}

export function renderKaplanGuideBox(parent: HTMLElement, hidden = false): HTMLElement {
  const box = parent.createDiv({ cls: hidden ? "mr-guide-box mr-hidden" : "mr-guide-box" });
  box.createDiv({ cls: "mr-guide-head", text: "Kaplan method & quick symbols" });
  const grid = box.createDiv({ cls: "mr-guide-grid" });
  const items: Array<[string, string]> = [
    ["Summary *", "One sentence in your own words. Copying the source skips recall."],
    ["Rollup (optional)", "Under '+ Context' (required on P3, P5… only in Strict mode). Written from original summaries."],
    ["Example", "Concrete everyday example to anchor memory."],
    ["Takeaway", "Personal connection, doubt, or lesson learned."],
    ["Q", "Front-of-card recall prompt for Pop Quiz & Anki."],
    ["Symbols", "★ Core · ? Verify · ! Insight · → Action · e.g. Example"]
  ];
  for (const [lead, body] of items) {
    const card = grid.createDiv({ cls: "mr-guide-item" });
    card.createSpan({ cls: "mr-guide-lead", text: lead });
    card.createSpan({ cls: "mr-guide-desc", text: body });
  }

  const mod = Platform.isMacOS ? "⌘" : "Ctrl";
  const shortcutsHead = box.createDiv({ cls: "mr-guide-subhead", text: "Keyboard shortcuts" });
  shortcutsHead.setAttr("role", "heading");
  shortcutsHead.setAttr("aria-level", "4");
  const scGrid = box.createDiv({ cls: "mr-guide-shortcuts" });
  const shortcuts: Array<[string, string]> = [
    [`${mod}+↵`, `Save margin (${mod}+Shift+↵ overrides Strict mode)`],
    ["Alt+1..5", "Pick symbol (★ ? ! → e.g.)"],
    ["Alt+M", "Toggle + Context"],
    ["Esc", "Collapse empty + Context, then return focus to note"],
    ["Prefixes", "Start Summary with * , ? , ! , - , or eg: to auto-pick symbol"]
  ];
  for (const [keys, desc] of shortcuts) {
    const row = scGrid.createDiv({ cls: "mr-guide-shortcut-row" });
    row.createEl("span", { cls: "mr-guide-key", text: keys });
    row.createSpan({ cls: "mr-guide-desc", text: desc });
  }
  return box;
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

// ─── Strategy 1: Focus Session Studio (SVG Ring + 3-Phase Huberman Sigh + Audio Chimes) ───
export class FocusSessionModal extends Modal {
  private gazeSeconds: number;
  private sighTotal: number;
  private timerId: number | null = null;
  private rafId: number | null = null;
  private onFinish?: () => void;
  private soundEnabled: boolean;
  private onToggleSound?: (enabled: boolean) => void;
  private onVisibilityChange?: (open: boolean) => void;
  private audioCtx: AudioContext | null = null;

  constructor(
    app: App,
    gazeSeconds: number,
    sighTotal: number,
    onFinish?: () => void,
    soundEnabled = true,
    onToggleSound?: (enabled: boolean) => void,
    onVisibilityChange?: (open: boolean) => void
  ) {
    super(app);
    this.gazeSeconds = gazeSeconds;
    this.sighTotal = sighTotal;
    this.onFinish = onFinish;
    this.soundEnabled = soundEnabled;
    this.onToggleSound = onToggleSound;
    this.onVisibilityChange = onVisibilityChange;
  }

  private playChime(kind: "gaze-done" | "inhale-1" | "inhale-2" | "exhale" | "all-done"): void {
    if (!this.soundEnabled) return;
    try {
      const AudioCtor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) return;
      if (!this.audioCtx) {
        this.audioCtx = new AudioCtor();
      }
      const ctx = this.audioCtx;
      if (ctx.state === "suspended") {
        void ctx.resume();
      }

      const playTone = (freq: number, delaySec: number, durationSec: number, gainPeak = 0.065) => {
        const start = ctx.currentTime + delaySec;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(gainPeak, start + 0.025);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + durationSec);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + durationSec + 0.02);
      };

      if (kind === "gaze-done") {
        playTone(523.25, 0, 0.32, 0.07);
        playTone(659.25, 0.14, 0.42, 0.07);
      } else if (kind === "inhale-1") {
        playTone(392.0, 0, 0.28, 0.055);
      } else if (kind === "inhale-2") {
        playTone(493.88, 0, 0.22, 0.06);
      } else if (kind === "exhale") {
        playTone(329.63, 0, 0.48, 0.055);
      } else if (kind === "all-done") {
        playTone(440.0, 0, 0.28, 0.065);
        playTone(554.37, 0.12, 0.32, 0.065);
        playTone(659.25, 0.24, 0.5, 0.07);
      }
    } catch {
      // Silent fallback if Web Audio is blocked or unavailable
    }
  }

  onOpen(): void {
    this.onVisibilityChange?.(true);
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

    const soundBtn = stage.createEl("button", { cls: "mr-focus-sound-btn" });
    soundBtn.setAttr("type", "button");
    const syncSoundButton = () => {
      soundBtn.empty();
      soundBtn.setAttr("aria-pressed", String(this.soundEnabled));
      soundBtn.setAttr(
        "aria-label",
        this.soundEnabled ? "Mute focus audio chimes" : "Enable focus audio chimes"
      );
      soundBtn.setAttr(
        "title",
        this.soundEnabled ? "Audio cues on (click to mute)" : "Audio cues muted (click to enable)"
      );
      const ic = soundBtn.createSpan({ cls: "mr-btn-icon" });
      ic.setAttr("aria-hidden", "true");
      setIcon(ic, this.soundEnabled ? "volume-2" : "volume-x");
      soundBtn.createSpan({ text: this.soundEnabled ? "Chimes on" : "Muted" });
    };
    syncSoundButton();
    soundBtn.addEventListener("click", () => {
      this.soundEnabled = !this.soundEnabled;
      syncSoundButton();
      this.onToggleSound?.(this.soundEnabled);
    });

    const ringContainer = stage.createDiv({ cls: "mr-ring-wrap" });

    const svgNS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("viewBox", "0 0 160 160");
    svg.setAttribute("class", "mr-ring-svg");
    svg.setAttribute("aria-hidden", "true");

    const radius = 70;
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
      text: "Ready when you are"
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

    const actions = contentEl.createDiv({ cls: "mr-focus-actions" });
    const primaryRow = actions.createDiv({ cls: "mr-focus-primary-row" });
    const gazeBtn = primaryRow.createEl("button", {
      cls: "mr-btn mr-btn-primary",
      text: `Start ${this.gazeSeconds}s gaze`
    });
    gazeBtn.setAttr("type", "button");

    const sighBtn = primaryRow.createEl("button", {
      cls: "mr-btn mr-btn-secondary",
      text: `Physiological sigh (${this.sighTotal}×)`
    });
    sighBtn.setAttr("type", "button");

    const beginBtn = actions.createEl("button", {
      cls: "mr-btn mr-btn-ghost",
      text: "Skip to reading"
    });
    beginBtn.setAttr("type", "button");

    const setRingProgress = (fraction: number) => {
      const clamped = Math.max(0, Math.min(1, fraction));
      progressCircle.style.strokeDashoffset = `${circumference * (1 - clamped)}`;
    };

    const totalMs = this.gazeSeconds * 1000;
    let gazeElapsed = 0;
    let gazeRunning = false;

    gazeBtn.addEventListener("click", () => {
      if (gazeRunning) {
        this.clearTimers();
        gazeRunning = false;
        dot.removeClass("is-gazing");
        gazeBtn.setText("Resume gaze");
        phaseDisplay.setText("Paused. Click Resume gaze to continue.");
        return;
      }

      this.clearTimers();
      if (gazeElapsed >= totalMs) gazeElapsed = 0;
      gazeRunning = true;
      halo.className = "mr-breath-halo";
      dot.className = "mr-focus-dot is-gazing";
      pillEls.forEach((p) => p.removeClass("is-active", "is-done"));
      gazeBtn.setText("Pause");

      const startTs = performance.now() - gazeElapsed;
      phaseDisplay.setText("Hold your gaze steady on the center dot...");

      const tick = (now: number) => {
        gazeElapsed = now - startTs;
        const remainingSec = Math.max(0, Math.ceil((totalMs - gazeElapsed) / 1000));
        timerDisplay.setText(`${remainingSec}s`);
        setRingProgress(1 - gazeElapsed / totalMs);

        if (gazeElapsed < totalMs) {
          this.rafId = window.requestAnimationFrame(tick);
        } else {
          gazeRunning = false;
          dot.removeClass("is-gazing");
          setRingProgress(1);
          timerDisplay.setText("Done");
          gazeBtn.setText(`Restart ${this.gazeSeconds}s gaze`);
          phaseDisplay.setText("Gaze complete. Continue with the sighs, or begin reading.");
          this.playChime("gaze-done");
          sighBtn.focus();
        }
      };
      this.rafId = window.requestAnimationFrame(tick);
    });

    sighBtn.addEventListener("click", () => {
      gazeRunning = false;
      gazeElapsed = 0;
      gazeBtn.setText(`Start ${this.gazeSeconds}s gaze`);
      this.clearTimers();
      dot.className = "mr-focus-dot";
      pillEls.forEach((p) => p.removeClass("is-active", "is-done"));
      let cycle = 0;

      const runCycle = () => {
        if (cycle >= this.sighTotal) {
          halo.className = "mr-breath-halo";
          setRingProgress(1);
          timerDisplay.setText("Calm");
          phaseDisplay.setText("Breaths complete. Settle in and begin reading.");
          this.playChime("all-done");
          beginBtn.setText("Begin deep reading");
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
        this.playChime("inhale-1");

        this.timerId = window.setTimeout(() => {
          // Phase 2: Short top-up nasal inhale (1.3s)
          phaseDisplay.setText("2/3 • Sharp top-up inhale through your nose (no pause)!");
          halo.className = "mr-breath-halo is-inhale-2";
          this.playChime("inhale-2");

          this.timerId = window.setTimeout(() => {
            // Phase 3: Extended mouth exhale (4.8s)
            phaseDisplay.setText("3/3 • Long, slow exhale through your mouth until lungs empty...");
            halo.className = "mr-breath-halo is-exhale";
            this.playChime("exhale");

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
    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
    this.onVisibilityChange?.(false);
    this.contentEl.empty();
  }
}

export interface CaptureModalOptions {
  strictKaplan?: boolean;
  sourceParagraph?: string;
  sourceFromSelection?: boolean;
  existingTitles?: string[];
  initialBlock?: MarginBlock;
  onSubmitPayload?: (payload: FormatMarginInput) => void | boolean | Promise<void | boolean>;
  initialDraft?: MarginComposerDraft;
  onDraftChange?: (draft: MarginComposerDraft | null) => void;
  onClose?: () => void;
}

// ─── Strategy 2: Editorial Marginalia Capture Modal ───
export class AddMarginaliaModal extends Modal {
  private priorBlocks: MarginBlock[];
  private onSubmit: (calloutMarkdown: string) => void | boolean | Promise<void | boolean>;
  private options: CaptureModalOptions;
  private savedDraftOnClose = false;
  private wasSubmitted = false;

  constructor(
    app: App,
    priorBlocks: MarginBlock[],
    onSubmit: (calloutMarkdown: string) => void | boolean | Promise<void | boolean>,
    options: CaptureModalOptions = {}
  ) {
    super(app);
    this.priorBlocks = priorBlocks;
    this.onSubmit = onSubmit;
    this.options = options;
  }

  onOpen(): void {
    const { contentEl, modalEl } = this;
    modalEl.addClass("mr-modal-shell", "is-capture-modal");
    contentEl.empty();
    contentEl.addClass("mr-modal", "mr-capture-modal");

    const initial = this.options.initialBlock;
    const isEditing = Boolean(initial);
    const initialDraft = !isEditing ? this.options.initialDraft : undefined;
    const hasDraftContent = Boolean(
      initialDraft &&
        (initialDraft.symbol ||
          initialDraft.title ||
          initialDraft.cumulative.trim() ||
          initialDraft.current.trim() ||
          initialDraft.example.trim() ||
          initialDraft.reflection.trim() ||
          initialDraft.question.trim())
    );
    const nextIndex = initial ? initial.index : this.priorBlocks.length + 1;
    const strict = Boolean(this.options.strictKaplan);
    const forceRollup = strict && isClusterBoundary(this.priorBlocks.length);
    const canOfferRollup = this.priorBlocks.length >= 2 && !forceRollup;
    const hasExistingRollup = Boolean(initial?.cumulative?.trim() || initialDraft?.cumulative.trim());
    const sourceParagraph = this.options.sourceParagraph ?? "";
    const rollupSources = getRollupSources(this.priorBlocks);
    const defaultTitle = defaultLocationLabel(
      nextIndex,
      sourceParagraph,
      this.options.existingTitles ?? this.priorBlocks.map((b) => b.title)
    );
    const rollupTitle = formatRollupLabel(rollupSources);

    const head = contentEl.createDiv({ cls: "mr-compact-head" });
    const headLeft = head.createDiv({ cls: "mr-compact-head-left" });
    const mark = headLeft.createSpan({ cls: "mr-compact-mark" });
    mark.setAttr("aria-hidden", "true");
    setIcon(mark, isEditing ? "pencil" : "pen-line");
    headLeft.createEl("h2", {
      cls: "mr-compact-title",
      text: isEditing ? "Edit margin" : "New margin"
    });
    if (strict) headLeft.createSpan({ cls: "mr-badge", text: "Strict" });
    if (this.options.sourceFromSelection && sourceParagraph) {
      headLeft.createSpan({ cls: "mr-source-pill", text: `Selection · ${countWords(sourceParagraph)}w` });
    }

    const helpBtn = head.createEl("button", { cls: "mr-help-btn", text: "?" });
    helpBtn.setAttr("type", "button");
    helpBtn.setAttr("aria-expanded", "false");
    helpBtn.setAttr("aria-label", "Quick guide: Kaplan method and symbols");
    helpBtn.setAttr("title", "Quick guide: Kaplan method and symbols");

    const body = contentEl.createDiv({ cls: "mr-capture-body" });
    const guideBox = renderKaplanGuideBox(body, true);
    helpBtn.addEventListener("click", () => {
      const open = guideBox.hasClass("mr-hidden");
      guideBox.toggleClass("mr-hidden", !open);
      helpBtn.setAttr("aria-expanded", String(open));
    });

    const errorBanner = body.createDiv({ cls: "mr-error-summary mr-hidden" });
    errorBanner.setAttr("role", "alert");
    errorBanner.setAttr("tabindex", "-1");

    const draftBarHost = body.createDiv();
    if (!isEditing && sourceParagraph) {
      const preview = body.createDiv({ cls: "mr-source-preview mr-source-preview-modal" });
      preview.createSpan({ cls: "mr-kicker-text", text: "Insert after this passage" });
      const previewText = preview.createDiv({
        cls: "mr-source-preview-text",
        text: normalizeNfc(sourceParagraph)
      });
      previewText.setAttr("title", normalizeNfc(sourceParagraph));
    }

    let selectedSymbol: MarginSymbol | undefined = initial?.symbol ?? initialDraft?.symbol;
    const metaRow = body.createDiv({ cls: "mr-meta-row" });
    let emitDraft = () => {};
    renderSymbolPicker(metaRow, selectedSymbol, (sym) => {
      selectedSymbol = sym;
      emitDraft();
    });

    const titleInput = metaRow.createEl("input", { cls: "mr-input-pill mr-loc-compact", type: "text" });
    titleInput.id = "mr-input-title";
    titleInput.value = initial?.title ?? (initialDraft?.title || defaultTitle);
    titleInput.setAttr("aria-label", "Location label");
    titleInput.addEventListener("input", () => emitDraft());

    const form = body.createDiv({ cls: "mr-editorial-form" });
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
      return { words, sentences, overlap };
    };

    const curGroup = form.createDiv({ cls: "mr-field-flat is-primary-field" });
    const curHead = curGroup.createDiv({ cls: "mr-field-head" });
    curHead.createEl("label", { cls: "mr-field-label is-primary-label", text: "Summary *" }).setAttr("for", "mr-input-current");
    const curCoach = curHead.createSpan({ cls: "mr-word-counter", text: "0w" });

    const curInput = curGroup.createEl("textarea", { cls: "mr-editorial-textarea mr-flat-textarea is-main-input" });
    curInput.id = "mr-input-current";
    curInput.rows = 3;
    curInput.placeholder = "Summarize the core idea in 1 sentence, in your own words...";
    curInput.value = initial?.current ?? initialDraft?.current ?? "";
    curInput.setAttr("aria-describedby", "mr-current-error");
    attachAutoGrow(curInput);
    if (curInput.value) updateCoach(curCoach, curInput.value, true);

    const curInlineErr = curGroup.createDiv({ cls: "mr-inline-error mr-hidden" });
    curInlineErr.id = "mr-current-error";

    curInput.addEventListener("input", () => {
      const { words } = updateCoach(curCoach, curInput.value, true);
      if (words > 0) {
        curGroup.removeClass("has-error");
        curInlineErr.addClass("mr-hidden");
        errorBanner.addClass("mr-hidden");
      }
      emitDraft();
    });

    const renderRollupSources = (parent: HTMLElement) => {
      if (rollupSources.length === 0) return;
      const box = parent.createDiv({ cls: "mr-rollup-sources" });
      box.createDiv({ cls: "mr-rollup-sources-head", text: "Original summaries (rewrite from these)" });
      for (const b of rollupSources) {
        const row = box.createDiv({ cls: "mr-merge-row" });
        row.createSpan({ cls: "mr-context-tag", text: normalizeNfc(b.title) });
        row.createSpan({ cls: "mr-context-text", text: normalizeNfc(b.current) });
      }
    };

    let cumInput: HTMLTextAreaElement | null = null;
    let cumGroup: HTMLElement | null = null;
    let cumCoachEl: HTMLElement | null = null;
    const buildRollupField = (parent: HTMLElement, isRequired: boolean): HTMLTextAreaElement => {
      const cumHead = parent.createDiv({ cls: "mr-field-head" });
      cumHead
        .createEl("label", { cls: "mr-field-label is-secondary-label", text: `${rollupTitle}${isRequired ? " *" : ""}` })
        .setAttr("for", "mr-input-cum");
      cumCoachEl = cumHead.createSpan({ cls: "mr-word-counter", text: "0w" });
      parent.createDiv({ cls: "mr-field-hint", text: "Combine the original summaries above into one connecting sentence." });
      renderRollupSources(parent);

      const ta = parent.createEl("textarea", { cls: "mr-editorial-textarea mr-flat-textarea" });
      ta.id = "mr-input-cum";
      ta.rows = 2;
      ta.placeholder = "Fuse the original summaries into 1 connecting sentence...";
      ta.value = initial?.cumulative ?? initialDraft?.cumulative ?? "";
      attachAutoGrow(ta);
      if (ta.value) updateCoach(cumCoachEl, ta.value, false);
      ta.addEventListener("input", () => {
        if (cumCoachEl) updateCoach(cumCoachEl, ta.value, false);
        parent.removeClass("has-error");
        errorBanner.addClass("mr-hidden");
        emitDraft();
      });
      return ta;
    };

    if (forceRollup) {
      cumGroup = form.createDiv({ cls: "mr-field-flat is-secondary-field" });
      cumInput = buildRollupField(cumGroup, true);
    }

    const showOptionalRollup = canOfferRollup || (!forceRollup && hasExistingRollup);
    const hasOptionalInitial = Boolean(
      (!forceRollup && hasExistingRollup) ||
        (initial?.example ?? initialDraft?.example ?? "").trim() ||
        (initial?.reflection ?? initialDraft?.reflection ?? "").trim() ||
        (initial?.question ?? initialDraft?.question ?? "").trim()
    );
    const moreWrap = form.createDiv({ cls: "mr-more-context" });
    const moreToggle = moreWrap.createEl("button", { cls: "mr-more-toggle" });
    moreToggle.setAttr("type", "button");
    moreToggle.setAttr("aria-expanded", String(hasOptionalInitial));
    const moreLabel = moreToggle.createSpan({ text: hasOptionalInitial ? "− More" : "+ More" });
    moreToggle.createSpan({
      cls: "mr-more-hint",
      text: showOptionalRollup ? "Rollup · Example · Takeaway · Anki Q" : "Example · Takeaway · Anki Q"
    });

    const morePanel = moreWrap.createDiv({
      cls: hasOptionalInitial ? "mr-more-panel is-open" : "mr-more-panel mr-hidden"
    });
    moreToggle.addEventListener("click", () => {
      const open = morePanel.hasClass("mr-hidden");
      morePanel.toggleClass("mr-hidden", !open);
      morePanel.toggleClass("is-open", open);
      moreLabel.setText(open ? "− More" : "+ More");
      moreToggle.setAttr("aria-expanded", String(open));
    });

    const pillBar = morePanel.createDiv({ cls: "mr-extra-pills" });
    const extrasGrid = morePanel.createDiv({ cls: "mr-extras-stack" });

    let resetCum: (() => void) | null = null;
    if (showOptionalRollup) {
      const cumPill = pillBar.createEl("button", { cls: "mr-extra-pill" });
      cumPill.setAttr("type", "button");
      const setCumPill = (active: boolean) => {
        cumPill.setText(`${active ? "−" : "+"} Rollup`);
        cumPill.setAttr("aria-pressed", String(active));
      };
      setCumPill(hasExistingRollup);

      cumGroup = extrasGrid.createDiv({
        cls: hasExistingRollup
          ? "mr-field-flat is-secondary-field mr-reveal-anim"
          : "mr-field-flat is-secondary-field mr-hidden"
      });
      cumInput = buildRollupField(cumGroup, false);
      cumPill.addEventListener("click", () => {
        const open = cumGroup!.hasClass("mr-hidden");
        cumGroup!.toggleClass("mr-hidden", !open);
        cumGroup!.toggleClass("mr-reveal-anim", open);
        setCumPill(open);
        if (open) cumInput?.focus();
      });
      resetCum = () => {
        if (cumInput) cumInput.value = "";
        if (cumCoachEl) updateCoach(cumCoachEl, "", false);
        cumGroup?.addClass("mr-hidden");
        cumGroup?.removeClass("has-error");
        setCumPill(false);
      };
    }

    const createProgressiveField = (
      pillName: string,
      labelText: string,
      id: string,
      initialVal: string,
      hint: string,
      placeholder: string
    ): { ta: HTMLTextAreaElement; reset: () => void } => {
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
      group.createEl("label", { cls: "mr-field-label is-secondary-label", text: labelText }).setAttr("for", id);
      group.createDiv({ cls: "mr-field-hint", text: hint });
      const ta = group.createEl("textarea", { cls: "mr-editorial-textarea mr-flat-textarea" });
      ta.id = id;
      ta.rows = 2;
      ta.placeholder = placeholder;
      ta.value = initialVal;
      attachAutoGrow(ta);
      ta.addEventListener("input", () => emitDraft());

      pill.addEventListener("click", () => {
        const open = group.hasClass("mr-hidden");
        group.toggleClass("mr-hidden", !open);
        group.toggleClass("mr-reveal-anim", open);
        setPill(open);
        if (open) ta.focus();
      });

      return {
        ta,
        reset: () => {
          ta.value = "";
          group.addClass("mr-hidden");
          setPill(false);
        }
      };
    };

    const exField = createProgressiveField(
      "Example",
      "Everyday example",
      "mr-input-example",
      initial?.example ?? initialDraft?.example ?? "",
      "Concrete everyday example to anchor memory.",
      "1 concrete everyday example..."
    );
    const refField = createProgressiveField(
      "Takeaway",
      "Personal takeaway",
      "mr-input-ref",
      initial?.reflection ?? initialDraft?.reflection ?? "",
      "Personal connection, doubt, or lesson learned.",
      "Your connection, doubt, or lesson..."
    );
    const qField = createProgressiveField(
      "Anki Q",
      "Recall question",
      "mr-input-q",
      initial?.question ?? initialDraft?.question ?? "",
      "Front-of-card prompt for Pop Quiz & Anki.",
      "Self-test prompt for Pop Quiz / Anki..."
    );
    const exInput = exField.ta;
    const refInput = refField.ta;
    const qInput = qField.ta;

    let submitted = false;
    emitDraft = () => {
      if (isEditing || submitted || !this.options.onDraftChange) return;
      const customTitle =
        titleInput.value.trim() && titleInput.value !== defaultTitle ? titleInput.value : undefined;
      const hasContent = Boolean(
        selectedSymbol ||
          customTitle ||
          (cumInput?.value ?? "").trim() ||
          curInput.value.trim() ||
          exInput.value.trim() ||
          refInput.value.trim() ||
          qInput.value.trim()
      );
      if (!hasContent) {
        this.savedDraftOnClose = false;
        this.options.onDraftChange(null);
        return;
      }
      this.savedDraftOnClose = true;
      this.options.onDraftChange({
        symbol: selectedSymbol,
        title: customTitle,
        cumulative: cumInput?.value ?? "",
        current: curInput.value,
        example: exInput.value,
        reflection: refInput.value,
        question: qInput.value,
        updatedAt: Date.now()
      });
    };

    if (hasDraftContent) {
      const draftBar = draftBarHost.createDiv({ cls: "mr-draft-bar" });
      draftBar.createSpan({ text: "Draft restored" });
      const discardBtn = draftBar.createEl("button", { cls: "mr-draft-discard", text: "Discard" });
      discardBtn.setAttr("type", "button");
      discardBtn.addEventListener("click", () => {
        selectedSymbol = undefined;
        metaRow.querySelectorAll<HTMLButtonElement>(".mr-symbol-chip").forEach((btn) => {
          btn.setAttr("aria-pressed", "false");
        });
        titleInput.value = defaultTitle;
        if (forceRollup && cumInput) {
          cumInput.value = "";
          if (cumCoachEl) updateCoach(cumCoachEl, "", false);
          cumGroup?.removeClass("has-error");
        } else {
          resetCum?.();
        }
        curInput.value = "";
        updateCoach(curCoach, "", true);
        curGroup.removeClass("has-error");
        curInlineErr.addClass("mr-hidden");
        errorBanner.addClass("mr-hidden");
        exField.reset();
        refField.reset();
        qField.reset();
        draftBar.remove();
        this.savedDraftOnClose = false;
        this.options.onDraftChange?.(null);
        curInput.focus();
      });
    }

    let submitFn: (forceOverride?: boolean) => void = () => {};
    const showError = (
      msg: string,
      targetEl: HTMLElement,
      fieldCard?: HTMLElement | null,
      allowStrictOverride = false
    ) => {
      errorBanner.empty();
      errorBanner.removeClass("mr-hidden");
      const errLink = errorBanner.createEl("a", { cls: "mr-error-link", text: msg, href: `#${targetEl.id}` });
      errLink.addEventListener("click", (ev) => {
        ev.preventDefault();
        targetEl.focus();
      });
      if (allowStrictOverride) {
        const overrideBtn = errorBanner.createEl("button", {
          cls: "mr-override-btn",
          text: "Save anyway (Ctrl+Shift+Enter)"
        });
        overrideBtn.setAttr("type", "button");
        overrideBtn.addEventListener("click", () => submitFn(true));
      }
      fieldCard?.addClass("has-error");
      if (targetEl === curInput) {
        curInlineErr.setText(msg);
        curInlineErr.removeClass("mr-hidden");
      }
      errorBanner.focus();
    };

    let submitting = false;
    let saveBtn: HTMLButtonElement | null = null;
    const defaultSaveLabel = isEditing ? "Update margin" : "Save margin";
    const submit = async (forceOverride = false) => {
      if (submitting || submitted) return;
      const err = validateMarginDraft({
        cumulative: cumInput?.value ?? "",
        current: curInput.value,
        needsCumulative: forceRollup,
        strict,
        sourceParagraph,
        forceOverride
      });
      if (err) {
        const allowOverride = strict && curInput.value.trim().length > 0;
        if (err.field === "cumulative" && cumInput) {
          showError(err.message, cumInput, cumGroup, allowOverride);
        } else {
          showError(err.message, curInput, curGroup, allowOverride);
        }
        return;
      }

      submitting = true;
      if (saveBtn) {
        saveBtn.disabled = true;
        saveBtn.setText("Saving...");
      }

      const payload: FormatMarginInput = {
        index: nextIndex,
        title: titleInput.value,
        symbol: selectedSymbol,
        cumulative: cumInput?.value ?? "",
        cumulativeRange: formatRollupRange(rollupSources),
        current: curInput.value,
        example: exInput.value,
        reflection: refInput.value,
        question: qInput.value,
        ankiId: initial?.ankiId,
        anchorFingerprint:
          initial?.anchorFingerprint ??
          (sourceParagraph ? computeAnchorFingerprint(sourceParagraph) : undefined)
      };
      try {
        const res = this.options.onSubmitPayload
          ? await this.options.onSubmitPayload(payload)
          : await this.onSubmit(formatMarginCallout(payload));
        if (res === false) {
          submitting = false;
          if (saveBtn) {
            saveBtn.disabled = false;
            saveBtn.setText(defaultSaveLabel);
          }
          return;
        }
        submitted = true;
        this.wasSubmitted = true;
        this.savedDraftOnClose = false;
        this.options.onDraftChange?.(null);
        this.close();
      } catch {
        submitting = false;
        if (saveBtn) {
          saveBtn.disabled = false;
          saveBtn.setText(defaultSaveLabel);
        }
        new Notice("Could not save the margin note. Your draft is still open — try again.");
      }
    };
    submitFn = (force) => {
      void submit(force);
    };

    const bindShortcut = (el: HTMLElement) => {
      el.addEventListener("keydown", (ev: KeyboardEvent) => {
        if (isImeComposing(ev)) return;
        if ((ev.ctrlKey || ev.metaKey) && ev.key === "Enter") {
          ev.preventDefault();
          void submit(ev.shiftKey);
        }
      });
    };
    [titleInput, cumInput, curInput, exInput, refInput, qInput].forEach((el) => {
      if (el) bindShortcut(el);
    });

    const footer = contentEl.createDiv({ cls: "mr-modal-footer mr-sticky-footer" });
    const hintEl = footer.createSpan({ cls: "mr-kbd-hint" });
    createKbd(hintEl, `${shortcutModLabel()}↵`);
    hintEl.appendText(" Save");
    if (strict) {
      hintEl.appendText(" · ");
      createKbd(hintEl, `${shortcutModLabel()}⇧↵`);
      hintEl.appendText(" override");
    }

    const actions = footer.createDiv({ cls: "mr-modal-actions" });
    const cancelBtn = actions.createEl("button", { cls: "mr-btn mr-btn-ghost", text: "Cancel" });
    cancelBtn.setAttr("type", "button");
    cancelBtn.addEventListener("click", () => this.close());

    saveBtn = actions.createEl("button", {
      cls: "mr-btn mr-btn-primary",
      text: defaultSaveLabel
    });
    saveBtn.setAttr("type", "button");
    saveBtn.addEventListener("click", () => {
      void submit(false);
    });

    window.setTimeout(() => curInput.focus(), 30);
  }

  onClose(): void {
    if (!this.wasSubmitted && this.savedDraftOnClose && !this.options.initialBlock) {
      new Notice("Margin draft saved — reopen to continue.");
    }
    this.contentEl.empty();
    this.options.onClose?.();
  }
}

// ─── Fractal Rollup Modal: Condense File / Chapter / Book ───
export class CondenseLevelModal extends Modal {
  private heading: string;
  private items: Array<{ label: string; text: string }>;
  private initialSummary: string;
  private onSave: (summary: string) => void | boolean | Promise<void | boolean>;
  private submitting = false;

  constructor(
    app: App,
    heading: string,
    items: Array<{ label: string; text: string }>,
    initialSummary: string,
    onSave: (summary: string) => void | boolean | Promise<void | boolean>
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
    this.submitting = false;

    createModalHeader(
      contentEl,
      "layers",
      "Fractal Condensation",
      normalizeNfc(this.heading),
      "Distill all child summaries below into one high-leverage sentence stored in summary frontmatter."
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
        row.createSpan({ cls: "mr-context-tag", text: normalizeNfc(item.label) });
        row.createSpan({ cls: "mr-context-text", text: item.text ? normalizeNfc(item.text) : "(no summary yet)" });
      }
    }

    const card = contentEl.createDiv({ cls: "mr-field-card is-primary-card" });
    const head = card.createDiv({ cls: "mr-field-head" });
    const label = head.createEl("label", {
      cls: "mr-field-label",
      text: "Condensed sentence"
    });
    label.setAttr("for", "mr-condense-textarea");
    const counter = head.createSpan({
      cls: "mr-word-counter",
      text: `${countWords(this.initialSummary)} words`
    });

    const ta = card.createEl("textarea", { cls: "mr-editorial-textarea" });
    ta.id = "mr-condense-textarea";
    ta.rows = 3;
    ta.value = normalizeNfc(this.initialSummary);
    ta.placeholder = "Write the core idea in one sentence...";
    attachAutoGrow(ta);

    ta.addEventListener("input", () => {
      const w = countWords(ta.value);
      counter.setText(`${w} ${w === 1 ? "word" : "words"}`);
      if (w > 0) errorBanner.addClass("mr-hidden");
    });

    let saveBtn: HTMLButtonElement | null = null;
    const submit = async () => {
      if (this.submitting) return;
      const trimmed = normalizeNfc(ta.value.trim());
      if (!trimmed) {
        errorBanner.setText("Please write a summary sentence before saving.");
        errorBanner.removeClass("mr-hidden");
        errorBanner.focus();
        return;
      }
      this.submitting = true;
      if (saveBtn) {
        saveBtn.disabled = true;
        saveBtn.setText("Saving...");
      }
      try {
        const res = await this.onSave(trimmed);
        if (res === false) {
          this.submitting = false;
          if (saveBtn) {
            saveBtn.disabled = false;
            saveBtn.setText("Save summary");
          }
          return;
        }
        this.close();
      } catch {
        this.submitting = false;
        if (saveBtn) {
          saveBtn.disabled = false;
          saveBtn.setText("Save summary");
        }
        new Notice("Could not save the summary. Your text is still here — try again.");
      }
    };

    ta.addEventListener("keydown", (ev: KeyboardEvent) => {
      if (isImeComposing(ev)) return;
      if ((ev.ctrlKey || ev.metaKey) && ev.key === "Enter") {
        ev.preventDefault();
        void submit();
      }
    });

    const footer = contentEl.createDiv({ cls: "mr-modal-footer" });
    const hintEl = footer.createSpan({ cls: "mr-kbd-hint" });
    createKbd(hintEl, `${shortcutModLabel()}↵`);
    hintEl.appendText(" to save");
    const actions = footer.createDiv({ cls: "mr-modal-actions" });
    const cancelBtn = actions.createEl("button", { cls: "mr-btn mr-btn-ghost", text: "Cancel" });
    cancelBtn.setAttr("type", "button");
    cancelBtn.addEventListener("click", () => this.close());

    saveBtn = actions.createEl("button", { cls: "mr-btn mr-btn-primary", text: "Save summary" });
    saveBtn.setAttr("type", "button");
    saveBtn.addEventListener("click", () => {
      void submit();
    });

    window.setTimeout(() => ta.focus(), 30);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

export interface ChapterGateOptions {
  initialDraft?: string;
  onDraftChange?: (text: string) => void;
  onOverwriteChapterSummary?: (ch: ChapterGroup, newSummary: string) => Promise<void>;
}

// ─── Strategy 3: Chapter Chain Gate Modal (Movie Visualization & Active Recall) ───
export class ChapterGateModal extends Modal {
  private bookTitle: string;
  private targetChapter: number;
  private priorChapters: ChapterGroup[];
  private onUnlock: () => void | boolean | Promise<void | boolean>;
  private options: ChapterGateOptions;
  private submitting = false;

  constructor(
    app: App,
    bookTitle: string,
    targetChapter: number,
    priorChapters: ChapterGroup[],
    onUnlock: () => void | boolean | Promise<void | boolean>,
    options: ChapterGateOptions = {}
  ) {
    super(app);
    this.bookTitle = bookTitle;
    this.targetChapter = targetChapter;
    this.priorChapters = priorChapters;
    this.onUnlock = onUnlock;
    this.options = options;
  }

  onOpen(): void {
    const { contentEl, modalEl } = this;
    modalEl.addClass("mr-modal-shell", "is-gate-modal");
    contentEl.empty();
    contentEl.addClass("mr-modal");
    this.submitting = false;

    createModalHeader(
      contentEl,
      "film",
      `Strategy 3 • Chapter Chain Recall`,
      `Unlock Chapter ${this.targetChapter} — ${normalizeNfc(this.bookTitle)}`,
      "Close your eyes. Walk through the earlier chapters as if telling a friend, then check yourself."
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
    ta.value = this.options.initialDraft ?? "";
    ta.placeholder = "Sketch quick keywords or speak aloud as if explaining to a friend or colleague...";
    attachAutoGrow(ta);

    const verifySection = contentEl.createDiv({ cls: "mr-verify-panel mr-hidden" });
    const compareGrid = verifySection.createDiv({ cls: "mr-gate-compare" });

    const recallBox = compareGrid.createDiv({
      cls: ta.value.trim() ? "mr-gate-recall-box" : "mr-gate-recall-box mr-hidden"
    });
    recallBox.createDiv({ cls: "mr-field-label", text: "Your recall" });
    const recallTextEl = recallBox.createEl("p", {
      cls: "mr-gate-recall-text",
      text: ta.value.trim()
    });

    const savedBox = compareGrid.createDiv({ cls: "mr-gate-saved-box" });
    savedBox.createDiv({
      cls: "mr-field-label",
      text: "Saved summaries"
    });
    const list = savedBox.createDiv({ cls: "mr-context-list" });
    const overwriteButtons: HTMLButtonElement[] = [];

    for (const ch of this.priorChapters) {
      const row = list.createDiv({ cls: "mr-context-item" });
      const rowHead = row.createDiv({ cls: "mr-gate-ch-head" });
      rowHead.createSpan({ cls: "mr-context-tag", text: `Ch. ${ch.chapter}` });
      const summaryTextEl = row.createSpan({
        cls: "mr-context-text",
        text: ch.summary ? normalizeNfc(ch.summary) : "(No chapter summary saved yet)"
      });

      if (this.options.onOverwriteChapterSummary && ch.parts.length > 0) {
        const useBtn = rowHead.createEl("button", {
          cls: "mr-mini-btn",
          text: "Use my recall"
        });
        useBtn.setAttr("type", "button");
        useBtn.disabled = !ta.value.trim();
        useBtn.addEventListener("click", () => {
          const text = normalizeNfc(ta.value.trim());
          if (!text) return;
          useBtn.disabled = true;
          useBtn.setText("Saving...");
          void this.options.onOverwriteChapterSummary!(ch, text)
            .then(() => {
              ch.summary = text;
              summaryTextEl.setText(text);
              useBtn.setText("Saved ✓");
              new Notice(`Updated Chapter ${ch.chapter} summary from your recall.`);
            })
            .catch(() => {
              useBtn.disabled = false;
              useBtn.setText("Use my recall");
              new Notice(`Could not update Chapter ${ch.chapter} summary.`);
            });
        });
        overwriteButtons.push(useBtn);
      }
    }

    ta.addEventListener("input", () => {
      this.options.onDraftChange?.(ta.value);
      const trimmed = normalizeNfc(ta.value.trim());
      recallBox.toggleClass("mr-hidden", !trimmed);
      recallTextEl.setText(trimmed);
      for (const btn of overwriteButtons) {
        btn.disabled = !trimmed;
        if (btn.textContent === "Saved ✓") btn.setText("Use my recall");
      }
    });

    const statusHint = contentEl.createDiv({
      cls: "mr-inline-hint mr-hidden",
      text: "Review the summaries above, then click Unlock Chapter again to proceed."
    });
    statusHint.setAttr("aria-live", "polite");

    const actions = contentEl.createDiv({ cls: "mr-modal-actions" });
    const revealBtn = actions.createEl("button", {
      cls: "mr-btn mr-btn-secondary",
      text: "Show saved summaries"
    });
    revealBtn.setAttr("type", "button");

    const unlockLabel = `Unlock Chapter ${this.targetChapter}`;
    const unlockBtn = actions.createEl("button", {
      cls: "mr-btn mr-btn-primary",
      text: unlockLabel
    });
    unlockBtn.setAttr("type", "button");

    revealBtn.addEventListener("click", () => {
      verifySection.removeClass("mr-hidden");
      revealBtn.disabled = true;
    });

    unlockBtn.addEventListener("click", () => {
      if (this.submitting) return;
      if (!ta.value.trim() && verifySection.hasClass("mr-hidden")) {
        verifySection.removeClass("mr-hidden");
        statusHint.removeClass("mr-hidden");
        revealBtn.disabled = true;
        return;
      }
      this.submitting = true;
      unlockBtn.disabled = true;
      unlockBtn.setText("Unlocking...");
      void Promise.resolve(this.onUnlock())
        .then((res) => {
          if (res === false) {
            this.submitting = false;
            unlockBtn.disabled = false;
            unlockBtn.setText(unlockLabel);
            return;
          }
          this.close();
        })
        .catch(() => {
          this.submitting = false;
          unlockBtn.disabled = false;
          unlockBtn.setText(unlockLabel);
          new Notice("Could not unlock the chapter. Your recall notes are still open — try again.");
        });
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
  private recallStates: Record<string, QuizRecallState>;
  private onRateQuiz?: (entry: DigestEntry, outcome: "clear" | "foggy") => QuizRecallState | void;

  constructor(
    app: App,
    titleText: string,
    entries: DigestEntry[],
    initialTab: "digest" | "quiz",
    onJump: (notePath: string, line: number) => void,
    onEdit?: (entry: DigestEntry) => void,
    recallStates: Record<string, QuizRecallState> = {},
    onRateQuiz?: (entry: DigestEntry, outcome: "clear" | "foggy") => QuizRecallState | void
  ) {
    super(app);
    this.titleText = normalizeNfc(titleText);
    this.entries = entries;
    this.activeTab = initialTab;
    this.onJump = onJump;
    this.onEdit = onEdit;
    this.recallStates = { ...recallStates };
    this.onRateQuiz = onRateQuiz;
  }

  private advanceQuiz(excludeKey?: string): void {
    this.currentQuiz = pickPopQuizItem(this.entries, excludeKey, Math.random, this.recallStates);
    this.quizRevealed = false;
    this.render();
  }

  private rateAndAdvance(entry: DigestEntry, outcome: "clear" | "foggy"): void {
    const updated = this.onRateQuiz?.(entry, outcome);
    if (updated) {
      this.recallStates[quizStateKey(entry.notePath, entry.block)] = updated;
    }
    this.advanceQuiz(entry.key);
  }

  private canHandleQuizShortcut(allowButton = false): boolean {
    if (this.activeTab !== "quiz" || !this.currentQuiz) return false;
    const active = document.activeElement as HTMLElement | null;
    if (!active) return true;
    if (
      active.tagName === "INPUT" ||
      active.tagName === "TEXTAREA" ||
      active.tagName === "SELECT" ||
      active.isContentEditable
    ) {
      return false;
    }
    if (!allowButton && active.tagName === "BUTTON" && !active.classList.contains("mr-quiz-reveal-btn")) {
      return false;
    }
    return true;
  }

  onOpen(): void {
    this.modalEl.addClass("mr-modal-shell");
    this.currentQuiz = pickPopQuizItem(this.entries, undefined, Math.random, this.recallStates);

    const onRevealKey = () => {
      if (this.quizRevealed || !this.canHandleQuizShortcut(false)) return;
      this.revealQuizCard();
      return false;
    };
    this.scope.register([], " ", onRevealKey);
    this.scope.register([], "Enter", onRevealKey);
    this.scope.register([], "1", () => {
      if (!this.quizRevealed || !this.currentQuiz || !this.canHandleQuizShortcut(true)) return;
      this.rateAndAdvance(this.currentQuiz, "foggy");
      return false;
    });
    this.scope.register([], "2", () => {
      if (!this.quizRevealed || !this.currentQuiz || !this.canHandleQuizShortcut(true)) return;
      this.rateAndAdvance(this.currentQuiz, "clear");
      return false;
    });
    const onNextKey = () => {
      if (!this.currentQuiz || !this.canHandleQuizShortcut(true)) return;
      this.advanceQuiz(this.currentQuiz.key);
      return false;
    };
    this.scope.register([], "ArrowRight", onNextKey);
    this.scope.register([], "n", onNextKey);
    this.scope.register([], "N", onNextKey);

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
        ? "Pop Quiz: pause, answer aloud in your own words, then reveal and rate your recall (1 Foggy · 2 Clear)."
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
    digestBtn.setText("Margin digest");
    digestBtn.addEventListener("click", () => {
      this.activeTab = "digest";
      this.render();
    });

    const quizBtn = tabBar.createEl("button", { cls: "mr-seg-btn" });
    quizBtn.setAttr("type", "button");
    quizBtn.setAttr("role", "tab");
    quizBtn.setAttr("aria-selected", String(this.activeTab === "quiz"));
    quizBtn.setText("Pop quiz · 1 question");
    quizBtn.addEventListener("click", () => {
      this.activeTab = "quiz";
      if (!this.currentQuiz) {
        this.currentQuiz = pickPopQuizItem(this.entries, undefined, Math.random, this.recallStates);
      }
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
    const filterBar = parent.createDiv({ cls: "mr-symbol-bar is-filter" });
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
      text: this.hideSummaries ? "Show summaries" : "Hide summaries"
    });
    hideBtn.setAttr("type", "button");
    hideBtn.addEventListener("click", () => {
      this.hideSummaries = !this.hideSummaries;
      this.render();
    });

    const copyBtn = toolbar.createEl("button", {
      cls: "mr-btn mr-btn-primary",
      text: this.activeSymbol === "all" ? "Copy as Markdown" : `Copy ${this.activeSymbol} as Markdown`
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
        list.createEl("h4", { cls: "mr-section-title", text: normalizeNfc(entry.section) });
      }

      const item = list.createDiv({ cls: "mr-digest-item" });
      const top = item.createDiv({ cls: "mr-digest-item-head" });
      const titleWrap = top.createDiv({ cls: "mr-title-with-sym" });
      if (entry.block.symbol) {
        titleWrap.createSpan({ cls: "mr-sym-badge", text: entry.block.symbol });
      }
      titleWrap.createSpan({ cls: "mr-context-tag", text: normalizeNfc(entry.block.title) });

      const actionsWrap = top.createDiv({ cls: "mr-item-actions mr-digest-actions" });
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
        body.createDiv({ cls: "mr-timeline-cum", text: `Cluster rollup: ${normalizeNfc(entry.block.cumulative)}` });
      }
      body.createDiv({ cls: "mr-timeline-cur", text: normalizeNfc(entry.block.current) });
      if (entry.block.example) {
        body.createDiv({ cls: "mr-digest-example", text: `Everyday example: ${normalizeNfc(entry.block.example)}` });
      }
    }
  }

  private quizFlipperEl: HTMLElement | null = null;
  private quizActionsEl: HTMLElement | null = null;

  private revealQuizCard(): void {
    if (this.quizRevealed || !this.currentQuiz) return;
    this.quizRevealed = true;
    if (this.quizFlipperEl) {
      this.quizFlipperEl.addClass("is-flipped");
    }
    if (this.quizActionsEl) {
      this.renderQuizActions(this.quizActionsEl, this.currentQuiz);
    } else {
      this.render();
    }
  }

  private renderQuizActions(actions: HTMLElement, item: DigestEntry): void {
    actions.empty();
    const navGroup = actions.createDiv({ cls: "mr-quiz-nav-group" });
    const jumpBtn = navGroup.createEl("button", {
      cls: "mr-btn mr-btn-ghost mr-quiz-source-btn",
      text: "Open source note"
    });
    jumpBtn.setAttr("type", "button");
    jumpBtn.addEventListener("click", () => {
      this.close();
      this.onJump(item.notePath, item.block.startLine);
    });

    const skipBtn = navGroup.createEl("button", {
      cls: "mr-btn mr-btn-ghost mr-quiz-skip-btn"
    });
    skipBtn.createSpan({ text: "Skip" });
    createKbd(skipBtn, "→");
    skipBtn.setAttr("type", "button");
    skipBtn.setAttr("title", "Skip this question without rating it");
    skipBtn.addEventListener("click", () => this.advanceQuiz(item.key));

    if (!this.quizRevealed) {
      const revealBtn = actions.createEl("button", {
        cls: "mr-btn mr-btn-primary mr-quiz-reveal-btn"
      });
      revealBtn.createSpan({ text: "Reveal answer" });
      createKbd(revealBtn, "Space", "is-on-accent");
      revealBtn.setAttr("type", "button");
      revealBtn.addEventListener("click", () => this.revealQuizCard());
    } else {
      const ratingGroup = actions.createDiv({ cls: "mr-quiz-rating-group" });
      const foggyBtn = ratingGroup.createEl("button", { cls: "mr-btn mr-btn-foggy" });
      foggyBtn.createSpan({ text: "Still foggy" });
      createKbd(foggyBtn, "1");
      foggyBtn.setAttr("type", "button");
      foggyBtn.setAttr("title", "Record foggy recall and move to the next question");
      foggyBtn.addEventListener("click", () => this.rateAndAdvance(item, "foggy"));

      const clearBtn = ratingGroup.createEl("button", { cls: "mr-btn mr-btn-clear" });
      clearBtn.createSpan({ text: "Clear recall" });
      createKbd(clearBtn, "2");
      clearBtn.setAttr("type", "button");
      clearBtn.setAttr("title", "Record clear recall and move to the next question");
      clearBtn.addEventListener("click", () => this.rateAndAdvance(item, "clear"));
    }
  }

  private renderQuizTab(parent: HTMLElement): void {
    const item = this.currentQuiz;
    if (!item) return;

    const stage = parent.createDiv({ cls: "mr-quiz-stage" });
    const flipper = stage.createDiv({
      cls: this.quizRevealed ? "mr-quiz-flipper is-flipped" : "mr-quiz-flipper"
    });
    this.quizFlipperEl = flipper;

    const symPrefix = item.block.symbol ? `${item.block.symbol} ` : "";
    const stateKey = quizStateKey(item.notePath, item.block);
    const state = this.recallStates[stateKey] ?? this.recallStates[item.key];
    const renderMeta = (face: HTMLElement) => {
      const metaRow = face.createDiv({ cls: "mr-quiz-meta-row" });
      metaRow.createSpan({
        cls: "mr-kicker-text",
        text: normalizeNfc(`${item.section} • ${symPrefix}${item.block.title}`)
      });
      if (!state) {
        metaRow.createSpan({ cls: "mr-quiz-status", text: "New" });
      } else if (state.weight >= 1.2 || state.foggyCount > state.clearCount) {
        metaRow.createSpan({ cls: "mr-quiz-status is-foggy", text: `Foggy ×${state.foggyCount}` });
      } else {
        metaRow.createSpan({ cls: "mr-quiz-status is-clear", text: `Clear ×${state.clearCount}` });
      }
    };

    const prompt = normalizeNfc(
      item.block.question ||
        `Without looking at the text, explain the core idea of "${item.block.title}" (${item.section}).`
    );

    // Front face
    const front = flipper.createDiv({ cls: "mr-quiz-card mr-quiz-face is-front" });
    renderMeta(front);
    front.createEl("h3", { cls: "mr-quiz-prompt", text: prompt });
    front.createEl("p", {
      cls: "mr-editorial-sub",
      text: "Pause for 10 seconds and say your answer out loud. Add a concrete everyday example if you remember one."
    });

    // Back face
    const back = flipper.createDiv({ cls: "mr-quiz-card mr-quiz-face is-back" });
    renderMeta(back);
    back.createDiv({ cls: "mr-quiz-prompt-recap", text: prompt });
    const ans = back.createDiv({ cls: "mr-quiz-answer" });
    if (item.block.cumulative) {
      ans.createDiv({ cls: "mr-timeline-cum", text: `Cluster rollup: ${normalizeNfc(item.block.cumulative)}` });
    }
    ans.createDiv({ cls: "mr-timeline-cur", text: normalizeNfc(item.block.current) });
    if (item.block.example) {
      ans.createDiv({ cls: "mr-digest-example", text: `Everyday example: ${normalizeNfc(item.block.example)}` });
    }
    if (item.block.reflection) {
      ans.createDiv({ cls: "mr-timeline-ref", text: `Personal takeaway: ${normalizeNfc(item.block.reflection)}` });
    }

    const actions = parent.createDiv({ cls: "mr-modal-actions mr-quiz-actions" });
    this.quizActionsEl = actions;
    this.renderQuizActions(actions, item);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

// ─── Confirm Modal: Mark Active Note as Book Chapter (P0-4) ───
export interface MarkBookChapterResult {
  book: string;
  chapter: number;
  part?: number;
}

export class MarkBookChapterModal extends Modal {
  private defaults: MarkBookChapterResult & { atVaultRoot: boolean };
  private onConfirm: (res: MarkBookChapterResult) => void;

  constructor(
    app: App,
    defaults: MarkBookChapterResult & { atVaultRoot: boolean },
    onConfirm: (res: MarkBookChapterResult) => void
  ) {
    super(app);
    this.defaults = defaults;
    this.onConfirm = onConfirm;
  }

  onOpen(): void {
    const { contentEl, modalEl } = this;
    modalEl.addClass("mr-modal-shell", "is-confirm-modal");
    contentEl.empty();
    contentEl.addClass("mr-modal");

    createModalHeader(
      contentEl,
      "book-marked",
      "Book metadata",
      "Mark note as book chapter",
      this.defaults.atVaultRoot
        ? "This note is in the vault root — enter the book title below before saving YAML properties."
        : "Confirm the frontmatter properties to write into this note."
    );

    const errEl = contentEl.createDiv({ cls: "mr-inline-error mr-hidden" });
    errEl.setAttr("role", "alert");

    const form = contentEl.createDiv({ cls: "mr-editorial-form" });

    const bookGroup = form.createDiv({ cls: "mr-field-flat" });
    bookGroup.createEl("label", { cls: "mr-field-label", text: "Book title *" }).setAttr("for", "mr-mark-book");
    bookGroup.createDiv({ cls: "mr-field-hint", text: 'Saved as book: "[[Title]]" in frontmatter.' });
    const bookInput = bookGroup.createEl("input", { cls: "mr-input-pill", type: "text" });
    bookInput.id = "mr-mark-book";
    bookInput.value = normalizeNfc(this.defaults.book);
    bookInput.placeholder = "e.g. Deep Work";

    const row = form.createDiv({ cls: "mr-two-col" });
    const chGroup = row.createDiv({ cls: "mr-field-flat" });
    chGroup.createEl("label", { cls: "mr-field-label", text: "Chapter *" }).setAttr("for", "mr-mark-ch");
    const chInput = chGroup.createEl("input", { cls: "mr-input-pill", type: "number" });
    chInput.id = "mr-mark-ch";
    chInput.min = "1";
    chInput.value = String(this.defaults.chapter);

    const partGroup = row.createDiv({ cls: "mr-field-flat" });
    partGroup.createEl("label", { cls: "mr-field-label", text: "Part (optional)" }).setAttr("for", "mr-mark-part");
    const partInput = partGroup.createEl("input", { cls: "mr-input-pill", type: "number" });
    partInput.id = "mr-mark-part";
    partInput.min = "1";
    partInput.placeholder = "Blank if single file";
    if (this.defaults.part !== undefined) partInput.value = String(this.defaults.part);

    const submit = () => {
      const book = normalizeNfc(bookInput.value.trim());
      const chapter = Number.parseInt(chInput.value.trim(), 10);
      const rawPart = partInput.value.trim();
      const part = rawPart ? Number.parseInt(rawPart, 10) : undefined;
      if (!book) {
        errEl.setText("Enter a book title.");
        errEl.removeClass("mr-hidden");
        bookInput.focus();
        return;
      }
      if (!Number.isFinite(chapter) || chapter < 1) {
        errEl.setText("Chapter must be a positive number.");
        errEl.removeClass("mr-hidden");
        chInput.focus();
        return;
      }
      if (rawPart && (!Number.isFinite(part) || (part ?? 0) < 1)) {
        errEl.setText("Part must be a positive number or left blank.");
        errEl.removeClass("mr-hidden");
        partInput.focus();
        return;
      }
      this.onConfirm({ book, chapter, part });
      this.close();
    };

    [bookInput, chInput, partInput].forEach((el) => {
      el.addEventListener("keydown", (ev: KeyboardEvent) => {
        if (isImeComposing(ev)) return;
        if (ev.key === "Enter") {
          ev.preventDefault();
          submit();
        }
      });
    });

    const actions = contentEl.createDiv({ cls: "mr-modal-actions" });
    const cancelBtn = actions.createEl("button", { cls: "mr-btn mr-btn-ghost", text: "Cancel" });
    cancelBtn.setAttr("type", "button");
    cancelBtn.addEventListener("click", () => this.close());

    const saveBtn = actions.createEl("button", { cls: "mr-btn mr-btn-primary" });
    saveBtn.createSpan({ text: "Save properties" });
    createKbd(saveBtn, "↵", "is-on-accent");
    saveBtn.setAttr("type", "button");
    saveBtn.addEventListener("click", submit);

    window.setTimeout(() => {
      bookInput.focus();
      bookInput.select();
    }, 25);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

// ─── Preview Modal: Anki Sync Confirmation (P1-4) ───
export interface AnkiSyncPreviewData {
  noteTitle: string;
  deckName: string;
  toCreate: MarginBlock[];
  toUpdate: MarginBlock[];
  skippedCount: number;
}

export class AnkiSyncPreviewModal extends Modal {
  private preview: AnkiSyncPreviewData;
  private onConfirm: () => void;

  constructor(app: App, preview: AnkiSyncPreviewData, onConfirm: () => void) {
    super(app);
    this.preview = preview;
    this.onConfirm = onConfirm;
  }

  onOpen(): void {
    const { contentEl, modalEl } = this;
    modalEl.addClass("mr-modal-shell", "is-confirm-modal");
    contentEl.empty();
    contentEl.addClass("mr-modal");

    const total = this.preview.toCreate.length + this.preview.toUpdate.length;
    createModalHeader(
      contentEl,
      "upload-cloud",
      "AnkiConnect sync",
      `Sync ${total} ${total === 1 ? "card" : "cards"} from ${normalizeNfc(this.preview.noteTitle)}`,
      `Deck: ${normalizeNfc(this.preview.deckName)} · New card IDs will be saved as %%anki:id%% comments (undoable via Ctrl/Cmd+Z).`
    );

    const summaryBar = contentEl.createDiv({ cls: "mr-sync-summary" });
    summaryBar.createSpan({ cls: "mr-badge", text: `${this.preview.toCreate.length} new` });
    summaryBar.createSpan({ cls: "mr-badge", text: `${this.preview.toUpdate.length} update` });
    if (this.preview.skippedCount > 0) {
      summaryBar.createSpan({
        cls: "mr-badge",
        text: `${this.preview.skippedCount} skipped (selective)`
      });
    }

    const list = contentEl.createDiv({ cls: "mr-context-list" });
    const items = [...this.preview.toCreate, ...this.preview.toUpdate];
    const MAX_PREVIEW = 8;
    for (const b of items.slice(0, MAX_PREVIEW)) {
      const row = list.createDiv({ cls: "mr-context-item" });
      const tag = b.ankiId ? `${b.title} (update)` : `${b.title} (new)`;
      row.createSpan({ cls: "mr-context-tag", text: normalizeNfc(tag) });
      row.createSpan({ cls: "mr-context-text", text: normalizeNfc(b.current) });
    }
    if (items.length > MAX_PREVIEW) {
      list.createDiv({
        cls: "mr-field-hint",
        text: `+ ${items.length - MAX_PREVIEW} more notes…`
      });
    }

    const actions = contentEl.createDiv({ cls: "mr-modal-actions" });
    const cancelBtn = actions.createEl("button", { cls: "mr-btn mr-btn-ghost", text: "Cancel" });
    cancelBtn.setAttr("type", "button");
    cancelBtn.addEventListener("click", () => this.close());

    const confirmBtn = actions.createEl("button", { cls: "mr-btn mr-btn-primary" });
    confirmBtn.createSpan({ text: `Sync ${total} ${total === 1 ? "card" : "cards"}` });
    createKbd(confirmBtn, "↵", "is-on-accent");
    confirmBtn.setAttr("type", "button");
    confirmBtn.addEventListener("click", () => {
      this.close();
      this.onConfirm();
    });

    window.setTimeout(() => confirmBtn.focus(), 25);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

// ─── Reusable Confirm Modal (Quiz Summary Fallback, Delete Margin, etc.) ───
export interface ConfirmModalOptions {
  kicker?: string;
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  iconName?: string;
  danger?: boolean;
  onConfirm: () => void | Promise<void>;
}

export class ConfirmModal extends Modal {
  private opts: ConfirmModalOptions;

  constructor(app: App, opts: ConfirmModalOptions) {
    super(app);
    this.opts = opts;
  }

  onOpen(): void {
    const { contentEl, modalEl } = this;
    modalEl.addClass("mr-modal-shell", "is-confirm-modal");
    contentEl.empty();
    contentEl.addClass("mr-modal");

    createModalHeader(
      contentEl,
      this.opts.iconName ?? (this.opts.danger ? "trash-2" : "help-circle"),
      this.opts.kicker ?? "Confirm action",
      normalizeNfc(this.opts.title),
      normalizeNfc(this.opts.message)
    );

    const actions = contentEl.createDiv({ cls: "mr-modal-actions" });
    const cancelBtn = actions.createEl("button", {
      cls: "mr-btn mr-btn-ghost",
      text: this.opts.cancelLabel ?? "Cancel"
    });
    cancelBtn.setAttr("type", "button");
    cancelBtn.addEventListener("click", () => this.close());

    const confirmBtn = actions.createEl("button", {
      cls: this.opts.danger ? "mr-btn mr-btn-danger" : "mr-btn mr-btn-primary",
      text: this.opts.confirmLabel
    });
    confirmBtn.setAttr("type", "button");
    let busy = false;
    const triggerConfirm = async () => {
      if (busy) return;
      busy = true;
      confirmBtn.disabled = true;
      try {
        this.close();
        await this.opts.onConfirm();
      } catch {
        busy = false;
        confirmBtn.disabled = false;
      }
    };
    confirmBtn.addEventListener("click", () => {
      void triggerConfirm();
    });

    contentEl.addEventListener("keydown", (ev: KeyboardEvent) => {
      if (isImeComposing(ev)) return;
      if (ev.key === "Enter" && ev.target !== cancelBtn) {
        ev.preventDefault();
        void triggerConfirm();
      }
    });

    window.setTimeout(() => confirmBtn.focus(), 25);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
