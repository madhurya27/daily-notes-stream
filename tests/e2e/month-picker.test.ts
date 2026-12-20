import { describe, it, expect } from "vitest";
import { showMonth, type MonthPicker } from "../../e2e-tests/ios/month-picker";

const MONTHS = ["July 2026", "August 2026", "September 2026", "October 2026", "November 2026", "December 2026"];

/**
 * iOS's picker, on `start`. After a tap, its label reads as `during` for
 * `lag` reads, then shows the new month: the old month while it slides, or
 * nothing while the label is replaced, as on an iPad on 2026-12-20.
 */
function picker(start: string, lag = 0, during: "old" | "missing" = "old") {
    let index = MONTHS.indexOf(start);
    let stale = 0;
    let previous = start;
    const taps: string[] = [];
    const fake: MonthPicker = {
        async shown() {
            if (stale > 0) {
                stale--;
                return during === "old" ? previous : undefined;
            }
            return MONTHS[index];
        },
        async step(earlier) {
            taps.push(earlier ? "previous" : "next");
            previous = MONTHS[index]!;
            index += earlier ? -1 : 1;
            stale = lag;
        },
    };
    return { fake, taps };
}

const SEPTEMBER = new Date("2026-09-12T12:00:00Z");

describe("showMonth", () => {
    it("taps nothing when the picker already shows the month", async () => {
        const { fake, taps } = picker("September 2026");
        await showMonth(fake, SEPTEMBER);
        expect(taps).toEqual([]);
    });

    it("taps back once for each month to an earlier one", async () => {
        const { fake, taps } = picker("December 2026");
        await showMonth(fake, SEPTEMBER);
        expect(taps).toEqual(["previous", "previous", "previous"]);
    });

    it("taps on once for each month to a later one", async () => {
        const { fake, taps } = picker("July 2026");
        await showMonth(fake, SEPTEMBER);
        expect(taps).toEqual(["next", "next"]);
    });

    it("waits for each tap to change the month before the next", async () => {
        const { fake, taps } = picker("December 2026", 3);
        await showMonth(fake, SEPTEMBER);
        expect(taps).toEqual(["previous", "previous", "previous"]);
    });

    it("waits out a label missing while the month changes", async () => {
        const { fake, taps } = picker("December 2026", 2, "missing");
        await showMonth(fake, SEPTEMBER);
        expect(taps).toEqual(["previous", "previous", "previous"]);
    });

    it("fails, naming the month, if a tap never changes it", async () => {
        const { fake } = picker("December 2026", Infinity);
        await expect(showMonth(fake, SEPTEMBER)).rejects.toThrow(
            "The picker stayed on December 2026 after a tap toward September 2026."
        );
    });

    it("fails after 24 taps that never reach the month", async () => {
        let shown = "December 2026";
        let taps = 0;
        const fake: MonthPicker = {
            shown: async () => shown,
            step: async () => {
                taps++;
                shown = shown === "December 2026" ? "November 2026" : "December 2026";
            },
        };
        await expect(showMonth(fake, SEPTEMBER)).rejects.toThrow("The picker never showed September 2026.");
        expect(taps).toBe(24);
    });

    it("fails if the picker never shows its month", async () => {
        const fake: MonthPicker = { shown: async () => undefined, step: async () => {} };
        await expect(showMonth(fake, SEPTEMBER)).rejects.toThrow("The picker showed no month.");
    });
});
