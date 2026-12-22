import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { DailyNotesStreamView } from "../../src/ui/stream-view";
import { BASE_RESIZED } from "../../src/render/bases/note-bases";
import { BATCH_SIZE } from "../../src/stream/note-stream";
import { ItemView, Platform, TFile } from "../mocks/obsidian";
import {
    flushPromises,
    makeApp,
    makePlugin,
    makeService,
    makeStubbedView,
    makeView,
    makeViewSetup,
} from "../stream-view-fixture";

describe("DailyNotesStreamView — view API", () => {
    let view: DailyNotesStreamView;

    beforeEach(async () => {
        ({ view } = await makeViewSetup());
    });

    it("getViewType returns 'daily-notes-stream-view'", () => {
        expect(view.getViewType()).toBe("daily-notes-stream-view");
    });

    it("getDisplayText returns 'Daily Notes Stream'", () => {
        expect(view.getDisplayText()).toBe("Daily Notes Stream");
    });

    it("is navigable, so the status bar stops describing the last note while the stream has focus", () => {
        expect(view.navigation).toBe(true);
    });

    it("hands Obsidian's history its place in the stream", () => {
        const place = { path: "Notes/2025-01-05.md", offset: -150 };
        vi.spyOn(view["stream"], "place").mockReturnValue(place);

        expect(view.getEphemeralState()).toEqual({ place });
    });

    it("hands Obsidian's history nothing for an empty stream", () => {
        vi.spyOn(view["stream"], "place").mockReturnValue(null);

        expect(view.getEphemeralState()).toEqual({});
    });

    it("returns to the place Obsidian's history hands back", () => {
        const restorePlace = vi.spyOn(view["stream"], "restorePlace").mockResolvedValue();
        const place = { path: "Notes/2025-01-05.md", offset: -150 };

        view.setEphemeralState({ place });

        expect(restorePlace).toHaveBeenCalledWith(place);
    });

    it("logs a place it could not return to", async () => {
        const failure = new Error("gone");
        vi.spyOn(view["stream"], "restorePlace").mockRejectedValue(failure);
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});

        view.setEphemeralState({ place: { path: "Notes/2025-01-05.md", offset: 0 } });
        await flushPromises();

        expect(logged).toHaveBeenCalledWith("DailyNotesStream: Failed to move to a place", failure);
        logged.mockRestore();
    });

    // The plugin now remembers heights (ADR 0010). A history entry from before
    // still contains them.
    it("returns to a place an earlier version kept heights with", () => {
        const restorePlace = vi.spyOn(view["stream"], "restorePlace").mockResolvedValue();
        const place = { path: "a.md", offset: 0, layout: { width: 700, heights: { "a.md": 540 } } };

        view.setEphemeralState({ place });

        expect(restorePlace).toHaveBeenCalledWith(place);
    });

    it.each([undefined, {}, { place: "top" }, { place: { path: 3, offset: 0 } }, { place: { path: "a.md" } }])(
        "ignores a state it did not write: %o",
        (state) => {
            const restorePlace = vi.spyOn(view["stream"], "restorePlace");

            view.setEphemeralState(state);

            expect(restorePlace).not.toHaveBeenCalled();
        }
    );

    it("getIcon returns 'gallery-vertical-end'", () => {
        expect(view.getIcon()).toBe("gallery-vertical-end");
    });

    // Back builds the view again, so what its Bases measured must last longer
    // than the view.
    it("draws Bases from the measurements the plugin keeps for every view", () => {
        const plugin = makePlugin();
        const freshView = makeView(makeApp(), plugin, makeService());

        expect(freshView["renderer"]["bases"]["measured"]).toBe(plugin.layoutMemory.bases);
    });

    // Back builds the view again, and the app restarts. What notes measured
    // must last through both.
    it("reserves the heights the plugin keeps for every view", () => {
        const plugin = makePlugin();
        const freshView = makeView(makeApp(), plugin, makeService());

        expect(freshView["stream"]["window"]["heights"]).toBe(plugin.layoutMemory.notes);
    });

    it("gives the renderer a live view of the plugin settings", async () => {
        const plugin = makePlugin();
        const app = makeApp();
        app.metadataCache.getFileCache = vi.fn().mockReturnValue({ frontmatter: { mood: "happy" } });
        const freshView = makeView(app, plugin, makeService());

        plugin.settings = {
            showProperties: true,
            propertiesCollapsed: false,
            showLinkedMentions: false,
            linkedMentionsCollapsed: false,
            hideEmptyNotes: false,
            oneCardPerRow: false,
            lineColor: "accent",
            shortHeaderDates: false,
        }; // as loadSettings() would
        const file = new TFile("Notes/2025-01-01.md");
        const renderer = freshView["renderer"];
        const el = renderer.createBlock(file);
        await renderer.renderInto(el, file);

        expect(el.querySelector(".metadata-container")).not.toBeNull();
    });
});

