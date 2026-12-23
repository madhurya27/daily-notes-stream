import { type Component, Platform } from "obsidian";

/** How far a finger may move and still be holding. Obsidian's own limit. */
const HOLD_PX = 5;

/** Stops everything in the stream from being selected (styles.css). */
const HELD_CLASS = "is-link-held";

/**
 * On iOS, opens the menu of a held link or title when the finger lifts, as a
 * link in a note does (D-305). iOS picks a held link up to drag it, so a drag
 * that ends where it began was a hold. A Base's links are Obsidian's own, and
 * already do this.
 *
 * As the finger lifts, iOS selects the held word, or the word beside it if only
 * the link cannot be selected. So nothing in the stream can be, until the next
 * touch, unless no menu opens.
 */
export function openMenusOnLift(component: Component, root: HTMLElement): void {
    if (!Platform.isIosApp) return;

    let held: DragEvent | null = null;
    const lifted = () => {
        const hold = held;
        held = null;
        if (!hold) return;
        const { clientX, clientY } = hold;
        const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX, clientY });
        // A menu that opens prevents the default.
        if (hold.target!.dispatchEvent(event)) root.removeClass(HELD_CLASS);
        else navigator.vibrate(200);
    };

    component.registerDomEvent(root, "dragstart", (evt) => {
        const from = evt.target as Node;
        // Selected text is dragged from its text node.
        if (!from.instanceOf(HTMLElement) || from.closest(".daily-note-base")) return;
        held = evt;
        root.addClass(HELD_CLASS);
    });
    component.registerDomEvent(root, "pointerdown", () => root.removeClass(HELD_CLASS));
    component.registerDomEvent(root.win, "dragover", ({ clientX, clientY }) => {
        if (!held) return;
        if (Math.abs(clientX - held.clientX) > HOLD_PX || Math.abs(clientY - held.clientY) > HOLD_PX) held = null;
    });
    component.registerDomEvent(root, "dragend", lifted);
    // As Obsidian does: either can come first.
    component.registerDomEvent(root.win, "touchend", (evt) => {
        if (evt.touches.length === 0) lifted();
    });
}
