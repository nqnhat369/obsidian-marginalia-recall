export type MarginaliaCaptureMode = "popup" | "sidebar" | "auto";

export interface MarginComposerDraft {
  symbol?: MarginSymbol;
  title?: string;
  cumulative: string;
  current: string;
  example: string;
  reflection: string;
  question: string;
  updatedAt: number;
}

export interface QuizRecallState {
  weight: number;
  clearCount: number;
  foggyCount: number;
  lastReviewedAt: number;
}

export interface MarginaliaSettings {
  captureMode: MarginaliaCaptureMode;
  strictKaplanMode: boolean;
  ankiConnectUrl: string;
  ankiDeckPrefix: string;
  ankiModelName: string;
  ankiFrontField: string;
  ankiBackField: string;
  bookField: string;
  chapterField: string;
  partField: string;
  summaryField: string;
  chapterSummaryField: string;
  gazeSeconds: number;
  sighCount: number;
  focusSound: boolean;
  enforceChapterGate: boolean;
  enforceChapterGateVaultWide: boolean;
  ankiSelectiveSync: boolean;
  selectionPopover: boolean;
  returnFocusAfterSave: boolean;
  showFogRibbonIcon: boolean;
  unlockedChapters: Record<string, number>;
  drafts: Record<string, MarginComposerDraft>;
  quizProgress: Record<string, QuizRecallState>;
  gateDrafts: Record<string, string>;
}

export const DEFAULT_SETTINGS: MarginaliaSettings = {
  captureMode: "auto",
  strictKaplanMode: false,
  ankiConnectUrl: "http://127.0.0.1:8765",
  ankiDeckPrefix: "Books",
  ankiModelName: "Basic",
  ankiFrontField: "Front",
  ankiBackField: "Back",
  bookField: "book",
  chapterField: "chapter",
  partField: "part",
  summaryField: "summary",
  chapterSummaryField: "chapter_summary",
  gazeSeconds: 60,
  sighCount: 3,
  focusSound: true,
  enforceChapterGate: false,
  enforceChapterGateVaultWide: false,
  ankiSelectiveSync: true,
  selectionPopover: true,
  returnFocusAfterSave: false,
  showFogRibbonIcon: false,
  unlockedChapters: {},
  drafts: {},
  quizProgress: {},
  gateDrafts: {}
};

export function resolveCaptureMode(mode: MarginaliaCaptureMode, isMobile: boolean): "popup" | "sidebar" {
  if (mode === "popup") return "popup";
  if (mode === "sidebar") return "sidebar";
  return isMobile ? "popup" : "sidebar";
}

export type MarginSymbol = "★" | "?" | "!" | "→" | "e.g.";

export interface MarginSymbolMeta {
  symbol: MarginSymbol;
  label: string;
  hint: string;
}

export const MARGIN_SYMBOLS: readonly MarginSymbolMeta[] = [
  { symbol: "★", label: "Core", hint: "Core thesis of the paragraph or chapter" },
  { symbol: "?", label: "Verify", hint: "Unclear, questionable, or needs verification" },
  { symbol: "!", label: "Insight", hint: "Memorable insight, surprise, or quote" },
  { symbol: "→", label: "Action", hint: "Actionable takeaway to apply immediately" },
  { symbol: "e.g.", label: "Everyday example", hint: "One concrete everyday analogy for the point above" }
] as const;

export function parseMarginSymbol(rawTitle: string): { symbol?: MarginSymbol; cleanTitle: string } {
  const trimmed = rawTitle.trim();
  const match = trimmed.match(/^(★|\?|!|→|->|e\.g\.|eg\.|VD(?=[:\s]|$):?)\s*(.*)$/i);
  if (!match) return { cleanTitle: trimmed };

  const token = match[1].toLowerCase();
  let symbol: MarginSymbol;
  if (token === "★") symbol = "★";
  else if (token === "?") symbol = "?";
  else if (token === "!") symbol = "!";
  else if (token === "→" || token === "->") symbol = "→";
  else symbol = "e.g.";

  return { symbol, cleanTitle: match[2].trim() };
}

export interface MarginBlock {
  index: number;
  title: string;
  symbol?: MarginSymbol;
  startLine: number;
  endLine: number;
  cumulative: string;
  current: string;
  example?: string;
  reflection: string;
  question: string;
  ankiId?: number;
  anchorFingerprint?: string;
}

export interface NoteDescriptor {
  path: string;
  basename: string;
  book?: string;
  chapter?: number;
  part?: number;
  summary?: string;
  chapterSummary?: string;
  isPaperBook: boolean;
  margins: MarginBlock[];
}

export interface ChapterGroup {
  chapter: number;
  summary?: string;
  summarySource?: "chapter" | "part" | "margins";
  hasChapterSummary?: boolean;
  hasExplicitSummary?: boolean;
  parts: NoteDescriptor[];
}

export interface BookTree {
  bookKey: string;
  bookTitle: string;
  rootNotePath?: string;
  summary?: string;
  chapters: ChapterGroup[];
  unassigned: NoteDescriptor[];
}

export interface LibraryIndex {
  books: BookTree[];
  standalone: NoteDescriptor[];
}

