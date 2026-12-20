import { describe, it, expect } from "vitest";
import { isFade, pickFrames, webpArgs } from "../../scripts/recording.mjs";

const at = (...timestamps: number[]) => timestamps.map((timestamp) => ({ timestamp }));
const options = { minInterval: 0.1, hold: 2 };

describe("pickFrames", () => {
    it("holds a lone frame", () => {
        expect(pickFrames(at(5), options)).toEqual([{ index: 0, delay: 2 }]);
    });

    it("keeps spaced frames, each shown until the next", () => {
        expect(pickFrames(at(0, 0.5, 1.5), options)).toEqual([
            { index: 0, delay: 0.5 },
            { index: 1, delay: 1 },
            { index: 2, delay: 2 },
        ]);
    });

    it("drops a frame superseded within the interval, keeping the settled one", () => {
        expect(pickFrames(at(0, 0.01, 0.02, 1), options)).toEqual([
            { index: 0, delay: 0.02 },
            { index: 2, delay: 0.98 },
            { index: 3, delay: 2 },
        ]);
    });

    it("thins continuous motion to one frame per interval", () => {
        const motion = at(...Array.from({ length: 26 }, (_, i) => i * 0.02));
        const kept = pickFrames(motion, options);
        expect(kept.map(({ index }) => index)).toEqual([0, 5, 10, 15, 20, 25]);
        for (const frame of kept.slice(0, -1)) expect(frame.delay).toBeCloseTo(0.1);
    });

    // 0.3 - 0.2 is 0.09999999999999998 in floating point.
    it("keeps a frame shown for the interval, despite floating-point rounding", () => {
        expect(pickFrames(at(0.15, 0.2, 0.3), options).map(({ index }) => index)).toEqual([0, 1, 2]);
    });

    it("returns nothing for no frames", () => {
        expect(pickFrames([], options)).toEqual([]);
    });
});

describe("webpArgs", () => {
    const frames = [
        { path: "a.png", delay: 0.5 },
        { path: "b.png", delay: 2 },
    ];

    it("loops forever, lossless, each frame shown for its delay in ms", () => {
        expect(webpArgs(frames, "out.webp")).toEqual([
            ...["-loop", "0", "-lossless"],
            ...["-d", "500", "a.png", "-d", "2000", "b.png"],
            ...["-o", "out.webp"],
        ]);
    });

    // Without -exact, pixels left from earlier frames can show as gray stripes.
    it("encodes lossy at `quality` when given one, each pixel exact", () => {
        expect(webpArgs(frames, "out.webp", { quality: 80 }).slice(0, 6)).toEqual([
            ...["-loop", "0", "-lossy", "-q", "80", "-exact"],
        ]);
    });

    // A fade is saved losslessly, and the frames after it lossy again.
    it("encodes a frame marked lossless losslessly, between lossy ones", () => {
        const fade = [
            { path: "a.png", delay: 0.1 },
            { path: "b.png", delay: 0.1, lossless: true },
            { path: "c.png", delay: 0.1 },
        ];
        const lossy = ["-lossy", "-q", "80", "-exact"];
        expect(webpArgs(fade, "out.webp", { quality: 80 })).toEqual([
            ...["-loop", "0", ...lossy, "-d", "100", "a.png"],
            ...["-lossless", "-d", "100", "b.png"],
            ...[...lossy, "-d", "100", "c.png"],
            ...["-o", "out.webp"],
        ]);
    });

    it("rounds each delay so the whole runs as long as the frames do", () => {
        // Three 0.1234 s frames, each rounded on its own, add up to 369 ms, not
        // 370.
        const thirds = [0.1234, 0.1234, 0.1234].map((delay, i) => ({ path: `${i}.png`, delay }));
        const ms = webpArgs(thirds, "out.webp").flatMap((arg, i, all) => (all[i - 1] === "-d" ? [Number(arg)] : []));
        expect(ms.reduce((sum, each) => sum + each, 0)).toBe(370);
    });
});

describe("isFade", () => {
    /**
     * A screen of `size` gray pixels, the first `changed` of them `by` shades
     * lighter.
     */
    function screens(size: number, changed: number, by: number): [Uint8ClampedArray, Uint8ClampedArray] {
        const before = new Uint8ClampedArray(size * 4).fill(100);
        const after = before.slice();
        for (let i = 0; i < changed; i++) after.fill(100 + by, i * 4, i * 4 + 3);
        return [before, after];
    }

    it("finds a fade: much of the screen changes, each pixel slightly", () => {
        expect(isFade(...screens(100, 80, 2))).toBe(true);
    });

    it("counts a change of 4 shades as slight", () => {
        expect(isFade(...screens(100, 80, 4))).toBe(true);
    });

    it("leaves out a change of more than 4 shades, such as a scroll", () => {
        expect(isFade(...screens(100, 80, 5))).toBe(false);
    });

    it("leaves out a slight change to a fifth of the screen or less", () => {
        expect(isFade(...screens(100, 20, 2))).toBe(false);
        expect(isFade(...screens(100, 21, 2))).toBe(true);
    });

    it("finds a fade when most of the changed pixels change slightly", () => {
        const [before, after] = screens(100, 60, 2);
        for (let i = 60; i < 80; i++) after.fill(200, i * 4, i * 4 + 3);
        expect(isFade(before, after)).toBe(true);
    });

    it("leaves out a change where half the changed pixels change a lot", () => {
        const [before, after] = screens(100, 40, 2);
        for (let i = 40; i < 80; i++) after.fill(200, i * 4, i * 4 + 3);
        expect(isFade(before, after)).toBe(false);
    });

    it("looks at color too, not only brightness", () => {
        const [before, after] = screens(100, 0, 0);
        for (let i = 0; i < 80; i++) after[i * 4 + 2] = 140;
        expect(isFade(before, after)).toBe(false);
    });

    it("leaves out a screen that does not change", () => {
        expect(isFade(...screens(100, 0, 0))).toBe(false);
    });
});