describe("DailyNotesStreamView — today's note", () => {
    // Today's note is the one written in. It is rendered by section, so its
    // saves render only part of it again (ADR 0019).
    it("asks the service whether a note it renders is today's", async () => {
        const plugin = makePlugin();
        const service = makeService();
        const view = makeView(makeApp(), plugin, service);
        const file = new TFile("Notes/2025-01-01.md");
        const renderer = view["renderer"];

        await renderer.renderInto(renderer.createBlock(file), file);

        expect(service.isToday).toHaveBeenCalledWith("Notes/2025-01-01.md");
    });
});

describe("DailyNotesStreamView — onResize", () => {
    // Obsidian calls onResize when the pane is dragged or the device turns.
    it("passes the resize on to the window", async () => {
        const { view } = await makeViewSetup();
        view.onResize();
        expect(view["stream"]["window"].onResize).toHaveBeenCalled();
    });
});

describe("DailyNotesStreamView — scroll", () => {
    // Unloading notes waits for scrolling to stop, so the window must hear
    // every scroll.
    it("tells the window the stream scrolled", async () => {
        const { view } = await makeViewSetup();
        view.contentEl.dispatchEvent(new Event("scroll"));
        expect(view["stream"]["window"].onScroll).toHaveBeenCalled();
    });

    // A touch is the reader's own change to a note, so no held height may hide
    // it.
    it("tells the window what the reader touched", async () => {
        const { view } = await makeViewSetup();
        const touched = view.contentEl.createDiv();
        touched.dispatchEvent(new Event("pointerdown", { bubbles: true }));
        expect(view["stream"]["window"].onTouch).toHaveBeenCalledWith(touched);
    });

    // Its note re-pins in the same task the Base set its height in (D-108).
    it("tells the window which Base set its height", async () => {
        const { view } = await makeViewSetup();
        const slot = view.contentEl.createDiv();
        slot.dispatchEvent(new Event(BASE_RESIZED, { bubbles: true }));
        expect(view["stream"]["window"].onBaseResized).toHaveBeenCalledWith(slot);
    });

    it("tells the window when a finger goes down and lifts", async () => {
        const { view } = await makeViewSetup();
        const window = view["stream"]["window"];
        const touched = view.contentEl.createDiv();
        touched.dispatchEvent(new Event("touchstart", { bubbles: true }));
        expect(window.onFingerDown).toHaveBeenCalledTimes(1);
        touched.dispatchEvent(new Event("touchend", { bubbles: true }));
        touched.dispatchEvent(new Event("touchcancel", { bubbles: true }));
        expect(window.onFingerUp).toHaveBeenCalledTimes(2);
    });

    // A search keeps its match in place until the reader moves the pane.
    it("tells the stream the reader wheeled", async () => {
        const { view } = await makeViewSetup();
        const onWheel = vi.spyOn(view["stream"], "onWheel");
        view.contentEl.dispatchEvent(new Event("wheel"));
        expect(onWheel).toHaveBeenCalled();
    });
});

