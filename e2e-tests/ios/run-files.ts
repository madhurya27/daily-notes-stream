/**
 * What a phone run keeps, named by when it started, so a run never overwrites
 * another's.
 */
const RUNS = "test-results/ios-runs";

/** The run's report. */
export function runReport(stamp: string): string {
    return `${RUNS}/${stamp}.json`;
}

/**
 * Appium's log, which shows what was sent to the phone. Needs the stamp that
 * `playwright.ios.config.ts` sets.
 */
export function appiumLog(env: NodeJS.ProcessEnv): string {
    if (!env.RUN_STAMP) throw new Error("RUN_STAMP is not set: run with playwright.ios.config.ts.");
    return `${RUNS}/${env.RUN_STAMP}-appium.log`;
}

/** The device's CPU and memory over the run, from Instruments. */
export function activityTrace(env: NodeJS.ProcessEnv): string {
    if (!env.RUN_STAMP) throw new Error("RUN_STAMP is not set: run with playwright.ios.config.ts.");
    return `${RUNS}/${env.RUN_STAMP}-activity.trace`;
}
