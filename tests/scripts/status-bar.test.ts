import { describe, it, expect } from "vitest";
import { showsMoon } from "../../scripts/status-bar.mjs";

/**
 * The icon right of the clock, one character per point, as read from real
 * iPhone screenshots: `#` is ink.
 */
const MOON = [
    "..................",
    "..................",
    ".....##...........",
    "....###...........",
    "...####...........",
    "...####...........",
    "..#####...........",
    "..#####...........",
    "..#####...........",
    "..######..........",
    "..########....#...",
    "...############...",
    "...###########....",
    "....##########....",
    "......######......",
    "..................",
    "..................",
    "..................",
];
/** The moon over the jump prompt's gray, where a few edge points differ. */
const MOON_ON_GRAY = [
    "..................",
    "..................",
    "......#...........",
    "....###...........",
    "...####...........",
    "...####...........",
    "..#####...........",
    "..#####...........",
    "..#####...........",
    "..######..........",
    "..########........",
    "...############...",
    "...###########....",
    "....#########.....",
    "......######......",
    "..................",
    "..................",
    "..................",
];
const ARROW = [
    "..................",
    "..................",
    ".............#....",
    "...........####...",
    "........######....",
    "......########....",
    "....#########.....",
    "..###########.....",
    "..##########......",
    ".......#####......",
    "........####......",
    "........###.......",
    "........###.......",
    "........##........",
    "........##........",
    "..................",
    "..................",
    "..................",
];
const EMPTY = MOON.map((row) => row.replaceAll("#", "."));

const SCALE = 3;

/**
 * The slot's pixels at the screenshot's scale, `ink` where the art has `#`
 * and `paper` elsewhere.
 */
function slot(art: string[], ink: number, paper: number) {
    const width = art[0]!.length * SCALE;
    const height = art.length * SCALE;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) {
            const shade = art[Math.floor(y / SCALE)]![Math.floor(x / SCALE)] === "#" ? ink : paper;
            data.set([shade, shade, shade, 255], (y * width + x) * 4);
        }
    return { data, width, height };
}

describe("showsMoon", () => {
    it("finds the moon in the light theme", () => {
        expect(showsMoon(slot(MOON, 0, 255), SCALE)).toBe(true);
    });

    it("finds the moon in the dark theme", () => {
        expect(showsMoon(slot(MOON, 255, 0), SCALE)).toBe(true);
    });

    it("finds the moon over a gray background, a few edge points apart", () => {
        expect(showsMoon(slot(MOON_ON_GRAY, 0, 221), SCALE)).toBe(true);
    });

    it("rejects the location arrow", () => {
        expect(showsMoon(slot(ARROW, 0, 255), SCALE)).toBe(false);
    });

    it("rejects a slot with no icon", () => {
        expect(showsMoon(slot(EMPTY, 0, 255), SCALE)).toBe(false);
    });
});