describe("DailyNotesStreamView — header title", () => {
    /** An open view whose header has the title Obsidian draws there. */
    async function withTitle() {
        const setup = makeStubbedView();
        const titleEl = document.createElement("div");
        document.createElement("div").append(titleEl);
        Object.assign(setup.view, { titleEl });
        await setup.view.onOpen();
        return { ...setup, titleEl };
    }

    afterEach(() => {
        Platform.isMobile = false;
        Platform.isPhone = false;
    });

    // In iOS apps, a tap on the title bar scrolls to the top.
    it("scrolls the stream to its top on a tap of the title, on a phone", async () => {
        Object.assign(Platform, { isMobile: true, isPhone: true });
        const { view, titleEl } = await withTitle();

        titleEl.click();

        expect(view["stream"]["window"].scrollToTop).toHaveBeenCalledOnce();
    });

    // The stream's text scrolls under a phone's header (D-249).
    it("raises the title like the header's buttons, on a phone", async () => {
        Object.assign(Platform, { isMobile: true, isPhone: true });
        const { titleEl } = await withTitle();

        expect(titleEl.parentElement!.hasClass("mod-raised")).toBe(true);
    });

    it("still scrolls to the top from a title Obsidian draws outside a container", async () => {
        Object.assign(Platform, { isMobile: true, isPhone: true });
        const { view } = makeStubbedView();
        const titleEl = document.createElement("div");
        Object.assign(view, { titleEl });
        await view.onOpen();

        titleEl.click();

        expect(view["stream"]["window"].scrollToTop).toHaveBeenCalledOnce();
    });

    it("leaves the title's look alone on a tablet and on desktop", async () => {
        const desktop = await withTitle();
        Platform.isMobile = true;
        const tablet = await withTitle();

        expect(desktop.titleEl.parentElement!.hasClass("mod-raised")).toBe(false);
        expect(tablet.titleEl.parentElement!.hasClass("mod-raised")).toBe(false);
    });

    it("scrolls the stream to its top on the command's call", async () => {
        const { view } = await withTitle();

        view.scrollToTop();

        expect(view["stream"]["window"].scrollToTop).toHaveBeenCalledOnce();
    });

    it("re-estimates the stream's notes once their heights are forgotten", async () => {
        const { view } = await withTitle();

        view.forgetHeights();

        expect(view["stream"]["window"].forgetHeights).toHaveBeenCalledOnce();
    });

    it("scrolls the stream to its top from a header button, on desktop", async () => {
        const { view } = await withTitle();

        view.actions
            .find((a) => a.icon === "arrow-up-to-line" && a.title === "Scroll to top")!
            .callback(new MouseEvent("click"));

        expect(view["stream"]["window"].scrollToTop).toHaveBeenCalledOnce();
    });

    // There, the title does it, and the header has no room.
    it("has no scroll to top button on a phone", async () => {
        Object.assign(Platform, { isMobile: true, isPhone: true });
        const { view } = await withTitle();

        expect(view.actions.map((a) => a.title)).not.toContain("Scroll to top");
    });

    // An iPad's header has room for it, and its title sits under the tabs,
    // where a tap reads as a tap on a label (D-215).
    it("has the button, and leaves the title alone, on a tablet", async () => {
        Platform.isMobile = true;
        const { view, titleEl } = await withTitle();

        titleEl.click();
        expect(view["stream"]["window"].scrollToTop).not.toHaveBeenCalled();
        view.actions.find((a) => a.title === "Scroll to top")!.callback(new MouseEvent("click"));
        expect(view["stream"]["window"].scrollToTop).toHaveBeenCalledOnce();
    });

    it("leaves the title alone on desktop", async () => {
        const { view, titleEl } = await withTitle();

        titleEl.click();

        expect(view["stream"]["window"].scrollToTop).not.toHaveBeenCalled();
    });

    it("opens without a title to tap", async () => {
        Object.assign(Platform, { isMobile: true, isPhone: true });
        const { view } = makeStubbedView();
        await expect(view.onOpen()).resolves.toBeUndefined();
    });
});