const MARGIN_HEADER_RE = /^>\s*\[!margin\][+-]?\s*(.*)$/i;
const ADJACENT_CALLOUT_RE = /^\s*>\s*\[![^\]]+\]/;
const ANKI_ID_RE = /%%anki:(\d+)%%/;
const ANCHOR_FP_RE = /%%anchor:([^%\r\n]+)%%/;
const FENCE_RE = /^\s*(`{3,}|~{3,})/;

export function hasMarginCallout(markdown: string): boolean {
  return /^>\s*\[!margin\]/im.test(markdown);
}

// English + legacy Vietnamese labels; the colon is required so free text starting with "Q…" or "Current…" stays prose
const labelRe = (names: string) =>
  new RegExp(`^(?:[-*]\\s+)?(?:\\*\\*)?(?:${names})(?!\\p{L})[^:*]*(?:\\*\\*)?:(?:\\*\\*)?\\s*(.*)$`, "iu");
const LABEL_RE = {
  cumulative: labelRe("Cumulative|Gộp|Cô đọng"),
  current: labelRe("Current|Summary|Đoạn này|Tóm tắt"),
  example: labelRe("Example|Analogy|Ví dụ"),
  reflection: labelRe("Reflection|Thought|Suy nghĩ|Liên hệ"),
  question: labelRe("Question|Q|Câu hỏi")
};

export function normalizeWikiTarget(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const match = trimmed.match(/^\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|([^\]]+))?\]\]$/);
  if (match) return match[1].trim();
  return trimmed;
}

export function normalizeNfc(text: string): string {
  return text.normalize("NFC");
}

/** Canonical case- and NFC-insensitive book key shared across library grouping, chapter gate, and settings. */
export function normalizeBookKey(raw: unknown): string | undefined {
  const target = normalizeWikiTarget(raw);
  if (!target) return undefined;
  return target.normalize("NFC").trim().toLowerCase();
}

/** Preserves Windows CRLF when a note uses CRLF line endings. */
export function detectEol(text: string): "\r\n" | "\n" {
  return text.includes("\r\n") ? "\r\n" : "\n";
}

export function displayTitleFromBookKey(bookKey: string): string {
  const parts = bookKey.replace(/\.md$/i, "").split("/");
  return normalizeNfc(parts[parts.length - 1] || bookKey);
}

export function parsePositiveInt(raw: unknown): number | undefined {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) return Math.floor(raw);
  if (typeof raw === "string") {
    const n = Number.parseInt(raw.trim(), 10);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return undefined;
}

type MarginFieldKey = "cumulative" | "current" | "example" | "reflection" | "question";

export function parseMarginBlocks(markdown: string): MarginBlock[] {
  const lines = markdown.split(/\r?\n/);
  const blocks: MarginBlock[] = [];
  let inFence: string | null = null;
  let i = 0;

  while (i < lines.length) {
    const fenceMatch = lines[i].match(FENCE_RE);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (!inFence) inFence = marker;
      else if (inFence === marker) inFence = null;
      i++;
      continue;
    }
    if (inFence) {
      i++;
      continue;
    }

    const headerMatch = lines[i].match(MARGIN_HEADER_RE);
    if (!headerMatch) {
      i++;
      continue;
    }

    const startLine = i;
    let ankiId: number | undefined;
    let anchorFingerprint: string | undefined;
    const headerIdMatch = headerMatch[1].match(ANKI_ID_RE);
    if (headerIdMatch) ankiId = Number.parseInt(headerIdMatch[1], 10);
    const headerFpMatch = headerMatch[1].match(ANCHOR_FP_RE);
    if (headerFpMatch) anchorFingerprint = normalizeNfc(headerFpMatch[1].trim());
    const rawHeader = headerMatch[1].replace(ANKI_ID_RE, "").replace(ANCHOR_FP_RE, "").trim();
    const { symbol, cleanTitle } = parseMarginSymbol(rawHeader);

    const fields: Record<MarginFieldKey, string> = {
      cumulative: "",
      current: "",
      example: "",
      reflection: "",
      question: ""
    };
    let lastField: MarginFieldKey | null = null;
    const freeLines: string[] = [];

    i++;
    while (i < lines.length && /^\s*>/.test(lines[i])) {
      if (ADJACENT_CALLOUT_RE.test(lines[i])) break;
      const stripped = lines[i].replace(/^\s*>\s?/, "").trim();
      const idMatch = stripped.match(ANKI_ID_RE);
      if (idMatch) ankiId = Number.parseInt(idMatch[1], 10);
      const fpMatch = stripped.match(ANCHOR_FP_RE);
      if (fpMatch) anchorFingerprint = normalizeNfc(fpMatch[1].trim());
      const clean = stripped.replace(ANKI_ID_RE, "").replace(ANCHOR_FP_RE, "").trim();

      if (clean) {
        const cumMatch = clean.match(LABEL_RE.cumulative);
        const curMatch = clean.match(LABEL_RE.current);
        const exMatch = clean.match(LABEL_RE.example);
        const refMatch = clean.match(LABEL_RE.reflection);
        const qMatch = clean.match(LABEL_RE.question);

        if (cumMatch) {
          fields.cumulative = cumMatch[1].trim();
          lastField = "cumulative";
        } else if (curMatch) {
          fields.current = curMatch[1].trim();
          lastField = "current";
        } else if (exMatch) {
          fields.example = exMatch[1].trim();
          lastField = "example";
        } else if (refMatch) {
          fields.reflection = refMatch[1].trim();
          lastField = "reflection";
        } else if (qMatch) {
          fields.question = qMatch[1].trim();
          lastField = "question";
        } else if (lastField !== null) {
          fields[lastField] = fields[lastField] ? `${fields[lastField]} ${clean}` : clean;
        } else {
          freeLines.push(clean);
        }
      }
      i++;
    }

    if (!fields.current && freeLines.length > 0) {
      fields.current = freeLines.join(" ");
    }

    blocks.push({
      index: blocks.length + 1,
      title: normalizeNfc(cleanTitle || `¶${blocks.length + 1}`),
      symbol,
      startLine,
      endLine: i - 1,
      cumulative: normalizeNfc(fields.cumulative),
      current: normalizeNfc(fields.current),
      example: fields.example ? normalizeNfc(fields.example) : undefined,
      reflection: normalizeNfc(fields.reflection),
      question: normalizeNfc(fields.question),
      ankiId,
      anchorFingerprint: anchorFingerprint || undefined
    });
  }

  return blocks;
}

export interface FormatMarginInput {
  index: number;
  title?: string;
  symbol?: MarginSymbol;
  cumulative?: string;
  cumulativeRange?: string;
  current: string;
  example?: string;
  reflection?: string;
  question?: string;
  ankiId?: number;
  anchorFingerprint?: string;
}

export function formatMarginCallout(input: FormatMarginInput): string {
  const oneLine = (s?: string) => normalizeNfc(s ?? "").replace(/[ \t]*\r?\n+[ \t]*/g, " ").trim();
  const baseLabel = oneLine(input.title) || `¶${input.index}`;
  const headerLabel = input.symbol ? `${input.symbol} ${baseLabel}` : baseLabel;
  const lines = [`> [!margin] ${headerLabel}`];

  const cum = oneLine(input.cumulative);
  const cur = oneLine(input.current);
  const ex = oneLine(input.example);
  const ref = oneLine(input.reflection);
  const q = oneLine(input.question);
  const fp = oneLine(input.anchorFingerprint).replace(/%/g, "");

  if (cum) {
    const range = input.cumulativeRange?.trim() || `1–${Math.max(1, input.index - 1)}`;
    lines.push(`> - **Cumulative (${range}):** ${cum}`);
  }
  lines.push(`> - **Current:** ${cur}`);
  if (ex) lines.push(`> - **Example:** ${ex}`);
  if (ref) lines.push(`> - **Reflection:** ${ref}`);
  if (q) lines.push(`> - **Question:** ${q}`);
  if (input.ankiId) lines.push(`> %%anki:${input.ankiId}%%`);
  if (fp) lines.push(`> %%anchor:${fp}%%`);

  return lines.join("\n");
}

export function findMarginBlockAtLine(blocks: MarginBlock[], line: number): MarginBlock | undefined {
  return blocks.find((b) => line >= b.startLine && line <= b.endLine);
}

export function findMarginBlocksInRange(
  blocks: MarginBlock[],
  lineStart: number,
  lineEnd: number
): MarginBlock[] {
  return blocks.filter((b) => b.startLine <= lineEnd && b.endLine >= lineStart);
}

export function isLineRangeInMarginBlock(
  getLine: (line: number) => string,
  lineCount: number,
  fromLine: number,
  toLine: number
): boolean {
  if (lineCount <= 0) return false;
  const start = Math.max(0, Math.min(fromLine, toLine));
  const end = Math.min(lineCount - 1, Math.max(fromLine, toLine));

  for (let line = start; line <= end; line++) {
    const text = getLine(line);
    if (!/^\s*>/.test(text)) continue;
    for (let k = line; k >= 0; k--) {
      const candidate = getLine(k);
      if (!/^\s*>/.test(candidate)) break;
      const calloutHeader = candidate.match(/^\s*>\s*\[!([^\]+-]+)[+-]?\]/i);
      if (calloutHeader) {
        if (calloutHeader[1].trim().toLowerCase() === "margin") return true;
        break;
      }
    }
  }
  return false;
}

export interface AnkiIdUpdate {
  index: number;
  ankiId: number;
  expectedCurrent?: string;
  previousAnkiId?: number;
}

export function resolveAnkiTargetBlock(
  blocks: MarginBlock[],
  update: AnkiIdUpdate
): MarginBlock | undefined {
  if (update.previousAnkiId) {
    const byId = blocks.filter((b) => b.ankiId === update.previousAnkiId);
    if (byId.length === 1) return byId[0];
  }

  if (update.expectedCurrent === undefined) {
    return blocks.find((b) => b.index === update.index);
  }

  const canWriteId = (b: MarginBlock) => !b.ankiId || b.ankiId === update.previousAnkiId;

  const atIndex = blocks.find((b) => b.index === update.index);
  if (atIndex && atIndex.current === update.expectedCurrent && canWriteId(atIndex)) {
    return atIndex;
  }

  const candidates = blocks.filter(
    (b) => b.current === update.expectedCurrent && canWriteId(b)
  );
  return candidates.length === 1 ? candidates[0] : undefined;
}

function writeAnkiIdToBlock(markdown: string, target: MarginBlock, ankiId: number): string {
  const lines = markdown.split(/\r?\n/);
  const slice = lines.slice(target.startLine, target.endLine + 1);
  let replaced = false;

  const updatedSlice = slice.map((line) => {
    if (ANKI_ID_RE.test(line)) {
      replaced = true;
      return line.replace(ANKI_ID_RE, `%%anki:${ankiId}%%`);
    }
    return line;
  });

  if (!replaced) {
    updatedSlice.push(`> %%anki:${ankiId}%%`);
  }

  lines.splice(target.startLine, target.endLine - target.startLine + 1, ...updatedSlice);
  return lines.join(detectEol(markdown));
}

export function updateMarginBlockAnkiId(
  markdown: string,
  blockIndex: number,
  ankiId: number,
  expectedOrOptions?: string | { expectedCurrent?: string; previousAnkiId?: number }
): string {
  const options =
    typeof expectedOrOptions === "string"
      ? { expectedCurrent: expectedOrOptions }
      : expectedOrOptions ?? {};
  const blocks = parseMarginBlocks(markdown);
  const target = resolveAnkiTargetBlock(blocks, {
    index: blockIndex,
    ankiId,
    expectedCurrent: options.expectedCurrent,
    previousAnkiId: options.previousAnkiId
  });
  if (!target) return markdown;
  return writeAnkiIdToBlock(markdown, target, ankiId);
}

export function applyAnkiIdUpdates(
  markdown: string,
  updates: AnkiIdUpdate[]
): { text: string; skipped: AnkiIdUpdate[] } {
  if (updates.length === 0) return { text: markdown, skipped: [] };
  const blocks = parseMarginBlocks(markdown);
  const skipped: AnkiIdUpdate[] = [];
  const matched: Array<{ target: MarginBlock; ankiId: number }> = [];
  const seenStarts = new Set<number>();

  for (const update of updates) {
    const target = resolveAnkiTargetBlock(blocks, update);
    if (!target || seenStarts.has(target.startLine)) {
      skipped.push(update);
      continue;
    }
    seenStarts.add(target.startLine);
    matched.push({ target, ankiId: update.ankiId });
  }

  if (matched.length === 0) return { text: markdown, skipped };

  const lines = markdown.split(/\r?\n/);
  const ordered = [...matched].sort((a, b) => b.target.startLine - a.target.startLine);
  for (const { target, ankiId } of ordered) {
    const slice = lines.slice(target.startLine, target.endLine + 1);
    let replaced = false;
    const updatedSlice = slice.map((line) => {
      if (ANKI_ID_RE.test(line)) {
        replaced = true;
        return line.replace(ANKI_ID_RE, `%%anki:${ankiId}%%`);
      }
      return line;
    });
    if (!replaced) updatedSlice.push(`> %%anki:${ankiId}%%`);
    lines.splice(target.startLine, target.endLine - target.startLine + 1, ...updatedSlice);
  }
  return { text: lines.join(detectEol(markdown)), skipped };
}

export function detectPaperBookNote(markdown: string, margins: MarginBlock[]): boolean {
  if (margins.length === 0) return false;
  const lines = markdown.split(/\r?\n/);
  let inFrontmatter = false;
  let lineIdx = 0;

  if (lines[0]?.trim() === "---") {
    inFrontmatter = true;
    lineIdx = 1;
    while (lineIdx < lines.length && inFrontmatter) {
      if (lines[lineIdx].trim() === "---") inFrontmatter = false;
      lineIdx++;
    }
  }

  const marginLineSet = new Set<number>();
  for (const m of margins) {
    for (let k = m.startLine; k <= m.endLine; k++) marginLineSet.add(k);
  }

  for (let k = lineIdx; k < lines.length; k++) {
    if (marginLineSet.has(k)) continue;
    const t = lines[k].trim();
    if (!t || t.startsWith("#")) continue;
    return false;
  }
  return true;
}

export function latestCondensedSentence(margins: MarginBlock[]): string {
  if (margins.length === 0) return "";
  const last = margins[margins.length - 1];
  if (last.cumulative && last.current) return `${last.cumulative} — ${last.current}`;
  return last.current || last.cumulative;
}

export function buildLibraryIndex(notes: NoteDescriptor[]): LibraryIndex {
  const bookMap = new Map<
    string,
    { root?: NoteDescriptor; items: NoteDescriptor[]; unassigned: NoteDescriptor[] }
  >();
  const potentialRoots = new Map<string, NoteDescriptor>();

  for (const note of notes) {
    potentialRoots.set(normalizeNfc(note.basename).trim().toLowerCase(), note);
    potentialRoots.set(normalizeNfc(note.path.replace(/\.md$/i, "")).trim().toLowerCase(), note);
  }

  const standalone: NoteDescriptor[] = [];

  for (const note of notes) {
    const key = normalizeBookKey(note.book);
    if (key) {
      const entry = bookMap.get(key) ?? { items: [], unassigned: [] };
      const baseNorm = normalizeNfc(note.basename).trim().toLowerCase();
      const pathNorm = normalizeNfc(note.path.replace(/\.md$/i, "")).trim().toLowerCase();
      if (!note.chapter && (baseNorm === key || pathNorm === key)) {
        entry.root = note;
      } else if (!note.chapter) {
        entry.unassigned.push(note);
      } else {
        entry.items.push(note);
      }
      bookMap.set(key, entry);
    } else if (note.margins.length > 0 || note.summary) {
      standalone.push(note);
    }
  }

  // Attach root notes that lacked `book:` self-reference if chapters point to them
  for (const [key, entry] of bookMap.entries()) {
    if (!entry.root) {
      const candidate = potentialRoots.get(key);
      if (candidate && !candidate.book) {
        entry.root = candidate;
        const idx = standalone.indexOf(candidate);
        if (idx >= 0) standalone.splice(idx, 1);
      }
    }
  }

  const books: BookTree[] = [];

  for (const [key, entry] of bookMap.entries()) {
    const chapterMap = new Map<number, NoteDescriptor[]>();
    for (const item of entry.items) {
      const ch = item.chapter ?? 1;
      const list = chapterMap.get(ch) ?? [];
      list.push(item);
      chapterMap.set(ch, list);
    }

    const chapters: ChapterGroup[] = [...chapterMap.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([chapter, parts]) => {
        parts.sort((a, b) => (a.part ?? 1) - (b.part ?? 1) || a.basename.localeCompare(b.basename));
        const explicitChapterSummary = parts.find((p) => p.chapterSummary)?.chapterSummary;
        const explicitPartSummary = parts.find((p) => p.summary)?.summary;
        const fallbackSummary = parts.length > 0 ? latestCondensedSentence(parts[parts.length - 1].margins) : undefined;
        const summarySource = explicitChapterSummary
          ? "chapter"
          : explicitPartSummary
            ? "part"
            : fallbackSummary
              ? "margins"
              : undefined;
        return {
          chapter,
          summary: explicitChapterSummary || explicitPartSummary || fallbackSummary || undefined,
          summarySource,
          hasChapterSummary: Boolean(explicitChapterSummary),
          hasExplicitSummary: Boolean(explicitChapterSummary || explicitPartSummary),
          parts
        };
      });

    entry.unassigned.sort((a, b) => a.basename.localeCompare(b.basename));

    const firstBookRaw = entry.items[0]?.book ?? entry.unassigned[0]?.book ?? entry.root?.basename ?? key;
    books.push({
      bookKey: key,
      bookTitle: entry.root?.basename ? normalizeNfc(entry.root.basename) : displayTitleFromBookKey(firstBookRaw),
      rootNotePath: entry.root?.path,
      summary: entry.root?.summary,
      chapters,
      unassigned: entry.unassigned
    });
  }

  books.sort((a, b) => a.bookTitle.localeCompare(b.bookTitle));
  standalone.sort((a, b) => a.basename.localeCompare(b.basename));

  return { books, standalone };
}

export function getLockedPriorChapters(
  book: BookTree,
  targetChapter: number,
  unlockedUpTo: number
): ChapterGroup[] {
  if (targetChapter <= 1 || targetChapter <= unlockedUpTo) return [];
  return book.chapters.filter((c) => c.chapter < targetChapter);
}

export function buildDeckName(prefix: string, bookTitle?: string, chapter?: number): string {
  const clean = (s: string) => s.replace(/::+/g, ":").trim();
  const root = clean(prefix || "Books");
  if (!bookTitle) return `${root}::Standalone Notes`;
  const book = clean(bookTitle);
  if (!chapter) return `${root}::${book}`;
  return `${root}::${book}::Chapter ${chapter}`;
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function renderInlineMarkdownToHtml(text: string): string {
  const escaped = escapeHtml(text);
  const codeSpans: string[] = [];
  const withPlaceholders = escaped.replace(/`([^`\n]+)`/g, (_m, code: string) => {
    const idx = codeSpans.push(`<code>${code}</code>`) - 1;
    return `\u0000CODE${idx}\u0000`;
  });
  const formatted = withPlaceholders
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, "<em>$1</em>");
  return formatted.replace(/\u0000CODE(\d+)\u0000/g, (_m, idx: string) => codeSpans[Number(idx)] ?? "");
}

