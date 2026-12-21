# Kế hoạch & Danh sách công việc — `obsidian-marginalia-recall` v5.1.0-refero-polish

- **Nhánh nền (Base branch):** `origin/release/v5.0.0-refero` (`b47d40a`)
- **Nhánh làm việc (Working branch):** `feat/v5.1.0-refero-polish`
- **Phiên bản mục tiêu:** `5.1.0`
- **Cấu trúc bàn giao:** Chia chặt thành **2 Phase độc lập, có thể ship riêng thành 2 commit** trên `feat/v5.1.0-refero-polish` (không merge mù nhánh `main`).

> [!IMPORTANT]
> **Ghi chú trạng thái Git hiện tại:** Đã hoàn tất đủ **2 commit độc lập** trên nhánh `feat/v5.1.0-refero-polish` (từ gốc `b47d40a`): **Commit 1** (`36d3de9`, Phase 1) và **Commit 2** (Phase 2 — kèm helper thuần và unit test Draft Persistence). Đã vượt `npm test` (37/37 PASS), `npm run build` (0 lỗi) và audit tĩnh `styles.css`.

---

## 5 Luật kiến trúc & thiết kế bất biến (Non-Negotiable Laws)

1. **Design System Lock (Refero Claude — Warm Parchment & Warm Charcoal):**
   - **Light tokens:** Canvas `#f8f8f6`, Card `#ffffff`, Soft Stone `#efeeeb`, Ink `#121212`, Graphite `#373734`, Ashen `#5c5a55`/`#7b7974`, Pebble `#8f8d85`, Chalk border `#e7e6e1`, Clay accent `#d97757` (strong `#b6593a`, soft `#f6ebe5`).
   - **Dark tokens (WCAG AA >= 4.5:1):** Canvas `#191816`, Card `#22211e`, Soft Stone `#2c2a26`, Hairline `#35332e`, Ink `#eceae4`, Secondary `#a3a097`, Muted `#7d7a72`, Clay `#e58a6c`, Clay soft `rgba(229, 138, 108, 0.14)`.
   - Clay **chỉ** dùng làm điểm nhấn tinh tế (biểu tượng active, viền/icon toggle đang bật, chấm timeline active, nhãn `Q`). **Không bao giờ** dùng Clay làm nền CTA chính.
   - CTA chính (`Save`): Light `#121212` bg / `#f8f8f6` text; Dark `#eceae4` bg / `#191816` text.
   - Thang bo góc: `8px` (nút, ô nhập, nav, toggle — **cấm** `999px` capsule), `16px` (card), `24px` (modal), `6px` (micro-badge / rollup banner).
   - Trần độ đậm chữ (`font-weight`): `400` nội dung thường, `550–580` tối đa cho nhấn mạnh. **Cấm** `font-weight: 600` / `700` / `bold`.
2. **Taste Skill Guardrail:** Chỉ tinh chỉnh micro-spacing, nhịp thị giác, căn thẳng hàng, hover/focus, và loại bỏ "boxitis" (viền thừa). Không ghi đè token màu Refero Claude, bề mặt phẳng (không gradient/shadow nặng), thang bo góc `6/8/16/24px`, hay trần `font-weight: 580`.
3. **Strict Obsidian CSS Isolation:** Phạm vi mọi style nằm gọn trong container plugin (`.mr-root`, `.mr-plugin`, modal plugin). Tuyệt đối không ghi đè font editor/reading mặc định toàn cục của Obsidian.
4. **Vietnamese Typography, IME & NFC Safety:** Serif stack phải xếp `"Source Serif 4", "Newsreader", "Lora", "Literata", "Noto Serif", Cambria, "Times New Roman"` trước `Georgia`. Summary `line-height >= 1.55`; trường phụ `>= 1.5`. Giữ nguyên guard `isImeComposing(ev)`, `normalizeNfc()`, và vòng đời đa cửa sổ `pluginDocs`.
5. **Simplicity Wins:** Duy trì cấu trúc thống nhất 17 phần của `styles.css` từ `release/v5.0.0-refero`. Không đưa lại các khối CSS legacy trùng lặp từ `main`.

