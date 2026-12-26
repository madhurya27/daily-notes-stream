import { App, PluginSettingTab, SettingDefinitionItem } from "obsidian";
import DailyNotesStreamPlugin from "./main";

export interface DailyNotesStreamSettings {
    showProperties: boolean;
    propertiesCollapsed: boolean;
    showLinkedMentions: boolean;
    linkedMentionsCollapsed: boolean;
    hideEmptyNotes: boolean;
    oneCardPerRow: boolean;
    lineColor: LineColor;
    shortHeaderDates: boolean;
}

/** The color of the line between notes (D-259). */
export type LineColor = "accent" | "neutral";

export const DEFAULT_SETTINGS: DailyNotesStreamSettings = {
    showProperties: true,
    propertiesCollapsed: false,
    showLinkedMentions: true,
    linkedMentionsCollapsed: false,
    hideEmptyNotes: false,
    oneCardPerRow: false,
    lineColor: "neutral",
    shortHeaderDates: false,
};

/** The README, from where it says how to use the plugin (D-312). */
export const USER_GUIDE_URL = "https://github.com/madhurya27/daily-notes-stream#use";

type SettingKey = keyof DailyNotesStreamSettings;

/** The settings that are a switch. */
type ToggleKey = { [K in SettingKey]: DailyNotesStreamSettings[K] extends boolean ? K : never }[SettingKey];

export class DailyNotesStreamSettingTab extends PluginSettingTab {
    plugin: DailyNotesStreamPlugin;

    constructor(app: App, plugin: DailyNotesStreamPlugin) {
        super(app, plugin);
        this.plugin = plugin;
    }

    /**
     * Obsidian draws these. It reads `plugin.settings`, and lists each switch
     * in its settings search.
     */
    getSettingDefinitions(): SettingDefinitionItem<SettingKey>[] {
        return [
            toggle(
                "hideEmptyNotes",
                "Hide empty notes",
                "Leave out daily notes that hold only their template. Today's note always shows."
            ),
            toggle(
                "oneCardPerRow",
                "One card per row",
                "When a Base too wide for a phone or tablet shows as cards, give each card the note's full width."
            ),
            {
                name: "Line between notes",
                desc: "The line that separates one day from the next. Neutral matches the other lines in Obsidian, a light gray in most themes.",
                control: {
                    type: "dropdown",
                    key: "lineColor",
                    options: { neutral: "Neutral", accent: "Accent color" },
                },
            },
            toggle(
                "shortHeaderDates",
                "Short dates in the header",
                "Name the note you're reading at the top by its day and month, such as 10 Sep, with the year only when it isn't this year. Helps a long date fit on a phone."
            ),
            this.section(
                "Properties",
                toggle(
                    "showProperties",
                    "Show note properties",
                    "Display the frontmatter properties (metadata) for each daily note."
                ),
                toggle(
                    "propertiesCollapsed",
                    "Collapse properties by default",
                    "Whether the properties section should be collapsed by default."
                )
            ),
            this.section(
                "Linked mentions",
                toggle("showLinkedMentions", "Show linked mentions", "List the notes that link to each daily note."),
                toggle(
                    "linkedMentionsCollapsed",
                    "Collapse linked mentions by default",
                    "Whether the linked mentions should be collapsed by default."
                )
            ),
            {
                name: "User guide",
                desc: "See what the stream can do and how to use it. Opens in your browser.",
                action: () => void window.open(USER_GUIDE_URL),
            },
        ];
    }

    /** Saved through the plugin, which draws every open stream again. */
    async setControlValue(key: string, value: unknown): Promise<void> {
        Object.assign(this.plugin.settings, { [key]: value });
        await this.plugin.saveSettings();
    }

    /**
     * A group under `heading`. `collapsed` is only drawn while the section is
     * shown (D-114).
     */
    private section(heading: string, show: Toggle, collapsed: Toggle): SettingDefinitionItem<SettingKey> {
        const key = show.control.key;
        return { type: "group", heading, items: [show, { ...collapsed, visible: () => this.plugin.settings[key] }] };
    }
}

type Toggle = { name: string; desc: string; control: { type: "toggle"; key: ToggleKey } };

function toggle(key: ToggleKey, name: string, desc: string): Toggle {
    return { name, desc, control: { type: "toggle", key } };
}