const SYMBOL_ANKI_TAG: Record<MarginSymbol, string> = {
  "★": "mr-core",
  "?": "mr-verify",
  "!": "mr-insight",
  "→": "mr-action",
  "e.g.": "mr-example"
};

export function computeAnkiSyncTag(
  notePath: string,
  block: Pick<MarginBlock, "title" | "current">
): string {
  const input = `${notePath}\0${block.title.trim()}\0${block.current.normalize("NFC").trim().toLowerCase()}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `mr-uid-${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

export function buildAnkiTags(notePath: string, block: MarginBlock): string[] {
  const tags = ["obsidian", "marginalia-recall", computeAnkiSyncTag(notePath, block)];
  if (block.symbol) {
    tags.push(SYMBOL_ANKI_TAG[block.symbol]);
  }
  return tags;
}

export interface AnkiCardPayloadInput {
  block: MarginBlock;
  vaultName: string;
  notePath: string;
  noteTitle: string;
  bookTitle?: string;
  chapter?: number;
  deckPrefix: string;
  modelName: string;
  frontField: string;
  backField: string;
}

export interface BuiltAnkiCard {
  deckName: string;
  modelName: string;
  frontHtml: string;
  backHtml: string;
  ankiId?: number;
}

export function buildAnkiCard(input: AnkiCardPayloadInput): BuiltAnkiCard {
  const deckName = buildDeckName(input.deckPrefix, input.bookTitle, input.chapter);
  const contextLabel = input.bookTitle
    ? `${input.bookTitle}${input.chapter ? ` — Chapter ${input.chapter}` : ""} (${input.block.title})`
    : `${input.noteTitle} (${input.block.title})`;

  const promptText =
    input.block.question ||
    (input.block.cumulative
      ? `What idea comes next in ${contextLabel}?`
      : `Recall and explain aloud the core idea of ${contextLabel}:`);
  // Without an explicit question, the rollup gives the front enough context to be answerable
  const contextOnFront = !input.block.question && Boolean(input.block.cumulative);

  let frontHtml = `<div><strong>${renderInlineMarkdownToHtml(promptText)}</strong></div>`;
  if (contextOnFront) {
    frontHtml += `<div style="margin-top:6px;"><em>So far:</em> ${renderInlineMarkdownToHtml(input.block.cumulative)}</div>`;
  }
  frontHtml += `<div style="color:#666;font-size:0.85em;margin-top:6px;">${escapeHtml(contextLabel)}</div>`;

  const uri = `obsidian://open?vault=${encodeURIComponent(input.vaultName)}&file=${encodeURIComponent(input.notePath)}`;
  const backParts: string[] = [];
  if (input.block.cumulative && !contextOnFront) {
    backParts.push(`<div><em>Cumulative:</em> ${renderInlineMarkdownToHtml(input.block.cumulative)}</div>`);
  }
  backParts.push(`<div style="margin-top:4px;"><strong>Core idea:</strong> ${renderInlineMarkdownToHtml(input.block.current)}</div>`);
  if (input.block.example) {
    backParts.push(`<div style="margin-top:6px;"><em>Everyday example:</em> ${renderInlineMarkdownToHtml(input.block.example)}</div>`);
  }
  if (input.block.reflection) {
    backParts.push(`<div style="margin-top:6px;color:#444;"><em>Personal takeaway:</em> ${renderInlineMarkdownToHtml(input.block.reflection)}</div>`);
  }
  backParts.push(`<div style="margin-top:10px;font-size:0.85em;"><a href="${uri}">Open in Obsidian</a></div>`);

  return {
    deckName,
    modelName: input.modelName,
    frontHtml,
    backHtml: backParts.join(""),
    ankiId: input.block.ankiId
  };
}

export interface BookProgress {
  totalChapters: number;
  summarizedChapters: number;
  totalNotes: number;
  syncedNotes: number;
  percent: number;
}

export function computeBookProgress(book: BookTree): BookProgress {
  const totalChapters = book.chapters.length;
  let summarizedChapters = 0;
  let totalNotes = 0;
  let syncedNotes = 0;

  for (const ch of book.chapters) {
    const hasSummary =
      ch.hasChapterSummary !== undefined
        ? ch.hasChapterSummary || (ch.parts.length <= 1 && Boolean(ch.hasExplicitSummary))
        : ch.hasExplicitSummary !== undefined
          ? ch.hasExplicitSummary
          : Boolean(ch.summary && ch.summary.trim().length > 0);
    if (hasSummary) summarizedChapters++;
    for (const p of ch.parts) {
      totalNotes += p.margins.length;
      for (const m of p.margins) {
        if (m.ankiId) syncedNotes++;
      }
    }
  }

  for (const u of book.unassigned ?? []) {
    totalNotes += u.margins.length;
    for (const m of u.margins) {
      if (m.ankiId) syncedNotes++;
    }
  }

  const percent = totalChapters === 0 ? 0 : Math.round((summarizedChapters / totalChapters) * 100);
  return { totalChapters, summarizedChapters, totalNotes, syncedNotes, percent };
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export function filterLibraryIndex(index: LibraryIndex, rawQuery: string): LibraryIndex {
  const q = normalizeNfc(rawQuery).trim().toLowerCase();
  if (!q) return index;

  const matchesText = (s?: string) => Boolean(s && normalizeNfc(s).toLowerCase().includes(q));
  const matchesPart = (n: NoteDescriptor) =>
    matchesText(n.basename) ||
    matchesText(n.summary) ||
    matchesText(n.chapterSummary) ||
    n.margins.some(
      (m) =>
        matchesText(m.symbol) ||
        matchesText(m.title) ||
        matchesText(m.cumulative) ||
        matchesText(m.current) ||
        matchesText(m.example) ||
        matchesText(m.reflection) ||
        matchesText(m.question)
    );

  const books: BookTree[] = [];
  for (const b of index.books) {
    if (matchesText(b.bookTitle) || matchesText(b.summary)) {
      books.push(b);
      continue;
    }
    const filteredChapters = b.chapters
      .map((ch) => {
        if (matchesText(ch.summary) || `chapter ${ch.chapter}`.includes(q)) return ch;
        const parts = ch.parts.filter(matchesPart);
        return parts.length > 0 ? { ...ch, parts } : null;
      })
      .filter((ch): ch is ChapterGroup => ch !== null);
    const filteredUnassigned = (b.unassigned ?? []).filter(matchesPart);

    if (filteredChapters.length > 0 || filteredUnassigned.length > 0) {
      books.push({ ...b, chapters: filteredChapters, unassigned: filteredUnassigned });
    }
  }

  const standalone = index.standalone.filter(matchesPart);
  return { books, standalone };
}

// ─── Jeffrey Kaplan Method Helpers (v3.1.0 + v3.4.0 Vietnamese NLP) ───

const ABBREV_RE =
  /(?<!\p{L})(?:et\s+al|u\.s\.a|u\.s|u\.k|v\.v|e\.g|i\.e|dr|mr|mrs|ms|prof|vs|etc|st|ch|p|pp|fig|no|vol|vd|tr|ts|ths|pgs|gs|tp|stt|tức|đ|q)\./giu;

const STOPWORDS: ReadonlySet<string> = new Set([
  // English function words
  "the", "and", "for", "that", "this", "with", "from", "are", "was", "were", "been", "being",
  "have", "has", "had", "not", "but", "what", "when", "where", "who", "which", "why", "how",
  "into", "onto", "than", "then", "them", "they", "their", "there", "these", "those", "such",
  "can", "will", "would", "could", "should", "may", "might", "must", "about", "over", "under",
  "between", "through", "during", "before", "after", "above", "below", "also", "only", "very",
  "just", "more", "most", "other", "some", "any", "each", "every", "both", "its", "our", "your",
  "his", "her", "out", "off", "per", "via",
  // Vietnamese function words
  "là", "và", "của", "có", "những", "các", "một", "trong", "được", "cho", "với", "không",
  "này", "đó", "khi", "để", "như", "từ", "về", "hay", "hoặc", "nhưng", "mà", "thì", "bị",
  "do", "bởi", "theo", "tại", "trên", "dưới", "giữa", "sau", "trước", "đang", "đã", "sẽ",
  "vẫn", "còn", "cũng", "rất", "quá", "hơn", "nhất", "nếu", "vì", "nên", "tuy", "dù", "rằng",
  "việc", "sự", "cách", "điều", "người", "cái", "chiếc", "nhiều", "ít", "mọi", "mỗi", "khác"
]);

export function countSentences(text: string): number {
  const cleaned = text
    .trim()
    .replace(/https?:\/\/[^\s)]+/gi, (u) => u.replace(/\.+(?=\S)/g, ""))
    .replace(/\bwww\.[^\s)]+/gi, (u) => u.replace(/\.+(?=\S)/g, ""))
    .replace(/\bv?\d+(?:\.\d+)+\b/gi, (m) => m.replace(/\./g, ""))
    .replace(/\b[A-Za-z]+\.(?:js|ts|py|md|json|css|html|io|ai|org|com|net)\b/gi, (m) => m.replace(/\./g, ""))
    .replace(ABBREV_RE, (m) => m.replace(/\./g, ""))
    .replace(/\d+\.\d+/g, (m) => m.replace(".", ""));
  if (!cleaned) return 0;
  const parts = cleaned
    .split(/[.!?…]+["'”’)\]]*(?:\s+|$)/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  return Math.max(1, parts.length);
}

function tokenizeNormalized(text: string): string[] {
  return text
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2);
}

/**
 * Estimates how heavily a summary copies directly from the source paragraph (0..1).
 * Combines contiguous 3-word phrase overlap, 2-word compound overlap (vital for Vietnamese
 * disyllabic terms), and non-stopword lexical overlap so genuine rephrasing stays low.
 */
export function computeCopyOverlap(summary: string, sourceParagraph: string): number {
  const sumTokens = tokenizeNormalized(summary);
  const srcTokens = tokenizeNormalized(sourceParagraph);
  if (sumTokens.length < 4 || srcTokens.length < 4) return 0;

  const srcJoined = ` ${srcTokens.join(" ")} `;

  let copiedTrigrams = 0;
  const totalTrigrams = Math.max(1, sumTokens.length - 2);
  for (let i = 0; i <= sumTokens.length - 3; i++) {
    const trigram = ` ${sumTokens[i]} ${sumTokens[i + 1]} ${sumTokens[i + 2]} `;
    if (srcJoined.includes(trigram)) copiedTrigrams++;
  }
  const trigramRatio = copiedTrigrams / totalTrigrams;

  let copiedBigrams = 0;
  const totalBigrams = Math.max(1, sumTokens.length - 1);
  for (let i = 0; i <= sumTokens.length - 2; i++) {
    const bigram = ` ${sumTokens[i]} ${sumTokens[i + 1]} `;
    if (srcJoined.includes(bigram)) copiedBigrams++;
  }
  const bigramRatio = copiedBigrams / totalBigrams;

  const isContentWord = (w: string) => w.length >= 2 && !STOPWORDS.has(w);
  const srcSet = new Set(srcTokens.filter(isContentWord));
  const sumContent = sumTokens.filter(isContentWord);
  const wordRatio =
    sumContent.length === 0
      ? 0
      : sumContent.filter((w) => srcSet.has(w)).length / sumContent.length;

  return Math.min(1, Number((trigramRatio * 0.6 + bigramRatio * 0.2 + wordRatio * 0.2).toFixed(2)));
}

function findFrontmatterEnd(lines: string[]): number {
  if (lines[0]?.trim() !== "---") return -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === "---") return i;
  }
  return -1;
}