---

## PHASE 1 — Reconciliation + UI/CSS/Typography + Responsive + Dark Mode (Commit 1)

**Mục tiêu ship độc lập:** Tích hợp đầy đủ bản vá runtime còn thiếu từ `main` và hoàn thiện toàn bộ diện mạo Refero Polish (Navigation, Mode Bar, Composer nén dọc, Saved Margins 4 cấp chữ, Container Queries, Dark Mode Warm Charcoal). Chạy `npm test && npm run build`, tạo **Commit 1**, sau đó **DỪNG CỨNG để xác minh bằng ảnh chụp màn hình** trước khi bắt đầu Phase 2.

### T1.1 — Thiết lập nhánh & nâng phiên bản
- [x] Tạo nhánh `feat/v5.1.0-refero-polish` từ `origin/release/v5.0.0-refero` (`b47d40a`).
- [x] Nâng phiên bản lên `5.1.0` trong `manifest.json`, `package.json`, `versions.json`.

### T1.2 — Selective Reconciliation từ `main` (KHÔNG merge `main`)
- [x] **Từ `8186615` (v4.5.3):**
  - [x] Port `collectMarginLineSet` vào `src/core.ts` kèm unit test trong `tests/core.test.ts`.
  - [x] Bảo vệ dòng raw `[!margin]` trong Live Preview Fog (`.mr-fog-margin-line`, `scroll-padding-bottom: 72px` trong `styles.css` & `src/main.ts`).
  - [x] Port offset selection pill, chặn double-render Margin Pad (`beforeRefresh`, `syncLeafFogCm` trong `src/main.ts`).
  - [x] Port mô tả slider trực tiếp (`gazeSeconds`, `sighCount`) trong `src/settings.ts`.
  - [x] Port xử lý vùng chọn đa cửa sổ (`win?.getSelection()` trong `src/main.ts`).
- [x] **Từ `400719a` (v4.5.2):** Xác minh và giữ thứ tự fallback serif tiếng Việt (`Cambria, "Times New Roman"` đứng trước `Georgia` trong `styles.css`).
- [x] **Từ `96f6f16` (v4.5.1):** Kiểm tra Focus Chimes pill, hàng chapter phẳng, style popup và đảm bảo không rò rỉ viền/bevel mặc định từ nút Obsidian.

### T1.3 — Design System Lock & Dark Mode Warm Charcoal (`styles.css`)
- [x] Duy trì đúng **17 phần thống nhất**, 0 khối CSS trùng lặp.
- [x] Chuẩn hóa đủ bộ biến màu Light & Dark Warm Charcoal đạt WCAG AA `>= 4.5:1`:
  - `#eceae4` (Ink) trên `#191816` / `#22211e`.
  - `#a3a097` (Secondary) đạt `>= 5.48:1` trên mọi nền tối (`#191816`, `#22211e`, `#2c2a26`).
  - `#7d7a72` (Muted) chỉ dùng cho icon, placeholder, trạng thái disabled hoặc chi tiết trang trí (không dùng cho nhãn văn bản cần đọc).
- [x] Loại bỏ toàn bộ `999px` và `--mr-r-pill` (chỉ dùng `6/8/16/24px`).
- [x] Kẹp mọi `font-weight` <= `580` (0 giá trị `600`, `700`, `bold`).
- [x] Xác minh không có selector CSS nào ghi đè font editor/reading toàn cục của Obsidian.

### T1.4 — Navigation & Mode Controls (`src/book-view.ts`, `src/modals.ts`, `src/main.ts`, `src/core.ts`, `styles.css`)
- [x] Tab đầu trang (`Margin Pad` | `Library`): gọn, căn trái, ôm sát độ rộng nhãn kèm gạch chân active (không chia 50/50).
- [x] Mode bar gồm 4 nút giấy phẳng bo `8px`, viền Chalk `1px`, chia 2 pha bằng vạch dọc mờ: `[Focus] [Fog] | [Quiz · N] [Anki · N / ✓]`.
- [x] Trạng thái bật (`Focus`, `Fog`): nền Clay soft + viền & icon Clay; `FocusSessionModal` báo mở/đóng qua `onVisibilityChange` / `isFocusActive()`.
- [x] Bộ đếm ngữ cảnh (`computeActiveNoteQuickStats`):
  - [x] `Quiz · N`: đếm số `Recall question` trong note hiện tại; khi `N === 0` làm mờ (`opacity: 0.55`) và khi bấm mở `ConfirmModal` gợi ý quiz từ các mục `Summary` sẵn có.
  - [x] `Anki · N`: đếm thẻ chưa đồng bộ; hiển thị `Anki ✓` dịu mắt khi đã đồng bộ hết.

