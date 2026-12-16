import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "fs";
import { resolve } from "path";
import { readWorkflow, stepsOf } from "./workflow";

const repoRoot = resolve(__dirname, "../..");
const names = readdirSync(resolve(repoRoot, ".github/workflows")).filter((name) => name.endsWith(".yml"));
/** Every step of every workflow, with this repo's actions opened. */
const steps = names.flatMap((name) => Object.values(readWorkflow(name).jobs).flatMap(stepsOf));
const using = (action: string) => steps.filter((step) => step.uses?.startsWith(`${action}@`));

// Rules for every workflow, so one added later keeps them too.
describe("every workflow", () => {
    it("pins each action to a full commit SHA", () => {
        const used = steps.flatMap((step) => (step.uses && !step.uses.startsWith("./") ? [step.uses] : []));
        expect(used.length).toBeGreaterThan(0);
        for (const uses of used) expect(uses).toMatch(/@[0-9a-f]{40}$/);
    });

    it("checks the code out without leaving the token in .git/config", () => {
        expect(using("actions/checkout").length).toBeGreaterThan(0);
        for (const checkout of using("actions/checkout")) expect(checkout.with?.["persist-credentials"]).toBe(false);
    });

    // Tests type-check against @types/node, so its major must be the Node that
    // runs them. The pin check also runs a .ts file, as Node does from 23.6.
    it("runs the Node that @types/node describes", () => {
        const pkg = JSON.parse(readFileSync(resolve(repoRoot, "package.json"), "utf8")) as {
            devDependencies: Record<string, string>;
        };
        const typesMajor = /(\d+)\./.exec(pkg.devDependencies["@types/node"]!)?.[1];
        expect(using("actions/setup-node").length).toBeGreaterThan(0);
        for (const setup of using("actions/setup-node")) expect(String(setup.with?.["node-version"])).toBe(typesMajor);
    });
});
