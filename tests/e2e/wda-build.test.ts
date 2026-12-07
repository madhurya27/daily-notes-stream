import { describe, it, expect } from "vitest";
import { buildPointingAtLog } from "../../e2e-tests/ios/wda-build";

const LOG = "/repo/.dev/wda-build.log";

describe("buildPointingAtLog", () => {
    it("names the log when the build fails, keeping the build's error", () => {
        const failed = new Error("Command failed: xcodebuild build-for-testing");

        const run = () =>
            buildPointingAtLog(LOG, () => {
                throw failed;
            });

        expect(run).toThrow(`WebDriverAgent did not build: see ${LOG}`);
        expect(run).toThrow(expect.objectContaining({ cause: failed }));
    });

    it("runs the build", () => {
        let built = false;
        buildPointingAtLog(LOG, () => {
            built = true;
        });
        expect(built).toBe(true);
    });
});
