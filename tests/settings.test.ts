import { describe, it, expect, vi } from "vitest";
import {
    DailyNotesStreamSettingTab,
    DEFAULT_SETTINGS,
    USER_GUIDE_URL,
    type DailyNotesStreamSettings,
} from "../src/settings";
import type DailyNotesStreamPlugin from "../src/main";
import { asApp, fake } from "./stream-view-fixture";

function makePlugin() {
    return {
        settings: { ...DEFAULT_SETTINGS },
        saveSettings: vi.fn().mockResolvedValue(undefined),
    };
}

function makeTab(plugin: ReturnType<typeof makePlugin>) {
    return new DailyNotesStreamSettingTab(asApp({}), fake<DailyNotesStreamPlugin>(plugin));
}

/** The definitions' shape here: controls, and groups of them. */
type Toggle = {
    name: string;
    desc: string;
    visible?: () => boolean;
    control: { type: string; key: string; options?: Record<string, string> };
};
type Group = { type: "group"; heading: string; items: Toggle[] };
type Link = { name: string; desc: string; action: () => void };

/** Every setting, without the row that opens the user guide. */
function definitionsOf(tab: DailyNotesStreamSettingTab) {
    return tab.getSettingDefinitions().filter((item) => !("action" in item)) as (Toggle | Group)[];
}

/**
 * Each switch by name and key. A group's switches are under its heading, in
 * brackets.
 */
function outline(items: (Toggle | Group)[]): unknown[] {
    return items.map((item) =>
        "type" in item ? { [`[${item.heading}]`]: outline(item.items) } : `${item.name} (${item.control.key})`
    );
}

/** Every switch, including those inside groups, from top to bottom. */
function toggles(items: (Toggle | Group)[]): Toggle[] {
    return items.flatMap((item) => ("type" in item ? item.items : [item]));
}

describe("DEFAULT_SETTINGS", () => {
    it("shows empty notes until the user hides them", () => {
        expect(DEFAULT_SETTINGS.hideEmptyNotes).toBe(false);
    });

    it("draws a Base's cards at Bases' own size until the user asks for one per row", () => {
        expect(DEFAULT_SETTINGS.oneCardPerRow).toBe(false);
    });

    it("names notes in the header as they are named until the user asks for short dates", () => {
        expect(DEFAULT_SETTINGS.shortHeaderDates).toBe(false);
    });

    it("draws the line between notes neutral until the user picks the accent color", () => {
        expect(DEFAULT_SETTINGS.lineColor).toBe("neutral");
    });
});

describe("DailyNotesStreamSettingTab", () => {
    it("puts Hide empty notes first, then each section's toggles in a group under its heading", () => {
        const definitions = definitionsOf(makeTab(makePlugin()));

        expect(outline(definitions)).toEqual([
            "Hide empty notes (hideEmptyNotes)",
            "One card per row (oneCardPerRow)",
            "Line between notes (lineColor)",
            "Short dates in the header (shortHeaderDates)",
            {
                "[Properties]": [
                    "Show note properties (showProperties)",
                    "Collapse properties by default (propertiesCollapsed)",
                ],
            },
            {
                "[Linked mentions]": [
                    "Show linked mentions (showLinkedMentions)",
                    "Collapse linked mentions by default (linkedMentionsCollapsed)",
                ],
            },
        ]);
        for (const item of definitions) if ("items" in item) expect(item.type, item.heading).toBe("group");
        for (const item of toggles(definitions)) {
            expect(item.desc, item.name).toBeTruthy();
            expect(item.control.type, item.name).toBe(item.control.key === "lineColor" ? "dropdown" : "toggle");
        }
    });

    it("ends with a row that opens the user guide in the browser", () => {
        const open = vi.spyOn(window, "open").mockReturnValue(null);
        const guide = makeTab(makePlugin()).getSettingDefinitions().at(-1) as Link;

        expect(guide.name).toBe("User guide");
        expect(guide.desc).toBe("See what the stream can do and how to use it. Opens in your browser.");
        expect(open).not.toHaveBeenCalled();
        guide.action();

        expect(open.mock.calls).toEqual([[USER_GUIDE_URL]]);
        open.mockRestore();
    });

    it("offers neutral, the default, then the accent color for the line between notes", () => {
        const line = toggles(definitionsOf(makeTab(makePlugin()))).find((item) => item.control.key === "lineColor")!;

        expect(Object.entries(line.control.options!)).toEqual([
            ["neutral", "Neutral"],
            ["accent", "Accent color"],
        ]);
        expect(line.desc).toContain("Neutral matches the other lines in Obsidian");
    });

    it.each([
        ["showProperties", "propertiesCollapsed"],
        ["showLinkedMentions", "linkedMentionsCollapsed"],
    ] as const)("draws %s's collapse toggle only while the section shows", (show, collapsed) => {
        const plugin = makePlugin();
        const definitions = definitionsOf(makeTab(plugin));
        const drawn = () =>
            toggles(definitions)
                .filter((item) => item.visible?.() ?? true)
                .map((item) => item.control.key);

        expect(drawn()).toContain(collapsed);
        plugin.settings[show] = false;
        expect(drawn()).not.toContain(collapsed);
        expect(drawn()).toContain(show);
    });

    /** A value for each setting that differs from its default. */
    const CHANGED: DailyNotesStreamSettings = {
        showProperties: false,
        propertiesCollapsed: true,
        showLinkedMentions: false,
        linkedMentionsCollapsed: true,
        hideEmptyNotes: true,
        oneCardPerRow: true,
        lineColor: "accent",
        shortHeaderDates: true,
    };

    it.each(Object.keys(DEFAULT_SETTINGS) as (keyof typeof DEFAULT_SETTINGS)[])(
        "writes %s alone and saves through the plugin, which redraws its streams",
        async (key) => {
            const plugin = makePlugin();

            await makeTab(plugin).setControlValue(key, CHANGED[key]);

            expect(plugin.settings).toEqual({ ...DEFAULT_SETTINGS, [key]: CHANGED[key] });
            expect(plugin.saveSettings).toHaveBeenCalledTimes(1);
        }
    );
});
