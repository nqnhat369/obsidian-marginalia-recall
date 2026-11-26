export type MarginaliaCaptureMode = "popup" | "sidebar" | "auto";

export interface MarginaliaSettings {
  captureMode: MarginaliaCaptureMode;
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
  unlockedChapters: Record<string, number>;
}

export const DEFAULT_SETTINGS: MarginaliaSettings = {
  captureMode: "popup",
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
  enforceChapterGate: true,
  unlockedChapters: {}
};

export function resolveCaptureMode(mode: MarginaliaCaptureMode, isMobile: boolean): "popup" | "sidebar" {
  if (mode === "popup") return "popup";
  if (mode === "sidebar") return "sidebar";
  return isMobile ? "popup" : "sidebar";
}

export interface MarginBlock {
  index: number;
  title: string;
  startLine: number;
  endLine: number;
  cumulative: string;
  current: string;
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

export function parseMarginBlocks(markdown: string): MarginBlock[] {
  const lines = markdown.split(/\r?\n/);
  const blocks: MarginBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const headerMatch = lines[i].match(MARGIN_HEADER_RE);
    if (!headerMatch) {
      i++;
      continue;
    }

    const startLine = i;
    const rawTitle = headerMatch[1].replace(ANKI_ID_RE, "").trim();
    let ankiId: number | undefined;
    const headerIdMatch = headerMatch[1].match(ANKI_ID_RE);
    if (headerIdMatch) ankiId = Number.parseInt(headerIdMatch[1], 10);

    let cumulative = "";
    let current = "";
    let reflection = "";
    let question = "";
    const freeLines: string[] = [];

    i++;
    while (i < lines.length && /^\s*>/.test(lines[i])) {
      const stripped = lines[i].replace(/^\s*>\s?/, "").trim();
      const idMatch = stripped.match(ANKI_ID_RE);
      if (idMatch) ankiId = Number.parseInt(idMatch[1], 10);
      const clean = stripped.replace(ANKI_ID_RE, "").trim();

      if (clean) {
        // Supports both English and legacy Vietnamese callout labels
        const cumMatch = clean.match(/^(?:[-*]\s+)?(?:\*\*)?(?:Cumulative|Gộp|Cô đọng)[^:*]*:?(?:\*\*)?:?\s+(.+)$/i);
        const curMatch = clean.match(/^(?:[-*]\s+)?(?:\*\*)?(?:Current|Summary|Đoạn này|Tóm tắt)[^:*]*:?(?:\*\*)?:?\s+(.+)$/i);
        const refMatch = clean.match(/^(?:[-*]\s+)?(?:\*\*)?(?:Reflection|Thought|Suy nghĩ|Liên hệ)[^:*]*:?(?:\*\*)?:?\s+(.+)$/i);
        const qMatch = clean.match(/^(?:[-*]\s+)?(?:\*\*)?(?:Question|Q|Câu hỏi)[^:*]*:?(?:\*\*)?:?\s+(.+)$/i);

        if (cumMatch) cumulative = cumMatch[1].trim();
        else if (curMatch) current = curMatch[1].trim();
        else if (refMatch) reflection = refMatch[1].trim();
        else if (qMatch) question = qMatch[1].trim();
        else freeLines.push(clean);
      }
      i++;
    }

    if (!current && freeLines.length > 0) {
      current = freeLines.join(" ");
    }

    blocks.push({
      index: blocks.length + 1,
      title: rawTitle || `Paragraph ${blocks.length + 1}`,
      startLine,
      endLine: i - 1,
      cumulative,
      current,
      reflection,
      question,
      ankiId
    });
  }

  return blocks;
}

export interface FormatMarginInput {
  index: number;
  title?: string;
  cumulative?: string;
  current: string;
  reflection?: string;
  question?: string;
  ankiId?: number;
}

export function formatMarginCallout(input: FormatMarginInput): string {
  const oneLine = (s?: string) => (s ?? "").replace(/\r?\n+/g, " ").trim();
  const label = oneLine(input.title) || `Paragraph ${input.index}`;
  const lines = [`> [!margin] ${label}`];

  const cum = oneLine(input.cumulative);
  const cur = oneLine(input.current);
  const ref = oneLine(input.reflection);
  const q = oneLine(input.question);

  if (cum) lines.push(`> - **Cumulative (1–${Math.max(1, input.index - 1)}):** ${cum}`);
  lines.push(`> - **Current:** ${cur}`);
  if (ref) lines.push(`> - **Reflection:** ${ref}`);
  if (q) lines.push(`> - **Question:** ${q}`);
  if (input.ankiId) lines.push(`> %%anki:${input.ankiId}%%`);

  return lines.join("\n");
}

export function updateMarginBlockAnkiId(markdown: string, blockIndex: number, ankiId: number): string {
  const blocks = parseMarginBlocks(markdown);
  const target = blocks.find((b) => b.index === blockIndex);
  if (!target) return markdown;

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
    `Recall and explain aloud the core idea of ${contextLabel}:`;

  const frontHtml = `<div><strong>${escapeHtml(promptText)}</strong></div><div style="color:#666;font-size:0.85em;margin-top:6px;">${escapeHtml(contextLabel)}</div>`;

  const uri = `obsidian://open?vault=${encodeURIComponent(input.vaultName)}&file=${encodeURIComponent(input.notePath)}`;
  const backParts: string[] = [];
  if (input.block.cumulative) {
    backParts.push(`<div><em>Cumulative:</em> ${escapeHtml(input.block.cumulative)}</div>`);
  }
  backParts.push(`<div style="margin-top:4px;"><strong>Core idea:</strong> ${escapeHtml(input.block.current)}</div>`);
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
        matchesText(m.title) ||
        matchesText(m.cumulative) ||
        matchesText(m.current) ||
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