### T1.5 — Composer Card nén dọc ~80–90px (`src/book-view.ts`, `src/modals.ts`, `styles.css`)
- [x] Gộp chấm Clay, chọn biểu tượng (`★ ? ! — e.g.`), ô `P1` sửa được, nút `Clear` và nút `?` trợ giúp vào **1 hàng trên cùng** (`mr-composer-top`); bỏ tiêu đề `"New margin"` thừa.
- [x] Biểu tượng chưa chọn & `?` ở dạng ghost không viền; chỉ biểu tượng active có nền Clay soft + icon Clay.
- [x] Ô `P1` có viền hairline mờ + hover tint để dễ nhận ra khả năng chỉnh sửa.
- [x] Bỏ nhãn `"Summary *"` phía trên textarea; đặt bộ đếm `0w` bên trong góc dưới phải (`11px`, muted). Dùng nền Paper White thuần và viền focus sắc nét.
- [x] Nút `+ Context` gọn căn trái (mọi gợi ý đi kèm đặt sát bên cạnh hoặc tooltip, không đẩy dạt sang phải).
- [x] Nút CTA chính **`Save`** nền Carbon Ink (`#121212` / `#eceae4`) kèm gợi ý `Ctrl ↵` không viền (`opacity: 0.65`, không đóng hộp keycap).
- [x] Bỏ hàng chân `[Esc] back to note`; chuyển toàn bộ hướng dẫn phím tắt vào popover `?` (`renderKaplanGuideBox`).

### T1.6 — Saved Margins: 4-Level Typography & Hover Actions (`src/book-view.ts`, `src/core.ts`, `src/modals.ts`, `styles.css`)
- [x] Giữ trục timeline dọc bên trái với nút tròn rỗng (`○`) và vạch phân cách `1px solid var(--mr-chalk)`.
- [x] Phân cấp typography 4 tầng:
  - [x] Header (`★ P1`): `12px`, `weight: 500`, `tabular-nums`, Ashen, icon tô Clay.
  - [x] Summary: `14px`, `weight: 560`, `line-height: 1.55`, Ink, `max-width: 62ch`, `margin: 4px 0 8px`.
  - [x] Trường phụ (`Example`, `Takeaway`, `Q`): thụt lề `1.5px solid var(--mr-chalk)`, `padding-left: 10px`, `gap: 5px`, `12.5px`, `line-height: 1.5`, Ashen/Graphite; nhãn rút gọn `11px`, `weight: 580`, `letter-spacing: 0.02em`, Pebble (nhãn `Q` tô Clay); nội dung `Takeaway` in nghiêng (`font-style: italic`).
  - [x] `Cluster rollup`: banner Soft Stone (`#efeeeb` / `#2c2a26`, bo `6px`, padding `5px 8px`, `12px`, `line-height: 1.45`) tách biệt rõ với trường phụ.
- [x] Hành động Edit / Copy-Anki (`formatMarginAnkiClipboard`) / Delete (`removeMarginBlockDetailed` + `ConfirmModal`) chỉ hiện khi hover hoặc `focus-within`.

### T1.7 — Container-Query Responsive Layout (`styles.css`, `src/book-view.ts`)
- [x] Gắn `.mr-root { container-type: inline-size; container-name: mr-sidebar; }`.
- [x] `@container mr-sidebar (max-width: 360px)`: padding composer `12px`, nhãn mode button `11.5px`, padding ngang gọn hơn.
- [x] `@container mr-sidebar (max-width: 310px)`: mode buttons chuyển thành icon-only một hàng kèm `aria-label` tooltip (không xuống 2 dòng); ẩn trục timeline trái (`display: none`) lấy lại ~22px chiều rộng chữ.

