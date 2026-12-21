import test from "node:test";
import assert from "node:assert/strict";
import {
  applyAnkiIdUpdates,
  applyAutoLabelEditsToMarkdown,
  buildAnkiCard,
  buildAnkiTags,
  buildDeckName,
  buildLibraryIndex,
  collectMarginLineSet,
  computeActiveNoteQuickStats,
  computeAnchorFingerprint,
  computeAnkiSyncTag,
  computeAutoLabelEdits,
  computeBookProgress,
  computeMinimalLineReplacement,
  computeCopyOverlap,
  countSentences,
  countWords,
  DEFAULT_SETTINGS,
  defaultLocationLabel,
  deserializeDraftMap,
  detectEol,
  detectInlineSymbolPrefix,
  detectPaperBookNote,
  extractNoteParagraphs,
  extractPrecedingParagraph,
  extractTimestamp,
  filterDigestBySymbol,
  filterLibraryIndex,
  findActiveParagraphAtLine,
  findInsertLineAfterSnippet,
  findMarginBlockAtLine,
  findMarginBlocksInRange,
  findSafeInsertLine,
  formatDigestMarkdown,
  formatMarginAnkiClipboard,
  formatMarginCallout,
  formatRollupLabel,
  formatRollupRange,
  getLockedPriorChapters,
  findParagraphRangeForSnippet,
  getMergePair,
  getRollupSources,
  isClusterBoundary,
  isDraftMeaningful,
  getPriorMarginBlocks,
  hasMarginCallout,
  inferChapterNumber,
  insertMarginIntoMarkdown,
  iterLinesHasMarginCallout,
  marginBlocksEqual,
  mergeDraftRecord,
  migrateQuizProgressPath,
  normalizeBookKey,
  normalizeNfc,
  isLineRangeInMarginBlock,
  normalizeWikiTarget,
  parseMarginBlocks,
  parseMarginSymbol,
  pickPopQuizItem,
  quizStateKey,
  removeMarginBlockDetailed,
  renameDraftKey,
  renderInlineMarkdownToHtml,
  replaceMarginBlock,
  replaceMarginBlockDetailed,
  resolveAnkiTargetBlock,
  resolveCaptureMode,
  resolveMarginAnchor,
  resolveSourceInsertLine,
  serializeDraftMap,
  shouldSyncToAnki,
  updateMarginBlockAnkiId,
  updateQuizRecallState,
  upsertDraftWithLimit,
  validateMarginDraft,
  type DigestEntry,
  type MarginComposerDraft,
  type NoteDescriptor
} from "../src/core.ts";

test("resolveCaptureMode respects explicit popup/sidebar and auto-detects mobile vs desktop", () => {
  assert.equal(resolveCaptureMode("popup", false), "popup");
  assert.equal(resolveCaptureMode("popup", true), "popup");
  assert.equal(resolveCaptureMode("sidebar", false), "sidebar");
  assert.equal(resolveCaptureMode("sidebar", true), "sidebar");
  assert.equal(resolveCaptureMode("auto", false), "sidebar");
  assert.equal(resolveCaptureMode("auto", true), "popup");
});

test("formatMarginCallout and parseMarginBlocks round-trip English Kaplan marginalia", () => {
  const c1 = formatMarginCallout({
    index: 1,
    current: "Bill Gates was a math prodigy who left Harvard to found Microsoft."
  });
  const c3 = formatMarginCallout({
    index: 3,
    cumulative: "Gates was a wealthy prodigy at a private school with an 8th-grade computer club.",
    current: "Parents pooled funds to buy a time-sharing terminal for the club.",
    reflection: "Environmental advantage compounds with raw talent.",
    question: "What rare opportunity let Bill Gates code in 8th grade?",
    ankiId: 998877
  });

  const md = `---\nbook: "[[Outliers]]"\nchapter: 2\n---\n\nParagraph 1 text.\n\n${c1}\n\nParagraph 3 text.\n\n${c3}\n`;
  const blocks = parseMarginBlocks(md);

  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].title, "¶1");
  assert.equal(blocks[0].current, "Bill Gates was a math prodigy who left Harvard to found Microsoft.");

  assert.equal(blocks[1].cumulative, "Gates was a wealthy prodigy at a private school with an 8th-grade computer club.");
  assert.equal(blocks[1].current, "Parents pooled funds to buy a time-sharing terminal for the club.");
  assert.equal(blocks[1].reflection, "Environmental advantage compounds with raw talent.");
  assert.equal(blocks[1].question, "What rare opportunity let Bill Gates code in 8th grade?");
  assert.equal(blocks[1].ankiId, 998877);
});

test("parseMarginBlocks remains backward-compatible with legacy Vietnamese callout labels", () => {
  const legacyMd = `> [!margin] Đoạn 3\n> - **Gộp đoạn 1–2:** Gates giỏi từ bé, nhà giàu.\n> - **Đoạn này:** Phụ huynh mua máy tính cho CLB.\n> - **Suy nghĩ:** Môi trường rất quan trọng.\n> - **Câu hỏi:** Lợi thế của Gates là gì?\n`;
  const blocks = parseMarginBlocks(legacyMd);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].cumulative, "Gates giỏi từ bé, nhà giàu.");
  assert.equal(blocks[0].current, "Phụ huynh mua máy tính cho CLB.");
  assert.equal(blocks[0].reflection, "Môi trường rất quan trọng.");
  assert.equal(blocks[0].question, "Lợi thế của Gates là gì?");
});

test("updateMarginBlockAnkiId inserts and updates hidden Anki ID without duplicating", () => {
  const callout = formatMarginCallout({ index: 1, current: "Core idea 1." });
  const md = `Paragraph 1\n\n${callout}\n`;

  const withId = updateMarginBlockAnkiId(md, 1, 12345);
  assert.match(withId, /%%anki:12345%%/);
  assert.equal(parseMarginBlocks(withId)[0].ankiId, 12345);

  const updatedId = updateMarginBlockAnkiId(withId, 1, 67890);
  assert.doesNotMatch(updatedId, /12345/);
  assert.equal((updatedId.match(/%%anki:/g) ?? []).length, 1);
  assert.equal(parseMarginBlocks(updatedId)[0].ankiId, 67890);
});

test("detectPaperBookNote distinguishes paper-book margin-only notes from full-text notes", () => {
  const paperMd = `---\nbook: "[[Deep Work]]"\nchapter: 1\n---\n# Chapter 1\n\n> [!margin] Page 12\n> - **Current:** Summary written from a physical book.\n`;
  assert.equal(detectPaperBookNote(paperMd, parseMarginBlocks(paperMd)), true);

  const digitalMd = `---\nbook: "[[Outliers]]"\nchapter: 1\n---\nFull original source paragraph text.\n\n> [!margin] Paragraph 1\n> - **Current:** Summary of paragraph 1.\n`;
  assert.equal(detectPaperBookNote(digitalMd, parseMarginBlocks(digitalMd)), false);
});

test("buildLibraryIndex separates multiple books, split chapter parts, and standalone notes", () => {
  assert.equal(normalizeWikiTarget("[[Books/Outliers|Outliers]]"), "Books/Outliers");

  const notes: NoteDescriptor[] = [
    {
      path: "Books/Outliers.md",
      basename: "Outliers",
      summary: "Extraordinary success combines ability with rare 10,000-hour opportunities.",
      isPaperBook: false,
      margins: []
    },
    {
      path: "Clips/Outliers-ch1.md",
      basename: "Outliers-ch1",
      book: "Outliers",
      chapter: 1,
      part: 1,
      summary: "The Matthew Effect compounds early cutoff-date advantages.",
      isPaperBook: false,
      margins: []
    },
    {
      path: "Clips/Outliers-ch2-p2.md",
      basename: "Outliers-ch2-p2",
      book: "Outliers",
      chapter: 2,
      part: 2,
      isPaperBook: false,
      margins: [{ index: 1, title: "Paragraph 2", startLine: 0, endLine: 2, cumulative: "Gates was brilliant and wealthy", current: "Hit 10,000 hours before founding Microsoft", reflection: "", question: "" }]
    },
    {
      path: "Clips/Outliers-ch2-p1.md",
      basename: "Outliers-ch2-p1",
      book: "Outliers",
      chapter: 2,
      part: 1,
      isPaperBook: false,
      margins: [{ index: 1, title: "Paragraph 1", startLine: 0, endLine: 2, cumulative: "", current: "Attended private Lakeside School", reflection: "", question: "" }]
    },
    {
      path: "Paper/DeepWork-ch1.md",
      basename: "DeepWork-ch1",
      book: "Deep Work",
      chapter: 1,
      isPaperBook: true,
      margins: [{ index: 1, title: "Page 15", startLine: 0, endLine: 2, cumulative: "", current: "Deep work is increasingly rare and valuable.", reflection: "", question: "" }]
    },
    {
      path: "Inbox/Reading Podcast Transcript.md",
      basename: "Reading Podcast Transcript",
      isPaperBook: false,
      margins: [{ index: 1, title: "04:44", startLine: 0, endLine: 2, cumulative: "", current: "Progressive marginalia frees working memory.", reflection: "", question: "" }]
    }
  ];

  const index = buildLibraryIndex(notes);
  assert.equal(index.books.length, 2);
  assert.equal(index.standalone.length, 1);

  const outliers = index.books.find((b) => b.bookTitle === "Outliers")!;
  assert.equal(outliers.rootNotePath, "Books/Outliers.md");
  assert.equal(outliers.chapters.length, 2);
  assert.equal(outliers.chapters[1].parts[0].basename, "Outliers-ch2-p1");
  assert.equal(outliers.chapters[1].parts[1].basename, "Outliers-ch2-p2");

  const locked = getLockedPriorChapters(outliers, 3, 1);
  assert.deepEqual(locked.map((c) => c.chapter), [1, 2]);
  assert.deepEqual(getLockedPriorChapters(outliers, 2, 2), []);
});

