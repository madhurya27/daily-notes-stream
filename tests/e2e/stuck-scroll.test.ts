import { describe, it, expect } from "vitest";
import { stuckSpans, type ProbeEvent } from "../../e2e-tests/ios/probe/stuck-scroll";

const wheel = (at: number, delta = 10, target = "div.bases-view"): ProbeEvent => ({
    at,
    kind: "wheel",
    what: target,
    delta,
});
const scroll = (at: number, top: number): ProbeEvent => ({ at, kind: "scroll", what: `${top}` });
const change = (at: number, what: string): ProbeEvent => ({ at, kind: "class", what });

describe("stuckSpans", () => {
    it("finds nothing while each wheel moves the stream", () => {
        expect(stuckSpans([wheel(0), scroll(16, 10), wheel(32), scroll(48, 20)])).toEqual([]);
    });

    it("finds wheels that go on with the stream still", () => {
        const events = [scroll(0, 100), wheel(200), wheel(300), wheel(400)];
        expect(stuckSpans(events)).toEqual([
            { from: 200, to: 400, wheels: 3, targets: ["div.bases-view"], before: [] },
        ]);
    });

    it("ignores a pause shorter than the threshold", () => {
        expect(stuckSpans([scroll(0, 100), wheel(50), wheel(100), scroll(116, 110)])).toEqual([]);
    });

    it("ignores wheels that move nothing, as at the end of a trackpad's glide", () => {
        expect(stuckSpans([scroll(0, 100), wheel(200, 0), wheel(300, 0)])).toEqual([]);
    });

    it("ends a span when the stream moves again, and starts the next after it", () => {
        const events = [scroll(0, 0), wheel(200), wheel(400), scroll(410, 5), wheel(600, 10, "p"), wheel(800, 10, "p")];
        expect(stuckSpans(events).map(({ from, to, targets }) => ({ from, to, targets }))).toEqual([
            { from: 200, to: 400, targets: ["div.bases-view"] },
            { from: 600, to: 800, targets: ["p"] },
        ]);
    });

    it("ignores a gesture's first wheels, before the stream starts to move", () => {
        expect(stuckSpans([scroll(0, 0), wheel(5000), wheel(5010), wheel(5020), scroll(5030, 5)])).toEqual([]);
    });

    it("finds a stall while the trackpad's glide goes on, however soon after a scroll it starts", () => {
        const events = [scroll(0, 100), wheel(10, 80), wheel(100, 70), wheel(190, 60), scroll(200, 900)];
        expect(stuckSpans(events).map(({ from, to }) => ({ from, to }))).toEqual([{ from: 10, to: 190 }]);
    });

    it("names each target once", () => {
        const events = [scroll(0, 0), wheel(200, 10, "a"), wheel(300, 10, "b"), wheel(400, 10, "a")];
        expect(stuckSpans(events)[0]!.targets).toEqual(["a", "b"]);
    });

    it("keeps what changed in the 500 ms before a span, not earlier", () => {
        const events = [change(0, "too early"), scroll(10, 0), change(600, "a Base drew"), wheel(700), wheel(900)];
        expect(stuckSpans(events)[0]!.before).toEqual([change(600, "a Base drew")]);
    });

    it("counts a span from its first wheel, so one lone wheel is not a span", () => {
        expect(stuckSpans([scroll(0, 0), wheel(500)])).toEqual([]);
    });
});
