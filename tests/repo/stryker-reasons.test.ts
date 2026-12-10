import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "fs";
import { resolve } from "path";

const srcDir = resolve(__dirname, "../../src");

/** Each `.ts` file under src/, where Stryker mutates, with its text. */
const sources = readdirSync(srcDir, { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(".ts"))
    .map((name) => ({ name, text: readFileSync(resolve(srcDir, name), "utf8") }));

/**
 * Each `Stryker disable` comment in `text` that gives no reason after its
 * mutators, as `line: text`, so a failure names it.
 */
function withoutReason(text: string): string[] {
    return text
        .split("\n")
        .map((line, i) => `${i + 1}: ${line.trim()}`)
        .filter((line) => /\/\/ Stryker disable /.test(line) && !/\/\/ Stryker disable [^:]+: \S/.test(line));
}

// A mutant is disabled only when no test can tell it from the real code, and
// the comment says why (D-149).
describe("Stryker disable comments", () => {
    it("give a reason in src/", () => {
        expect(sources.length).toBeGreaterThan(0);
        expect(sources.flatMap(({ name, text }) => withoutReason(text).map((found) => `${name}:${found}`))).toEqual([]);
    });

    it("are found without a reason, on one line or for a block", () => {
        const text = [
            "// Stryker disable next-line BooleanLiteral",
            "// Stryker disable StringLiteral,ObjectLiteral",
            "// Stryker disable next-line BooleanLiteral: jsdom does not scroll.",
            "// Stryker restore StringLiteral",
        ].join("\n");

        expect(withoutReason(text)).toEqual([
            "1: // Stryker disable next-line BooleanLiteral",
            "2: // Stryker disable StringLiteral,ObjectLiteral",
        ]);
    });
});
