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
    containerEl.addClass("mr-settings-tab");

    renderKaplanGuideBox(containerEl, false).addClass("mr-settings-guide");

    new Setting(containerEl).setName("Margin capture").setHeading();
    new Setting(containerEl)
      .setName("Capture mode for margin notes")
      .setDesc("Auto opens the Margin Pad sidebar on desktop so the text stays visible, and the popup on mobile. Pick Popup or Sidebar to lock one flow.")
      .addDropdown((dd) =>
        dd
          .addOption("auto", "Auto (desktop: sidebar, mobile: popup)")
          .addOption("sidebar", "Right sidebar (Margin Pad)")
          .addOption("popup", "Popup modal")
          .setValue(this.plugin.settings.captureMode)
          .onChange(async (v) => {
            this.plugin.settings.captureMode = v as "popup" | "sidebar" | "auto";
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Strict Kaplan mode")
      .setDesc("By default, Rollup is optional under '+ More' and multi-sentence or copied text shows a soft warning. Strict mode enforces 1 sentence, <60% copied text, and cluster rollups on P3, P5, …")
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
        .setDesc("Show a small '+ Add margin' button beside selected text (20+ characters) in the editor and Reading view. Desktop only.")
        .addToggle((tg) =>
          tg.setValue(this.plugin.settings.selectionPopover).onChange(async (v) => {
            this.plugin.settings.selectionPopover = v;
            await this.plugin.saveSettings();
            this.plugin.refreshSelectionPopover();
          })
        );
    }

    new Setting(containerEl).setName("Focus session").setHeading();
    new Setting(containerEl)
      .setName("Gaze duration (seconds)")
      .setDesc("Seconds to hold a fixed-point gaze before reading. Default: 60.")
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
      .setDesc("Rounds of physiological sighs in a focus session. Default: 3.")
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
      .setDesc("Play soft chimes when the gaze timer ends and on each sigh phase, so you can keep your eyes focused or closed.")
      .addToggle((tg) =>
        tg.setValue(this.plugin.settings.focusSound).onChange(async (v) => {
          this.plugin.settings.focusSound = v;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl).setName("Book structure").setHeading();
    new Setting(containerEl)
      .setName("Enable chapter check")
      .setDesc("Ask for recall of earlier chapters before unlocking the next one in Library.")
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
        .setName("Check from anywhere in the vault")
        .setDesc("Also show the chapter check when opening a locked chapter from Quick Switcher, File Explorer, or a link.")
        .addToggle((tg) =>
          tg.setValue(this.plugin.settings.enforceChapterGateVaultWide).onChange(async (v) => {
            this.plugin.settings.enforceChapterGateVaultWide = v;
            await this.plugin.saveSettings();
          })
        );
    }

    new Setting(containerEl).setName("Anki sync (AnkiConnect)").setHeading();
    new Setting(containerEl)
      .setName("AnkiConnect URL")
      .setDesc("Keep Anki open with the AnkiConnect add-on installed (code 2055492159).")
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
      .setDesc("Sync only margin notes with a recall question or a key symbol (★, !, →), plus notes already in Anki.")
      .addToggle((tg) =>
        tg.setValue(this.plugin.settings.ankiSelectiveSync).onChange(async (v) => {
          this.plugin.settings.ankiSelectiveSync = v;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName("Root Anki deck")
      .setDesc("Builds decks as Root::Book Title::Chapter N.")
      .addText((t) =>
        t.setValue(this.plugin.settings.ankiDeckPrefix).onChange(async (v) => {
          this.plugin.settings.ankiDeckPrefix = v.trim() || "Books";
          await this.plugin.saveSettings();
        })
      );

    const advanced = containerEl.createEl("details", { cls: "mr-settings-advanced" });
    advanced.createEl("summary", {
      cls: "mr-settings-advanced-summary",
      text: "Advanced: frontmatter and Anki fields"
    });
    const advancedBody = advanced.createDiv({ cls: "mr-settings-advanced-body" });

    new Setting(advancedBody)
      .setName("Book frontmatter key")
      .setDesc("For example, book pointing to [[Book Title]].")
      .addText((t) =>
        t.setValue(this.plugin.settings.bookField).onChange(async (v) => {
          this.plugin.settings.bookField = v.trim() || "book";
          await this.plugin.saveSettings();
          this.plugin.invalidateLibraryIndex();
          await this.plugin.refreshBookViews();
        })
      );

    new Setting(advancedBody)
      .setName("Chapter and part frontmatter keys")
      .setDesc("Defaults: chapter and part.")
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
      .setDesc("Default: chapter_summary. Saves multi-part chapter rollups without overwriting Part 1's own summary.")
      .addText((t) =>
        t.setValue(this.plugin.settings.chapterSummaryField).onChange(async (v) => {
          this.plugin.settings.chapterSummaryField = v.trim() || "chapter_summary";
          await this.plugin.saveSettings();
          this.plugin.invalidateLibraryIndex();
          await this.plugin.refreshBookViews();
        })
      );

    new Setting(advancedBody)
      .setName("Note type and field names (Front / Back)")
      .setDesc("Defaults to Anki's built-in Basic note type with Front and Back fields.")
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
