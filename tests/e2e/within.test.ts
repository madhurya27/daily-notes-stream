import { describe, it, expect, vi, afterEach } from "vitest";
import { within } from "../../e2e-tests/ios/within";

afterEach(() => {
    vi.useRealTimers();
});

describe("within", () => {
    it("gives the work's result when it ends in time", async () => {
        await expect(within(Promise.resolve("shot"), 1000, "a screenshot")).resolves.toBe("shot");
    });

    it("fails, naming the work, when it takes longer", async () => {
        vi.useFakeTimers();
        const late = within(new Promise(() => {}), 1000, "a screenshot");
        const failed = expect(late).rejects.toThrow("a screenshot took over 1000 ms");
        await vi.advanceTimersByTimeAsync(1000);
        await failed;
    });

    it("waits the whole time before failing", async () => {
        vi.useFakeTimers();
        let settled = false;
        within(new Promise(() => {}), 1000, "a screenshot").catch(() => (settled = true));
        await vi.advanceTimersByTimeAsync(999);
        expect(settled).toBe(false);
    });

    it("stops its timer once the work ends", async () => {
        vi.useFakeTimers();
        await within(Promise.resolve(1), 1000, "a screenshot");
        expect(vi.getTimerCount()).toBe(0);
    });
});