test("buildAnkiCard constructs hierarchical English deck, escaped HTML, and obsidian deep link", () => {
  assert.equal(buildDeckName("Books", "Outliers", 2), "Books::Outliers::Chapter 2");
  assert.equal(buildDeckName("Books"), "Books::Standalone Notes");

  const card = buildAnkiCard({
    block: {
      index: 3,
      title: "Paragraph 3",
      startLine: 10,
      endLine: 14,
      cumulative: "Gates was brilliant & wealthy",
      current: "Logged <10,000 hours> in 7 years",
      reflection: "",
      question: "How did Gates reach 10,000 hours early?",
      ankiId: 42
    },
    vaultName: "Second Brain",
    notePath: "Books/Outliers Ch2.md",
    noteTitle: "Outliers Ch2",
    bookTitle: "Outliers",
    chapter: 2,
    deckPrefix: "Books",
    modelName: "Basic",
    frontField: "Front",
    backField: "Back"
  });

  assert.equal(card.deckName, "Books::Outliers::Chapter 2");
  assert.equal(card.ankiId, 42);
  assert.match(card.frontHtml, /How did Gates reach 10,000 hours early\?/);
  assert.match(card.backHtml, /&lt;10,000 hours&gt;/);
  assert.match(card.backHtml, /Open in Obsidian/);
  assert.match(card.backHtml, /obsidian:\/\/open\?vault=Second%20Brain&file=Books%2FOutliers%20Ch2\.md/);
});

test("computeBookProgress, countWords, and filterLibraryIndex power v3 UI accurately", () => {
  assert.equal(countWords(""), 0);
  assert.equal(countWords("  Bill Gates   logged 10,000 hours "), 5);

  const notes: NoteDescriptor[] = [
    {
      path: "Outliers-ch1.md",
      basename: "Outliers-ch1",
      book: "Outliers",
      chapter: 1,
      summary: "Cutoff dates shape elite hockey rosters.",
      isPaperBook: false,
      margins: [
        { index: 1, title: "P1", startLine: 0, endLine: 2, cumulative: "", current: "Matthew Effect", reflection: "", question: "", ankiId: 101 }
      ]
    },
    {
      path: "Outliers-ch2.md",
      basename: "Outliers-ch2",
      book: "Outliers",
      chapter: 2,
      isPaperBook: false,
      margins: []
    },
    {
      path: "Podcast.md",
      basename: "Huberman Focus Podcast",
      isPaperBook: false,
      margins: [
        { index: 1, title: "03:15", startLine: 0, endLine: 2, cumulative: "", current: "Physiological sigh calms autonomic arousal", reflection: "", question: "" }
      ]
    }
  ];

  const index = buildLibraryIndex(notes);
  const outliers = index.books[0];
  const progress = computeBookProgress(outliers);
  assert.equal(progress.totalChapters, 2);
  assert.equal(progress.summarizedChapters, 1);
  assert.equal(progress.totalNotes, 1);
  assert.equal(progress.syncedNotes, 1);
  assert.equal(progress.percent, 50);

  const q1 = filterLibraryIndex(index, "matthew");
  assert.equal(q1.books.length, 1);
  assert.equal(q1.books[0].chapters.length, 1);
  assert.equal(q1.standalone.length, 0);

  const q2 = filterLibraryIndex(index, "sigh");
  assert.equal(q2.books.length, 0);
  assert.equal(q2.standalone.length, 1);
});

test("Kaplan v3.1 helpers: countSentences, computeCopyOverlap, extractPrecedingParagraph, and getMergePair", () => {
  // 1-sentence detection ignores abbreviations & decimals
  assert.equal(countSentences("Economics is the study of e.g. scarce resources like $3.50 sand."), 1);
  assert.equal(countSentences("First sentence here. Second sentence here."), 2);
  assert.equal(countSentences(""), 0);

  // Anti-copy overlap: verbatim copy is high (>0.6), genuine rephrase is low (<0.4)
  const source =
    "Economics is the study of the allocation of scarce resources such as money or beach sand across competing needs.";
  const verbatim = "Economics is the study of the allocation of scarce resources such as money.";
  const rephrased = "It examines how societies divide limited supplies among people who want them.";
  assert.ok(computeCopyOverlap(verbatim, source) >= 0.6);
  assert.ok(computeCopyOverlap(rephrased, source) < 0.4);

  // Preceding paragraph extraction skips frontmatter and callouts
  const md = `---\nbook: "[[Intro Econ]]"\n---\n# Chapter 1\n\n${source}\n\n> [!margin] Paragraph 1\n> - **Current:** Summary.\n`;
  assert.equal(extractPrecedingParagraph(md, 6), source);

  // Merge 2 -> 1 pair + Example field round-trip
  const c1 = formatMarginCallout({
    index: 1,
    current: "Economics studies scarce resource allocation.",
    example: "Beach sand is limited and needed for glass and sandboxes."
  });
  const c2 = formatMarginCallout({
    index: 2,
    current: "Prices signal scarcity and guide who gets resources."
  });
  const parsed = parseMarginBlocks(`${c1}\n\n${c2}`);
  assert.equal(parsed[0].example, "Beach sand is limited and needed for glass and sandboxes.");

  const pair = getMergePair(parsed);
  assert.ok(pair);
  assert.equal(pair.priorText, "Economics studies scarce resource allocation.");
  assert.equal(pair.lastText, "Prices signal scarcity and guide who gets resources.");

  // Digest Markdown export & Pop Quiz prioritizes Example/Question entries
  const entries: DigestEntry[] = [
    { key: "a:1", section: "Chapter 1", notePath: "a.md", block: parsed[0] },
    { key: "a:2", section: "Chapter 1", notePath: "a.md", block: parsed[1] }
  ];
  const digest = formatDigestMarkdown("Intro Econ", entries);
  assert.match(digest, /# Intro Econ — Margin Digest/);
  assert.match(digest, /\*Everyday example:\* Beach sand is limited/);

  const picked = pickPopQuizItem(entries, undefined, () => 0);
  assert.equal(picked?.key, "a:1");
  const nextPicked = pickPopQuizItem(entries, "a:1", () => 0);
  assert.equal(nextPicked?.key, "a:2");
});

test("Quick margin symbols (★, ?, !, →, e.g.) round-trip, normalize VD/->, and filter Digest", () => {
  assert.deepEqual(parseMarginSymbol("★ Paragraph 1"), { symbol: "★", cleanTitle: "Paragraph 1" });
  assert.deepEqual(parseMarginSymbol("-> Page 42"), { symbol: "→", cleanTitle: "Page 42" });
  assert.deepEqual(parseMarginSymbol("VD: Beach sand"), { symbol: "e.g.", cleanTitle: "Beach sand" });
  assert.deepEqual(parseMarginSymbol("Paragraph 2"), { cleanTitle: "Paragraph 2" });

  const cCore = formatMarginCallout({ index: 1, symbol: "★", current: "Core claim of chapter." });
  const cAct = formatMarginCallout({ index: 2, symbol: "→", current: "Apply 60s gaze before reading." });
  const cQ = formatMarginCallout({ index: 3, symbol: "?", current: "Verify whether 10,000 hours applies to jazz." });
  const parsed = parseMarginBlocks(`${cCore}\n\n${cAct}\n\n${cQ}`);

  assert.equal(parsed[0].symbol, "★");
  assert.equal(parsed[0].title, "¶1");
  assert.equal(parsed[1].symbol, "→");
  assert.equal(parsed[2].symbol, "?");

  const entries: DigestEntry[] = parsed.map((block, idx) => ({
    key: `n:${idx}`,
    section: "Chapter 1",
    notePath: "n.md",
    block
  }));

  assert.equal(filterDigestBySymbol(entries, "all").length, 3);
  assert.equal(filterDigestBySymbol(entries, "→").length, 1);
  assert.equal(filterDigestBySymbol(entries, "→")[0].block.current, "Apply 60s gaze before reading.");

  const md = formatDigestMarkdown("Test Book", filterDigestBySymbol(entries, "★"));
  assert.match(md, /- \*\*★ ¶1:\*\* Core claim of chapter\./);
});

test("v3.3.0 parser fixes: Vietnamese free-text starting with Q/Currently and VDS title stay intact", () => {
  const md = [
    "> [!margin] VDS overview",
    "> Quan trọng nhất là chú ý.",
    "",
    "> [!margin] Trang 12",
    "> Currently the author argues for active recall."
  ].join("\n");

  const blocks = parseMarginBlocks(md);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].symbol, undefined);
  assert.equal(blocks[0].title, "VDS overview");
  assert.equal(blocks[0].current, "Quan trọng nhất là chú ý.");
  assert.equal(blocks[0].question, "");

  assert.equal(blocks[1].current, "Currently the author argues for active recall.");
});

