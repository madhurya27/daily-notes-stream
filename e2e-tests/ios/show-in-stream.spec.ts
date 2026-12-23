import { test, expect } from "./phone";
import { SHORT_NOTE } from "./vault";

test.afterEach(async ({ phone }) => {
    await phone.run(() => {
        window.app.workspace.leftSplit.collapse();
        window.app.workspace.detachLeavesOfType("markdown");
    });
});

// iOS opens the file menu on a long press, as a menu (D-218).
test("a long press on a daily note in the file explorer, then Show in stream, opens the stream at it", async ({
    phone,
}) => {
    await phone.run(() => window.app.workspace.detachLeavesOfType("daily-notes-stream-view"));
    await phone.runAsync(async (path: string) => {
        await window.app.workspace.getLeaf(false).openFile(window.app.vault.getFileByPath(path)!);
        window.app.commands.executeCommandById("file-explorer:reveal-active-file");
    }, SHORT_NOTE);
    // Revealed, the note sits at the list's bottom edge, under the explorer's
    // floating buttons, which would take the press. Not found from `document`:
    // with the native interface, a phone's sidebar is a web page of its own.
    await phone.untilPage(
        "the file explorer never showed the note",
        (path: string) => {
            const explorer = window.app.workspace.getLeavesOfType("file-explorer")[0]?.view.containerEl;
            const entry = explorer?.querySelector(`.nav-file-title[data-path="${path}"]`);
            entry?.scrollIntoView({ block: "center" });
            return !!entry;
        },
        [SHORT_NOTE]
    );

    const entry = `.nav-file-title[data-path="${SHORT_NOTE}"]`;
    if (await phone.has(entry)) await phone.longPress(entry);
    else await phone.holdAt(await phone.sidebarPointOf(SHORT_NOTE.slice("Journal/".length, -".md".length)));
    await phone.tapAt(await phone.nativePointOf("Show in stream"));

    await phone.untilShown(`.daily-note-block[data-source-path="${SHORT_NOTE}"]`);
    await phone.rest();
    const off = await phone.run((path: string) => {
        const block = document.querySelector(`.daily-note-block[data-source-path="${path}"]`)!;
        const pane = block.closest(".daily-notes-stream-container")!.parentElement!;
        return Math.abs(block.getBoundingClientRect().top - window.visibleTop(pane));
    }, SHORT_NOTE);
    expect(off).toBeLessThan(40);
});
