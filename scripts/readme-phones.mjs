/**
 * Draws the README's phone stills from the iPhone's screenshots in
 * .dev/listing/raw/, which `e2e-tests/ios/screenshots.spec.ts` takes and then
 * runs this. Run directly, it draws them again without the iPhone.
 */
import { execFileSync } from "child_process";
import { tmpdir } from "os";
import { join, resolve } from "path";
import { frameImages, phoneLook, phonePairLook } from "./device-frames.mjs";
import { isMain } from "./is-main.mjs";
import { cardWebpArgs } from "./listing-cards.mjs";

const ROOT = resolve(import.meta.dirname, "..");
const RAW = join(ROOT, ".dev", "listing", "raw");
const IMAGES = join(ROOT, "docs", "images");

/**
 * The stills, in the README's order. Two phones share one image, because the
 * plugin directory never puts two images on one line (D-309).
 */
export const README_PHONES = [
    { name: "light-dark-phone", shots: ["stream", "stream-dark"] },
    { name: "search-jump-phone", shots: ["search", "jump"] },
    { name: "collapse-mentions-phone", shots: ["collapse", "mentions"] },
    { name: "bases-phone", shots: ["bases"] },
];

/**
 * Writes each still to docs/images/ as a lossless WebP. Drawn at the iPhone's
 * own resolution: three times the phone's size in points, and over twice the
 * size the README shows it (D-161). Needs `cwebp` (`brew install webp`).
 */
export async function drawReadmePhones() {
    for (const { name, shots } of README_PHONES) {
        const out = join(tmpdir(), `${name}.png`);
        const look = shots.length === 2 ? phonePairLook() : phoneLook();
        await frameImages(look, [{ raws: shots.map((shot) => join(RAW, `${shot}-phone.png`)), out }], 3);
        execFileSync("cwebp", cardWebpArgs(out, join(IMAGES, `${name}.webp`)), {
            stdio: ["ignore", "ignore", "inherit"],
        });
    }
}

if (isMain(import.meta.url)) await drawReadmePhones();
