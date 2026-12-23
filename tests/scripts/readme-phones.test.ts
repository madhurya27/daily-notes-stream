import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "fs";
import { resolve } from "path";
import { README_PHONES } from "../../scripts/readme-phones.mjs";

const root = resolve(import.meta.dirname, "..", "..");
const readme = readFileSync(resolve(root, "README.md"), "utf8");

describe("README_PHONES", () => {
    // The recording is made by another script.
    it("makes every phone still the README shows, and no other", () => {
        const shown = [...readme.matchAll(/docs\/images\/([\w-]+-phone\.webp)/g)].map(([, name]) => name);
        const made = README_PHONES.map(({ name }) => `${name}.webp`);
        expect(shown.filter((name) => name !== "demo-phone.webp")).toEqual(made);
        for (const name of made) expect(existsSync(resolve(root, "docs", "images", name)), name).toBe(true);
    });

    it("shows one phone or two in an image", () => {
        for (const { name, shots } of README_PHONES) expect([1, 2], name).toContain(shots.length);
    });
});
