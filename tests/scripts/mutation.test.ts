import { describe, it, expect } from "vitest";
import { mutationCommand } from "../../scripts/mutation.mjs";

describe("the mutation run's command", () => {
    // Utility work runs at lower clock speeds and gives way to the reader's
    // apps (D-275).
    it("runs Stryker under the utility clamp on macOS", () => {
        expect(mutationCommand("darwin", ["--force"])).toEqual([
            "taskpolicy",
            ["-c", "utility", "stryker", "run", "--force"],
        ]);
    });

    it("runs Stryker plainly where macOS's taskpolicy is missing", () => {
        expect(mutationCommand("linux", ["--force"])).toEqual(["stryker", ["run", "--force"]]);
    });
});
