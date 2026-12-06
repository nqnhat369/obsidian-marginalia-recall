export type MarginaliaCaptureMode = "popup" | "sidebar" | "auto";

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
  gazeSeconds: number;
  sighCount: number;
  enforceChapterGate: boolean;
  enforceChapterGateVaultWide: boolean;
  ankiSelectiveSync: boolean;
  selectionPopover: boolean;
  unlockedChapters: Record<string, number>;
}

export const DEFAULT_SETTINGS: MarginaliaSettings = {
  captureMode: "popup",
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
  gazeSeconds: 60,
  sighCount: 3,
  enforceChapterGate: false,
  enforceChapterGateVaultWide: false,
  ankiSelectiveSync: true,
  selectionPopover: false,
  unlockedChapters: {}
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
  { symbol: "e.g.", label: "Example", hint: "Illustrative example for the point above" }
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
}

export interface NoteDescriptor {
  path: string;
  basename: string;
  book?: string;
  chapter?: number;
  part?: number;
  summary?: string;
  isPaperBook: boolean;
  margins: MarginBlock[];
}

export interface ChapterGroup {
  chapter: number;
  summary?: string;
  parts: NoteDescriptor[];
}

export interface BookTree {
  bookKey: string;
  bookTitle: string;
  rootNotePath?: string;
  summary?: string;
  chapters: ChapterGroup[];
}

export interface LibraryIndex {
  books: BookTree[];
  standalone: NoteDescriptor[];
}

