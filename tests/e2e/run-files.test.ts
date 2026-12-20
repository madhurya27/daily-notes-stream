import { describe, it, expect } from "vitest";
import { appiumLog, runReport } from "../../e2e-tests/ios/run-files";

describe("runReport", () => {
    it("names the run's report by when it started", () => {
        expect(runReport("2026-12-19T22-23-07")).toBe("test-results/ios-runs/2026-12-19T22-23-07.json");
    });
});

describe("appiumLog", () => {
    it("keeps each run's Appium log beside its report", () => {
        expect(appiumLog({ RUN_STAMP: "2026-12-19T22-23-07" })).toBe(
            "test-results/ios-runs/2026-12-19T22-23-07-appium.log"
        );
    });

    it("fails without the stamp the config sets, rather than share one log", () => {
        expect(() => appiumLog({})).toThrow(/RUN_STAMP/);
    });
});
