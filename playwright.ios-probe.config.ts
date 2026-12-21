import { defineConfig } from "@playwright/test";
import ios from "./playwright.ios.config";

/**
 * Records the stream in the Obsidian already open on the device on USB, while
 * a person scrolls, without restarting it or opening the tests' vault.
 * IOS_DEVICE picks the device, as for test:ios; PROBE_SECONDS sets how long it
 * records (30).
 */
export default defineConfig({
    ...ios,
    testDir: "e2e-tests/ios/probe",
    testIgnore: undefined,
    // One run, in whatever way the device is turned.
    projects: [{ name: "probe" }],
    reporter: "list",
    timeout: 120_000 + Number(process.env.PROBE_SECONDS ?? 30) * 1000,
});
