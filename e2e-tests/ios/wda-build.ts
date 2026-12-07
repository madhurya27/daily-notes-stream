/**
 * Runs `build`, whose output goes to `log`. If it fails, the error names the
 * log: the build's own error only says that xcodebuild failed, and the reason,
 * such as no Apple account in Xcode, is in the log.
 */
export function buildPointingAtLog(log: string, build: () => void): void {
    try {
        build();
    } catch (error) {
        throw new Error(`WebDriverAgent did not build: see ${log}`, { cause: error });
    }
}
