import { describe, it, expect } from "vitest";
import { cutGlidesNote } from "../../e2e-tests/ios/cut-report";

const glide = (ending: string, faults: string[] = []) => ({ ending, faults });
const REPORT = "test-results/ios-runs/run.json";

describe("cutGlidesNote", () => {
    it("says nothing when no glide was cut short", () => {
        expect(cutGlidesNote([glide("slowed"), glide("at an edge")], REPORT)).toBeNull();
    });

    it("counts only cuts without a fault, which no test explains", () => {
        const glides = [glide("cut short"), glide("cut short", ["freeze 200 ms after the lift"])];
        expect(cutGlidesNote(glides, REPORT)).toBe(`1 glide cut short with no fault (D-270): ${REPORT}`);
    });

    it("counts several", () => {
        expect(cutGlidesNote([glide("cut short"), glide("cut short")], REPORT)).toBe(
            `2 glides cut short with no fault (D-270): ${REPORT}`
        );
    });
});