export function extractPrecedingParagraph(markdown: string, cursorLine: number): string {
  const lines = markdown.split(/\r?\n/);
  let end = Math.min(cursorLine, lines.length - 1);

  // Determine frontmatter end so we never treat YAML as source prose
  const fmEnd = findFrontmatterEnd(lines);

  const fenceLines = new Set<number>();
  let inFence: string | null = null;
  for (let i = fmEnd + 1; i < lines.length; i++) {
    const fm = lines[i].match(FENCE_RE);
    if (fm) {
      const marker = fm[1][0];
      fenceLines.add(i);
      if (!inFence) inFence = marker;
      else if (inFence === marker) inFence = null;
    } else if (inFence) {
      fenceLines.add(i);
    }
  }

  while (end > fmEnd) {
    const t = lines[end].trim();
    if (t && !fenceLines.has(end) && !t.startsWith(">") && !t.startsWith("#")) break;
    end--;
  }
  if (end <= fmEnd) return "";

  const collected: string[] = [];
  for (let i = end; i > fmEnd; i--) {
    const t = lines[i].trim();
    if (!t || fenceLines.has(i) || t.startsWith(">") || t.startsWith("#")) break;
    collected.unshift(t);
  }
  return collected.join(" ");
}

function isProseLine(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (/^#{1,6}(?:\s|$)/.test(trimmed)) return false;
  if (FENCE_RE.test(text)) return false;
  if (/^\s*>/.test(text)) return false;
  if (/^\s*(?:[-*+]|\d+\.)\s/.test(text)) return false;
  if (/^\s*\|/.test(text)) return false;
  if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(text)) return false;
  return true;
}

/**
 * Resolves a safe 0-indexed line after which a `[!margin]` callout can be inserted,
 * avoiding splits inside YAML frontmatter, fenced code blocks, callouts, tables, or mid-paragraph prose.
 */
export function findSafeInsertLine(markdown: string, cursorLine: number): number {
  const lines = markdown.split(/\r?\n/);
  if (lines.length === 0) return 0;

  const fmEnd = findFrontmatterEnd(lines);
  const line = Math.max(0, Math.min(cursorLine, lines.length - 1));
  if (fmEnd >= 0 && line <= fmEnd) return fmEnd;

  let activeFence: { marker: string; start: number } | null = null;
  const fenceSpans: Array<{ start: number; end: number }> = [];
  for (let i = fmEnd + 1; i < lines.length; i++) {
    const fm = lines[i].match(FENCE_RE);
    if (fm) {
      const marker = fm[1][0];
      if (!activeFence) {
        activeFence = { marker, start: i };
      } else if (activeFence.marker === marker) {
        fenceSpans.push({ start: activeFence.start, end: i });
        activeFence = null;
      }
    }
  }
  if (activeFence) {
    fenceSpans.push({ start: activeFence.start, end: lines.length - 1 });
  }
  const enclosingFence = fenceSpans.find((s) => line >= s.start && line <= s.end);
  if (enclosingFence) return enclosingFence.end;

  const blocks = parseMarginBlocks(markdown);
  const mb = findMarginBlockAtLine(blocks, line);
  if (mb) return mb.endLine;

  if (/^\s*>/.test(lines[line])) {
    let end = line;
    while (
      end + 1 < lines.length &&
      /^\s*>/.test(lines[end + 1]) &&
      !ADJACENT_CALLOUT_RE.test(lines[end + 1])
    ) {
      end++;
    }
    return end;
  }

  if (/^\s*\|/.test(lines[line])) {
    let end = line;
    while (end + 1 < lines.length && /^\s*\|/.test(lines[end + 1])) {
      end++;
    }
    return end;
  }

  if (isProseLine(lines[line])) {
    let end = line;
    while (end + 1 < lines.length && isProseLine(lines[end + 1])) {
      end++;
    }
    return end;
  }

  return line;
}

