import { defineConfig } from "@playwright/test";
import { deviceProjects } from "./e2e-tests/ios/device";
import type { DeviceOptions } from "./e2e-tests/ios/phone";
import { runReport } from "./e2e-tests/ios/run-files";

/**
 * When this run started, to the second, in a form that is safe in a file name.
 * Workers load this file again later, and take the runner's.
 */
const runStamp = (process.env.RUN_STAMP ??= new Date().toISOString().slice(0, 19).replace(/:/g, "-"));

/**
 * Obsidian on an iPhone connected by USB (ADR 0016). One phone, so one worker.
 */
export default defineConfig<DeviceOptions>({
    testDir: "e2e-tests/ios",
    // Random swipes run on their own, with test:ios:explore (D-216), and the
    // probe of a person's own Obsidian with probe:ios. The tests of the test
    // tools run with test:ios:harness (D-292).
    testIgnore: ["explore/**", "probe/**", ...(process.env.IOS_HARNESS === "1" ? [] : ["harness.spec.ts"])],
    globalSetup: "./e2e-tests/ios/global-setup.ts",
    workers: 1,
    // A run stops at its first failure. --max-failures=0 keeps going, for a
    // full report.
    maxFailures: 1,
    // A session starts WebDriverAgent on the phone, and flicks wait until their
    // scrolling ends.
    timeout: 180_000,
    expect: { timeout: 15_000 },
    // Its own for each run, as in playwright.config.ts.
    outputDir: `test-results/ios-artifacts/${runStamp}`,
    projects: deviceProjects(process.env),
    reporter: [
        ["list"],
        ["json", { outputFile: runReport(runStamp) }],
        // Glides iOS cut short, which no test fails on (D-270).
        ["./e2e-tests/ios/cut-report.ts", { report: runReport(runStamp) }],
    ],
});
