/** The XCUITest driver the iPhone tests install into Appium. */
export const XCUITEST_VERSION = "13.8.5";

type InstalledDrivers = Record<string, { version: string } | undefined>;

/** Whether `appium driver list --installed --json` shows the pinned driver. */
export function driverIsPinned(installed: InstalledDrivers): boolean {
    return installed.xcuitest?.version === XCUITEST_VERSION;
}
