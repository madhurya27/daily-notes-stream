import { afterEach, describe, it, expect, vi } from "vitest";
import { TFile } from "../mocks/obsidian";
import { makeApp, makeStubbedView, makeViewSetup } from "../stream-view-fixture";
import { LinkChanges } from "../../src/notes/link-changes";
import { CHANGE_DEBOUNCE_MS } from "../../src/stream/note-stream";

// What each event does to the stream is tested in note-stream.test.ts. This
// tests how the events are connected.

afterEach(() => vi.useRealTimers());

describe("DailyNotesStreamView — vault events", () => {
    /**
     * Opens a view whose vault and metadataCache keep the callbacks registered
     * with them.
     */
    async function makeWiredView() {
        const app = makeApp();
        const { view } = await makeViewSetup(app);
        const callbacks = Object.fromEntries([...app.vault.on.mock.calls, ...app.metadataCache.on.mock.calls]);
        return { view, callbacks, vault: app.vault };
    }

    it("metadataCache 'changed' callback delegates to onFileModify", async () => {
        const { view, callbacks } = await makeWiredView();
        const spy = vi.spyOn(view["stream"], "onFileModify");
        const file = new TFile("Notes/2025-01-01.md");
        callbacks["changed"]?.(file);
        expect(spy).toHaveBeenCalledWith(file);
    });

    // vault 'modify' fires before metadataCache is updated, so re-rendering the
    // note then would remove the frontmatter at an old position.
    it("does not re-render a note on vault 'modify'", async () => {
        const { view, callbacks } = await makeWiredView();
        const spy = vi.spyOn(view["stream"], "onFileModify");
        callbacks["modify"]?.(new TFile("Notes/2025-01-01.md"));
        expect(spy).not.toHaveBeenCalled();
    });

    // A Base file has no metadata to wait for. Its copies drawn as cards are
    // drawn again.
    it("vault 'modify' callback hands the file to the renderer's Bases", async () => {
        const { view, callbacks } = await makeWiredView();
        const spy = vi.spyOn(view["renderer"], "onBaseModified").mockResolvedValue();
        const file = new TFile("Bases/Views.base");
        callbacks["modify"]?.(file);
        expect(spy).toHaveBeenCalledWith(file);
    });

    it("vault 'create' callback delegates to onFileCreate", async () => {
        const { view, callbacks } = await makeWiredView();
        const spy = vi.spyOn(view["stream"], "onFileCreate");
        const file = new TFile("Notes/2025-01-01.md");
        callbacks["create"]?.(file);
        expect(spy).toHaveBeenCalledWith(file);
    });

    it("vault 'delete' callback delegates to onFileDelete", async () => {
        const { view, callbacks } = await makeWiredView();
        const spy = vi.spyOn(view["stream"], "onFileDelete");
        const file = new TFile("Notes/2025-01-01.md");
        callbacks["delete"]?.(file);
        expect(spy).toHaveBeenCalledWith(file);
    });

    it("vault 'rename' callback delegates to onFileRename with the old path", async () => {
        const { view, callbacks } = await makeWiredView();
        const spy = vi.spyOn(view["stream"], "onFileRename");
        const file = new TFile("Notes/2025-01-01.md");
        callbacks["rename"]?.(file, "Notes/old-name.md");
        expect(spy).toHaveBeenCalledWith(file, "Notes/old-name.md");
    });

    describe("while the notes are still being listed", () => {
        /**
         * A view whose `initialize` waits for `listed`, and the callbacks
         * registered so far.
         */
        function openSlowly() {
            const app = makeApp();
            const { view, service } = makeStubbedView(app);
            let listed!: () => void;
            vi.mocked(service.initialize).mockReturnValue(new Promise<void>((resolve) => (listed = resolve)));
            const opened = view.onOpen();
            const callbacks = () => Object.fromEntries([...app.vault.on.mock.calls]);
            return { service, callbacks, listed, opened };
        }

        // A note synced or deleted while the stream opens. If the event was
        // missed, the stream stayed wrong until a refresh.
        it("applies a delete heard meanwhile once the stream opens", async () => {
            const { service, callbacks, listed, opened } = openSlowly();
            vi.useFakeTimers();

            callbacks()["delete"]?.(new TFile("Notes/2025-01-01.md"));
            await vi.advanceTimersByTimeAsync(CHANGE_DEBOUNCE_MS);
            expect(service.removeSorted).not.toHaveBeenCalled();

            listed();
            await opened;
            await vi.advanceTimersByTimeAsync(0);
            expect(service.removeSorted).toHaveBeenCalledWith("Notes/2025-01-01.md");
        });

        it("applies a create heard meanwhile once the stream opens", async () => {
            const { service, callbacks, listed, opened } = openSlowly();
            vi.mocked(service.belongs).mockResolvedValue(true);
            vi.useFakeTimers();

            const file = new TFile("Notes/2025-01-01.md");
            callbacks()["create"]?.(file);
            await vi.advanceTimersByTimeAsync(CHANGE_DEBOUNCE_MS);
            expect(service.insertSorted).not.toHaveBeenCalled();

            listed();
            await opened;
            await vi.advanceTimersByTimeAsync(0);
            expect(service.insertSorted).toHaveBeenCalledWith(file);
        });
    });

    // Mermaid's "Allow" fires it, and so does a plugin adding or removing a
    // post-processor.
    it("workspace 'post-processor-change' re-renders the stream", async () => {
        const app = makeApp();
        const { view } = await makeViewSetup(app);
        const spy = vi.spyOn(view["stream"], "refresh").mockResolvedValue();
        const callbacks = Object.fromEntries(app.workspace.on.mock.calls);
        callbacks["post-processor-change"]?.();
        expect(spy).toHaveBeenCalled();
    });
});

