import { screenshotShowsMoon } from "../../scripts/status-bar.mjs";
import type { Phone } from "./phone";

/** How long the location arrow may hide the moon before the capture fails. */
const MOON_WAIT_MS = 60_000;
const RETAKE_MS = 3_000;
/** The iPhone's screenshots have three pixels per point. */
const SCALE = 3;

/**
 * The whole screen as a PNG, once the status bar shows the Do Not Disturb moon
 * by the clock, so every README capture starts with the same icon (D-283). An
 * app using location shows its arrow there instead, for a while.
 */
export async function screenWithMoon(phone: Phone): Promise<Buffer> {
    for (const start = Date.now(); ;) {
        const screen = Buffer.from(await phone.wholeScreen(), "base64");
        if (await screenshotShowsMoon(screen, SCALE)) return screen;
        if (Date.now() - start > MOON_WAIT_MS)
            throw new Error(
                `No Do Not Disturb moon by the clock in ${MOON_WAIT_MS / 1000} s. Turn on Do Not Disturb on the phone.`
            );
        // iOS tells no one when the arrow goes.
        // eslint-disable-next-line no-restricted-syntax -- see above.
        await new Promise((resolve) => setTimeout(resolve, RETAKE_MS));
    }
}