test("v3.3.0 Vietnamese abbreviations count as a single sentence", () => {
  assert.equal(countSentences("Tác giả cho rằng TS. Nguyễn đúng."), 1);
  assert.equal(countSentences("Kinh tế là sự khan hiếm, vd. cát biển."), 1);
  assert.equal(countSentences("Xem thêm tr. 42 về phương pháp này."), 1);
});

test("v3.3.0 selective Anki sync & rollup context on question-less card front", () => {
  const blocks = parseMarginBlocks(
    [
      formatMarginCallout({ index: 1, current: "Plain summary without symbol." }),
      formatMarginCallout({ index: 2, symbol: "★", cumulative: "Prior idea.", current: "Core thesis." }),
      formatMarginCallout({ index: 3, current: "Has question.", question: "Why does it matter?" }),
      formatMarginCallout({ index: 4, current: "Already synced.", ankiId: 999 })
    ].join("\n\n")
  );

  assert.equal(shouldSyncToAnki(blocks[0], true), false);
  assert.equal(shouldSyncToAnki(blocks[0], false), true);
  assert.equal(shouldSyncToAnki(blocks[1], true), true);
  assert.equal(shouldSyncToAnki(blocks[2], true), true);
  assert.equal(shouldSyncToAnki(blocks[3], true), true);

  const card = buildAnkiCard({
    block: blocks[1],
    vaultName: "Second Brain",
    notePath: "Books/Ch1.md",
    noteTitle: "Ch1",
    deckPrefix: "Books",
    modelName: "Basic",
    frontField: "Front",
    backField: "Back"
  });
  assert.match(card.frontHtml, /So far:/);
  assert.match(card.frontHtml, /Prior idea\./);
  assert.doesNotMatch(card.backHtml, /Cumulative:/);
});

test("v3.3.0 timestamp extraction, shared draft validation, and chapter inference", () => {
  assert.equal(extractTimestamp("Intro (01:20) and later (07:45) explained."), "07:45");
  assert.equal(extractTimestamp("Long lecture [1:02:15] key point."), "1:02:15");
  assert.equal(defaultLocationLabel(3, "No stamp here."), "¶3");
  assert.equal(defaultLocationLabel(3, "At (07:45) he explains it."), "07:45");

  assert.equal(
    validateMarginDraft({
      cumulative: "",
      current: "One clean sentence.",
      needsCumulative: true,
      strict: true,
      sourceParagraph: ""
    })?.field,
    "cumulative"
  );
  assert.equal(
    validateMarginDraft({
      cumulative: "Merged prior.",
      current: "One clean sentence.",
      needsCumulative: true,
      strict: true,
      sourceParagraph: "Completely different source text about another topic."
    }),
    null
  );

  assert.equal(inferChapterNumber("Chương 4 - Trí nhớ", [1, 2]), 4);
  assert.equal(inferChapterNumber("03 Deep Work", [1, 2]), 3);
  assert.equal(inferChapterNumber("Ghi chú mới", [1, 2, 5]), 6);
  assert.equal(inferChapterNumber("Ghi chú đầu tiên", []), 1);
});

test("v3.3.1 safe Anki ID writeback survives upstream insertions, skips ambiguity, and handles recreated notes", () => {
  const b1 = formatMarginCallout({ index: 1, current: "Original block 1." });
  const b2 = formatMarginCallout({ index: 2, current: "Original block 2." });
  const inserted = formatMarginCallout({ index: 1, current: "Newly inserted above during sync." });

  // 1) Block inserted above while Anki sync is in flight → writes ID to shifted block matching expectedCurrent
  const shiftedMd = `Intro\n\n${inserted}\n\n${b1}\n`;
  const resolvedMd = updateMarginBlockAnkiId(shiftedMd, 1, 55555, {
    expectedCurrent: "Original block 1."
  });
  const afterShift = parseMarginBlocks(resolvedMd);
  assert.equal(afterShift.length, 2);
  assert.equal(afterShift[0].current, "Newly inserted above during sync.");
  assert.equal(afterShift[0].ankiId, undefined);
  assert.equal(afterShift[1].current, "Original block 1.");
  assert.equal(afterShift[1].ankiId, 55555);

  // 2) Ambiguous shift (two unsynced blocks have identical current text) → skips instead of guessing
  const dup1 = formatMarginCallout({ index: 1, current: "Duplicate summary." });
  const dup2 = formatMarginCallout({ index: 2, current: "Duplicate summary." });
  const ambiguousMd = `${inserted}\n\n${dup1}\n\n${dup2}\n`;
  const ambiguousRes = applyAnkiIdUpdates(ambiguousMd, [
    { index: 1, ankiId: 77777, expectedCurrent: "Duplicate summary." }
  ]);
  assert.equal(ambiguousRes.skipped.length, 1);
  assert.equal(ambiguousRes.text, ambiguousMd);

  // 3) Deleted-in-Anki recreation (block already had previousAnkiId and also shifted index)
  const recreatedBlock = formatMarginCallout({
    index: 1,
    current: "Recreated idea.",
    ankiId: 11111
  });
  const recreatedMd = `${inserted}\n\n${recreatedBlock}\n`;
  const recreatedRes = applyAnkiIdUpdates(recreatedMd, [
    { index: 1, ankiId: 22222, expectedCurrent: "Recreated idea.", previousAnkiId: 11111 }
  ]);
  assert.equal(recreatedRes.skipped.length, 0);
  const recreatedParsed = parseMarginBlocks(recreatedRes.text);
  assert.equal(recreatedParsed[0].ankiId, undefined);
  assert.equal(recreatedParsed[1].ankiId, 22222);
  assert.equal((recreatedRes.text.match(/%%anki:/g) ?? []).length, 1);

  // 4) Multiple sequential updates adjust cleanly as %%anki%% lines shift downstream offsets
  const b3 = formatMarginCallout({ index: 3, current: "Original block 3." });
  const multiMd = `${b1}\n\n${b2}\n\n${b3}\n`;
  const batchRes = applyAnkiIdUpdates(multiMd, [
    { index: 1, ankiId: 1001, expectedCurrent: "Original block 1." },
    { index: 2, ankiId: 1002, expectedCurrent: "Original block 2." },
    { index: 3, ankiId: 1003, expectedCurrent: "Original block 3." }
  ]);
  assert.equal(batchRes.skipped.length, 0);
  const batchParsed = parseMarginBlocks(batchRes.text);
  assert.deepEqual(
    batchParsed.map((b) => b.ankiId),
    [1001, 1002, 1003]
  );

  // Explicit check of resolveAnkiTargetBlock when index matches expectedCurrent (now has ankiId: 1002)
  assert.equal(
    resolveAnkiTargetBlock(batchParsed, {
      index: 2,
      ankiId: 1004,
      expectedCurrent: "Original block 2.",
      previousAnkiId: 1002
    })?.index,
    2
  );

  // 5) String 4th-arg shorthand for expectedCurrent
  const byStringArg = updateMarginBlockAnkiId(shiftedMd, 1, 66666, "Original block 1.");
  assert.equal(parseMarginBlocks(byStringArg)[1].ankiId, 66666);

  // 6) Never clobber an already-synced block that shifted into update.index when an unsynced twin was deleted
  const syncedTwin = formatMarginCallout({ index: 1, current: "Twin idea.", ankiId: 999 });
  const shiftedTwinMd = `${inserted}\n\n${syncedTwin}\n`;
  const clobberCheck = applyAnkiIdUpdates(shiftedTwinMd, [
    { index: 2, ankiId: 1000, expectedCurrent: "Twin idea." }
  ]);
  assert.equal(clobberCheck.skipped.length, 1);
  assert.equal(parseMarginBlocks(clobberCheck.text)[1].ankiId, 999);
});