export function getPriorMarginBlocks(blocks: MarginBlock[], insertAfterLine: number): MarginBlock[] {
  return blocks.filter((b) => b.endLine <= insertAfterLine);
}

export function stripInlineMarkdown(text: string): string {
  return text
    .normalize("NFC")
    .replace(/%%[\s\S]*?%%/g, " ")
    .replace(/\[\^[^\]]+\]/g, " ")
    .replace(/<\/?[A-Za-z][^>]*>/g, " ")
    .replace(/\$\$?/g, "")
    .replace(/!\[\[[^\]]*\]\]/g, " ")
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_~`==]+/g, "")
    .replace(/^\s*(?:[-*+]|\d+\.)\s+/, "")
    .replace(/^\s*#{1,6}\s+/, "")
    .replace(/^\s*>\s?/, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export interface LineRange {
  startLine: number;
  endLine: number;
}

/**
 * Locates the line range (0-indexed) of the unique non-margin paragraph/block containing `snippet`.
 * Returns `null` when empty, not found, or ambiguous across multiple paragraphs.
 */
export function findParagraphRangeForSnippet(markdown: string, snippet: string): LineRange | null {
  const cleanSnippet = stripInlineMarkdown(snippet);
  if (!cleanSnippet) return null;

  const lines = markdown.split(/\r?\n/);
  const marginBlocks = parseMarginBlocks(markdown);
  const marginLines = new Set<number>();
  for (const m of marginBlocks) {
    for (let k = m.startLine; k <= m.endLine; k++) marginLines.add(k);
  }

  let i = 0;
  if (lines[0]?.trim() === "---") {
    i = 1;
    while (i < lines.length && lines[i].trim() !== "---") i++;
    if (i < lines.length) i++;
  }

  let inFence: string | null = null;
  const blockEntries: Array<LineRange & { text: string }> = [];
  const matched: LineRange[] = [];

  while (i < lines.length) {
    const fenceMatch = lines[i].match(FENCE_RE);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (!inFence) inFence = marker;
      else if (inFence === marker) inFence = null;
      i++;
      continue;
    }
    if (inFence || marginLines.has(i) || !lines[i].trim()) {
      i++;
      continue;
    }

    const blockLines: string[] = [];
    const startLine = i;
    let endLine = i;
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !marginLines.has(i) &&
      !FENCE_RE.test(lines[i])
    ) {
      blockLines.push(stripInlineMarkdown(lines[i]));
      endLine = i;
      i++;
    }

    const normalizedBlock = blockLines.filter(Boolean).join(" ");
    if (normalizedBlock) {
      blockEntries.push({ text: normalizedBlock, startLine, endLine });
      if (normalizedBlock.includes(cleanSnippet)) {
        matched.push({ startLine, endLine });
      }
    }
  }

  if (matched.length === 1) return matched[0];

  if (matched.length === 0 && /\r?\n/.test(snippet)) {
    const segments = snippet
      .split(/\r?\n/)
      .map((s) => stripInlineMarkdown(s))
      .filter((s) => s.length >= 15);
    if (segments.length > 0) {
      const tail = segments[segments.length - 1];
      const tailMatches = blockEntries.filter((b) => b.text.includes(tail));
      if (tailMatches.length === 1) return { startLine: tailMatches[0].startLine, endLine: tailMatches[0].endLine };
    }
  }

  return null;
}

/** Closing line (0-indexed) of the unique paragraph containing `snippet`, or `null`. */
export function findInsertLineAfterSnippet(markdown: string, snippet: string): number | null {
  return findParagraphRangeForSnippet(markdown, snippet)?.endLine ?? null;
}

export interface ReplaceMarginOptions {
  expectedCurrent?: string;
}

export interface ReplaceMarginResult {
  text: string;
  replaced: boolean;
}

/**
 * Safely replaces an existing `[!margin]` callout block while preserving its hidden `%%anki:<id>%%`
 * marker even if the caller did not pass `updatedInput.ankiId`, and reports whether a match was found.
 */
export function replaceMarginBlockDetailed(
  markdown: string,
  targetIndex: number,
  updatedInput: FormatMarginInput,
  options: ReplaceMarginOptions = {}
): ReplaceMarginResult {
  const blocks = parseMarginBlocks(markdown);
  const target =
    resolveAnkiTargetBlock(blocks, {
      index: targetIndex,
      ankiId: updatedInput.ankiId ?? 0,
      expectedCurrent: options.expectedCurrent,
      previousAnkiId: updatedInput.ankiId
    }) ??
    blocks.find(
      (b) => b.index === targetIndex && (!options.expectedCurrent || b.current === options.expectedCurrent)
    );

  if (!target) return { text: markdown, replaced: false };

  const preservedAnkiId = updatedInput.ankiId ?? target.ankiId;
  const preservedAnchorFp = updatedInput.anchorFingerprint ?? target.anchorFingerprint;
  const formatted = formatMarginCallout({
    ...updatedInput,
    index: target.index,
    ankiId: preservedAnkiId,
    anchorFingerprint: preservedAnchorFp
  });

  const lines = markdown.split(/\r?\n/);
  lines.splice(target.startLine, target.endLine - target.startLine + 1, ...formatted.split("\n"));
  return { text: lines.join(detectEol(markdown)), replaced: true };
}

/**
 * Safely replaces an existing `[!margin]` callout block while preserving its hidden `%%anki:<id>%%`
 * and `%%anchor:<fp>%%` markers even if the caller did not pass them.
 */
export function replaceMarginBlock(
  markdown: string,
  targetIndex: number,
  updatedInput: FormatMarginInput,
  options: ReplaceMarginOptions = {}
): string {
  return replaceMarginBlockDetailed(markdown, targetIndex, updatedInput, options).text;
}

/**
 * Safely removes an existing `[!margin]` callout block, verifying `expectedCurrent` when provided,
 * collapsing one adjacent blank line to prevent double blank gaps, and preserving EOL style.
 */
export function removeMarginBlockDetailed(
  markdown: string,
  targetIndex: number,
  options: ReplaceMarginOptions = {}
): ReplaceMarginResult {
  const blocks = parseMarginBlocks(markdown);
  const target = blocks.find(
    (b) => b.index === targetIndex && (!options.expectedCurrent || b.current === options.expectedCurrent)
  );
  if (!target) return { text: markdown, replaced: false };

  const lines = markdown.split(/\r?\n/);
  let removeStart = target.startLine;
  let removeCount = target.endLine - target.startLine + 1;

  const prevBlank = removeStart > 0 && lines[removeStart - 1].trim() === "";
  const nextLineIdx = removeStart + removeCount;
  const nextBlank = nextLineIdx < lines.length && lines[nextLineIdx].trim() === "";

  if (prevBlank && nextBlank) {
    removeStart -= 1;
    removeCount += 1;
  } else if (nextBlank && removeStart === 0) {
    removeCount += 1;
  } else if (prevBlank && nextLineIdx >= lines.length) {
    removeStart -= 1;
    removeCount += 1;
  }

  lines.splice(removeStart, removeCount);
  return { text: lines.join(detectEol(markdown)), replaced: true };
}

export interface MergePair {
  priorLabel: string;
  priorText: string;
  lastLabel: string;
  lastText: string;
}

/** Strict mode asks for a rollup on every second note (P3, P5, ...), merging the two summaries before it. */
export function isClusterBoundary(priorCount: number): boolean {
  return priorCount >= 2 && priorCount % 2 === 0;
}

export function getMergePair(priorBlocks: MarginBlock[]): MergePair | null {
  if (!isClusterBoundary(priorBlocks.length)) return null;
  const last = priorBlocks[priorBlocks.length - 1];
  const prev = priorBlocks[priorBlocks.length - 2];
  return { priorLabel: prev.title, priorText: prev.current, lastLabel: last.title, lastText: last.current };
}

/**
 * Original summaries written since the last rollup (the block carrying it included, since its own
 * summary is not merged yet). Rollups are rebuilt from these, not from the previous rollup.
 */
export function getRollupSources(priorBlocks: MarginBlock[], max = 8): MarginBlock[] {
  let start = 0;
  for (let i = priorBlocks.length - 1; i >= 0; i--) {
    if (priorBlocks[i].cumulative) {
      start = i;
      break;
    }
  }
  return priorBlocks.slice(Math.max(start, priorBlocks.length - max)).filter((b) => b.current.trim());
}

/** Human-readable numeric span for the blocks actually summarized in a rollup (e.g. "3–4"). */
export function formatRollupRange(sources: MarginBlock[]): string | undefined {
  if (sources.length === 0) return undefined;
  const first = sources[0].index;
  const last = sources[sources.length - 1].index;
  return first === last ? `${first}` : `${first}–${last}`;
}

/** UI label for the rollup input matching the exact source blocks that will be merged. */
export function formatRollupLabel(sources: MarginBlock[]): string {
  if (sources.length === 0) return "Rollup";
  if (sources.length === 1) return `Rollup (${sources[0].title})`;
  if (sources.length === 2) return `Rollup (${sources[0].title} + ${sources[1].title})`;
  return `Rollup (${sources[0].title}–${sources[sources.length - 1].title})`;
}

export interface EditorRangeReplacement {
  fromLine: number;
  fromCh: number;
  toLine: number;
  toCh: number;
  text: string;
}

/**
 * Computes the minimal line-bounded replacement to transform `before` into `after` via
 * `editor.replaceRange`, preserving CodeMirror's Undo stack (`Ctrl/Cmd+Z`).
 */
export function computeMinimalLineReplacement(
  before: string,
  after: string
): EditorRangeReplacement | null {
  if (before === after) return null;
  const a = before.split("\n");
  const b = after.split("\n");
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length - 1;
  let endB = b.length - 1;
  while (endA >= start && endB >= start && a[endA] === b[endB]) {
    endA--;
    endB--;
  }
  if (endA >= start && endB >= start) {
    return {
      fromLine: start,
      fromCh: 0,
      toLine: endA,
      toCh: a[endA].length,
      text: b.slice(start, endB + 1).join("\n")
    };
  }
  if (endA < start) {
    const inserted = b.slice(start, endB + 1).join("\n");
    if (start > 0) {
      const ch = a[start - 1].length;
      return { fromLine: start - 1, fromCh: ch, toLine: start - 1, toCh: ch, text: `\n${inserted}` };
    }
    return { fromLine: 0, fromCh: 0, toLine: 0, toCh: 0, text: `${inserted}\n` };
  }
  if (start > 0) {
    return {
      fromLine: start - 1,
      fromCh: a[start - 1].length,
      toLine: endA,
      toCh: a[endA].length,
      text: ""
    };
  }
  return { fromLine: 0, fromCh: 0, toLine: endA + 1, toCh: 0, text: "" };
}

/**
 * Pure transformation for atomic `vault.process` marginalia insertion (no Sync/iCloud TOCTOU race).
 */
export function insertMarginIntoMarkdown(
  raw: string,
  calloutMarkdown: string,
  sourceSnippet?: string
): { text: string; outcome: "anchored" | "fallback" | "appended" } {
  const eol = detectEol(raw);
  const calloutLines = calloutMarkdown.split(/\r?\n/);
  const calloutJoined = calloutLines.join(eol);
  if (sourceSnippet) {
    const anchorLine = findInsertLineAfterSnippet(raw, sourceSnippet);
    if (anchorLine !== null) {
      const lines = raw.split(/\r?\n/);
      const insertItems = ["", ...calloutLines];
      if (anchorLine + 1 < lines.length && lines[anchorLine + 1].trim() !== "") {
        insertItems.push("");
      }
      lines.splice(anchorLine + 1, 0, ...insertItems);
      return { text: lines.join(eol), outcome: "anchored" };
    }
    const base = raw.trim().length === 0 ? "" : `${raw.replace(/\r?\n+$/, "")}${eol}${eol}`;
    return { text: `${base}${calloutJoined}${eol}`, outcome: "fallback" };
  }
  if (raw.trim().length === 0) {
    return { text: `${calloutJoined}${eol}`, outcome: "appended" };
  }
  return { text: `${raw.replace(/\r?\n+$/, "")}${eol}${eol}${calloutJoined}${eol}`, outcome: "appended" };
}

/**
 * Resolves the target 0-indexed line for inserting a `[!margin]` block in Source mode.
 * Verifies `anchorEndLine` still matches `sourceSnippet` so edits above a pinned passage
 * re-locate the passage via snippet search instead of inserting at a stale line number.
 */
export function resolveSourceInsertLine(
  markdown: string,
  anchorEndLine: number | undefined,
  sourceSnippet: string | undefined,
  fallbackCursorLine: number
): { targetLine: number; anchoredToPassage: boolean } {
  const lines = markdown.split(/\r?\n/);
  const cleanSnippet = sourceSnippet ? stripInlineMarkdown(sourceSnippet) : "";

  if (typeof anchorEndLine === "number" && anchorEndLine >= 0 && anchorEndLine < lines.length) {
    if (!cleanSnippet) {
      return { targetLine: anchorEndLine, anchoredToPassage: true };
    }
    const matches = (hay: string): boolean =>
      hay.length > 0 &&
      (hay === cleanSnippet ||
        hay.includes(cleanSnippet) ||
        (cleanSnippet.includes(hay) && hay.length >= 8));
    const anchorBlock = stripInlineMarkdown(extractPrecedingParagraph(markdown, anchorEndLine));
    const anchorLineText = stripInlineMarkdown(lines[anchorEndLine]);
    if (matches(anchorBlock) || matches(anchorLineText)) {
      return { targetLine: anchorEndLine, anchoredToPassage: true };
    }
  }

  if (sourceSnippet) {
    const snippetLine = findInsertLineAfterSnippet(markdown, sourceSnippet);
    if (snippetLine !== null) {
      return { targetLine: snippetLine, anchoredToPassage: true };
    }
  }

  return { targetLine: fallbackCursorLine, anchoredToPassage: false };
}

/** Scans lines lazily (e.g. CM6 `doc.iterLines()`) and returns true on the first non-fenced `[!margin]` callout. */
export function iterLinesHasMarginCallout(lines: Iterable<string>): boolean {
  let inFence: string | null = null;
  for (const line of lines) {
    const fenceMatch = line.match(FENCE_RE);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (!inFence) inFence = marker;
      else if (inFence === marker) inFence = null;
      continue;
    }
    if (!inFence && MARGIN_HEADER_RE.test(line)) return true;
  }
  return false;
}

/** Collects 1-indexed line numbers belonging to non-fenced `[!margin]` callout blocks. */
export function collectMarginLineSet(lines: Iterable<string>): Set<number> {
  const result = new Set<number>();
  let inFence: string | null = null;
  let inMargin = false;
  let lineNo = 0;
  for (const line of lines) {
    lineNo++;
    const fenceMatch = line.match(FENCE_RE);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (!inFence) inFence = marker;
      else if (inFence === marker) inFence = null;
      inMargin = false;
      continue;
    }
    if (inFence) continue;
    if (MARGIN_HEADER_RE.test(line)) {
      inMargin = true;
      result.add(lineNo);
      continue;
    }
    if (inMargin) {
      if (/^\s*>/.test(line) && !ADJACENT_CALLOUT_RE.test(line)) {
        result.add(lineNo);
      } else {
        inMargin = false;
      }
    }
  }
  return result;
}

/** Updates or removes `quizProgress` keys prefixed with `${oldPath}::` when a note is renamed or deleted. */
export function migrateQuizProgressPath(
  progress: Record<string, QuizRecallState>,
  oldPath: string,
  newPath: string | null
): boolean {
  const prefix = `${oldPath}::`;
  let changed = false;
  for (const key of Object.keys(progress)) {
    if (!key.startsWith(prefix)) continue;
    const state = progress[key];
    delete progress[key];
    if (newPath !== null) {
      progress[`${newPath}::${key.slice(prefix.length)}`] = state;
    }
    changed = true;
  }
  return changed;
}

export interface DigestEntry {
  key: string;
  section: string;
  notePath: string;
  block: MarginBlock;
}

export function formatDigestMarkdown(title: string, entries: DigestEntry[]): string {
  const lines: string[] = [`# ${title} — Margin Digest`, ""];
  let currentSection = "";

  for (const entry of entries) {
    if (entry.section && entry.section !== currentSection) {
      currentSection = entry.section;
      lines.push(`## ${currentSection}`, "");
    }
    const b = entry.block;
    const prefix = b.symbol ? `${b.symbol} ` : "";
    lines.push(`- **${prefix}${b.title}:** ${b.current}`);
    if (b.cumulative) lines.push(`  - *Cluster rollup:* ${b.cumulative}`);
    if (b.example) lines.push(`  - *Everyday example:* ${b.example}`);
    if (b.reflection) lines.push(`  - *Personal takeaway:* ${b.reflection}`);
  }
  lines.push("");
  return lines.join("\n");
}

