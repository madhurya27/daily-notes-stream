/**
 * A change the stream made to its page during a recorded glide, with when it
 * came, in ms from the finger's lift, and where the pane had scrolled to then:
 * a note's block as it became (`block`), every block when notes came or went
 * (`blocks`), or an attribute of the stream's container or its scrolling pane,
 * null when removed (`attribute`).
 */
export type Change = { at: number; top: number } & (
    | { kind: "block"; path: string; html: string }
    | { kind: "blocks"; html: string }
    | { kind: "attribute"; on: "stream" | "pane"; name: string; value: string | null }
);

/** Marks the scrolling pane in the saved page. */
export const PANE = "[data-replay-pane]";
export const STREAM = ".daily-notes-stream-container";

/** Makes `change` to the saved page in `doc`. */
export function applyChange(doc: Document, change: Change): void {
    const stream = doc.querySelector(STREAM);
    if (!stream) return;
    if (change.kind === "blocks") stream.innerHTML = change.html;
    else if (change.kind === "block")
        stream
            .querySelector(`.daily-note-block[data-source-path="${CSS.escape(change.path)}"]`)
            ?.replaceWith(fragmentOf(doc, change.html));
    else {
        const target = change.on === "stream" ? stream : doc.querySelector(PANE);
        if (change.value === null) target?.removeAttribute(change.name);
        else target?.setAttribute(change.name, change.value);
    }
}

const fragmentOf = (doc: Document, html: string) => {
    const template = doc.createElement("template");
    template.innerHTML = html;
    return template.content;
};

/**
 * The changes the stream had made by the time its pane scrolled to `top`, from
 * index `next` on, and the index of the first not yet due. The stream draws
 * notes by where the pane is, so they are played back by where it is too,
 * whatever the speed of the flick. For a glide down the stream.
 */
export function dueChanges(changes: Change[], next: number, top: number): { due: Change[]; next: number } {
    let end = next;
    while (end < changes.length && changes[end]!.top <= top) end++;
    return { due: changes.slice(next, end), next: end };
}
