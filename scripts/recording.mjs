/**
 * The README recordings: which frames to keep, and the animated WebP they make.
 * Movement arrives at up to 60 frames a second, and stillness as few frames or
 * none. Every frame kept takes space in the file.
 */
import { webkit } from "@playwright/test";
import { execFileSync } from "child_process";
import { mkdtempSync, readFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { frameImages } from "./device-frames.mjs";

/** @typedef {import("./device-frames.mjs").Look} Look */
/** @typedef {{ look: Look, scale: number }} Device */

/** Timestamps are decimal numbers, so 5 × 0.02 must count as exactly 0.1. */
const EPSILON = 1e-9;

/**
 * Chooses which frames to keep, and how long each one shows, in seconds. A
 * frame is kept when it stays on screen for `minInterval`, or when that long
 * has passed since the last frame kept. So movement has fewer frames, without
 * losing the state it ends in. The last frame shows for `hold` before the loop
 * starts again.
 * @param {{ timestamp: number }[]} frames
 * @param {{ minInterval: number, hold: number }} options
 * @returns {{ index: number, delay: number }[]}
 */
export function pickFrames(frames, { minInterval, hold }) {
    /** @type {number[]} */
    const kept = [];
    frames.forEach(({ timestamp }, index) => {
        const next = frames[index + 1];
        const last = kept.length > 0 ? frames[kept[kept.length - 1]] : undefined;
        if (
            next === undefined ||
            last === undefined ||
            next.timestamp - timestamp >= minInterval - EPSILON ||
            timestamp - last.timestamp >= minInterval - EPSILON
        ) {
            kept.push(index);
        }
    });
    return kept.map((index, position) => {
        const following = kept[position + 1];
        const delay = following === undefined ? hold : frames[following].timestamp - frames[index].timestamp;
        return { index, delay };
    });
}

/**
 * `img2webp`'s arguments for `frames`, each shown for its delay in seconds. It
 * loops forever, and is lossless unless given a `quality` for lossy; a frame
 * marked `lossless` is lossless either way. Delays are rounded using their
 * running total, so the whole recording lasts as long as the frames.
 * @param {{ path: string, delay: number, lossless?: boolean }[]} frames
 * @param {string} output
 * @param {{ quality?: number }} [options]
 * @returns {string[]}
 */
export function webpArgs(frames, output, { quality } = {}) {
    // -exact keeps the colors of see-through pixels, as img2webp's help
    // advises for lossy animations.
    const lossy = quality === undefined ? ["-lossless"] : ["-lossy", "-q", String(quality), "-exact"];
    let elapsed = 0;
    let previous;
    const timed = frames.flatMap(({ path, delay, lossless }) => {
        const from = Math.round(elapsed * 1000);
        elapsed += delay;
        // A frame's mode holds for the frames after it, so it is given only
        // where it changes.
        const mode = lossless ? ["-lossless"] : lossy;
        const switched = mode === previous ? [] : mode;
        previous = mode;
        return [...switched, "-d", String(Math.round(elapsed * 1000) - from), path];
    });
    return ["-loop", "0", ...timed, "-o", output];
}

/**
 * Whether `after` is a step in a fade from `before`: both are RGBA pixels of
 * the same screen. A lossy frame keeps each 8x8 block from the frame before it
 * when the block changed by about 4 shades or less, at quality 80. In a fade,
 * where much of the screen changes that little, some blocks then change and
 * their neighbors don't, and the still screen after it shows stripes and boxes.
 * So a fade is when more than a fifth of the pixels change, and more than half
 * of those by 4 shades or less in each color.
 *
 * It runs in a browser page too, so it uses nothing from outside itself.
 * @param {Uint8ClampedArray} before
 * @param {Uint8ClampedArray} after
 */
export function isFade(before, after) {
    let changed = 0;
    let slight = 0;
    for (let i = 0; i < before.length; i += 4) {
        const most = Math.max(
            Math.abs(after[i] - before[i]),
            Math.abs(after[i + 1] - before[i + 1]),
            Math.abs(after[i + 2] - before[i + 2])
        );
        if (most > 0) changed++;
        if (most > 0 && most <= 4) slight++;
    }
    return changed > before.length / 4 / 5 && slight > changed / 2;
}

/**
 * Marks each frame of `frames`, PNG files, that is a step in a fade, read in
 * WebKit (`isFade`).
 * @template {{ path: string }} F
 * @param {F[]} frames
 * @returns {Promise<(F & { lossless?: boolean })[]>}
 */
async function markFades(frames) {
    const browser = await webkit.launch();
    try {
        const page = await browser.newPage();
        await page.addScriptTag({ content: `window.isFade = ${isFade.toString()};` });
        /** @type {(path: string) => Promise<void>} */
        const show = (path) =>
            page.evaluate(
                async (src) => {
                    const image = new Image();
                    image.src = src;
                    await image.decode();
                    const canvas = document.createElement("canvas");
                    canvas.width = image.naturalWidth;
                    canvas.height = image.naturalHeight;
                    const context = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d"));
                    context.drawImage(image, 0, 0);
                    const w = /** @type {any} */ (window);
                    w.before = w.after;
                    w.after = context.getImageData(0, 0, canvas.width, canvas.height).data;
                },
                `data:image/png;base64,${readFileSync(path).toString("base64")}`
            );
        const marked = [];
        for (const [i, frame] of frames.entries()) {
            await show(frame.path);
            const fade =
                i > 0 &&
                (await page.evaluate(() => {
                    const w = /** @type {any} */ (window);
                    return w.isFade(w.before, w.after);
                }));
            marked.push(fade ? { ...frame, lossless: true } : frame);
        }
        return marked;
    } finally {
        await browser.close();
    }
}

/**
 * Writes `frames`, image files with times in seconds, to `output` as an
 * animated WebP, with at most one frame every `minInterval` seconds. With a
 * `device`, each frame kept is shown in it first. A lossy recording saves the
 * steps of a fade losslessly (`isFade`). Needs `img2webp`
 * (`brew install webp`).
 * @param {{ timestamp: number, path: string }[]} frames
 * @param {string} output
 * @param {{ quality?: number, minInterval?: number, device?: Device }} [opts]
 */
export async function writeWebp(frames, output, opts = {}) {
    const { minInterval = 0.1, device, ...options } = opts;
    let kept = pickFrames(frames, { minInterval, hold: 2 }).map(({ index, delay }) => ({
        path: frames[index].path,
        delay,
    }));
    const dir = device ? mkdtempSync(join(tmpdir(), "dns-device-")) : undefined;
    try {
        if (device && dir) {
            const framed = kept.map((frame, i) => ({ ...frame, path: join(dir, `${String(i).padStart(5, "0")}.png`) }));
            await frameImages(
                device.look,
                kept.map(({ path }, i) => ({ raws: [path], out: framed[i].path })),
                device.scale
            );
            kept = framed;
        }
        // Only a lossy recording keeps blocks from the frame before.
        if (options.quality !== undefined) kept = await markFades(kept);
        execFileSync("img2webp", webpArgs(kept, output, options), { stdio: ["ignore", "ignore", "inherit"] });
    } finally {
        if (dir) rmSync(dir, { recursive: true, force: true });
    }
}