export function filterDigestBySymbol(
  entries: DigestEntry[],
  symbol: MarginSymbol | "all"
): DigestEntry[] {
  if (symbol === "all") return entries;
  return entries.filter((e) => e.block.symbol === symbol);
}

export function quizStateKey(
  notePath: string,
  block: Pick<MarginBlock, "ankiId" | "current">
): string {
  if (block.ankiId) return `anki:${block.ankiId}`;
  const norm = block.current.normalize("NFC").trim().toLowerCase().replace(/\s+/g, " ").slice(0, 80);
  return `${notePath}::${norm}`;
}

export function updateQuizRecallState(
  prev: QuizRecallState | undefined,
  outcome: "clear" | "foggy",
  nowMs = Date.now()
): QuizRecallState {
  const prevWeight = prev?.weight ?? 1;
  const clearCount = (prev?.clearCount ?? 0) + (outcome === "clear" ? 1 : 0);
  const foggyCount = (prev?.foggyCount ?? 0) + (outcome === "foggy" ? 1 : 0);
  const weight =
    outcome === "foggy"
      ? Number(Math.min(5, Math.max(1.6, prevWeight * 1.8)).toFixed(2))
      : Number(Math.max(0.25, prevWeight * 0.55).toFixed(2));
  return {
    weight,
    clearCount,
    foggyCount,
    lastReviewedAt: nowMs
  };
}

export function pickPopQuizItem(
  entries: DigestEntry[],
  excludeKey?: string,
  rng: () => number = Math.random,
  recallStates?: Record<string, QuizRecallState>,
  nowMs = Date.now()
): DigestEntry | null {
  if (entries.length === 0) return null;
  const pool =
    entries.length > 1 && excludeKey ? entries.filter((e) => e.key !== excludeKey) : entries;
  if (pool.length === 0) return null;

  const weights = pool.map((entry) => {
    const state =
      recallStates?.[quizStateKey(entry.notePath, entry.block)] ?? recallStates?.[entry.key];
    let w = state ? Math.max(0.15, state.weight) : 1.0;

    if (entry.block.question || entry.block.example) {
      w *= 1.4;
    }

    if (state?.lastReviewedAt) {
      const elapsedMin = Math.max(0, (nowMs - state.lastReviewedAt) / 60000);
      if (elapsedMin < 10 && state.clearCount > 0 && state.weight < 1) {
        w *= 0.35;
      } else if (elapsedMin > 60 * 24 * 3) {
        w += Math.min(2, (elapsedMin / (60 * 24) - 3) / 7);
      }
    }

    return w;
  });

  const totalWeight = weights.reduce((acc, w) => acc + w, 0);
  if (totalWeight <= 0) {
    const idx = Math.floor(rng() * pool.length);
    return pool[Math.min(idx, pool.length - 1)] ?? null;
  }

  let target = Math.max(0, Math.min(0.999999999, rng())) * totalWeight;
  for (let i = 0; i < pool.length; i++) {
    target -= weights[i];
    if (target < 0) return pool[i];
  }
  return pool[pool.length - 1] ?? null;
}

