import { Component, MarkdownView, Platform, setIcon } from "obsidian";
import { isLineRangeInMarginBlock } from "./core";
import type MarginaliaRecallPlugin from "./main";

const MIN_SELECTION_LENGTH = 20;
const DEBOUNCE_MS = 200;
const BLOCKED_ANCESTORS = '.callout[data-callout="margin"], .modal, .modal-container, .mr-sidebar';

/**
 * Managed Obsidian Component: all DOM/window listeners bind via `registerDomEvent`
 * and are automatically torn down when disabled or when the plugin unloads.
 */
export class SelectionPopover extends Component {
  private plugin: MarginaliaRecallPlugin;
  private isPointerDown = false;
  private timer: number | null = null;
  private pillEl: HTMLButtonElement | null = null;
  private listenerChild: Component | null = null;

  constructor(plugin: MarginaliaRecallPlugin) {
    super();
    this.plugin = plugin;
  }

  refresh(): void {
    if (this.plugin.settings.selectionPopover && !Platform.isMobile) {
      this.enable();
    } else {
      this.disable();
    }
  }

  private bindWindowListeners(host: Component, win: Window): void {
    const doc = win.document;
    host.registerDomEvent(doc, "selectionchange", () => this.onSelectionChange(win));
    host.registerDomEvent(doc, "mousedown", (ev) => this.onMouseDown(ev));
    host.registerDomEvent(win, "mouseup", (ev) => this.onMouseUp(ev, win));
    host.registerDomEvent(doc, "contextmenu", () => this.onContextMenu(), { capture: true });
    host.registerDomEvent(doc, "keydown", (ev) => this.onKeyDown(ev), { capture: true });
    host.registerDomEvent(doc, "scroll", () => this.hide(), { capture: true, passive: true });
    host.registerDomEvent(win, "blur", () => this.onWindowBlur());
  }

  enable(): void {
    if (this.listenerChild || Platform.isMobile) return;
    const child = new Component();
    this.bindWindowListeners(child, window);
    child.registerEvent(
      this.plugin.app.workspace.on("window-open", (_wsWin, win) => {
        this.bindWindowListeners(child, win);
      })
    );
    this.addChild(child);
    this.listenerChild = child;
  }

  disable(): void {
    if (this.listenerChild) {
      this.removeChild(this.listenerChild);
      this.listenerChild = null;
    }
    this.isPointerDown = false;
    this.hide();
  }

  onunload(): void {
    this.disable();
  }

