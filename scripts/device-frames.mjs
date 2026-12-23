/**
 * Shows a screenshot as the device it was taken on: in a window with rounded
 * corners and a thin edge (D-126), or in a phone (D-161), each with a soft
 * shadow on a transparent page. The README's screenshots and both recordings
 * use them, and the directory's images use the phone.
 */
import { webkit } from "@playwright/test";
import { readFileSync, writeFileSync } from "fs";

/**
 * Space around the device, in CSS pixels. The shadow's drop and blur together
 * fill it below the device, so the shadow fades out before the image ends.
 */
export const PAD = 24;
const DROP = 6;

/** @param {number} pad */
function shadow(pad) {
    const drop = Math.round((pad * DROP) / PAD);
    return `0 ${drop}px ${pad - drop}px rgba(60, 40, 20, 0.18)`;
}

/**
 * The phone's edge around its screen, in CSS pixels: a little thinner than the
 * iPhone 18 Pro's 9, so the screen stands out. Apple gives it as 71.9 mm wide,
 * with a screen 1206 px wide at 460 ppi, 66.6 mm: 2.65 mm on each side.
 */
const EDGE = 8;

/**
 * Room above the phone in its recording, which the README shows at half its
 * size: as far down as the desktop recording's window starts, below the room
 * for its shadow.
 */
const RECORDING_TOP = 2 * PAD;

/** The phone body's color, as CSS and as red, green and blue. */
const BODY = "#1d1b1a";
const BODY_RGB = [0x1d, 0x1b, 0x1a];
/** The screen's corner radius, in CSS pixels. */
const CORNER = 36;
/** The phone's screen in CSS pixels: the screenshot's shape, 402 by 874. */
export const PHONE_SCREEN = { width: 226, height: (226 * 874) / 402 };

/**
 * `px`, a length on the directory's phone, on a phone with a screen `width`
 * CSS pixels wide, rounded to a whole pixel.
 * @param {number} px
 * @param {{ width: number }} screen
 */
function scaled(px, { width }) {
    return Math.round((px * width) / PHONE_SCREEN.width);
}

/**
 * The phone's body, screen and camera cutout, for a screen `width` by `height`
 * CSS pixels. Each length grows with the screen, and the edge is a whole
 * number of pixels, so the screenshot starts on a whole pixel.
 * @param {{ width: number, height: number }} screen
 */
function phoneStyle(screen) {
    const { width, height } = screen;
    const size = (/** @type {number} */ px) => scaled(px, screen);
    return `
.phone { width: fit-content; border-radius: ${size(CORNER + EDGE)}px; padding: ${size(EDGE)}px; background: ${BODY}; }
.screen { width: ${width}px; height: ${height}px; border-radius: ${size(CORNER)}px; overflow: hidden; position: relative; }
.screen img { width: 100%; height: 100%; display: block; }
.island { position: absolute; top: ${size(9)}px; left: 50%; transform: translateX(-50%); width: ${size(76)}px; height: ${size(22)}px; border-radius: ${size(11)}px; background: #000; }
`;
}

/** The phone's body, screen and camera cutout, at the directory's size. */
export const PHONE_STYLE = phoneStyle(PHONE_SCREEN);

/** @param {string} src */
export function phoneHtml(src) {
    return `<div class="phone"><div class="screen"><img src="${src}" decoding="sync"><div class="island"></div></div></div>`;
}

/**
 * A page that shows a screenshot in a device, or two in a pair, `width` by
 * `height` CSS pixels with the space for its shadow. With an `outline` color,
 * the device's half see-through edge is made hard in that color
 * (`hardenOutline`).
 * @typedef {{ width: number, height: number, html: (...srcs: string[]) => string, outline?: number[] }} Look
 */

/**
 * @param {string} padding the CSS padding around the device
 * @param {string} style
 * @param {string} device
 */
function page(padding, style, device) {
    return `<!doctype html><style>
* { margin: 0; box-sizing: border-box; }
body { padding: ${padding}; background: transparent; }
${style}
</style>${device}`;
}

/**
 * The phone, around a screen `width` by `height` CSS pixels, with `pad` CSS
 * pixels around it, and a shadow that fills them if there are any.
 * @param {{ width: number, height: number }} screen
 * @param {number} pad
 * @returns {Look}
 */
function phoneOnPage(screen, pad) {
    const edge = scaled(EDGE, screen);
    const shadowed = pad > 0 ? `.phone { box-shadow: ${shadow(pad)}; }` : "";
    return {
        width: screen.width + 2 * edge + 2 * pad,
        height: Math.ceil(screen.height + 2 * edge + 2 * pad),
        html: (src) => page(`${pad}px`, `${phoneStyle(screen)}${shadowed}`, phoneHtml(src)),
    };
}

/**
 * The phone with its shadow, around a screen `width` by `height` CSS pixels.
 * @param {{ width: number, height: number }} [screen]
 */
export function phoneLook(screen = PHONE_SCREEN) {
    return phoneOnPage(screen, scaled(PAD, screen));
}