// ─── v3.3.0 personal-use helpers ───

const KEY_SYMBOLS: ReadonlySet<MarginSymbol> = new Set<MarginSymbol>(["★", "!", "→"]);

/** Selective mode keeps Anki lean: only notes with a question or a key symbol, plus anything already synced. */
export function shouldSyncToAnki(block: MarginBlock, selective: boolean): boolean {
  if (!block.current) return false;
  if (!selective || block.ankiId) return true;
  return Boolean(block.question) || (block.symbol !== undefined && KEY_SYMBOLS.has(block.symbol));
}

/** Last `(mm:ss)`, `(h:mm:ss)` or `[mm:ss]` stamp in a transcript paragraph. */
export function extractTimestamp(paragraph: string): string | undefined {
  const all = [...paragraph.matchAll(/[([](\d{1,2}:\d{2}(?::\d{2})?)[)\]]/g)];
  return all.length > 0 ? all[all.length - 1][1] : undefined;
}

const AUTO_LABEL_RE = /^(¶|P|M|Paragraph\s+)(\d+)$/i;
const HEADER_AUTO_LABEL_RE =
  /^((?:(?:★|\?|!|→|->|e\.g\.|eg\.|VD(?=[:\s]|$):?)\s*)?)((¶|P|M|Paragraph\s+)(\d+))(?=\s|$)/i;

function preferredAutoPrefix(existingTitles: readonly string[] = []): string {
  let hasParagraph = false;
  let hasP = false;
  let hasM = false;
  let hasPilcrow = false;
  for (const title of existingTitles) {
    const m = title.trim().match(AUTO_LABEL_RE);
    if (!m) continue;
    const prefix = m[1];
    if (prefix === "P" || prefix.toLowerCase() === "p") hasP = true;
    else if (prefix === "¶") hasPilcrow = true;
    else if (prefix === "M" || prefix.toLowerCase() === "m") hasM = true;
    else hasParagraph = true;
  }
  if (hasP) return "P";
  if (hasPilcrow) return "¶";
  if (hasM) return "M";
  if (hasParagraph) return "Paragraph ";
  return "¶";
}

export function defaultLocationLabel(
  index: number,
  sourceParagraph: string,
  existingTitles: readonly string[] = []
): string {
  const ts = extractTimestamp(sourceParagraph);
  if (ts && !existingTitles.some((t) => t.trim() === ts)) return ts;
  return `${preferredAutoPrefix(existingTitles)}${index}`;
}

export interface AutoLabelEdit {
  line: number;
  from: string;
  to: string;
}

/**
 * Computes header line edits to keep sequential auto-generated labels (¶N, PN, MN, Paragraph N)
 * aligned with 1-based block order after inserting a margin block mid-note. Custom titles are untouched.
 */
export function computeAutoLabelEdits(markdown: string): AutoLabelEdit[] {
  const blocks = parseMarginBlocks(markdown);
  if (blocks.length === 0) return [];
  const lines = markdown.split(/\r?\n/);
  const edits: AutoLabelEdit[] = [];
  for (const block of blocks) {
    const orig = lines[block.startLine] ?? "";
    const hdr = orig.match(/^(\s*>\s*\[!margin\][+-]?\s*)(.*)$/i);
    if (!hdr) continue;
    const rest = hdr[2];
    const m = rest.match(HEADER_AUTO_LABEL_RE);
    if (!m) continue;
    const symPart = m[1];
    const oldLabel = m[2];
    const newLabel = `${m[3]}${block.index}`;
    if (newLabel === oldLabel) continue;
    const next = `${hdr[1]}${symPart}${newLabel}${rest.slice(m[0].length)}`;
    if (next !== orig) edits.push({ line: block.startLine, from: orig, to: next });
  }
  return edits;
}

export function applyAutoLabelEditsToMarkdown(markdown: string): string {
  const edits = computeAutoLabelEdits(markdown);
  if (edits.length === 0) return markdown;
  const lines = markdown.split(/\r?\n/);
  for (const e of edits) {
    if (e.line >= 0 && e.line < lines.length) lines[e.line] = e.to;
  }
  return lines.join(detectEol(markdown));
}

export const COPY_THRESHOLD = 0.6;

export interface MarginDraft {
  cumulative: string;
  current: string;
  needsCumulative: boolean;
  strict: boolean;
  sourceParagraph: string;
  forceOverride?: boolean;
}

/** Shared by the popup and the Margin Pad so both enforce identical rules. */
export function validateMarginDraft(d: MarginDraft): { field: "cumulative" | "current"; message: string } | null {
  if (!d.current.trim()) return { field: "current", message: "Write at least one summary sentence first." };
  if (!d.strict || d.forceOverride) return null;
  if (d.needsCumulative && !d.cumulative.trim()) {
    return { field: "cumulative", message: "Strict Kaplan mode: merge the two summaries in this cluster into 1 connecting sentence." };
  }
  if (d.needsCumulative && countSentences(d.cumulative) > 1) {
    return { field: "cumulative", message: "Strict Kaplan mode: the cluster rollup must be a single sentence." };
  }
  if (countSentences(d.current) > 1) {
    return { field: "current", message: "Strict Kaplan mode: condense the current paragraph into a single sentence." };
  }
  if (d.sourceParagraph && computeCopyOverlap(d.current, d.sourceParagraph) >= COPY_THRESHOLD) {
    return { field: "current", message: "Strict Kaplan mode: too closely copied—rephrase in your own words." };
  }
  return null;
}

/** Chapter from a leading number or "Chapter/Chương N" in the file name, else next after the siblings. */
export function inferChapterNumber(basename: string, siblingChapters: number[]): number {
  const m = basename.match(/^(?:(?:chapter|chương|ch\.?)\s*)?(\d{1,3})(?!\d)/i);
  if (m) return Number.parseInt(m[1], 10);
  return siblingChapters.length > 0 ? Math.max(...siblingChapters) + 1 : 1;
}

// ─── v5.1.0-refero-polish helpers: Anchor Drift Guard, Inline Prefixes, Quick Stats & Diffing ───

function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/**
 * Computes a normalized NFC anchor fingerprint (~41 chars): first 32 cleaned chars + `~` + FNV-1a 8-hex hash.
 * Survives paragraph insertions above existing margins and Vietnamese NFD/NFC differences.
 */
export function computeAnchorFingerprint(paragraphText: string): string {
  const cleaned = stripInlineMarkdown(paragraphText).replace(/%/g, "").replace(/~/g, " ").trim();
  if (!cleaned) return "";
  const hash8 = fnv1aHex(cleaned);
  const prefix = cleaned.slice(0, 32).trim();
  return `${prefix}~${hash8}`;
}

export interface NoteParagraph {
  /** 1-based paragraph index (matches `P1`, `P2`, ...). */
  index: number;
  /** 0-indexed starting line in the markdown document. */
  startLine: number;
  /** 0-indexed ending line in the markdown document. */
  endLine: number;
  /** Original raw text joined with spaces. */
  text: string;
  /** Normalized lowercase NFC plain text stripped of inline markdown. */
  cleaned: string;
  /** Normalized fingerprint from `computeAnchorFingerprint`. */
  fingerprint: string;
}

/**
 * Extracts non-heading, non-frontmatter, non-code, non-margin prose paragraphs in document order
 * with 1-based index numbers (`P1`, `P2`, ...) and normalized anchor fingerprints.
 */
export function extractNoteParagraphs(markdown: string): NoteParagraph[] {
  const lines = markdown.split(/\r?\n/);
  const marginLineSet1 = collectMarginLineSet(lines);
  const fmEnd = findFrontmatterEnd(lines);
  const paragraphs: NoteParagraph[] = [];

  let inFence: string | null = null;
  let i = fmEnd + 1;

  while (i < lines.length) {
    const rawLine = lines[i];
    const fenceMatch = rawLine.match(FENCE_RE);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (!inFence) inFence = marker;
      else if (inFence === marker) inFence = null;
      i++;
      continue;
    }
    if (inFence || marginLineSet1.has(i + 1)) {
      i++;
      continue;
    }
    const trimmed = rawLine.trim();
    if (
      !trimmed ||
      /^#{1,6}(?:\s|$)/.test(trimmed) ||
      /^(?:---+|\*\*\*+|___+)\s*$/.test(trimmed)
    ) {
      i++;
      continue;
    }

    const startLine = i;
    let endLine = i;
    const collected: string[] = [];
    while (i < lines.length) {
      const cur = lines[i];
      if (FENCE_RE.test(cur) || marginLineSet1.has(i + 1)) break;
      const curTrim = cur.trim();
      if (
        !curTrim ||
        /^#{1,6}(?:\s|$)/.test(curTrim) ||
        /^(?:---+|\*\*\*+|___+)\s*$/.test(curTrim)
      ) {
        break;
      }
      collected.push(curTrim);
      endLine = i;
      i++;
    }

    const text = normalizeNfc(collected.join(" "));
    const cleaned = stripInlineMarkdown(text);
    if (!cleaned) continue;
    const fingerprint = computeAnchorFingerprint(text);
    paragraphs.push({
      index: paragraphs.length + 1,
      startLine,
      endLine,
      text,
      cleaned,
      fingerprint
    });
  }

  return paragraphs;
}

/** Finds the paragraph containing 0-indexed `line0`, or the nearest preceding paragraph. */
export function findActiveParagraphAtLine(
  paragraphs: readonly NoteParagraph[],
  line0: number
): NoteParagraph | null {
  if (paragraphs.length === 0) return null;
  let nearest: NoteParagraph | null = null;
  for (const p of paragraphs) {
    if (line0 >= p.startLine && line0 <= p.endLine) return p;
    if (p.endLine <= line0) nearest = p;
    else break;
  }
  return nearest;
}