const MARGIN_HEADER_RE = /^>\s*\[!margin\][+-]?\s*(.*)$/i;
const ANKI_ID_RE = /%%anki:(\d+)%%/;
const FENCE_RE = /^\s*(`{3,}|~{3,})/;

// English + legacy Vietnamese labels; the colon is required so free text starting with "Q…" or "Current…" stays prose
const labelRe = (names: string) =>
  new RegExp(`^(?:[-*]\\s+)?(?:\\*\\*)?(?:${names})(?!\\p{L})[^:*]*(?:\\*\\*)?:(?:\\*\\*)?\\s*(.+)$`, "iu");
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

export function displayTitleFromBookKey(bookKey: string): string {
  const parts = bookKey.replace(/\.md$/i, "").split("/");
  return parts[parts.length - 1] || bookKey;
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
    const rawHeader = headerMatch[1].replace(ANKI_ID_RE, "").trim();
    const { symbol, cleanTitle } = parseMarginSymbol(rawHeader);
    let ankiId: number | undefined;
    const headerIdMatch = headerMatch[1].match(ANKI_ID_RE);
    if (headerIdMatch) ankiId = Number.parseInt(headerIdMatch[1], 10);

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
      const stripped = lines[i].replace(/^\s*>\s?/, "").trim();
      const idMatch = stripped.match(ANKI_ID_RE);
      if (idMatch) ankiId = Number.parseInt(idMatch[1], 10);
      const clean = stripped.replace(ANKI_ID_RE, "").trim();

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
      title: cleanTitle || `Paragraph ${blocks.length + 1}`,
      symbol,
      startLine,
      endLine: i - 1,
      cumulative: fields.cumulative,
      current: fields.current,
      example: fields.example || undefined,
      reflection: fields.reflection,
      question: fields.question,
      ankiId
    });
  }

  return blocks;
}

export interface FormatMarginInput {
  index: number;
  title?: string;
  symbol?: MarginSymbol;
  cumulative?: string;
  current: string;
  example?: string;
  reflection?: string;
  question?: string;
  ankiId?: number;
}

export function formatMarginCallout(input: FormatMarginInput): string {
  const oneLine = (s?: string) => (s ?? "").replace(/\r?\n+/g, " ").trim();
  const baseLabel = oneLine(input.title) || `Paragraph ${input.index}`;
  const headerLabel = input.symbol ? `${input.symbol} ${baseLabel}` : baseLabel;
  const lines = [`> [!margin] ${headerLabel}`];

  const cum = oneLine(input.cumulative);
  const cur = oneLine(input.current);
  const ex = oneLine(input.example);
  const ref = oneLine(input.reflection);
  const q = oneLine(input.question);

  if (cum) lines.push(`> - **Cumulative (1–${Math.max(1, input.index - 1)}):** ${cum}`);
  lines.push(`> - **Current:** ${cur}`);
  if (ex) lines.push(`> - **Example:** ${ex}`);
  if (ref) lines.push(`> - **Reflection:** ${ref}`);
  if (q) lines.push(`> - **Question:** ${q}`);
  if (input.ankiId) lines.push(`> %%anki:${input.ankiId}%%`);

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
  return lines.join("\n");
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
  let text = markdown;
  const skipped: AnkiIdUpdate[] = [];
  for (const update of updates) {
    const blocks = parseMarginBlocks(text);
    const target = resolveAnkiTargetBlock(blocks, update);
    if (!target) {
      skipped.push(update);
      continue;
    }
    text = writeAnkiIdToBlock(text, target, update.ankiId);
  }
  return { text, skipped };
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
  const bookMap = new Map<string, { root?: NoteDescriptor; items: NoteDescriptor[] }>();
  const potentialRoots = new Map<string, NoteDescriptor>();

  for (const note of notes) {
    potentialRoots.set(note.basename.toLowerCase(), note);
    potentialRoots.set(note.path.replace(/\.md$/i, "").toLowerCase(), note);
  }

  const standalone: NoteDescriptor[] = [];

  for (const note of notes) {
    if (note.book) {
      const key = note.book.toLowerCase();
      const entry = bookMap.get(key) ?? { items: [] };
      if (!note.chapter && (note.basename.toLowerCase() === key || note.path.replace(/\.md$/i, "").toLowerCase() === key)) {
        entry.root = note;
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
        const explicitSummary = parts.find((p) => p.summary)?.summary;
        const fallbackSummary = parts.length > 0 ? latestCondensedSentence(parts[parts.length - 1].margins) : undefined;
        return {
          chapter,
          summary: explicitSummary || fallbackSummary || undefined,
          parts
        };
      });

    const firstBookRaw = entry.items[0]?.book ?? entry.root?.basename ?? key;
    books.push({
      bookKey: key,
      bookTitle: entry.root?.basename ?? displayTitleFromBookKey(firstBookRaw),
      rootNotePath: entry.root?.path,
      summary: entry.root?.summary,
      chapters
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

  let frontHtml = `<div><strong>${escapeHtml(promptText)}</strong></div>`;
  if (contextOnFront) {
    frontHtml += `<div style="margin-top:6px;"><em>So far:</em> ${escapeHtml(input.block.cumulative)}</div>`;
  }
  frontHtml += `<div style="color:#666;font-size:0.85em;margin-top:6px;">${escapeHtml(contextLabel)}</div>`;

  const uri = `obsidian://open?vault=${encodeURIComponent(input.vaultName)}&file=${encodeURIComponent(input.notePath)}`;
  const backParts: string[] = [];
  if (input.block.cumulative && !contextOnFront) {
    backParts.push(`<div><em>Cumulative:</em> ${escapeHtml(input.block.cumulative)}</div>`);
  }
  backParts.push(`<div style="margin-top:4px;"><strong>Core idea:</strong> ${escapeHtml(input.block.current)}</div>`);
  if (input.block.example) {
    backParts.push(`<div style="margin-top:6px;"><em>Example:</em> ${escapeHtml(input.block.example)}</div>`);
  }
  if (input.block.reflection) {
    backParts.push(`<div style="margin-top:6px;color:#444;"><em>Reflection:</em> ${escapeHtml(input.block.reflection)}</div>`);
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
    if (ch.summary && ch.summary.trim().length > 0) summarizedChapters++;
    for (const p of ch.parts) {
      totalNotes += p.margins.length;
      for (const m of p.margins) {
        if (m.ankiId) syncedNotes++;
      }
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
  const q = rawQuery.trim().toLowerCase();
  if (!q) return index;

  const matchesText = (s?: string) => Boolean(s && s.toLowerCase().includes(q));
  const matchesPart = (n: NoteDescriptor) =>
    matchesText(n.basename) ||
    matchesText(n.summary) ||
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

    if (filteredChapters.length > 0) {
      books.push({ ...b, chapters: filteredChapters });
    }
  }

  const standalone = index.standalone.filter(matchesPart);
  return { books, standalone };
}

// ─── Jeffrey Kaplan Method Helpers (v3.1.0 + v3.4.0 Vietnamese NLP) ───

const ABBREV_RE =
  /(?<!\p{L})(?:v\.v|e\.g|i\.e|dr|mr|mrs|ms|prof|vs|etc|st|ch|p|pp|fig|no|vol|vd|tr|ts|ths|pgs|gs|tp|stt|tức|đ|q)\./giu;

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

export function extractPrecedingParagraph(markdown: string, cursorLine: number): string {
  const lines = markdown.split(/\r?\n/);
  let end = Math.min(cursorLine, lines.length - 1);

  // Determine frontmatter end so we never treat YAML as source prose
  let fmEnd = -1;
  if (lines[0]?.trim() === "---") {
    for (let i = 1; i < lines.length; i++) {
      if (lines[i].trim() === "---") {
        fmEnd = i;
        break;
      }
    }
  }

  while (end > fmEnd) {
    const t = lines[end].trim();
    if (t && !t.startsWith(">") && !t.startsWith("#")) break;
    end--;
  }
  if (end <= fmEnd) return "";

  const collected: string[] = [];
  for (let i = end; i > fmEnd; i--) {
    const t = lines[i].trim();
    if (!t || t.startsWith(">") || t.startsWith("#")) break;
    collected.unshift(t);
  }
  return collected.join(" ");
}

function stripInlineMarkdown(text: string): string {
  return text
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

/**
 * Locates the closing line (0-indexed) of the unique non-margin paragraph/block containing `snippet`.
 * Returns `null` when empty, not found, or ambiguous across multiple paragraphs.
 */
export function findInsertLineAfterSnippet(markdown: string, snippet: string): number | null {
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
  const matchedEndLines: number[] = [];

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
    if (normalizedBlock && normalizedBlock.includes(cleanSnippet)) {
      matchedEndLines.push(endLine);
    }
  }

  if (matchedEndLines.length === 1) return matchedEndLines[0];
  return null;
}

export interface ReplaceMarginOptions {
  expectedCurrent?: string;
}

/**
 * Safely replaces an existing `[!margin]` callout block while preserving its hidden `%%anki:<id>%%`
 * marker even if the caller did not pass `updatedInput.ankiId`.
 */
export function replaceMarginBlock(
  markdown: string,
  targetIndex: number,
  updatedInput: FormatMarginInput,
  options: ReplaceMarginOptions = {}
): string {
  const blocks = parseMarginBlocks(markdown);
  const target = resolveAnkiTargetBlock(blocks, {
    index: targetIndex,
    ankiId: updatedInput.ankiId ?? 0,
    expectedCurrent: options.expectedCurrent,
    previousAnkiId: updatedInput.ankiId
  }) ?? blocks.find((b) => b.index === targetIndex && (!options.expectedCurrent || b.current === options.expectedCurrent));

  if (!target) return markdown;

  const preservedAnkiId = updatedInput.ankiId ?? target.ankiId;
  const formatted = formatMarginCallout({
    ...updatedInput,
    index: target.index,
    ankiId: preservedAnkiId
  });

  const lines = markdown.split(/\r?\n/);
  lines.splice(target.startLine, target.endLine - target.startLine + 1, ...formatted.split("\n"));
  return lines.join("\n");
}

export interface MergePair {
  priorLabel: string;
  priorText: string;
  lastLabel: string;
  lastText: string;
}

export function getMergePair(priorBlocks: MarginBlock[]): MergePair | null {
  if (priorBlocks.length < 2) return null;
  if (priorBlocks.length === 2) {
    return {
      priorLabel: priorBlocks[0].title,
      priorText: priorBlocks[0].current,
      lastLabel: priorBlocks[1].title,
      lastText: priorBlocks[1].current
    };
  }
  const last = priorBlocks[priorBlocks.length - 1];
  const prev = priorBlocks[priorBlocks.length - 2];
  return {
    priorLabel: `Rollup 1–${priorBlocks.length - 1}`,
    priorText: last.cumulative || prev.current,
    lastLabel: last.title,
    lastText: last.current
  };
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
    if (b.cumulative) lines.push(`  - *Cumulative:* ${b.cumulative}`);
    if (b.example) lines.push(`  - *Example:* ${b.example}`);
    if (b.reflection) lines.push(`  - *Reflection:* ${b.reflection}`);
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

export function pickPopQuizItem(
  entries: DigestEntry[],
  excludeKey?: string,
  rng: () => number = Math.random
): DigestEntry | null {
  if (entries.length === 0) return null;
  const pool = entries.length > 1 && excludeKey
    ? entries.filter((e) => e.key !== excludeKey)
    : entries;

  // Prefer cards with explicit Questions or Concrete Examples (Kaplan's Economics/Sand effect)
  const rich = pool.filter((e) => Boolean(e.block.question || e.block.example));
  const candidates = rich.length > 0 ? rich : pool;
  const idx = Math.floor(rng() * candidates.length);
  return candidates[Math.min(idx, candidates.length - 1)] ?? null;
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

export function defaultLocationLabel(index: number, sourceParagraph: string): string {
  return extractTimestamp(sourceParagraph) ?? `Paragraph ${index}`;
}

export const COPY_THRESHOLD = 0.6;

export interface MarginDraft {
  cumulative: string;
  current: string;
  needsCumulative: boolean;
  strict: boolean;
  sourceParagraph: string;
}

/** Shared by the popup and the Margin Pad so both enforce identical rules. */
export function validateMarginDraft(d: MarginDraft): { field: "cumulative" | "current"; message: string } | null {
  if (!d.current.trim()) return { field: "current", message: "Write at least one summary sentence first." };
  if (!d.strict) return null;
  if (d.needsCumulative && !d.cumulative.trim()) {
    return { field: "cumulative", message: "Strict Kaplan mode: write Sentence 1 merging all prior paragraphs." };
  }
  if (d.needsCumulative && countSentences(d.cumulative) > 1) {
    return { field: "cumulative", message: "Strict Kaplan mode: Sentence 1 must be a single sentence." };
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