test("v3.3.1 post-processor line matching, Source-mode [!margin] detection, and opt-in selectionPopover default", () => {
  const b1 = formatMarginCallout({ index: 1, title: "Same Title", current: "First note." });
  const b2 = formatMarginCallout({ index: 2, title: "Same Title", current: "Second note.", ankiId: 888 });
  const md = `Paragraph A\n\n${b1}\n\nParagraph B\n\n${b2}\n`;
  const blocks = parseMarginBlocks(md);

  assert.equal(findMarginBlockAtLine(blocks, blocks[0].startLine)?.index, 1);
  assert.equal(findMarginBlockAtLine(blocks, blocks[1].endLine)?.ankiId, 888);
  assert.equal(findMarginBlockAtLine(blocks, 0), undefined);
  assert.deepEqual(
    findMarginBlocksInRange(blocks, blocks[1].startLine, blocks[1].endLine).map((b) => b.index),
    [2]
  );

  const editorLines = [
    "Normal source paragraph ready for selection.",
    "",
    "> [!margin]- ★ Paragraph 1",
    "> - **Current:** Summary inside foldable margin callout.",
    "",
    "> [!quote] Book Quote",
    "> Quoted passage from the author that should still allow margin capture.",
    "",
    "> Plain blockquote paragraph."
  ];
  const getLine = (i: number) => editorLines[i] ?? "";
  assert.equal(isLineRangeInMarginBlock(getLine, editorLines.length, 0, 0), false);
  assert.equal(isLineRangeInMarginBlock(getLine, editorLines.length, 2, 2), true);
  assert.equal(isLineRangeInMarginBlock(getLine, editorLines.length, 3, 3), true);
  assert.equal(isLineRangeInMarginBlock(getLine, editorLines.length, 0, 3), true);
  assert.equal(isLineRangeInMarginBlock(getLine, editorLines.length, 6, 6), false);
  assert.equal(isLineRangeInMarginBlock(getLine, editorLines.length, 8, 8), false);

  assert.equal(DEFAULT_SETTINGS.selectionPopover, true);
  assert.equal(DEFAULT_SETTINGS.enforceChapterGateVaultWide, false);
});

test("v3.4.0 WP1: Vietnamese copy overlap (bigrams + stopwords), closing-quote sentences, and multi-line callouts", () => {
  const vnSource =
    "Đọc sâu giúp não ghi nhớ kiến thức bền vững hơn nhiều so với việc đọc lướt thụ động qua từng trang sách.";
  const vnCopied = "Đọc sâu giúp não ghi nhớ kiến thức bền vững hơn việc đọc lướt thụ động.";
  const vnRephrased = "Muốn giữ lại ý chính lâu dài thì phải chủ động tóm tắt thay vì chỉ nhìn mặt chữ.";
  assert.ok(computeCopyOverlap(vnCopied, vnSource) >= 0.6);
  assert.ok(computeCopyOverlap(vnRephrased, vnSource) < 0.6);
  assert.equal(computeCopyOverlap("Ngắn quá", vnSource), 0);

  // Closing quotes/parens + Vietnamese abbreviations (v.v., stt., tức., đ., q.) + decimals
  assert.equal(countSentences("Tác giả liệt kê sách, bút, v.v. với giá 3.14 đ. mỗi món."), 1);
  assert.equal(countSentences('Anh nói: "Mình đọc xong rồi." Câu thứ hai bắt đầu ngay sau đó.'), 2);
  assert.equal(countSentences("Xem mục (stt. 2, q. 1) để đối chiếu."), 1);

  // Multi-line continuation inside > [!margin] + ignore fenced code block examples
  const multiMd = [
    "```markdown",
    "> [!margin] Example inside code fence",
    "> - **Current:** Must be ignored by parser.",
    "```",
    "",
    "> [!margin] ★ Paragraph 2",
    "> - **Current:** Dòng đầu của câu tóm tắt",
    "> nối tiếp sang dòng thứ hai mượt mà.",
    "> - **Example:** Ví dụ thực tế kéo dài",
    "> qua dòng hai",
    "> và dòng ba.",
    "> %%anki:445566%%"
  ].join("\n");

  const blocks = parseMarginBlocks(multiMd);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].symbol, "★");
  assert.equal(
    blocks[0].current,
    "Dòng đầu của câu tóm tắt nối tiếp sang dòng thứ hai mượt mà."
  );
  assert.equal(blocks[0].example, "Ví dụ thực tế kéo dài qua dòng hai và dòng ba.");
  assert.equal(blocks[0].ankiId, 445566);
});

test("v3.4.0 WP2 & WP3: Reading-View findInsertLineAfterSnippet and replaceMarginBlock preserving %%anki:<id>%%", () => {
  const doc = [
    "---",
    'book: "[[Outliers]]"',
    "chapter: 2",
    "---",
    "# Chapter 2",
    "",
    "Bill Gates had **rare early access** to a [[Time-sharing|time-sharing terminal]] at *Lakeside School*.",
    "",
    formatMarginCallout({
      index: 1,
      symbol: "★",
      current: "Early terminal access gave Gates thousands of practice hours.",
      ankiId: 778899
    }),
    "",
    "Second paragraph with plain text that appears once.",
    "",
    "Repeated line.",
    "",
    "Repeated line."
  ].join("\n");

  // Matches rendered Reading-View text even when source has **bold**, *italic*, and [[wikilink|alias]]
  const lineAfterFirst = findInsertLineAfterSnippet(
    doc,
    "rare early access to a time-sharing terminal at Lakeside School"
  );
  assert.equal(lineAfterFirst, 6);

  // Ambiguous duplicate paragraph returns null so caller falls back safely
  assert.equal(findInsertLineAfterSnippet(doc, "Repeated line."), null);
  // Margin callout text itself is ignored as an anchor target
  assert.equal(findInsertLineAfterSnippet(doc, "Early terminal access gave Gates"), null);

  // replaceMarginBlock updates text & symbol while keeping hidden %%anki:778899%% intact even if omitted
  const edited = replaceMarginBlock(
    doc,
    1,
    {
      index: 1,
      title: "Paragraph 1 (Edited)",
      symbol: "→",
      current: "Gates logged thousands of hours thanks to Lakeside's terminal.",
      example: "8th-grade computer club."
    },
    { expectedCurrent: "Early terminal access gave Gates thousands of practice hours." }
  );

  const reparsed = parseMarginBlocks(edited);
  assert.equal(reparsed.length, 1);
  assert.equal(reparsed[0].symbol, "→");
  assert.equal(reparsed[0].title, "Paragraph 1 (Edited)");
  assert.equal(reparsed[0].current, "Gates logged thousands of hours thanks to Lakeside's terminal.");
  assert.equal(reparsed[0].example, "8th-grade computer club.");
  assert.equal(reparsed[0].ankiId, 778899);
  assert.equal((edited.match(/%%anki:778899%%/g) ?? []).length, 1);
});

test("v3.6.0 hasMarginCallout is case-insensitive and parser handles empty first-line labels and adjacent callouts", () => {
  assert.equal(hasMarginCallout("> [!MARGIN] Page 10\n> Summary"), true);
  assert.equal(hasMarginCallout("> [!Margin] ★ Core"), true);
  assert.equal(hasMarginCallout("> [!quote] Author quote\n> Just text [!margin]"), false);

  const md = [
    "> [!MARGIN] ¶1",
    "> - **Current:** First summary.",
    "> - **Example:**",
    "> Sand is scarce and valuable.",
    "> [!quote] Immediately adjacent quote",
    "> Quoted author sentence must not merge into margin."
  ].join("\n");

  const blocks = parseMarginBlocks(md);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].current, "First summary.");
  assert.equal(blocks[0].example, "Sand is scarce and valuable.");
  assert.equal(blocks[0].endLine, 3);
});

test("v3.6.0 replaceMarginBlockDetailed reports match failure cleanly without false success", () => {
  const md = formatMarginCallout({ index: 1, current: "Changed externally." });
  const miss = replaceMarginBlockDetailed(
    md,
    1,
    { index: 1, current: "Edited locally." },
    { expectedCurrent: "Original summary." }
  );
  assert.equal(miss.replaced, false);
  assert.equal(miss.text, md);

  const hit = replaceMarginBlockDetailed(
    md,
    1,
    { index: 1, current: "Edited locally." },
    { expectedCurrent: "Changed externally." }
  );
  assert.equal(hit.replaced, true);
  assert.equal(parseMarginBlocks(hit.text)[0].current, "Edited locally.");
});

test("v3.6.0 findSafeInsertLine, getPriorMarginBlocks, and extractPrecedingParagraph handle fences, frontmatter, and mid-doc inserts", () => {
  const md = [
    "---",
    'book: "[[Outliers]]"',
    "chapter: 1",
    "---",
    "# Intro",
    "",
    "Line 1 of paragraph one",
    "Line 2 of paragraph one.",
    "",
    formatMarginCallout({ index: 1, current: "Summary 1." }),
    "",
    "Paragraph two before fence.",
    "",
    "```ts",
    "const codeLine = 1;",
    "```",
    "",
    "| Col A | Col B |",
    "| --- | --- |",
    "| 1 | 2 |",
    "",
    formatMarginCallout({ index: 2, current: "Summary 2." })
  ].join("\n");

  const blocks = parseMarginBlocks(md);
  assert.equal(blocks.length, 2);

  // Cursor inside frontmatter resolves to closing --- line (3)
  assert.equal(findSafeInsertLine(md, 1), 3);
  // Cursor mid-paragraph on line 6 resolves to end of paragraph (7)
  assert.equal(findSafeInsertLine(md, 6), 7);
  // Cursor inside fenced code block (15) resolves to closing fence line (16)
  assert.equal(findSafeInsertLine(md, 15), 16);
  // Cursor inside table (18) resolves to last table row (20)
  assert.equal(findSafeInsertLine(md, 18), 20);
  // Cursor inside margin callout 1 (line 9) resolves to endLine of margin 1
  assert.equal(findSafeInsertLine(md, blocks[0].startLine), blocks[0].endLine);

  // Cursor at line 12 (between ¶1 and ¶2) sees only ¶1 as prior -> nextIndex = 2
  const safeMid = findSafeInsertLine(md, 12);
  assert.equal(safeMid, 12);
  const priors = getPriorMarginBlocks(blocks, safeMid);
  assert.equal(priors.length, 1);
  assert.equal(priors[0].current, "Summary 1.");

  // extractPrecedingParagraph skips code block when cursor is right after fence (line 17)
  assert.equal(extractPrecedingParagraph(md, 17), "Paragraph two before fence.");
});

