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

  private openHotkeysTab(): void {
    const settingApi = (this.app as unknown as {
      setting?: {
        open?: () => void;
        openTabById?: (id: string) => void;
        activeTab?: { searchComponent?: { setValue?: (v: string) => void }; updateHotkeyVisibility?: () => void };
      };
    }).setting;
    if (settingApi?.openTabById) {
      settingApi.openTabById("hotkeys");
      window.setTimeout(() => {
        settingApi.activeTab?.searchComponent?.setValue?.("Marginalia Recall");
        settingApi.activeTab?.updateHotkeyVisibility?.();
      }, 60);
    } else {
      new Notice("Open Settings → Hotkeys and search for 'Marginalia Recall'.");
    }
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.addClass("mr-settings-tab");

    const guideDetails = containerEl.createEl("details", { cls: "mr-settings-advanced mr-settings-guide-wrap" });
    guideDetails.createEl("summary", {
      cls: "mr-settings-advanced-summary",
      text: "Quick guide: Kaplan method & symbols"
    });
    renderKaplanGuideBox(guideDetails.createDiv({ cls: "mr-settings-advanced-body" }), false).addClass(
      "mr-settings-guide"
    );

    new Setting(containerEl).setName("Margin capture").setHeading();
    new Setting(containerEl)
      .setName("Capture mode for margin notes")
      .setDesc("Auto opens the Margin Pad sidebar on desktop so the text stays visible, and the popup on mobile.")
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
      .setName("Keyboard shortcuts")
      .setDesc("Assign a hotkey to 'Add margin note' or 'Toggle Fog of War' for zero-mouse capture.")
      .addButton((btn) =>
        btn.setButtonText("Configure hotkeys").onClick(() => {
          this.openHotkeysTab();
        })
      );

    if (!Platform.isMobile) {
      new Setting(containerEl)
        .setName("Selection popover")
        .setDesc("Show a small '+ Add margin' pill beside selected text (20+ chars) in both Editor and Reading view.")
        .addToggle((tg) =>
          tg.setValue(this.plugin.settings.selectionPopover).onChange(async (v) => {
            this.plugin.settings.selectionPopover = v;
            await this.plugin.saveSettings();
            this.plugin.refreshSelectionPopover();
          })
        );

      new Setting(containerEl)
        .setName("Return focus to editor after saving")
        .setDesc("Automatically return cursor focus to your note after saving in Margin Pad. Press Esc anytime to return manually.")
        .addToggle((tg) =>
          tg.setValue(this.plugin.settings.returnFocusAfterSave).onChange(async (v) => {
            this.plugin.settings.returnFocusAfterSave = v;
            await this.plugin.saveSettings();
          })
        );
    }

    new Setting(containerEl)
      .setName("Strict Kaplan mode")
      .setDesc("By default, Rollup is optional under '+ Context' and multi-sentence or copied text shows a soft warning. Strict mode enforces 1 sentence, <60% copied text, and cluster rollups on P3, P5, …")
      .addToggle((tg) =>
        tg.setValue(this.plugin.settings.strictKaplanMode).onChange(async (v) => {
          this.plugin.settings.strictKaplanMode = v;
          await this.plugin.saveSettings();
          await this.plugin.refreshBookViews();
        })
      );

    new Setting(containerEl)
      .setName("Show Fog of War ribbon icon")
      .setDesc("Keep the left ribbon minimal with one icon by default; enable to add a dedicated Fog of War toggle icon.")
      .addToggle((tg) =>
        tg.setValue(this.plugin.settings.showFogRibbonIcon).onChange(async (v) => {
          this.plugin.settings.showFogRibbonIcon = v;
          await this.plugin.saveSettings();
          this.plugin.syncFogRibbonIcon();
        })
      );

    new Setting(containerEl).setName("Focus session").setHeading();
    const gazeSetting = new Setting(containerEl)
      .setName("Gaze duration (seconds)")
      .setDesc(`Hold a fixed-point gaze before reading (currently ${this.plugin.settings.gazeSeconds}s).`)
      .addSlider((sl) =>
        sl
          .setLimits(10, 180, 5)
          .setValue(Math.min(180, Math.max(10, this.plugin.settings.gazeSeconds)))
          .setDynamicTooltip()
          .onChange(async (v) => {
            this.plugin.settings.gazeSeconds = v;
            gazeSetting.setDesc(`Hold a fixed-point gaze before reading (currently ${v}s).`);
            await this.plugin.saveSettings();
          })
      );

    const sighSetting = new Setting(containerEl)
      .setName("Physiological sigh cycles")
      .setDesc(`Rounds of physiological sighs in a focus session (currently ${this.plugin.settings.sighCount}).`)
      .addSlider((sl) =>
        sl
          .setLimits(1, 10, 1)
          .setValue(Math.min(10, Math.max(1, this.plugin.settings.sighCount)))
          .setDynamicTooltip()
          .onChange(async (v) => {
            this.plugin.settings.sighCount = v;
            sighSetting.setDesc(`Rounds of physiological sighs in a focus session (currently ${v}).`);
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Focus session chimes")
      .setDesc("Play soft chimes when the gaze timer ends and on each sigh phase.")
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

    const ankiDetails = containerEl.createEl("details", { cls: "mr-settings-advanced" });
    ankiDetails.createEl("summary", {
      cls: "mr-settings-advanced-summary",
      text: "Anki sync (AnkiConnect)"
    });
    const ankiBody = ankiDetails.createDiv({ cls: "mr-settings-advanced-body" });

    new Setting(ankiBody)
      .setName("AnkiConnect URL")
      .setDesc("Keep Anki Desktop open with the AnkiConnect add-on installed (code 2055492159).")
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

    new Setting(ankiBody)
      .setName("Selective Anki sync")
      .setDesc("Sync only margin notes with a recall question or a key symbol (★, !, →), plus notes already in Anki.")
      .addToggle((tg) =>
        tg.setValue(this.plugin.settings.ankiSelectiveSync).onChange(async (v) => {
          this.plugin.settings.ankiSelectiveSync = v;
          await this.plugin.saveSettings();
        })
      );

    new Setting(ankiBody)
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
