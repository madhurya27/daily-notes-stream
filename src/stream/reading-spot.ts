import { BASE_SLOT_CLASS } from "../render/bases/bases-as-cards";
import { PDF_SLOT_CLASS } from "../render/pdf-embeds";

/**
 * Where the reading line crosses a drawn note, so the editor can open there.
 */
export interface ReadingSpot {
    /** The note's own text under the line, as drawn, or null if none. */
    text: string | null;
    /** The character of `text` under the line. */
    offset: number;
    /** The share of the note's text drawn above the line, from 0 to 1. */
    fraction: number;
    /**
     * How many embeds after `text` start above the line. 0 when the line is on
     * `text`; otherwise the line is on the last of them.
     */
    embeds: number;
}

/**
 * Drawn from another file, or by a plugin from a code block, so its text is
 * not in the note's source as drawn.
 */
const EMBEDS = `.internal-embed, .${BASE_SLOT_CLASS}, .${PDF_SLOT_CLASS}, [class*="block-language-"]`;

/**
 * How many characters each side of the one being read are looked for in the
 * source. Markup further away, in the same text, does not stop a match.
 */
const REACH = 30;

/**
 * An embed in a note's source: a link drawn in place, or a whole code block,
 * fences and all, indented in a list or not.
 */
const EMBED_SOURCE = /!\[\[[^\]\n]*\]\]|^[ \t]*(`{3,}|~{3,}).*\n[\s\S]*?^[ \t]*\1/gm;

/** Text the note's own source holds, not an embed's or only spaces. */
function isOwnText(node: Node): node is Text {
    return (
        node.nodeType === Node.TEXT_NODE && (node as Text).data.trim() !== "" && !node.parentElement!.closest(EMBEDS)
    );
}

/**
 * Where the browser would put a caret at (`x`, `y`), as a collapsed range.
 * iOS before 26.2 has only the older, non-standard call.
 */
function caretAt(doc: Document, x: number, y: number): Range | null {
    if (!("caretPositionFromPoint" in doc)) return (doc as Partial<Document>).caretRangeFromPoint?.(x, y) ?? null;
    const position = doc.caretPositionFromPoint(x, y);
    if (!position) return null;
    const caret = doc.createRange();
    caret.setStart(position.offsetNode, position.offset);
    return caret;
}

/** The note's own text last before the browser's caret. */
function lastOwnTextBefore(content: HTMLElement, caret: Range): Text | null {
    const walker = content.doc.createTreeWalker(content, NodeFilter.SHOW_TEXT);
    let last: Text | null = null;
    for (let node = walker.nextNode(); node && caret.comparePoint(node, 0) === -1; node = walker.nextNode()) {
        if (isOwnText(node)) last = node;
    }
    return last;
}

/**
 * The embeds after `text`, or from the note's start, that start at or above
 * `y`. Embeds inside another are part of it.
 */
function embedsAbove(content: HTMLElement, text: Text | null, y: number): number {
    let count = 0;
    for (const embed of Array.from(content.querySelectorAll(EMBEDS))) {
        if (embed.parentElement!.closest(EMBEDS)) continue;
        if (text && !(text.compareDocumentPosition(embed) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
        if (embed.getBoundingClientRect().top <= y) count++;
    }
    return count;
}

/**
 * The spot at height `y` in `content`, a note's drawn text. Above it, as on the
 * title, is the note's start; below it, as on linked mentions, its end.
 */
export function spotIn(content: HTMLElement, y: number): ReadingSpot {
    const box = content.getBoundingClientRect();
    const fraction = box.height > 0 ? Math.min(1, Math.max(0, (y - box.top) / box.height)) : 0;
    const none = { text: null, offset: 0, fraction, embeds: 0 };
    if (y < box.top || y > box.bottom) return none;
    const caret = caretAt(content.doc, box.left + box.width / 2, y);
    if (!caret || !content.contains(caret.startContainer)) return none;
    const at = caret.startContainer;
    if (isOwnText(at)) return { text: at.data, offset: caret.startOffset, fraction, embeds: 0 };
    const above = lastOwnTextBefore(content, caret);
    return { text: above?.data ?? null, offset: above?.length ?? 0, fraction, embeds: embedsAbove(content, above, y) };
}

/**
 * Where character `into` of `text` is in `source`, in the copy nearest
 * `estimate`. Null if `text` is only spaces, or not in `source`.
 */
function nearestCopy(source: string, text: string, into: number, estimate: number): number | null {
    if (text.trim() === "") return null;
    let best: number | null = null;
    for (let at = source.indexOf(text); at !== -1; at = source.indexOf(text, at + 1)) {
        if (best === null || Math.abs(at + into - estimate) < Math.abs(best - estimate)) best = at + into;
    }
    return best;
}

/**
 * An embed's link, whose text is drawn as the embed, never as text.
 */
const EMBED_LINK = /!\[\[[^\]\n]*\]\]/g;

/**
 * Where `spot`'s text is in the note's `source`, outside embeds' links. Its
 * whole text is looked for first, as paragraphs can share sentences. If that
 * is not written as drawn, as with an escaped character, the characters near
 * the one being read are. When the text repeats, the copy nearest the spot's
 * share of the note is taken. Without a match, as for text that is drawn but
 * not written, it is the same share of the source.
 */
function textInSource(source: string, text: string, offset: number, estimate: number): number {
    // The same length, so offsets in it are offsets in `source`.
    const drawn = source.replace(EMBED_LINK, (link) => "\0".repeat(link.length));
    const start = Math.max(0, offset - REACH);
    const near = text.slice(start, offset + REACH);
    return nearestCopy(drawn, text, offset, estimate) ?? nearestCopy(drawn, near, offset - start, estimate) ?? estimate;
}

/**
 * Where the `count`th embed after `from` starts in `source`, or the last one
 * there is. `from` itself if none. The whole source is read, so a code block
 * holding `from` is not taken to start at its closing fence.
 */
function embedAfter(source: string, from: number, count: number): number {
    const after = Array.from(source.matchAll(EMBED_SOURCE), (embed) => embed.index).filter((at) => at >= from);
    return after.slice(0, count).at(-1) ?? from;
}

/**
 * Where the embed starting at `offset` in `source` ends: after a link's `]]`,
 * or a code block's closing fence. Null if no embed starts there.
 */
export function embedEnd(source: string, offset: number): number | null {
    const embed = new RegExp(EMBED_SOURCE.source, "my");
    embed.lastIndex = offset;
    return embed.exec(source) && embed.lastIndex;
}

/**
 * Where `spot` is in the note's `source`: its text, then as many embeds after
 * it as the spot is past. With no text, the share of the note, or the note's
 * start when the spot is past embeds.
 */
export function offsetInSource(source: string, spot: ReadingSpot): number {
    const estimate = Math.round(spot.fraction * source.length);
    if (spot.text === null) return spot.embeds ? embedAfter(source, 0, spot.embeds) : estimate;
    return embedAfter(source, textInSource(source, spot.text, spot.offset, estimate), spot.embeds);
}