// iOS drops a tap's click while a note draws on screen (D-209).
describe("DailyNotesStreamView — lost clicks", () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
        Platform.isIosApp = false;
        document.body.replaceChildren();
    });

    /**
     * Taps an element in the view's header, and says whether it got a click.
     */
    async function tapHeader(): Promise<boolean> {
        const { view } = makeStubbedView();
        await view.onOpen();
        document.body.appendChild(view.containerEl);
        const header = view.containerEl.appendChild(document.createElement("div"));
        const clicked = vi.fn();
        header.addEventListener("click", clicked);
        for (const type of ["pointerdown", "pointerup"])
            header.dispatchEvent(new PointerEvent(type, { pointerType: "touch", pointerId: 1, bubbles: true }));
        vi.advanceTimersByTime(300);
        return clicked.mock.calls.length > 0;
    }

    it("sends a lost click anywhere in the view, its header included, on iOS", async () => {
        Platform.isIosApp = true;
        expect(await tapHeader()).toBe(true);
    });

    it("leaves other platforms' clicks to them", async () => {
        expect(await tapHeader()).toBe(false);
    });
});

describe("DailyNotesStreamView — onOpen", () => {
    // Its first batch must already leave out hidden notes (ADR 0011).
    it("opens the stream only once the service has listed its notes", async () => {
        const { view, service } = makeStubbedView();
        let listed!: () => void;
        vi.mocked(service.initialize).mockReturnValue(new Promise((resolve) => (listed = resolve)));

        const opened = view.onOpen();
        await flushPromises();
        expect(view["stream"]["scroll"].attach).not.toHaveBeenCalled();

        listed();
        await opened;
        expect(view["stream"]["scroll"].attach).toHaveBeenCalled();
    });

    // The rest are checked in the background (D-255).
    it("has the service check notes until the first batch is known", async () => {
        const { view, service } = makeStubbedView();

        await view.onOpen();

        expect(service.initialize).toHaveBeenCalledExactlyOnceWith(BATCH_SIZE);
    });

    // Obsidian restores the pane before the vault is indexed. Closing it then
    // asks for its place.
    it("hands Obsidian's history nothing while the notes are still being listed", async () => {
        const { view, service } = makeStubbedView();
        vi.mocked(service.initialize).mockReturnValue(new Promise(() => {}));

        void view.onOpen();
        await flushPromises();

        expect(view.getEphemeralState()).toEqual({});
    });

    // Obsidian resizes a pane at startup, while the vault is still indexing.
    // The stream has no container yet to read the layout from.
    it("ignores a resize while the notes are still being listed", async () => {
        const { view, service } = makeStubbedView();
        vi.mocked(service.initialize).mockReturnValue(new Promise(() => {}));

        void view.onOpen();
        await flushPromises();

        view.onResize();

        expect(view["stream"]["window"].onResize).not.toHaveBeenCalled();
    });

    it("forgets no heights while the notes are still being listed", async () => {
        const { view, service } = makeStubbedView();
        vi.mocked(service.initialize).mockReturnValue(new Promise(() => {}));

        void view.onOpen();
        await flushPromises();

        view.forgetHeights();

        expect(view["stream"]["window"].forgetHeights).not.toHaveBeenCalled();
    });

    it("never opens a stream closed while its notes were being listed", async () => {
        const { view, service } = makeStubbedView();
        let listed!: () => void;
        vi.mocked(service.initialize).mockReturnValue(new Promise((resolve) => (listed = resolve)));

        const opened = view.onOpen();
        await flushPromises();
        await view.onClose();
        listed();
        await opened;

        expect(view["stream"]["scroll"].attach).not.toHaveBeenCalled();
    });
});