### T1.8 — Cổng kiểm định Phase 1 & STOP Gate
- [x] Chạy `npm test && npm run build` (0 lỗi — 34/34 test pass).
- [x] Audit tĩnh `styles.css`: đúng 17 phần duy nhất, 0 `font-weight >= 600` / `bold`, 0 `999px` / `--mr-r-pill`, 0 global editor font override, tương phản Dark Mode `>= 4.5:1`.
- [x] Tạo **Commit 1** trên `feat/v5.1.0-refero-polish`:
  `feat(v5.1.0): Phase 1 — reconciliation, Refero UI/typography, responsive container queries & dark mode`
- [x] **HARD STOP (Visual Verification Gate):** Người dùng đã cài thử zip Phase 1 và duyệt chuyển thẳng sang Phase 2.

---

## PHASE 2 — Keyboard-First + Draft Persistence + 2-Way Sync + Anchor Drift + Filter/Compact + Tests (Commit 2)

**Mục tiêu ship độc lập:** Hoàn thiện trải nghiệm bàn phím tốc độ cao, lưu nháp an toàn theo từng note, đồng bộ 2 chiều Note ↔ Margin có chống trượt neo, bộ lọc/chế độ thu gọn cho chương lớn, tối ưu DOM diffing và phủ đầy đủ unit test.

### T2.1 — Header Utilities cho `Saved margins (N)` (`src/book-view.ts`, `styles.css`)
- [x] Bộ lọc biểu tượng động: `All` + **chỉ** những biểu tượng thực sự xuất hiện trong note hiện tại.
- [x] Nút chuyển `Compact / Expanded`: chế độ Compact hiển thị `★ P1` + Summary + chỉ báo nhỏ `Ex · Q` (bấm vào từng mục để mở rộng tại chỗ); mặc định Expanded khi `<= 8` margins.

### T2.2 — Luồng Keyboard-First & IME Safety (`src/book-view.ts`, `src/core.ts`, `src/modals.ts`)
- [x] Tiền tố đầu dòng trong Summary (`detectInlineSymbolPrefix`): `! `, `? `, `* `, `- `, `eg: ` tự chọn biểu tượng tương ứng và cắt tiền tố (bắt buộc guard `isImeComposing(ev)`).
- [x] Phím tắt khi composer đang focus:
  - [x] `Alt+1..5`: chọn biểu tượng (kiểm tra cả `ev.code` `Digit1..5` tương thích Option trên macOS).
  - [x] `Alt+M`: bật/tắt `+ Context` (kiểm tra cả `ev.code === "KeyM"`).
  - [x] `Ctrl/Cmd+Enter`: lưu (chặn khi `isImeComposing(ev)` để không gửi nhầm lúc gõ tiếng Việt).
  - [x] `Esc` 2 bước: bước 1 thu gọn `+ Context` nếu đang rỗng; bước 2 trả focus về editor.

### T2.3 — Per-Note Draft Persistence (`src/core.ts`, `src/main.ts`, `src/book-view.ts`)
- [x] Lưu nháp theo note bằng `Map<filePath, DraftState>` + sao lưu `localStorage` debounce `500ms`.
- [x] Trích các helper thuần (`isDraftMeaningful`, `mergeDraftRecord`, `upsertDraftWithLimit`, `renameDraftKey`, `serializeDraftMap`, `deserializeDraftMap`) vào `src/core.ts` để unit test trực tiếp không cần DOM.
- [x] Khôi phục chính xác bản nháp khi chuyển note kèm chấm Clay mờ báo chưa lưu; chỉ xóa khi Save hoặc Discard/Clear; đồng bộ khi đổi tên/xóa file hoặc `onunload`.