test("v3.6.0 findInsertLineAfterSnippet normalizes Unicode NFD/NFC, math/footnotes, and multi-paragraph selections", () => {
  const md = [
    "Đoạn văn đầu tiên về **phương pháp** học tập[^1] với $x = y$ và %%ghi chú ẩn%%.",
    "",
    "Đoạn văn thứ hai độc nhất để đối chiếu vị trí chèn sau khi bôi đen."
  ].join("\n");

  const nfdSnippet = "phương pháp học tập với x = y".normalize("NFD");
  assert.equal(findInsertLineAfterSnippet(md, nfdSnippet), 0);

  const multiParaSnippet =
    "Đoạn văn đầu tiên về phương pháp học tập\nĐoạn văn thứ hai độc nhất để đối chiếu vị trí chèn";
  assert.equal(findInsertLineAfterSnippet(md, multiParaSnippet), 2);
});

test("v3.6.0 Vietnamese NFD copy overlap, URL/semver countSentences, and Strict Mode forceOverride", () => {
  const sourceNfc =
    "Đọc sâu giúp bộ não kết nối kiến thức mới với ký ức dài hạn một cách bền vững.".normalize("NFC");
  const copiedNfd =
    "Đọc sâu giúp bộ não kết nối kiến thức mới với ký ức dài hạn.".normalize("NFD");
  assert.ok(computeCopyOverlap(copiedNfd, sourceNfc) >= 0.6);

  assert.equal(
    countSentences("Xem thêm tại https://obsidian.md/docs và Node.js v3.6.0 (Smith et al.)."),
    1
  );
  assert.equal(
    countSentences("Truy cập https://example.com. Câu thứ hai giải thích thêm."),
    2
  );

  // Strict mode blocks copied/multi-sentence unless forceOverride is set (still requires non-empty current)
  assert.ok(
    validateMarginDraft({
      cumulative: "",
      current: "First sentence. Second sentence.",
      needsCumulative: false,
      strict: true,
      sourceParagraph: ""
    }) !== null
  );
  assert.equal(
    validateMarginDraft({
      cumulative: "",
      current: "First sentence. Second sentence.",
      needsCumulative: false,
      strict: true,
      sourceParagraph: "",
      forceOverride: true
    }),
    null
  );
  assert.equal(
    validateMarginDraft({
      cumulative: "",
      current: "   ",
      needsCumulative: false,
      strict: true,
      sourceParagraph: "",
      forceOverride: true
    })?.field,
    "current"
  );
});

test("v3.6.0 library tree separates chapterSummary from Part 1 summary and isolates unassigned notes", () => {
  const notes: NoteDescriptor[] = [
    {
      path: "Books/Sapiens/Intro.md",
      basename: "Preface & Timeline",
      book: "Sapiens",
      isPaperBook: false,
      margins: [{ index: 1, title: "¶1", startLine: 0, endLine: 2, cumulative: "", current: "Cognitive revolution overview", reflection: "", question: "" }]
    },
    {
      path: "Books/Sapiens/Ch1-P1.md",
      basename: "Ch1 Part 1",
      book: "Sapiens",
      chapter: 1,
      part: 1,
      summary: "Part 1 thesis stays intact.",
      chapterSummary: "Full Chapter 1 rollup summary.",
      isPaperBook: false,
      margins: [{ index: 1, title: "¶1", startLine: 0, endLine: 2, cumulative: "", current: "M1", reflection: "", question: "" }]
    },
    {
      path: "Books/Sapiens/Ch2.md",
      basename: "Ch2",
      book: "Sapiens",
      chapter: 2,
      isPaperBook: false,
      margins: [{ index: 1, title: "¶1", startLine: 0, endLine: 2, cumulative: "", current: "Uncondensed ch2 margin", reflection: "", question: "" }]
    }
  ];

  const index = buildLibraryIndex(notes);
  assert.equal(index.books.length, 1);
  const book = index.books[0];

  // Intro note without chapter: goes into unassigned, NOT chapter 1
  assert.equal(book.unassigned.length, 1);
  assert.equal(book.unassigned[0].basename, "Preface & Timeline");
  assert.equal(book.chapters.length, 2);
  assert.equal(book.chapters[0].parts.length, 1);
  assert.equal(book.chapters[0].summary, "Full Chapter 1 rollup summary.");
  assert.equal(book.chapters[0].parts[0].summary, "Part 1 thesis stays intact.");

  // Chapter 2 has only a margin fallback (no explicit summary), so summarizedChapters must stay 1/2 (50%)
  const progress = computeBookProgress(book);
  assert.equal(progress.totalChapters, 2);
  assert.equal(progress.summarizedChapters, 1);
  assert.equal(progress.totalNotes, 3);
  assert.equal(progress.percent, 50);

  const filtered = filterLibraryIndex(index, "cognitive revolution");
  assert.equal(filtered.books.length, 1);
  assert.equal(filtered.books[0].unassigned.length, 1);
  assert.equal(filtered.books[0].chapters.length, 0);
});

test("v3.6.0 Pop Quiz never starves plain margins and adjusts selection weights from recall ratings", () => {
  const plain = formatMarginCallout({ index: 1, current: "Plain margin without question or example." });
  const rich = formatMarginCallout({
    index: 2,
    current: "Rich margin.",
    question: "Why?",
    example: "Beach sand."
  });
  const parsed = parseMarginBlocks(`${plain}\n\n${rich}`);
  const entries: DigestEntry[] = [
    { key: "n.md:1", section: "Ch 1", notePath: "n.md", block: parsed[0] },
    { key: "n.md:2", section: "Ch 1", notePath: "n.md", block: parsed[1] }
  ];

  // Selecting excluding rich item or picking first with rng=0 reaches plain item instead of starving it
  const firstPick = pickPopQuizItem(entries, undefined, () => 0);
  assert.equal(firstPick?.key, "n.md:1");

  const foggy = updateQuizRecallState(undefined, "foggy", 1000);
  const clear = updateQuizRecallState(undefined, "clear", 1000);
  assert.ok(foggy.weight > clear.weight);
  assert.equal(foggy.foggyCount, 1);
  assert.equal(clear.clearCount, 1);

  const keyWithAnki = quizStateKey("a.md", { ankiId: 555, current: "Anything" });
  const keyWithoutAnki = quizStateKey("a.md", { current: "  Hello   World  " });
  assert.equal(keyWithAnki, "anki:555");
  assert.equal(keyWithoutAnki, "a.md::hello world");

  // With foggy weight on entry 1 (1.8) and clear weight on entry 2 (0.55 * 1.4 * 0.35 = 0.27),
  // a mid-range roll 0.7 lands solidly on the foggy item
  const states = {
    [quizStateKey("n.md", parsed[0])]: foggy,
    [quizStateKey("n.md", parsed[1])]: clear
  };
  const weightedPick = pickPopQuizItem(entries, undefined, () => 0.7, states, 1000);
  assert.equal(weightedPick?.key, "n.md:1");
});

test("v3.6.0 renderInlineMarkdownToHtml, deterministic Anki sync tags, and rich Anki card formatting", () => {
  const html = renderInlineMarkdownToHtml(
    'Use **active recall**, *never* copy `raw <script>` from [[Book Note|the chapter]].'
  );
  assert.equal(
    html,
    "Use <strong>active recall</strong>, <em>never</em> copy <code>raw &lt;script&gt;</code> from the chapter."
  );

  const tag1 = computeAnkiSyncTag("Books/Ch1.md", { title: "¶1", current: "Core idea." });
  const tag2 = computeAnkiSyncTag("Books/Ch1.md", { title: "¶1", current: "Core idea." });
  assert.equal(tag1, tag2);
  assert.match(tag1, /^mr-uid-[0-9a-f]{8}$/);

  const parsed = parseMarginBlocks(
    formatMarginCallout({
      index: 1,
      symbol: "★",
      current: "Test **bold** and <100> with `inline`.",
      question: "What does [[Concept|the concept]] mean?"
    })
  );
  const tags = buildAnkiTags("Books/Ch1.md", parsed[0]);
  assert.ok(tags.includes("obsidian"));
  assert.ok(tags.includes("marginalia-recall"));
  assert.ok(tags.includes("mr-core"));
  assert.ok(tags.some((t) => t.startsWith("mr-uid-")));

  const card = buildAnkiCard({
    block: parsed[0],
    vaultName: "Vault",
    notePath: "Books/Ch1.md",
    noteTitle: "Ch1",
    bookTitle: "Book",
    chapter: 1,
    deckPrefix: "Books",
    modelName: "Basic",
    frontField: "Front",
    backField: "Back"
  });
  assert.match(card.frontHtml, /What does the concept mean\?/);
  assert.match(card.backHtml, /<strong>bold<\/strong> and &lt;100&gt; with <code>inline<\/code>/);
});