export interface ResolvedMarginAnchor {
  paragraph: NoteParagraph | null;
  status: "matched" | "fallback" | "unlinked";
}

/**
 * Resolves a margin block back to its source paragraph using Anchor Drift Guard:
 * 1) Match normalized NFC fingerprint (exact hash first, then snippet prefix).
 * 2) If a fingerprint is stored and nothing matches, mark as `"unlinked"`.
 * 3) For legacy blocks without a fingerprint, fall back to `P{n}`/`¶{n}` title or nearest preceding paragraph.
 */
export function resolveMarginAnchor(
  block: Pick<MarginBlock, "title" | "startLine" | "anchorFingerprint">,
  paragraphs: readonly NoteParagraph[]
): ResolvedMarginAnchor {
  const fp = block.anchorFingerprint ? normalizeNfc(block.anchorFingerprint.trim()) : "";
  if (fp) {
    const exact = paragraphs.filter((p) => p.fingerprint === fp);
    if (exact.length === 1) return { paragraph: exact[0], status: "matched" };
    if (exact.length > 1) {
      const closest = [...exact].sort(
        (a, b) => Math.abs(a.endLine - block.startLine) - Math.abs(b.endLine - block.startLine)
      )[0];
      return { paragraph: closest, status: "matched" };
    }

    const tildeIdx = fp.lastIndexOf("~");
    const rawPrefix = tildeIdx > 0 ? fp.slice(0, tildeIdx).trim() : fp;
    const prefix = rawPrefix.toLowerCase();
    if (prefix.length >= 10) {
      const partial = paragraphs.filter(
        (p) => p.cleaned.startsWith(prefix) || p.cleaned.includes(prefix)
      );
      if (partial.length > 0) {
        const closest = [...partial].sort(
          (a, b) => Math.abs(a.endLine - block.startLine) - Math.abs(b.endLine - block.startLine)
        )[0];
        return { paragraph: closest, status: "matched" };
      }
    }

    return { paragraph: null, status: "unlinked" };
  }

  // Legacy block without stored fingerprint
  const labelMatch = block.title.trim().match(/^(?:P|¶|M|Paragraph\s+)(\d+)$/i);
  if (labelMatch) {
    const idx = Number.parseInt(labelMatch[1], 10);
    if (idx >= 1 && idx <= paragraphs.length) {
      return { paragraph: paragraphs[idx - 1], status: "fallback" };
    }
  }

  let preceding: NoteParagraph | null = null;
  for (const p of paragraphs) {
    if (p.endLine <= block.startLine) preceding = p;
    else break;
  }
  return preceding ? { paragraph: preceding, status: "fallback" } : { paragraph: null, status: "unlinked" };
}

export interface InlineSymbolPrefixMatch {
  symbol: MarginSymbol;
  rest: string;
  strippedLength: number;
}

/**
 * Detects inline symbol shortcuts strictly at the start of Summary text:
 * `! ` → `!`, `? ` → `?`, `* ` → `★`, `- ` → `→`, `eg: ` (case-insensitive) → `e.g.`.
 */
export function detectInlineSymbolPrefix(text: string): InlineSymbolPrefixMatch | null {
  if (text.startsWith("! ")) return { symbol: "!", rest: text.slice(2), strippedLength: 2 };
  if (text.startsWith("? ")) return { symbol: "?", rest: text.slice(2), strippedLength: 2 };
  if (text.startsWith("* ")) return { symbol: "★", rest: text.slice(2), strippedLength: 2 };
  if (text.startsWith("- ")) return { symbol: "→", rest: text.slice(2), strippedLength: 2 };
  const egMatch = text.match(/^eg:\s/i);
  if (egMatch) {
    const len = egMatch[0].length;
    return { symbol: "e.g.", rest: text.slice(len), strippedLength: len };
  }
  return null;
}

export interface ActiveNoteQuickStats {
  totalMargins: number;
  questionCount: number;
  unsyncedAnkiCount: number;
  syncedAnkiCount: number;
  syncableAnkiCount: number;
}

export function computeActiveNoteQuickStats(
  blocks: readonly MarginBlock[],
  selectiveAnki: boolean
): ActiveNoteQuickStats {
  let questionCount = 0;
  let syncedAnkiCount = 0;
  let syncableAnkiCount = 0;
  let unsyncedAnkiCount = 0;
  for (const b of blocks) {
    if (b.question.trim()) questionCount++;
    if (b.ankiId) syncedAnkiCount++;
    if (shouldSyncToAnki(b, selectiveAnki)) {
      syncableAnkiCount++;
      if (!b.ankiId) unsyncedAnkiCount++;
    }
  }
  return {
    totalMargins: blocks.length,
    questionCount,
    unsyncedAnkiCount,
    syncedAnkiCount,
    syncableAnkiCount
  };
}

/** Formats a margin note into clean NFC-normalized plain text ready to paste into Anki. */
export function formatMarginAnkiClipboard(block: MarginBlock): string {
  const sym = block.symbol ? `${block.symbol} ` : "";
  const title = normalizeNfc(block.title);
  const prompt = block.question.trim()
    ? normalizeNfc(block.question.trim())
    : `Explain the core idea of ${sym}${title}`;
  const lines = [`Q: ${prompt}`, `A: ${normalizeNfc(block.current)}`];
  if (block.cumulative.trim()) lines.push(`Rollup: ${normalizeNfc(block.cumulative.trim())}`);
  if (block.example?.trim()) lines.push(`Example: ${normalizeNfc(block.example.trim())}`);
  if (block.reflection.trim()) lines.push(`Takeaway: ${normalizeNfc(block.reflection.trim())}`);
  return lines.join("\n");
}

/** Deep-equality check for parsed margin arrays to prevent redundant Saved Margins DOM re-renders. */
export function marginBlocksEqual(
  a: readonly MarginBlock[],
  b: readonly MarginBlock[]
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const ma = a[i];
    const mb = b[i];
    if (
      ma.index !== mb.index ||
      ma.title !== mb.title ||
      ma.symbol !== mb.symbol ||
      ma.startLine !== mb.startLine ||
      ma.endLine !== mb.endLine ||
      ma.cumulative !== mb.cumulative ||
      ma.current !== mb.current ||
      ma.example !== mb.example ||
      ma.reflection !== mb.reflection ||
      ma.question !== mb.question ||
      ma.ankiId !== mb.ankiId ||
      ma.anchorFingerprint !== mb.anchorFingerprint
    ) {
      return false;
    }
  }
  return true;
}

// ─── v5.1.0 Phase 2: Pure Draft Persistence Helpers (Map + debounced localStorage backup) ───

export function isDraftMeaningful(draft: MarginComposerDraft | undefined | null): boolean {
  if (!draft || typeof draft !== "object") return false;
  return Boolean(
    draft.symbol ||
      (typeof draft.title === "string" && draft.title.trim().length > 0) ||
      (typeof draft.cumulative === "string" && draft.cumulative.trim().length > 0) ||
      (typeof draft.current === "string" && draft.current.trim().length > 0) ||
      (typeof draft.example === "string" && draft.example.trim().length > 0) ||
      (typeof draft.reflection === "string" && draft.reflection.trim().length > 0) ||
      (typeof draft.question === "string" && draft.question.trim().length > 0)
  );
}

/** Merges two drafts for the same note path, preferring the newer `updatedAt` timestamp. */
export function mergeDraftRecord(
  existing: MarginComposerDraft | undefined,
  incoming: MarginComposerDraft | undefined
): MarginComposerDraft | undefined {
  const validExisting = isDraftMeaningful(existing) ? existing : undefined;
  const validIncoming = isDraftMeaningful(incoming) ? incoming : undefined;
  if (!validExisting) return validIncoming ? { ...validIncoming } : undefined;
  if (!validIncoming) return { ...validExisting };
  return (validIncoming.updatedAt ?? 0) >= (validExisting.updatedAt ?? 0)
    ? { ...validIncoming }
    : { ...validExisting };
}

/**
 * Inserts/updates a draft in `map` (or deletes it when empty), evicts oldest entries by `updatedAt`
 * when exceeding `maxEntries`, and returns the evicted file paths.
 */
export function upsertDraftWithLimit(
  map: Map<string, MarginComposerDraft>,
  filePath: string,
  draft: MarginComposerDraft,
  maxEntries = 50
): string[] {
  if (!isDraftMeaningful(draft)) {
    map.delete(filePath);
    return [];
  }
  map.set(filePath, { ...draft });
  const evicted: string[] = [];
  if (map.size > maxEntries) {
    const oldest = Array.from(map.entries())
      .sort((a, b) => (a[1]?.updatedAt ?? 0) - (b[1]?.updatedAt ?? 0))
      .slice(0, map.size - maxEntries);
    for (const [k] of oldest) {
      map.delete(k);
      evicted.push(k);
    }
  }
  return evicted;
}

/** Migrates a note draft from `oldPath` to `newPath`, keeping whichever draft is newer on collision. */
export function renameDraftKey(
  map: Map<string, MarginComposerDraft>,
  oldPath: string,
  newPath: string
): boolean {
  if (oldPath === newPath) return false;
  const oldDraft = map.get(oldPath);
  if (!oldDraft) return false;
  map.delete(oldPath);
  const merged = mergeDraftRecord(map.get(newPath), oldDraft);
  if (merged) map.set(newPath, merged);
  return true;
}

export function serializeDraftMap(map: ReadonlyMap<string, MarginComposerDraft>): string {
  return JSON.stringify(Object.fromEntries(map.entries()));
}

export function deserializeDraftMap(
  raw: string | null | undefined
): Map<string, MarginComposerDraft> {
  const result = new Map<string, MarginComposerDraft>();
  if (!raw || typeof raw !== "string") return result;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return result;
    for (const [path, entry] of Object.entries(parsed as Record<string, MarginComposerDraft>)) {
      if (isDraftMeaningful(entry)) {
        result.set(path, { ...entry });
      }
    }
  } catch {
    return new Map<string, MarginComposerDraft>();
  }
  return result;
}
