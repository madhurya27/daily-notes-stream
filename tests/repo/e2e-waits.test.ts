import { describe, it, expect } from "vitest";
import { ESLint } from "eslint";

const eslint = new ESLint({ cwd: process.cwd() });

/** What D-279's lint says of `code`, as if it were a phone test helper. */
async function waitsFlagged(code: string): Promise<string[]> {
    const [result] = await eslint.lintText(`${code}\n`, { filePath: "e2e-tests/ios/wait-sample.ts" });
    return result!.messages.filter(({ ruleId }) => ruleId === "no-restricted-syntax").map(({ message }) => message);
}

describe("D-279's lint of waits in e2e tests", { timeout: 60_000 }, () => {
    it.each(["waitForExist", "waitForDisplayed", "waitForClickable", "waitForEnabled", "waitForStable", "waitUntil"])(
        "flags WebdriverIO's %s, which checks again and again",
        async (wait) => {
            expect(await waitsFlagged(`export async function f(el: any) { await el.${wait}(); }`)).toEqual([
                expect.stringContaining(`${wait} checks again and again`),
            ]);
        }
    );
});