  hide(): void {
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.pillEl) {
      this.pillEl.remove();
      this.pillEl = null;
    }
  }

  private onMouseDown(ev: MouseEvent): void {
    const rawTarget = ev.target;
    const target =
      rawTarget instanceof Element
        ? rawTarget
        : rawTarget instanceof Node
          ? rawTarget.parentElement
          : null;
    if (target?.closest(".mr-selection-pill")) return;
    if (ev.button === 0) this.isPointerDown = true;
    this.hide();
  }

  private onMouseUp(ev: MouseEvent, win: Window): void {
    if (!this.isPointerDown) return;
    this.isPointerDown = false;
    if (ev.button === 0) this.scheduleEvaluate(win);
  }

  private onContextMenu(): void {
    this.isPointerDown = false;
    this.hide();
  }

  private onSelectionChange(win: Window): void {
    if (this.isPointerDown) return;
    this.scheduleEvaluate(win);
  }

  private onKeyDown(ev: KeyboardEvent): void {
    if (ev.key === "Escape") this.hide();
  }

  private onWindowBlur(): void {
    this.isPointerDown = false;
    this.hide();
  }

  private scheduleEvaluate(win: Window): void {
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      this.timer = null;
      this.evaluate(win);
    }, DEBOUNCE_MS);
  }

  private evaluate(win: Window): void {
    if (!this.listenerChild || !this.plugin.settings.selectionPopover || Platform.isMobile) {
      this.hide();
      return;
    }

    const doc = win.document;
    if (doc.querySelector(".menu") || this.plugin.isFogActive()) {
      this.hide();
      return;
    }

    const view = this.plugin.app.workspace.getActiveViewOfType(MarkdownView);
    if (!view || !view.file || view.containerEl.win !== win) {
      this.hide();
      return;
    }

    const mode = view.getMode();
    const domSel = win.getSelection();
    if (!domSel || domSel.rangeCount === 0 || domSel.isCollapsed) {
      this.hide();
      return;
    }

    const toElement = (node: Node | null): Element | null =>
      node instanceof Element ? node : node?.parentElement ?? null;

    const anchorEl = toElement(domSel.anchorNode);
    const focusEl = toElement(domSel.focusNode);
    if (!anchorEl || !focusEl) {
      this.hide();
      return;
    }

    if (anchorEl.closest(BLOCKED_ANCESTORS) || focusEl.closest(BLOCKED_ANCESTORS)) {
      this.hide();
      return;
    }

    let selectedText = "";
    if (mode === "source") {
      const editor = view.editor;
      selectedText = editor.getSelection().trim();
      if (selectedText.length < MIN_SELECTION_LENGTH) {
        this.hide();
        return;
      }

      const fromPos = editor.getCursor("from");
      const toPos = editor.getCursor("to");
      const effectiveToLine = toPos.line > fromPos.line && toPos.ch === 0 ? toPos.line - 1 : toPos.line;
      if (
        isLineRangeInMarginBlock(
          (line) => editor.getLine(line),
          editor.lineCount(),
          fromPos.line,
          effectiveToLine
        )
      ) {
        this.hide();
        return;
      }

      const cmContent = view.contentEl.querySelector(".cm-content");
      if (!cmContent || !cmContent.contains(anchorEl) || !cmContent.contains(focusEl)) {
        this.hide();
        return;
      }
    } else if (mode === "preview") {
      selectedText = domSel.toString().trim();
      if (selectedText.length < MIN_SELECTION_LENGTH) {
        this.hide();
        return;
      }

      const previewRoot = view.contentEl.querySelector(".markdown-preview-view");
      if (!previewRoot || !previewRoot.contains(anchorEl) || !previewRoot.contains(focusEl)) {
        this.hide();
        return;
      }
    } else {
      this.hide();
      return;
    }

    const range = domSel.getRangeAt(0);
    const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0 || r.height > 0);
    const rect = rects[rects.length - 1] ?? range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      this.hide();
      return;
    }

    this.show(win, rect, selectedText);
  }

  private show(win: Window, rect: DOMRect, selectedText: string): void {
    this.hide();

    const pill = win.document.body.createEl("button", { cls: "mr-selection-pill" });
    pill.setAttr("type", "button");
    pill.setAttr("aria-label", "Add marginalia note from selection");

    const icon = pill.createSpan({ cls: "mr-btn-icon" });
    icon.setAttr("aria-hidden", "true");
    setIcon(icon, "plus");
    pill.createSpan({ text: "Add margin" });

    const pillRect = pill.getBoundingClientRect();
    const w = pillRect.width || 92;
    const h = pillRect.height || 30;
    const gap = 6;
    const pad = 8;

    const x = Math.min(Math.max(pad, rect.right - w / 2), Math.max(pad, win.innerWidth - w - pad));
    let y = rect.bottom + gap;
    if (y + h > win.innerHeight - pad) {
      y = Math.max(pad, rect.top - h - gap);
    }

    pill.style.setProperty("--mr-pill-x", `${Math.round(x)}px`);
    pill.style.setProperty("--mr-pill-y", `${Math.round(y)}px`);

    pill.addEventListener("mousedown", (ev: MouseEvent) => {
      ev.preventDefault();
      ev.stopPropagation();
    });
    pill.addEventListener("click", (ev: MouseEvent) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.hide();
      void this.plugin.triggerAddMarginalia(selectedText);
    });

    this.pillEl = pill;
  }
}
