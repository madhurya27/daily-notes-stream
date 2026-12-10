import { describe, it, expect } from "vitest";
import { moment } from "../../src/notes/moment";
import { shortDate } from "../../src/ui/header-title";

// What the header shows when "Short dates in the header" is on (D-266).
describe("shortDate", () => {
    const today = moment("2026-12-10", "YYYY-MM-DD", true);

    it("leaves out the year of a date this year", () => {
        expect(shortDate(moment("2026-09-10", "YYYY-MM-DD", true), today)).toBe("10 Sep");
    });

    it("gives the year of a date in another year", () => {
        expect(shortDate(moment("2025-09-10", "YYYY-MM-DD", true), today)).toBe("10 Sep 2025");
        expect(shortDate(moment("2027-01-02", "YYYY-MM-DD", true), today)).toBe("2 Jan 2027");
    });
});