/**
 * Two phones beside each other, each as in `phoneLook`, with a screenshot each.
 * @returns {Look}
 */
export function phonePairLook() {
    const { width, height, html } = phoneLook();
    const pair = `body { display: flex; gap: ${2 * PAD}px; }`;
    return {
        width: 2 * width,
        height,
        html: (first, second) => `${html(first)}${phoneHtml(second)}<style>${pair}</style>`,
    };
}

/**
 * The phone alone, for a lossy recording: there, the body's dark color bleeds
 * into a see-through shadow where the rectangle of each frame pokes past the
 * phone's corners. Its outline is hard: lossy frames make some half
 * see-through pixels more solid, which then stick out of the curve. At the
 * recording's own frame size and a scale of 1, each frame is copied pixel for
 * pixel, with no blur.
 * @param {{ width: number, height: number }} screen
 * @returns {Look}
 */
export function phoneLookUnshadowed(screen) {
    const phone = phoneOnPage(screen, 0);
    return {
        width: phone.width,
        height: RECORDING_TOP + phone.height,
        html: (src) => page(`${RECORDING_TOP}px 0 0`, phoneStyle(screen), phoneHtml(src)),
        outline: BODY_RGB,
    };
}

/**
 * Makes each half see-through pixel of `data`, RGBA pixels, solid in `color`
 * if it is at least half solid, or else see-through.
 *
 * It runs in a browser page too, so it uses nothing from outside itself.
 * @param {Uint8ClampedArray} data
 * @param {number[]} color
 */
export function hardenOutline(data, color) {
    for (let i = 0; i < data.length; i += 4) {
        const alpha = data[i + 3];
        if (alpha === 0 || alpha === 255) continue;
        const solid = alpha >= 128;
        data[i] = solid ? color[0] : 0;
        data[i + 1] = solid ? color[1] : 0;
        data[i + 2] = solid ? color[2] : 0;
        data[i + 3] = solid ? 255 : 0;
    }
}

/**
 * A window the size of a screenshot `width` by `height` CSS pixels.
 * @param {{ width: number, height: number }} size
 * @returns {Look}
 */
export function windowLook({ width, height }) {
    const style = `.window {
    width: ${width}px; height: ${height}px; border-radius: 12px; overflow: hidden;
    box-shadow: ${shadow(PAD)}, 0 0 0 1px rgba(60, 40, 20, 0.14);
}
.window img { display: block; width: 100%; }`;
    return {
        width: width + 2 * PAD,
        height: height + 2 * PAD,
        html: (src) => page(`${PAD}px`, style, `<div class="window"><img src="${src}" decoding="sync"></div>`),
    };
}

/**
 * A PNG's size in pixels, from its header.
 * @param {Buffer} png
 */
export function pngSize(png) {
    return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

/**
 * `png` with a hard outline in `color`, drawn on `tab`'s canvas by its
 * `hardenOutline`. Its pixels end up solid or see-through, which a canvas
 * keeps exactly.
 * @param {import("@playwright/test").Page} tab
 * @param {Buffer} png
 * @param {number[]} color
 */
async function hardened(tab, png, color) {
    const url = await tab.evaluate(
        async ([src, color]) => {
            const image = new Image();
            image.src = src;
            await image.decode();
            const canvas = document.createElement("canvas");
            canvas.width = image.naturalWidth;
            canvas.height = image.naturalHeight;
            const context = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d"));
            context.drawImage(image, 0, 0);
            const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
            /** @type {any} */ (window).hardenOutline(pixels.data, color);
            context.putImageData(pixels, 0, 0);
            return canvas.toDataURL("image/png");
        },
        /** @type {[string, number[]]} */ ([`data:image/png;base64,${png.toString("base64")}`, color])
    );
    return Buffer.from(url.slice(url.indexOf(",") + 1), "base64");
}

/**
 * Writes the `raws`, one screenshot for each device in `look`, to their `out`
 * PNG, at `scale` image pixels to a CSS pixel, on one WebKit page.
 * @param {Look} look
 * @param {{ raws: string[], out: string }[]} images
 * @param {number} scale
 */
export async function frameImages(look, images, scale) {
    const browser = await webkit.launch();
    try {
        const tab = await browser.newPage({
            viewport: { width: look.width, height: look.height },
            deviceScaleFactor: scale,
        });
        await tab.setContent(look.html("", ""));
        if (look.outline) await tab.addScriptTag({ content: `window.hardenOutline = ${hardenOutline.toString()};` });
        for (const { raws, out } of images) {
            const srcs = raws.map((raw) => `data:image/png;base64,${readFileSync(raw).toString("base64")}`);
            await tab.evaluate(async (srcs) => {
                for (const [i, src] of srcs.entries()) {
                    document.images[i].src = src;
                    await document.images[i].decode();
                }
            }, srcs);
            const shot = await tab.screenshot({ omitBackground: true });
            writeFileSync(out, look.outline ? await hardened(tab, shot, look.outline) : shot);
        }
    } finally {
        await browser.close();
    }
}
