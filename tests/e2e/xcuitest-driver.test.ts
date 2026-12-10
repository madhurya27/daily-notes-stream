import { describe, it, expect } from "vitest";
import { driverIsPinned, XCUITEST_VERSION } from "../../e2e-tests/ios/xcuitest-driver";

describe("driverIsPinned", () => {
    it("accepts the pinned version", () => {
        expect(driverIsPinned({ xcuitest: { version: XCUITEST_VERSION } })).toBe(true);
    });

    it("rejects another version, left by an older pin", () => {
        expect(driverIsPinned({ xcuitest: { version: "12.13.3" } })).toBe(false);
    });

    it("rejects a home with no XCUITest driver", () => {
        expect(driverIsPinned({})).toBe(false);
    });
});