test("v4.1.0 helpers: captureMode auto, findParagraphRangeForSnippet, cluster rollup, and getRollupSources", () => {
  assert.equal(DEFAULT_SETTINGS.captureMode, "auto");

  const doc = "# H\n\nFirst line\nsecond line.\n\nAnother para.";
  assert.deepEqual(findParagraphRangeForSnippet(doc, "second line."), { startLine: 2, endLine: 3 });
  assert.equal(findParagraphRangeForSnippet(doc, "not present"), null);

  assert.equal(isClusterBoundary(1), false);
  assert.equal(isClusterBoundary(2), true);
  assert.equal(isClusterBoundary(3), false);
  assert.equal(isClusterBoundary(4), true);

  const blocks = [
    { index: 1, title: "¶1", startLine: 0, endLine: 1, cumulative: "", current: "Idea 1.", reflection: "", question: "" },
    { index: 2, title: "¶2", startLine: 3, endLine: 4, cumulative: "", current: "Idea 2.", reflection: "", question: "" },
    { index: 3, title: "¶3", startLine: 6, endLine: 7, cumulative: "Rollup 1+2.", current: "Idea 3.", reflection: "", question: "" },
    { index: 4, title: "¶4", startLine: 9, endLine: 10, cumulative: "", current: "Idea 4.", reflection: "", question: "" }
  ];
  assert.equal(getMergePair(blocks.slice(0, 3)), null);
  assert.deepEqual(getMergePair(blocks), {
    priorLabel: "¶3",
    priorText: "Idea 3.",
    lastLabel: "¶4",
    lastText: "Idea 4."
  });
  // Rollup sources start from the block carrying the last rollup (never older merged text)
  assert.deepEqual(getRollupSources(blocks).map((b) => b.title), ["¶3", "¶4"]);
  assert.deepEqual(getRollupSources(blocks.slice(0, 2)).map((b) => b.title), ["¶1", "¶2"]);
});

test("v4.3.0 helpers: normalizeNfc, formatRollupRange, cumulativeRange, computeMinimalLineReplacement, and UX defaults", () => {
  assert.equal(DEFAULT_SETTINGS.selectionPopover, true);
  assert.equal(DEFAULT_SETTINGS.returnFocusAfterSave, false);
  assert.equal(DEFAULT_SETTINGS.showFogRibbonIcon, false);

  // NFC normalization merges macOS NFD Vietnamese diacritics
  const nfd = "Chương 1: Sách".normalize("NFD");
  assert.equal(normalizeNfc(nfd), "Chương 1: Sách");

  // Accurate cluster rollup range in Markdown callout
  const blocks = [
    { index: 3, title: "¶3", startLine: 0, endLine: 1, cumulative: "", current: "Third.", reflection: "", question: "" },
    { index: 4, title: "¶4", startLine: 3, endLine: 4, cumulative: "", current: "Fourth.", reflection: "", question: "" }
  ];
  assert.equal(formatRollupRange(blocks), "3–4");
  const md = formatMarginCallout({
    index: 5,
    cumulative: "Combined 3 & 4.",
    cumulativeRange: formatRollupRange(blocks),
    current: "Fifth."
  });
  assert.match(md, /\*\*Cumulative \(3–4\):\*\* Combined 3 & 4\./);
  assert.equal(parseMarginBlocks(md)[0].cumulative, "Combined 3 & 4.");

  // Undo-safe minimal line diff helper covers replace, insert, and delete at top/mid/bottom
  const apply = (src: string, rep: ReturnType<typeof computeMinimalLineReplacement>): string => {
    if (!rep) return src;
    const lines = src.split("\n");
    const offset = (line: number, ch: number) =>
      lines.slice(0, line).reduce((n, l) => n + l.length + 1, 0) + ch;
    const from = offset(rep.fromLine, rep.fromCh);
    const to = offset(rep.toLine, rep.toCh);
    return src.slice(0, from) + rep.text + src.slice(to);
  };

  assert.equal(computeMinimalLineReplacement("a\nb", "a\nb"), null);
  const cases: Array<[string, string]> = [
    ["a\nb\nc", "a\nB\nc"],
    ["a\nb\nc", "a\nb\nX\nc"],
    ["a\nb", "X\na\nb"],
    ["a\nb", "a\nb\nX"],
    ["a\nX\nb", "a\nb"],
    ["X\na\nb", "a\nb"],
    ["a\nb\nX", "a\nb"],
    ["a\nb\nc\nd", "a\nB1\nB2\nd"]
  ];
  for (const [before, after] of cases) {
    const diff = computeMinimalLineReplacement(before, after);
    assert.ok(diff, `expected diff for ${JSON.stringify(before)} -> ${JSON.stringify(after)}`);
    assert.equal(apply(before, diff), after);
  }
});

test("v4.4.0 safety & perf helpers: insertMarginIntoMarkdown, iterLinesHasMarginCallout, and migrateQuizProgressPath", () => {
  const callout = "> [!margin] ¶1\n> - **Current:** Core idea.";

  // Empty note: no leading blank lines
  assert.deepEqual(insertMarginIntoMarkdown("", callout), { text: `${callout}\n`, outcome: "appended" });

  // Anchored snippet inserts cleanly between paragraphs
  const doc = "First paragraph here.\n\nSecond paragraph here.";
  const anchored = insertMarginIntoMarkdown(doc, callout, "First paragraph");
  assert.equal(anchored.outcome, "anchored");
  assert.equal(anchored.text, `First paragraph here.\n\n${callout}\n\nSecond paragraph here.`);

  // Unmatched snippet falls back to clean append in one atomic pass
  const fallback = insertMarginIntoMarkdown("Only text.\n\n", callout, "missing text");
  assert.equal(fallback.outcome, "fallback");
  assert.equal(fallback.text, `Only text.\n\n${callout}\n`);

  // Lazy line scanner ignores fenced blocks and detects real [!margin] callout
  assert.equal(iterLinesHasMarginCallout(["```md", "> [!margin] fake", "```", "plain"]), false);
  assert.equal(iterLinesHasMarginCallout(["intro", "> [!margin] ¶1", "> - **Current:** hi"]), true);

  // Quiz progress path migration on rename & delete
  const progress: Record<string, { weight: number; clearCount: number; foggyCount: number; lastReviewedAt: number }> = {
    "Books/Old.md::idea one": { weight: 1.8, clearCount: 0, foggyCount: 1, lastReviewedAt: 100 },
    "Books/Other.md::idea two": { weight: 0.55, clearCount: 1, foggyCount: 0, lastReviewedAt: 200 },
    "anki:12345": { weight: 1, clearCount: 1, foggyCount: 0, lastReviewedAt: 300 }
  };
  assert.equal(migrateQuizProgressPath(progress, "Books/Old.md", "Books/New.md"), true);
  assert.equal("Books/Old.md::idea one" in progress, false);
  assert.equal(progress["Books/New.md::idea one"].foggyCount, 1);
  assert.equal(progress["Books/Other.md::idea two"].clearCount, 1);
  assert.equal(progress["anki:12345"].clearCount, 1);

  assert.equal(migrateQuizProgressPath(progress, "Books/New.md", null), true);
  assert.equal("Books/New.md::idea one" in progress, false);
  assert.equal(migrateQuizProgressPath(progress, "Books/Missing.md", null), false);
});

test("v4.4.1 polish: parseMarginBlocks NFC + NFD edit match, resolveSourceInsertLine drift guard, formatRollupLabel", () => {
  // 1. NFD Vietnamese in Markdown parses as NFC and still matches expectedCurrent during replaceMarginBlockDetailed
  const nfdTitle = "Chương 1".normalize("NFD");
  const nfdCurrent = "Tóm tắt tiếng Việt".normalize("NFD");
  const nfdDoc = `> [!margin] ${nfdTitle}\n> - **Current:** ${nfdCurrent}\n`;
  const parsed = parseMarginBlocks(nfdDoc);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].title, "Chương 1".normalize("NFC"));
  assert.equal(parsed[0].current, "Tóm tắt tiếng Việt".normalize("NFC"));
  const edited = replaceMarginBlockDetailed(
    nfdDoc,
    1,
    { index: 1, title: parsed[0].title, current: "Bản sửa mới." },
    { expectedCurrent: parsed[0].current }
  );
  assert.equal(edited.replaced, true);
  assert.ok(edited.text.includes("Bản sửa mới."));

  // 2. resolveSourceInsertLine: preserves duplicate disambiguation when unshifted, re-locates on drift, falls back if deleted
  const dupDoc = "Repeated line here.\n\nMiddle.\n\nRepeated line here.";
  assert.deepEqual(resolveSourceInsertLine(dupDoc, 4, "Repeated line here.", 0), {
    targetLine: 4,
    anchoredToPassage: true
  });

  const driftedDoc = "Added line 1.\nAdded line 2.\nAdded line 3.\n\nUnique pinned passage here.\n\nTail.";
  assert.deepEqual(resolveSourceInsertLine(driftedDoc, 1, "Unique pinned passage here.", 6), {
    targetLine: 4,
    anchoredToPassage: true
  });

  assert.deepEqual(resolveSourceInsertLine("Unrelated line.\nAnother line.", 0, "Deleted passage.", 1), {
    targetLine: 1,
    anchoredToPassage: false
  });

  // 3. formatRollupLabel matches actual rollupSources span (including skipped-rollup 4-block case)
  const mk = (index: number, cumulative = "") => ({
    index,
    title: `¶${index}`,
    startLine: index,
    endLine: index,
    cumulative,
    current: `Idea ${index}`,
    reflection: "",
    question: ""
  });
  assert.equal(formatRollupLabel([]), "Rollup");
  assert.equal(formatRollupLabel([mk(3)]), "Rollup (¶3)");
  assert.equal(formatRollupLabel([mk(3), mk(4)]), "Rollup (¶3 + ¶4)");
  const skipped = getRollupSources([mk(1), mk(2), mk(3), mk(4)]);
  assert.equal(formatRollupLabel(skipped), "Rollup (¶1–¶4)");
  assert.equal(formatRollupRange(skipped), "1–4");
});

