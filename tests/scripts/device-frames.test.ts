import { describe, it, expect } from "vitest";
import {
    hardenOutline,
    phoneLook,
    phoneLookUnshadowed,
    phonePairLook,
    pngSize,
    windowLook,
    PAD,
    PHONE_SCREEN,
    PHONE_STYLE,
} from "../../scripts/device-frames.mjs";

describe("phoneLook", () => {
    // The screenshots are the iPhone's whole screen, 402 by 874 points.
    it("gives the screen the screenshot's shape, so nothing is stretched", () => {
        expect(PHONE_SCREEN.height / PHONE_SCREEN.width).toBeCloseTo(874 / 402, 6);
    });

    it("leaves room for the shadow on every side of the phone", () => {
        const { width, height } = phoneLook();
        expect(width).toBe(PHONE_SCREEN.width + 2 * 8 + 2 * PAD);
        expect(height).toBe(Math.ceil(PHONE_SCREEN.height + 2 * 8 + 2 * PAD));
    });

    // The iPhone 18 Pro's edge would be 9 px; 8 lets the screen stand out.
    it("draws a thin edge, its corners parallel to the screen's", () => {
        expect(PHONE_STYLE).toContain("border-radius: 44px; padding: 8px;");
        expect(PHONE_STYLE).toContain("border-radius: 36px;");
    });

    // Resampling blurs each frame, and lossy encoding then leaves ghosts of
    // earlier frames.
    it("at a frame's own size, puts the screen on whole pixels, unscaled", () => {
        const look = phoneLook({ width: 600, height: 1305 });
        const html = look.html("frame.png");
        expect(html).toContain("width: 600px; height: 1305px;");
        expect(html).toContain("padding: 21px;");
        expect(look.width).toBe(600 + 2 * 21 + 2 * 64);
        expect(look.height).toBe(1305 + 2 * 21 + 2 * 64);
    });

    it("puts the screenshot on the phone's screen, under the camera's cutout", () => {
        const html = phoneLook().html("shot.png");
        expect(html).toMatch(
            /<div class="screen"><img src="shot.png" decoding="sync"><div class="island"><\/div><\/div>/
        );
    });
});

describe("phonePairLook", () => {
    it("puts two phones beside each other, each with its own screenshot", () => {
        const look = phonePairLook();
        expect(look.width).toBe(2 * phoneLook().width);
        expect(look.height).toBe(phoneLook().height);
        const html = look.html("light.png", "dark.png");
        expect([...html.matchAll(/<img src="([^"]+)"/g)].map(([, src]) => src)).toEqual(["light.png", "dark.png"]);
        expect(html).toContain("display: flex");
    });
});

describe("phoneLookUnshadowed", () => {
    // In a lossy recording, the body's dark color bleeds into a see-through
    // shadow, where the frames' rectangle pokes past the phone's corners.
    it("draws the phone with no shadow and no space for one", () => {
        const look = phoneLookUnshadowed({ width: 600, height: 1305 });
        expect(look.width).toBe(600 + 2 * 21);
        expect(look.html("frame.png")).not.toContain("box-shadow");
    });

    // In the README, the desktop recording's window starts below the room for
    // its shadow, about 23 px; the phone recording shows at half its size.
    it("leaves room above the phone, as much as the desktop recording shows", () => {
        const look = phoneLookUnshadowed({ width: 600, height: 1305 });
        expect(look.height).toBe(48 + 1305 + 2 * 21);
        expect(look.html("frame.png")).toContain("padding: 48px 0 0;");
    });

    // A lossy recording makes some half see-through pixels more solid, so they
    // stick out of the curve.
    it("asks for a hard outline in the body's color", () => {
        const look = phoneLookUnshadowed({ width: 600, height: 1305 });
        expect(look.outline).toEqual([0x1d, 0x1b, 0x1a]);
        expect(look.html("frame.png")).toContain("background: #1d1b1a;");
    });

    it("leaves the soft outline of a phone with a shadow", () => {
        expect(phoneLook().outline).toBeUndefined();
    });
});

describe("hardenOutline", () => {
    const body = [0x1d, 0x1b, 0x1a];
    const pixels = (...rgba: number[][]) => new Uint8ClampedArray(rgba.flat());

    it("makes a pixel at least half solid solid, in the body's color", () => {
        const data = pixels([10, 10, 10, 128], [200, 0, 0, 254]);
        hardenOutline(data, body);
        expect([...data]).toEqual([...body, 255, ...body, 255]);
    });

    it("makes a pixel less than half solid see-through", () => {
        const data = pixels([10, 10, 10, 127], [10, 10, 10, 1]);
        hardenOutline(data, body);
        expect([...data]).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    });

    it("leaves solid and see-through pixels as they are", () => {
        const data = pixels([250, 240, 230, 255], [5, 6, 7, 0]);
        hardenOutline(data, body);
        expect([...data]).toEqual([250, 240, 230, 255, 5, 6, 7, 0]);
    });
});

describe("windowLook", () => {
    it("leaves room for the shadow on every side of the window", () => {
        expect(windowLook({ width: 800, height: 625 })).toMatchObject({ width: 848, height: 673 });
    });

    it("draws the window at the screenshot's size", () => {
        const html = windowLook({ width: 800, height: 625 }).html("shot.png");
        expect(html).toContain("width: 800px; height: 625px");
        expect(html).toContain('<img src="shot.png" decoding="sync">');
    });
});

describe("pngSize", () => {
    it("reads the width and height from a PNG's header", () => {
        const header = Buffer.alloc(24);
        header.write("\x89PNG\r\n\x1a\n", 0, "latin1");
        header.write("IHDR", 12, "latin1");
        header.writeUInt32BE(600, 16);
        header.writeUInt32BE(1305, 20);
        expect(pngSize(header)).toEqual({ width: 600, height: 1305 });
    });
});