### T2.4 — Đồng bộ 2 chiều Note ↔ Margin & Anchor Drift Guard (`src/core.ts`, `src/main.ts`, `src/book-view.ts`, `src/modals.ts`, `styles.css`)
- [x] Lưu dấu vân tay NFC chuẩn hóa (`computeAnchorFingerprint`, định dạng `%%anchor:...%%`, ~40 ký tự đã làm sạch) trong callout và giữ tròn khi qua `parseMarginBlocks`, `formatMarginCallout`, `replaceMarginBlockDetailed`.
- [x] **Note → Margin:** CM6 `selectionSet` debounce `150ms` (`extractNoteParagraphs`, `findActiveParagraphAtLine`) tự điền `P{n}` **chỉ khi composer đang trống**, làm nổi chấm timeline bằng màu Clay và gọi `scrollIntoView({ block: 'nearest' })`. Tuyệt đối không tự sửa nội dung note trong lúc gõ.
- [x] **Margin → Note:** bấm vào `P{n}` (`jumpToMarginAnchor`) focus editor, cuộn tới đoạn văn (ưu tiên khớp fingerprint trước khi fallback `P{n}` qua `resolveMarginAnchor`), và nhấp nháy decoration `--mr-clay-soft` mờ dần trong `1.2s` (có hỗ trợ `prefers-reduced-motion`).
- [x] **Anchor Drift Guard:** chỉ đánh số lại khi Save/Sync tường minh; gắn huy hiệu mờ `Unlinked` cho các neo đã bị xóa.

### T2.5 — Hiệu năng DOM cho chương lớn (`src/core.ts`, `src/main.ts`, `src/book-view.ts`)
- [x] Diff mảng margin đã parse (`marginBlocksEqual` + trạng thái anchor) trong `syncMarginPadInPlace()` trước khi render lại `Saved margins`, tránh giật cuộn và double-render trên note có 20–40 margins.

### T2.6 — Unit Tests (`tests/core.test.ts`)
- [x] Test inline prefixes (`detectInlineSymbolPrefix` đầu chuỗi, không khớp giữa chuỗi).
- [x] Test NFC anchor fingerprint round-trip & matching (`computeAnchorFingerprint`, `parseMarginBlocks`, `formatMarginCallout`, xử lý NFD/NFC tiếng Việt).
- [x] Test anchor drift (`resolveMarginAnchor`: chèn thêm đoạn phía trên vẫn bám đúng đoạn cũ; xóa đoạn gốc trả về `Unlinked`).
- [x] Test draft persistence (helper thuần: lưu/khôi phục theo `filePath`, merge theo `updatedAt`, eviction/giới hạn số bản nháp, xóa khi Save/Clear, đổi khóa khi rename file, JSON hỏng an toàn).
- [x] Giữ và xác minh các test đã port/thêm: `collectMarginLineSet`, `removeMarginBlockDetailed`, `computeActiveNoteQuickStats`, `formatMarginAnkiClipboard`, `marginBlocksEqual`.

### T2.7 — Cổng kiểm định Phase 2 & Commit 2
- [x] Chạy `npm test && npm run build` (0 lỗi, 37/37 test pass).
- [x] Đối chiếu toàn bộ bảng Acceptance Criteria bên dưới.
- [x] Tạo **Commit 2** trên `feat/v5.1.0-refero-polish`:
  `feat(v5.1.0): Phase 2 — keyboard-first workflow, draft persistence, 2-way CM6 sync, anchor drift guard, filter/compact & tests`

---

## Tiêu chí nghiệm thu (Acceptance Criteria — Binary Pass/Fail)

- [x] `npm test` và `npm run build` pass với 0 lỗi.
- [x] Không còn phần CSS trùng lặp trong `styles.css`; độ tương phản chữ phụ ở Dark Mode `>= 4.5:1`.
- [x] Sidebar hẹp (`<= 310px`) hiển thị mode buttons một hàng icon-only và ẩn trục timeline gọn gàng.
- [x] Bộ gõ IME tiếng Việt không kích hoạt lưu sớm hoặc lỗi auto-grow.
- [x] Đổi note vẫn bảo toàn bản nháp chưa lưu; test anchor drift pass khi chèn thêm đoạn phía trên các margin sẵn có.
