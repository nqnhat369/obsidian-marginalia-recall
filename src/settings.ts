import { App, Notice, Platform, PluginSettingTab, Setting } from "obsidian";
import type MarginaliaRecallPlugin from "./main";
import { pingAnkiConnect } from "./anki";
import { renderKaplanGuideBox } from "./modals";

export class MarginaliaSettingTab extends PluginSettingTab {
  private plugin: MarginaliaRecallPlugin;

  constructor(app: App, plugin: MarginaliaRecallPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    renderKaplanGuideBox(containerEl, false);

    new Setting(containerEl).setName("Margin capture").setHeading();
    new Setting(containerEl)
      .setName("Capture mode for [!margin] notes")
      .setDesc("Default is Popup. Choose 'Right sidebar' to take margin notes without covering the text, or 'Auto' (Desktop: Right sidebar • Mobile: Popup).")
      .addDropdown((dd) =>
        dd
          .addOption("popup", "Popup modal (Default)")
          .addOption("sidebar", "Right sidebar (Margin Pad)")
          .addOption("auto", "Auto-detect device (Desktop: Sidebar • Mobile: Popup)")
          .setValue(this.plugin.settings.captureMode)
          .onChange(async (v) => {
            this.plugin.settings.captureMode = v as "popup" | "sidebar" | "auto";
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Strict Kaplan mode")
      .setDesc("By default, 1-sentence and copy-paste checks show a soft amber nudge. Enable strict mode to block saving >1 sentence, >60% source copy overlap, or skipping the cumulative rollup from paragraph 3+.")
      .addToggle((tg) =>
        tg.setValue(this.plugin.settings.strictKaplanMode).onChange(async (v) => {
          this.plugin.settings.strictKaplanMode = v;
          await this.plugin.saveSettings();
          await this.plugin.refreshBookViews();
        })
      );

    if (!Platform.isMobile) {
      new Setting(containerEl)
        .setName("Selection popover")
        .setDesc("Show a minimal '+ Margin' pill near text selections of 20+ characters in both editor and Reading View (desktop only).")
        .addToggle((tg) =>
          tg.setValue(this.plugin.settings.selectionPopover).onChange(async (v) => {
            this.plugin.settings.selectionPopover = v;
            await this.plugin.saveSettings();
            this.plugin.refreshSelectionPopover();
          })
        );
    }

    new Setting(containerEl).setName("1. Focus session").setHeading();
    new Setting(containerEl)
      .setName("Visual gaze duration (seconds)")
      .setDesc("Default 60 seconds of fixed-point visual focus before reading.")
      .addText((t) =>
        t.setValue(String(this.plugin.settings.gazeSeconds)).onChange(async (v) => {
          const n = Number.parseInt(v, 10);
          if (Number.isFinite(n) && n >= 5) {
            this.plugin.settings.gazeSeconds = n;
            await this.plugin.saveSettings();
          }
        })
      );

    new Setting(containerEl)
      .setName("Physiological sigh cycles")
      .setDesc("Default 3–5 cycles (Andrew Huberman breathing protocol).")
      .addText((t) =>
        t.setValue(String(this.plugin.settings.sighCount)).onChange(async (v) => {
          const n = Number.parseInt(v, 10);
          if (Number.isFinite(n) && n >= 1 && n <= 10) {
            this.plugin.settings.sighCount = n;
            await this.plugin.saveSettings();
          }
        })
      );

    new Setting(containerEl)
      .setName("Focus session chimes")
      .setDesc("Play soft chime cues when the gaze timer ends and on each physiological sigh phase so you can keep your eyes focused or closed.")
      .addToggle((tg) =>
        tg.setValue(this.plugin.settings.focusSound).onChange(async (v) => {
          this.plugin.settings.focusSound = v;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl).setName("2. Book structure").setHeading();
    new Setting(containerEl)
      .setName("Enable chapter chain gate")
      .setDesc("Require recalling prior chapters before unlocking the next chapter in Library view.")
      .addToggle((tg) =>
        tg.setValue(this.plugin.settings.enforceChapterGate).onChange(async (v) => {
          this.plugin.settings.enforceChapterGate = v;
          await this.plugin.saveSettings();
          this.display();
          await this.plugin.refreshBookViews();
        })
      );

    if (this.plugin.settings.enforceChapterGate) {
      new Setting(containerEl)
        .setName("Enforce chapter gate vault-wide")
        .setDesc("Also prompt prior-chapter recall when opening a locked chapter from Quick Switcher, File Explorer, or links.")
        .addToggle((tg) =>
          tg.setValue(this.plugin.settings.enforceChapterGateVaultWide).onChange(async (v) => {
            this.plugin.settings.enforceChapterGateVaultWide = v;
            await this.plugin.saveSettings();
          })
        );
    }

    new Setting(containerEl).setName("3. Anki sync (AnkiConnect)").setHeading();
    new Setting(containerEl)
      .setName("AnkiConnect URL")
      .setDesc("Keep Anki Desktop running with the AnkiConnect add-on installed (code: 2055492159).")
      .addText((t) =>
        t.setValue(this.plugin.settings.ankiConnectUrl).onChange(async (v) => {
          this.plugin.settings.ankiConnectUrl = v.trim() || "http://127.0.0.1:8765";
          await this.plugin.saveSettings();
        })
      )
      .addButton((btn) =>
        btn.setButtonText("Test connection").onClick(async () => {
          try {
            const ver = await pingAnkiConnect(this.plugin.settings.ankiConnectUrl);
            new Notice(`Connected to AnkiConnect (v${ver}).`);
          } catch (err) {
            new Notice(`Could not connect to AnkiConnect: ${(err as Error).message}`);
          }
        })
      );

    new Setting(containerEl)
      .setName("Selective Anki sync")
      .setDesc(
        "Recommended: only sync [!margin] notes that have a Question or a key symbol (★, !, →), plus notes already in Anki."
      )
      .addToggle((tg) =>
        tg.setValue(this.plugin.settings.ankiSelectiveSync).onChange(async (v) => {
          this.plugin.settings.ankiSelectiveSync = v;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName("Root Anki deck")
      .setDesc("Creates hierarchical decks: Root::Book Title::Chapter N")
      .addText((t) =>
        t.setValue(this.plugin.settings.ankiDeckPrefix).onChange(async (v) => {
          this.plugin.settings.ankiDeckPrefix = v.trim() || "Books";
          await this.plugin.saveSettings();
        })
      );

    const advanced = containerEl.createEl("details", { cls: "mr-settings-advanced" });
    advanced.createEl("summary", {
      cls: "mr-settings-advanced-summary",
      text: "Advanced: Frontmatter & Anki field mapping"
    });
    const advancedBody = advanced.createDiv({ cls: "mr-settings-advanced-body" });

    new Setting(advancedBody)
      .setName("Book frontmatter key")
      .setDesc("e.g. book (value pointing to [[Book Title]])")
      .addText((t) =>
        t.setValue(this.plugin.settings.bookField).onChange(async (v) => {
          this.plugin.settings.bookField = v.trim() || "book";
          await this.plugin.saveSettings();
          this.plugin.invalidateLibraryIndex();
          await this.plugin.refreshBookViews();
        })
      );

    new Setting(advancedBody)
      .setName("Chapter & part frontmatter keys")
      .setDesc("Defaults: chapter and part")
      .addText((t) =>
        t.setValue(this.plugin.settings.chapterField).onChange(async (v) => {
          this.plugin.settings.chapterField = v.trim() || "chapter";
          await this.plugin.saveSettings();
          this.plugin.invalidateLibraryIndex();
          await this.plugin.refreshBookViews();
        })
      )
      .addText((t) =>
        t.setValue(this.plugin.settings.partField).onChange(async (v) => {
          this.plugin.settings.partField = v.trim() || "part";
          await this.plugin.saveSettings();
          this.plugin.invalidateLibraryIndex();
          await this.plugin.refreshBookViews();
        })
      );

    new Setting(advancedBody)
      .setName("Chapter summary frontmatter key")
      .setDesc("Default: chapter_summary. Stores multi-part chapter rollups separately so Part 1's own summary is never overwritten.")
      .addText((t) =>
        t.setValue(this.plugin.settings.chapterSummaryField).onChange(async (v) => {
          this.plugin.settings.chapterSummaryField = v.trim() || "chapter_summary";
          await this.plugin.saveSettings();
          this.plugin.invalidateLibraryIndex();
          await this.plugin.refreshBookViews();
        })
      );

    new Setting(advancedBody)
      .setName("Note type & field names (Front / Back)")
      .setDesc("Defaults to Anki's built-in 'Basic' note type with 'Front' and 'Back' fields.")
      .addText((t) =>
        t
          .setPlaceholder("Basic")
          .setValue(this.plugin.settings.ankiModelName)
          .onChange(async (v) => {
            this.plugin.settings.ankiModelName = v.trim() || "Basic";
            await this.plugin.saveSettings();
          })
      )
      .addText((t) =>
        t
          .setPlaceholder("Front")
          .setValue(this.plugin.settings.ankiFrontField)
          .onChange(async (v) => {
            this.plugin.settings.ankiFrontField = v.trim() || "Front";
            await this.plugin.saveSettings();
          })
      )
      .addText((t) =>
        t
          .setPlaceholder("Back")
          .setValue(this.plugin.settings.ankiBackField)
          .onChange(async (v) => {
            this.plugin.settings.ankiBackField = v.trim() || "Back";
            await this.plugin.saveSettings();
          })
      );
  }
}
