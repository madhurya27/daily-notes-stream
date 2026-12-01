import { defineConfig } from "@playwright/test";
import type { MobileLayoutOptions } from "./e2e-tests/obsidian";

/**
 * When this run started, to the second, in a form that is safe in a file name.
 * Workers load this file again later, and take the runner's.
 */
const runStamp = (process.env.RUN_STAMP ??= new Date().toISOString().slice(0, 19).replace(/:/g, "-"));

export default defineConfig<MobileLayoutOptions>({
    testDir: "e2e-tests",
    // A phone, not Obsidian on this Mac. See playwright.ios.config.ts.
    testIgnore: "ios/**",
    globalSetup: "./e2e-tests/global-setup.ts",
    // One Obsidian copy and vault for each of these, kept for the whole run
    // (D-196). More workers would not get enough CPU.
    workers: 4,
    // A run stops at its first failure. --max-failures=0 keeps going, for a
    // full report.
    maxFailures: 1,
    // On CI, a failed test runs once more, and CI warns of each that passed
    // only then. Temporary (D-233, docs/TODO.md).
    retries: process.env.CI ? 1 : 0,
    fullyParallel: true,
    timeout: 60_000,
    expect: { timeout: 15_000 },
    // Playwright empties outputDir at the start of every run, so each run has
    // its own, named like its report. A failure's traces stay until deleted.
    outputDir: `test-results/artifacts/${runStamp}`,
    reporter: [["list"], ["json", { outputFile: `test-results/runs/${runStamp}.json` }]],
    use: { trace: "retain-on-failure" },
    // Every test runs twice. Obsidian's mobile stylesheet and phone layout are
    // different enough that a rule can be right in one and wrong in the other.
    // The projects share the copies of Obsidian, which switch layout between
    // them.
    projects: [
        { name: "desktop", use: { mobileLayout: false } },
        { name: "mobile", use: { mobileLayout: true } },
    ],
});