describe("DailyNotesStreamView — wiring", () => {
    it("draws the notes into a container of their own", async () => {
        const { view } = await makeViewSetup();

        const container = view.contentEl.querySelector(":scope > .daily-notes-stream-container");

        expect(container).not.toBeNull();
        expect(view["collapsible"].delegate).toHaveBeenCalledWith(view, container);
        expect(view["renderer"].delegate).toHaveBeenCalledWith(view, container);
    });

    it("follows Obsidian's readable line length, as it is set and as it changes", async () => {
        const app = makeApp();
        Object.assign(app.vault, { config: { readableLineLength: true } });
        const { view } = await makeViewSetup(app);
        expect(view.contentEl.hasClass("is-readable-line-width")).toBe(true);

        Object.assign(app.vault, { config: { readableLineLength: false } });
        const cssChange = app.workspace.on.mock.calls.find(([name]) => name === "css-change")![1];
        cssChange();

        expect(view.contentEl.hasClass("is-readable-line-width")).toBe(false);
    });

    it("names its jump action", async () => {
        const { view } = await makeViewSetup();

        expect(view.actions.find((a) => a.icon === "calendar-1")?.title).toBe("Jump to date");
    });

    // A wheel or touch listener that may cancel the event delays scrolling
    // until it returns.
    it("listens to the wheel and to fingers without holding the scroll", async () => {
        const { view } = makeStubbedView();
        const listen = vi.spyOn(view, "registerDomEvent");

        await view.onOpen();

        for (const type of ["wheel", "touchstart", "touchend", "touchcancel"])
            expect(listen).toHaveBeenCalledWith(view.contentEl, type, expect.any(Function), { passive: true });
    });

    it("hands the rest of a history entry's state to Obsidian", async () => {
        const { view } = await makeViewSetup();
        const handOn = vi.spyOn(ItemView.prototype, "setEphemeralState");
        const state = { place: null, scroll: 3 };

        view.setEphemeralState(state);

        expect(handOn).toHaveBeenCalledWith(state);
        handOn.mockRestore();
    });

    // A closed view's render may never end, and nothing waits for it (D-199).
    it("cancels its timers as the view unloads", async () => {
        const { view } = await makeViewSetup();
        const cancelAll = vi.spyOn(view["timers"], "cancelAll");
        view.load();

        view.unload();

        expect(cancelAll).toHaveBeenCalledOnce();
    });

    it("closes the stream as the view closes", async () => {
        const { view } = await makeViewSetup();
        const close = vi.spyOn(view["stream"], "close");

        await view.onClose();

        expect(close).toHaveBeenCalledOnce();
    });
});

describe("DailyNotesStreamView — line color", () => {
    it("draws the line between notes in the accent color by default", async () => {
        const { view } = await makeViewSetup();

        expect(view.contentEl.hasClass("is-neutral-line")).toBe(false);
    });

    it("draws it neutral when the user picks neutral, from the start", async () => {
        const setup = makeStubbedView();
        setup.view["plugin"].settings.lineColor = "neutral";

        await setup.view.onOpen();

        expect(setup.view.contentEl.hasClass("is-neutral-line")).toBe(true);
    });

    it("follows the setting as it changes, since the plugin refreshes the view", async () => {
        const { view } = await makeViewSetup();

        view["plugin"].settings.lineColor = "neutral";
        await view.refresh();
        expect(view.contentEl.hasClass("is-neutral-line")).toBe(true);

        view["plugin"].settings.lineColor = "accent";
        await view.refresh();
        expect(view.contentEl.hasClass("is-neutral-line")).toBe(false);
    });
});

describe("DailyNotesStreamView — refresh", () => {
    // The plugin calls it when its own settings change. The rebuild is tested
    // in note-stream.test.ts.
    it("rebuilds the stream", async () => {
        const { view } = await makeViewSetup();
        const rebuild = vi.spyOn(view["stream"], "refresh");

        await view.refresh();

        expect(rebuild).toHaveBeenCalledOnce();
    });
});

describe("DailyNotesStreamView — hover parent", () => {
    // Page preview attaches its popup to the view, and unloads it with the
    // view.
    it("starts with no popover", () => {
        const { view } = makeStubbedView(makeApp());
        expect(view.hoverPopover).toBeNull();
    });
});
