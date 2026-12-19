import { MarkdownView, Platform, setIcon } from "obsidian";
import { isLineRangeInMarginBlock } from "./core";
import type MarginaliaRecallPlugin from "./main";

const MIN_SELECTION_LENGTH = 20;
const DEBOUNCE_MS = 200;
const BLOCKED_ANCESTORS = '.callout[data-callout="margin"], .modal, .modal-container, .mr-sidebar';

export class SelectionPopover {
  private plugin: MarginaliaRecallPlugin;
  private active = false;
  private isPointerDown = false;
  private timer: number | null = null;
  private pillEl: HTMLButtonElement | null = null;

  constructor(plugin: MarginaliaRecallPlugin) {
    this.plugin = plugin;
  }

  refresh(): void {
    if (this.plugin.settings.selectionPopover && !Platform.isMobile) {
      this.enable();
    } else {
      this.disable();
    }
  }

  enable(): void {
    if (this.active || Platform.isMobile) return;
    this.active = true;
    document.addEventListener("selectionchange", this.onSelectionChange);
    document.addEventListener("mousedown", this.onMouseDown);
    window.addEventListener("mouseup", this.onMouseUp);
    document.addEventListener("contextmenu", this.onContextMenu, { capture: true });
    document.addEventListener("keydown", this.onKeyDown, { capture: true });
    document.addEventListener("scroll", this.onScroll, { capture: true, passive: true });
    window.addEventListener("blur", this.onWindowBlur);
  }

  disable(): void {
    if (this.active) {
      document.removeEventListener("selectionchange", this.onSelectionChange);
      document.removeEventListener("mousedown", this.onMouseDown);
      window.removeEventListener("mouseup", this.onMouseUp);
      document.removeEventListener("contextmenu", this.onContextMenu, { capture: true });
      document.removeEventListener("keydown", this.onKeyDown, { capture: true });
      document.removeEventListener("scroll", this.onScroll, { capture: true });
      window.removeEventListener("blur", this.onWindowBlur);
      this.active = false;
    }
    this.isPointerDown = false;
    this.hide();
  }

  destroy(): void {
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

  private readonly onMouseDown = (ev: MouseEvent): void => {
    const rawTarget = ev.target;
    const target =
      rawTarget instanceof Element
        ? rawTarget
        : rawTarget instanceof Node
          ? rawTarget.parentElement
          : null;
    if (target?.closest(".mr-selection-pill")) return;
    if (ev.button === 0) {
      this.isPointerDown = true;
    }
    this.hide();
  };

  private readonly onMouseUp = (ev: MouseEvent): void => {
    if (!this.isPointerDown) return;
    this.isPointerDown = false;
    if (ev.button === 0) {
      this.scheduleEvaluate();
    }
  };

  private readonly onContextMenu = (): void => {
    this.isPointerDown = false;
    this.hide();
  };

  private readonly onSelectionChange = (): void => {
    if (this.isPointerDown) return;
    this.scheduleEvaluate();
  };

  private readonly onKeyDown = (ev: KeyboardEvent): void => {
    if (ev.key === "Escape") {
      this.hide();
    }
  };

  private readonly onScroll = (): void => {
    this.hide();
  };

  private readonly onWindowBlur = (): void => {
    this.isPointerDown = false;
    this.hide();
  };

  private scheduleEvaluate(): void {
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
    }
    this.timer = window.setTimeout(() => {
      this.timer = null;
      this.evaluate();
    }, DEBOUNCE_MS);
  }

  private evaluate(): void {
    if (!this.active || !this.plugin.settings.selectionPopover || Platform.isMobile) {
      this.hide();
      return;
    }

    // Do not overlap an open Obsidian context menu or active Fog of War recall
    if (document.querySelector(".menu") || this.plugin.isFogActive()) {
      this.hide();
      return;
    }

    const view = this.plugin.app.workspace.getActiveViewOfType(MarkdownView);
    if (!view || !view.file) {
      this.hide();
      return;
    }

    const mode = view.getMode();
    const domSel = window.getSelection();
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

    this.show(rect, selectedText);
  }

  private show(rect: DOMRect, selectedText: string): void {
    this.hide();

    const pill = document.body.createEl("button", { cls: "mr-selection-pill" });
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

    const x = Math.min(Math.max(pad, rect.right - w / 2), Math.max(pad, window.innerWidth - w - pad));
    let y = rect.bottom + gap;
    if (y + h > window.innerHeight - pad) {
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