test("v4.5.0 helpers: CRLF preservation, O(N) applyAnkiIdUpdates, normalizeBookKey, chapter summarySource, and auto-label renumbering", () => {
  // 1. detectEol & CRLF preservation across applyAnkiIdUpdates, replaceMarginBlockDetailed, insertMarginIntoMarkdown
  assert.equal(detectEol("a\r\nb"), "\r\n");
  assert.equal(detectEol("a\nb"), "\n");
  const crlfDoc = "Para one.\r\n\r\n> [!margin] ¶1\r\n> - **Current:** First.\r\n\r\n> [!margin] ¶2\r\n> - **Current:** Second.\r\n";
  const synced = applyAnkiIdUpdates(crlfDoc, [
    { index: 1, ankiId: 1001, expectedCurrent: "First." },
    { index: 2, ankiId: 1002, expectedCurrent: "Second." }
  ]);
  assert.equal(synced.skipped.length, 0);
  assert.ok(synced.text.includes("\r\n> %%anki:1001%%\r\n"));
  assert.ok(synced.text.includes("\r\n> %%anki:1002%%\r\n"));
  assert.equal(synced.text.replace(/\r\n/g, "").includes("\n"), false);

  const inserted = insertMarginIntoMarkdown(crlfDoc, "> [!margin] ¶3\n> - **Current:** Third.", "Para one.");
  assert.equal(inserted.outcome, "anchored");
  assert.equal(inserted.text.replace(/\r\n/g, "").includes("\n"), false);

  // 2. normalizeBookKey unifies NFC/NFD, wiki links, and case into one book in Library
  const nfcBook = "Đọc sách sâu".normalize("NFC");
  const nfdBook = "[[Đọc Sách Sâu]]".normalize("NFD");
  assert.equal(normalizeBookKey(nfcBook), normalizeBookKey(nfdBook));
  const lib = buildLibraryIndex([
    { path: "c1-p1.md", basename: "Ch1 P1", book: nfcBook, chapter: 1, part: 1, summary: "Part 1 only", isPaperBook: false, margins: [] },
    { path: "c1-p2.md", basename: "Ch1 P2", book: nfdBook, chapter: 1, part: 2, isPaperBook: false, margins: [] }
  ]);
  assert.equal(lib.books.length, 1);
  assert.equal(lib.books[0].chapters[0].parts.length, 2);
  assert.equal(lib.books[0].chapters[0].summarySource, "part");
  assert.equal(lib.books[0].chapters[0].hasChapterSummary, false);
  // Multi-part chapter with only Part 1 summary (no chapterSummary) is preview only and not counted in progress
  assert.equal(computeBookProgress(lib.books[0]).summarizedChapters, 0);

  // 3. defaultLocationLabel keeps existing prefix style and avoids duplicate timestamp
  assert.equal(defaultLocationLabel(3, "No stamp", ["P1", "P2"]), "P3");
  assert.equal(defaultLocationLabel(2, "(03:15) Intro", ["03:15"]), "¶2");

  // 4. computeAutoLabelEdits & applyAutoLabelEditsToMarkdown renumber sequential auto-labels while leaving custom titles untouched
  const midDoc = [
    "> [!margin] ★ P1",
    "> - **Current:** One.",
    "",
    "> [!margin] P2",
    "> - **Current:** Inserted mid-note.",
    "",
    "> [!margin] ! P2",
    "> - **Current:** Was two, now three.",
    "",
    "> [!margin] Custom Heading",
    "> - **Current:** Stays custom."
  ].join("\r\n");
  const edits = computeAutoLabelEdits(midDoc);
  assert.equal(edits.length, 1);
  assert.equal(edits[0].to, "> [!margin] ! P3");
  const renumbered = applyAutoLabelEditsToMarkdown(midDoc);
  assert.ok(renumbered.includes("> [!margin] ! P3\r\n"));
  assert.ok(renumbered.includes("> [!margin] Custom Heading\r\n"));
  assert.equal(renumbered.replace(/\r\n/g, "").includes("\n"), false);
});

test("Vietnamese NFD/NFC hardening: formatMarginCallout outputs NFC and filterLibraryIndex matches across NFD/NFC", () => {
  const nfdTitle = "Chương 1: Nhà Lãnh Đạo 360 Độ".normalize("NFD");
  const nfdSummary = "Lãnh đạo bắt đầu từ ảnh hưởng thực tế chứ không chỉ chức danh.".normalize("NFD");
  const nfdExample = "Đội nhóm tự chủ khi được trao quyền rõ ràng.".normalize("NFD");

  const formatted = formatMarginCallout({
    index: 1,
    symbol: "★",
    title: nfdTitle,
    current: nfdSummary,
    example: nfdExample
  });

  assert.equal(formatted, formatted.normalize("NFC"));
  assert.ok(formatted.includes("Nhà Lãnh Đạo 360 Độ".normalize("NFC")));
  assert.ok(formatted.includes("ảnh hưởng thực tế".normalize("NFC")));

  const lib = buildLibraryIndex([
    {
      path: "books/nha-lanh-dao-c1.md",
      basename: "Chương 1 — Ảnh hưởng 360 Độ".normalize("NFC"),
      book: "[[Nhà Lãnh Đạo 360 Độ]]".normalize("NFC"),
      chapter: 1,
      part: 1,
      summary: "Lãnh đạo ở vị trí trung tâm cần xây dựng uy tín trước.".normalize("NFC"),
      isPaperBook: false,
      margins: parseMarginBlocks(formatted)
    }
  ]);

  const byNfdBook = filterLibraryIndex(lib, "lãnh đạo 360 độ".normalize("NFD"));
  assert.equal(byNfdBook.books.length, 1);

  const byNfdMargin = filterLibraryIndex(lib, "trao quyền rõ ràng".normalize("NFD"));
  assert.equal(byNfdMargin.books.length, 1);
  assert.equal(byNfdMargin.books[0].chapters[0].parts.length, 1);
});

test("v4.5.3 collectMarginLineSet tracks non-fenced [!margin] lines and stops at adjacent callouts or prose", () => {
  const lines = [
    "Plain intro prose.",
    "```md",
    "> [!margin] fake inside fence",
    "> - **Current:** ignore me",
    "```",
    "> [!margin] ¶1",
    "> - **Current:** Real summary.",
    "> - **Question:** Why?",
    "> [!note] Adjacent callout",
    "> Not part of margin.",
    "Trailing prose."
  ];
  assert.deepEqual([...collectMarginLineSet(lines)], [6, 7, 8]);
});

test("v5.1.0 detectInlineSymbolPrefix matches strictly at start of Summary", () => {
  assert.deepEqual(detectInlineSymbolPrefix("! Great insight"), {
    symbol: "!",
    rest: "Great insight",
    strippedLength: 2
  });
  assert.deepEqual(detectInlineSymbolPrefix("? Verify this claim"), {
    symbol: "?",
    rest: "Verify this claim",
    strippedLength: 2
  });
  assert.deepEqual(detectInlineSymbolPrefix("* Core idea"), {
    symbol: "★",
    rest: "Core idea",
    strippedLength: 2
  });
  assert.deepEqual(detectInlineSymbolPrefix("- Apply tomorrow"), {
    symbol: "→",
    rest: "Apply tomorrow",
    strippedLength: 2
  });
  assert.deepEqual(detectInlineSymbolPrefix("EG: Daily standup"), {
    symbol: "e.g.",
    rest: "Daily standup",
    strippedLength: 4
  });
  assert.equal(detectInlineSymbolPrefix("!no-space"), null);
  assert.equal(detectInlineSymbolPrefix("Middle ! bang"), null);
  assert.equal(detectInlineSymbolPrefix("Normal summary"), null);
});

