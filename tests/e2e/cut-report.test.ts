import { describe, it, expect } from "vitest";
import { cutGlidesNote } from "../../e2e-tests/ios/cut-report";

const glide = (ending: string, { faults = [] as string[], tasksLogged = false } = {}) => ({
    ending,
    faults,
    tasksLogged,
});
const REPORT = "test-results/ios-runs/run.json";

describe("cutGlidesNote", () => {
    it("says nothing when no glide was cut short", () => {
        expect(cutGlidesNote([glide("slowed"), glide("at an edge")], REPORT)).toBeNull();
    });

    it("counts only cuts without a fault, which no test explains", () => {
        const glides = [glide("cut short"), glide("cut short", { faults: ["freeze 200 ms after the lift"] })];
        expect(cutGlidesNote(glides, REPORT)).toBe(
            `1 glide cut short with no fault, 0 with a task log (D-270): ${REPORT}`
        );
    });

    it("counts the cuts in runs that logged tasks", () => {
        const glides = [glide("cut short", { tasksLogged: true }), glide("cut short", { tasksLogged: true })];
        expect(cutGlidesNote(glides, REPORT)).toBe(
            `2 glides cut short with no fault, 2 with a task log (D-270): ${REPORT}`
        );
    });
});
