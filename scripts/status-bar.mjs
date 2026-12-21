/**
 * Checks the icon right of the clock in an iPhone screenshot. While the screen
 * is recorded over USB, iOS turns on Do Not Disturb and draws its moon there,
 * but an app using location shows an arrow in its place for a while. The
 * README's phone stills, and the start of its phone recording, must show the
 * moon.
 */
import { webkit } from "@playwright/test";

/** The icon's place on the screen, in points. */
export const SLOT = { x: 84, y: 24, width: 18, height: 18 };

/** The moon, one character per point: `#` is ink. */
const MOON = [
    "..................",
    "..................",
    ".....##...........",
    "....###...........",
    "...####...........",
    "...####...........",
    "..#####...........",
    "..#####...........",
    "..#####...........",
    "..######..........",
    "..########....#...",
    "...############...",
    "...###########....",
    "....##########....",
    "......######......",
    "..................",
    "..................",
    "..................",
];

/**
 * How many points may differ from the moon: a page behind the status bar moves
 * a few of its edge points, and the arrow differs in about 60.
 */
const MOST_DIFFERENT = 8;

/**
 * Whether `slot`, the pixels of `SLOT` at `scale` pixels per point, shows the
 * moon. A point is ink when its pixels differ from the slot's top-left pixel,
 * the background, by more than half the range on average, so the moon is found
 * in both themes.
 * @param {{ data: Uint8ClampedArray, width: number }} slot
 * @param {number} scale
 */
export function showsMoon({ data, width }, scale) {
    const shade = (/** @type {number} */ x, /** @type {number} */ y) => data[(y * width + x) * 4];
    const background = shade(0, 0);
    let different = 0;
    for (let row = 0; row < SLOT.height; row++)
        for (let column = 0; column < SLOT.width; column++) {
            let ink = 0;
            for (let dy = 0; dy < scale; dy++)
                for (let dx = 0; dx < scale; dx++)
                    ink += Math.abs(shade(column * scale + dx, row * scale + dy) - background);
            const inked = ink / (scale * scale) > 128;
            if (inked !== (MOON[row][column] === "#")) different++;
        }
    return different <= MOST_DIFFERENT;
}

/**
 * Whether `png`, a screenshot at `scale` pixels per point, shows the moon. Its
 * pixels are read in WebKit.
 * @param {Buffer} png
 * @param {number} scale
 */
export async function screenshotShowsMoon(png, scale) {
    const browser = await webkit.launch();
    try {
        const page = await browser.newPage();
        const slot = await page.evaluate(
            async ({ src, box }) => {
                const image = new Image();
                image.src = src;
                await image.decode();
                const canvas = document.createElement("canvas");
                [canvas.width, canvas.height] = [box.width, box.height];
                const context = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d"));
                context.drawImage(image, -box.x, -box.y);
                return [...context.getImageData(0, 0, box.width, box.height).data];
            },
            {
                src: `data:image/png;base64,${png.toString("base64")}`,
                box: {
                    x: SLOT.x * scale,
                    y: SLOT.y * scale,
                    width: SLOT.width * scale,
                    height: SLOT.height * scale,
                },
            }
        );
        return showsMoon({ data: Uint8ClampedArray.from(slot), width: SLOT.width * scale }, scale);
    } finally {
        await browser.close();
    }
}