describe("DailyNotesStreamView — links to daily notes", () => {
    /**
     * A view opened with the plugin's link changes, and a way to make `source`
     * link to `targets`.
     */
    async function openLinked(existing: (path: string) => boolean = () => true) {
        const app = makeApp();
        app.vault.getFileByPath.mockImplementation((path: string) => (existing(path) ? new TFile(path) : null));
        const { view, plugin } = makeStubbedView(app);
        const links: Record<string, Record<string, number>> = {};
        plugin.linkChanges = new LinkChanges(
            () => links,
            () => "Notes"
        );
        view.load();
        await view.onOpen();
        const onLinksChanged = vi.spyOn(view["stream"], "onLinksChanged").mockResolvedValue();
        const link = (source: string, ...targets: string[]) => {
            links[source] = Object.fromEntries(targets.map((target) => [target, 1]));
            plugin.linkChanges.onResolve(source);
            plugin.linkChanges.onResolved();
        };
        return { view, onLinksChanged, link };
    }

    it("hands the stream the notes whose links changed, as files", async () => {
        const { onLinksChanged, link } = await openLinked();

        link("Meeting.md", "Notes/2025-01-01.md");

        expect(onLinksChanged.mock.calls[0]![0].map((file) => file.path)).toEqual(["Notes/2025-01-01.md"]);
    });

    it("leaves out a note no longer in the vault", async () => {
        const { onLinksChanged, link } = await openLinked((path) => path !== "Notes/2025-01-02.md");

        link("Meeting.md", "Notes/2025-01-01.md", "Notes/2025-01-02.md");

        expect(onLinksChanged.mock.calls[0]![0].map((file) => file.path)).toEqual(["Notes/2025-01-01.md"]);
    });

    it("stops listening once the view unloads", async () => {
        const { view, onLinksChanged, link } = await openLinked();

        view.unload();
        link("Meeting.md", "Notes/2025-01-01.md");

        expect(onLinksChanged).not.toHaveBeenCalled();
    });
});

// On a phone, Obsidian's Auto full screen hides the header and navbar while a
// note scrolls down, from the scrolls each view reports.
describe("DailyNotesStreamView — Obsidian's navbar", () => {
    /**
     * A navbar that keeps each pane's last scroll, as Obsidian's does, and
     * records how far each report says the pane moved.
     */
    const makeNavbar = () => {
        const moves: number[] = [];
        const scrollTops = new Map<HTMLElement, number>();
        const onScroll = vi.fn((el: HTMLElement, top: number) => {
            moves.push(top - (scrollTops.get(el) ?? 0));
            scrollTops.set(el, top);
        });
        return { moves, mobileNavbar: { scrollTops, onScroll } };
    };

    it("is told each scroll of the stream, as a note's view tells it", async () => {
        const { mobileNavbar } = makeNavbar();
        const app = { ...makeApp(), mobileNavbar };
        const { view } = await makeViewSetup(app);
        view.contentEl.scrollTop = 120;

        view.contentEl.dispatchEvent(new Event("scroll"));

        expect(mobileNavbar.onScroll).toHaveBeenCalledExactlyOnceWith(view.contentEl, 120);
    });

    // A scroll the stream sets keeps the text still, so the bars stay as they
    // are (D-249).
    it("sees only the reader's step, not the scroll the stream set", async () => {
        const { moves, mobileNavbar } = makeNavbar();
        const { view } = await makeViewSetup({ ...makeApp(), mobileNavbar });
        vi.spyOn(view["stream"], "readerStep").mockReturnValue(30);
        view.contentEl.scrollTop = 2120;

        view.contentEl.dispatchEvent(new Event("scroll"));

        expect(moves).toEqual([30]);
    });

    it("leaves the scroll to the stream where Obsidian has no navbar", async () => {
        const { view } = await makeViewSetup(makeApp());
        const scrolled = vi.spyOn(view["stream"], "onScroll");

        view.contentEl.dispatchEvent(new Event("scroll"));

        expect(scrolled).toHaveBeenCalledOnce();
    });
});