test("v5.1.0 anchor fingerprint round-trips, survives paragraph insertions & NFD/NFC, and flags deleted anchors Unlinked", () => {
  const para1 = "Học chủ động buộc não phải tự tái tạo kiến thức thay vì đọc lại thụ động.";
  const para2 = "Ghi chú lề giúp giữ mạch suy nghĩ liền mạch qua từng chương sách dài.";
  const fp1Nfd = computeAnchorFingerprint(para1.normalize("NFD"));
  const fp1Nfc = computeAnchorFingerprint(para1.normalize("NFC"));
  assert.equal(fp1Nfd, fp1Nfc);
  assert.ok(fp1Nfc.includes("~"));

  const callout = formatMarginCallout({
    index: 1,
    symbol: "★",
    title: "P1",
    current: "Tự tái tạo kiến thức hiệu quả hơn đọc lại.",
    ankiId: 4242,
    anchorFingerprint: fp1Nfd
  });
  assert.ok(callout.includes("%%anchor:"));
  assert.ok(!callout.includes("%%anchor:%"));

  const parsed = parseMarginBlocks(callout);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].current, "Tự tái tạo kiến thức hiệu quả hơn đọc lại.");
  assert.equal(parsed[0].ankiId, 4242);
  assert.equal(parsed[0].anchorFingerprint, fp1Nfc);

  // replaceMarginBlockDetailed preserves both ankiId and anchorFingerprint when omitted
  const edited = replaceMarginBlockDetailed(callout, 1, {
    index: 1,
    symbol: "★",
    title: "P1",
    current: "Gợi nhớ chủ động giúp ghi nhớ sâu."
  });
  assert.equal(edited.replaced, true);
  const reParsed = parseMarginBlocks(edited.text);
  assert.equal(reParsed[0].ankiId, 4242);
  assert.equal(reParsed[0].anchorFingerprint, fp1Nfc);

  // Insert a brand-new paragraph ABOVE existing paragraph -> fingerprint resolves to shifted P2!
  const shiftedNote = [
    "---",
    "title: Test",
    "---",
    "",
    "# Heading",
    "",
    "Đoạn mới được chèn vào phía trên làm thay đổi chỉ số đoạn.",
    "",
    para1,
    "",
    callout,
    "",
    para2
  ].join("\n");

  const paragraphs = extractNoteParagraphs(shiftedNote);
  assert.equal(paragraphs.length, 3);
  assert.equal(paragraphs[0].index, 1);
  assert.equal(paragraphs[1].index, 2);
  assert.equal(paragraphs[2].index, 3);

  const active = findActiveParagraphAtLine(paragraphs, paragraphs[1].startLine);
  assert.equal(active?.index, 2);

  const resolvedShifted = resolveMarginAnchor(parsed[0], paragraphs);
  assert.equal(resolvedShifted.status, "matched");
  assert.equal(resolvedShifted.paragraph?.index, 2);

  // Deleted original paragraph -> Unlinked!
  const deletedNote = [para2, "", callout].join("\n");
  const resolvedDeleted = resolveMarginAnchor(parsed[0], extractNoteParagraphs(deletedNote));
  assert.equal(resolvedDeleted.status, "unlinked");
  assert.equal(resolvedDeleted.paragraph, null);

  // Legacy margin without fingerprint -> falls back to P{n}
  const legacyRes = resolveMarginAnchor(
    { title: "P2", startLine: 10 },
    paragraphs
  );
  assert.equal(legacyRes.status, "fallback");
  assert.equal(legacyRes.paragraph?.index, 2);
});

test("v5.1.0 removeMarginBlockDetailed, quick stats, clipboard formatter, and marginBlocksEqual", () => {
  const docCrlf = [
    "Intro paragraph.",
    "",
    "> [!margin] ★ P1",
    "> - **Current:** First insight.",
    "> - **Question:** Why does it work?",
    "> %%anki:100%%",
    "",
    "> [!margin] P2",
    "> - **Current:** Second plain note.",
    "",
    "Closing paragraph."
  ].join("\r\n");

  const blocks = parseMarginBlocks(docCrlf);
  const statsSelective = computeActiveNoteQuickStats(blocks, true);
  assert.deepEqual(statsSelective, {
    totalMargins: 2,
    questionCount: 1,
    unsyncedAnkiCount: 0,
    syncedAnkiCount: 1,
    syncableAnkiCount: 1
  });
  const statsAll = computeActiveNoteQuickStats(blocks, false);
  assert.equal(statsAll.unsyncedAnkiCount, 1);

  const clip = formatMarginAnkiClipboard(blocks[0]);
  assert.equal(clip, "Q: Why does it work?\nA: First insight.");

  assert.equal(marginBlocksEqual(blocks, parseMarginBlocks(docCrlf)), true);
  assert.equal(
    marginBlocksEqual(blocks, [{ ...blocks[0], current: "Changed" }, blocks[1]]),
    false
  );

  // Mismatch guard refuses deletion
  const refused = removeMarginBlockDetailed(docCrlf, 1, { expectedCurrent: "Wrong" });
  assert.equal(refused.replaced, false);

  // Valid deletion preserves CRLF and collapses duplicate blank line
  const removed = removeMarginBlockDetailed(docCrlf, 1, { expectedCurrent: "First insight." });
  assert.equal(removed.replaced, true);
  assert.equal(detectEol(removed.text), "\r\n");
  assert.equal(removed.text.includes("First insight."), false);
  assert.equal(removed.text.includes("Second plain note."), true);
  assert.equal(removed.text.includes("\r\n\r\n\r\n"), false);
});

test("v5.1.0 Phase 2 draft persistence: Map upsert, LRU eviction, timestamp merge, rename migration, and corrupt storage safety", () => {
  const emptyDraft: MarginComposerDraft = {
    cumulative: "   ",
    current: "",
    example: "",
    reflection: "",
    question: "",
    updatedAt: 100
  };
  assert.equal(isDraftMeaningful(emptyDraft), false);
  assert.equal(isDraftMeaningful(undefined), false);

  const noteADraft: MarginComposerDraft = {
    symbol: "★",
    cumulative: "",
    current: "Ý tưởng cốt lõi từ chương 1",
    example: "",
    reflection: "",
    question: "",
    updatedAt: 1000
  };
  const noteANewer: MarginComposerDraft = {
    ...noteADraft,
    current: "Bản cập nhật mới hơn",
    updatedAt: 2000
  };
  assert.equal(isDraftMeaningful(noteADraft), true);

  // mergeDraftRecord picks newer updatedAt and ignores empty records
  assert.equal(mergeDraftRecord(noteADraft, noteANewer)?.current, "Bản cập nhật mới hơn");
  assert.equal(mergeDraftRecord(noteANewer, noteADraft)?.current, "Bản cập nhật mới hơn");
  assert.equal(mergeDraftRecord(noteADraft, emptyDraft)?.current, "Ý tưởng cốt lõi từ chương 1");
  assert.equal(mergeDraftRecord(emptyDraft, undefined), undefined);

  // Separate drafts preserved per filePath + LRU eviction by updatedAt
  const map = new Map<string, MarginComposerDraft>();
  assert.deepEqual(upsertDraftWithLimit(map, "books/a.md", noteADraft, 2), []);
  assert.deepEqual(
    upsertDraftWithLimit(map, "books/b.md", { ...noteADraft, current: "Draft B", updatedAt: 1500 }, 2),
    []
  );
  // Note A stays intact when switching to B
  assert.equal(map.get("books/a.md")?.current, "Ý tưởng cốt lõi từ chương 1");
  assert.equal(map.get("books/b.md")?.current, "Draft B");

  // Exceeding cap evicts oldest (a.md)
  const evicted = upsertDraftWithLimit(
    map,
    "books/c.md",
    { ...noteADraft, current: "Draft C", updatedAt: 2500 },
    2
  );
  assert.deepEqual(evicted, ["books/a.md"]);
  assert.equal(map.has("books/a.md"), false);
  assert.equal(map.size, 2);

  // Empty draft clears entry instead of storing noise
  upsertDraftWithLimit(map, "books/b.md", emptyDraft, 2);
  assert.equal(map.has("books/b.md"), false);

  // Rename migration preserves Vietnamese NFC path and keeps newer draft on collision
  const viPath = "sách/Chương 1.md".normalize("NFC");
  assert.equal(renameDraftKey(map, "books/c.md", viPath), true);
  assert.equal(map.has("books/c.md"), false);
  assert.equal(map.get(viPath)?.current, "Draft C");
  assert.equal(renameDraftKey(map, "books/missing.md", "books/x.md"), false);

  // Serialization round-trip + corrupt JSON safety
  const raw = serializeDraftMap(map);
  const restored = deserializeDraftMap(raw);
  assert.equal(restored.size, 1);
  assert.equal(restored.get(viPath)?.current, "Draft C");
  assert.equal(deserializeDraftMap("{broken").size, 0);
  assert.equal(deserializeDraftMap(null).size, 0);
  assert.equal(deserializeDraftMap("").size, 0);
  assert.equal(deserializeDraftMap("[]").size, 0);
});
