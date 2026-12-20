// Page functions the desktop and phone tests share, so a test leaves nothing
// behind for the next one. Each runs in Obsidian's page, so it uses nothing
// from outside its own body.

/**
 * Waits until every stream view has settled: its queue and its search's are
 * empty, and no timer is due within 10 s. Everything the stream does once
 * scrolling stops runs on a view timer, and none is longer than that but the
 * one at midnight (D-251).
 * A scroll or resize the test just made first reaches the stream: the browser
 * delivers both within the next frame, and the check runs in the task after.
 * It waits for the queue and until the last timer is due, then checks again,
 * since either may have started more work.
 */
export async function settleStreams(): Promise<void> {
    // Not while a vault opens or the page reloads.
    if (!window.app?.workspace) return;
    const deadline = Date.now() + 15_000;
    // Until a timer the view has said is due.
    // eslint-disable-next-line no-restricted-syntax -- the time comes from the view's timers.
    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    for (;;) {
        // After the next frame, and what the frame started.
        // eslint-disable-next-line no-restricted-syntax -- a task after a frame, not a wait.
        await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
        const views = window.app.workspace
            .getLeavesOfType("daily-notes-stream-view")
            .map((leaf: { view: unknown }) => leaf.view);
        let busy = false;
        let wait = 0;
        for (const view of views) {
            const { queue } = view.stream;
            const searching = view.search.queue;
            await queue;
            await searching;
            const due: number | null = view.timers.lastDueIn(10_000);
            busy ||= view.stream.queue !== queue || view.search.queue !== searching || due !== null;
            wait = Math.max(wait, due ?? 0);
        }
        if (!busy) return;
        if (Date.now() + wait > deadline) throw new Error("the stream did not settle within 15 s");
        await sleep(wait);
    }
}

/**
 * Puts back a note's text, or deletes the note if `before` is null, and waits
 * until the stream has been told: for a delete, the vault's event; for a
 * note's text, Obsidian indexing it, which it does even for the same text
 * again. The listener is added first, so the event cannot come before it.
 */
export async function restoreInPage({ path, before }: { path: string; before: string | null }): Promise<void> {
    const { vault, metadataCache } = window.app;
    const file = vault.getFileByPath(path);
    if (!file) return;
    // Obsidian indexes only Markdown, so other text is not waited on.
    if (before !== null && file.extension !== "md") return vault.modify(file, before);
    await new Promise<void>((told, failed) => {
        const [source, event] = before === null ? [vault, "delete"] : [metadataCache, "changed"];
        const ref = source.on(event, (changed: { path: string }) => {
            if (changed.path !== path) return;
            source.offref(ref);
            told();
        });
        (before === null ? vault.delete(file) : vault.modify(file, before)).catch((error: unknown) => {
            source.offref(ref);
            failed(error);
        });
    });
}

/**
 * Closes every stream view, which cancels its timers and drops the changes
 * still waiting, then waits for the update already running: it may still log
 * an error or write the plugin's state, which belongs to this test. Closed
 * first, so the queue skips what was not yet running.
 */
export async function closeStreams(): Promise<void> {
    // Not while a vault opens or the page reloads.
    if (!window.app?.workspace) return;
    for (const leaf of window.app.workspace.getLeavesOfType("daily-notes-stream-view")) {
        const stream = leaf.view.stream;
        leaf.detach();
        await stream.queue;
    }
}

/**
 * Forgets the plugin's saved state: its settings, folds and remembered
 * heights.
 */
export async function resetPluginInPage(pluginId: string): Promise<void> {
    const plugin = window.app.plugins.plugins[pluginId];
    await plugin.saveData({});
    await plugin.loadSettings();
    for (const file of window.app.vault.getMarkdownFiles()) plugin.collapseStore.clearForFile(file.path);
    plugin.layoutMemory.notes.restore(null);
    plugin.layoutMemory.bases.restore(null);
    document.querySelectorAll(".notice").forEach((notice) => notice.remove());
}
