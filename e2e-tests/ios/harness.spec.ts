import { test, expect, type FlickStart, type Phone } from "./phone";
import { longNote } from "../long-note";
import { OBSIDIAN } from "./session";

// A report says what the test ran on.
test("a test notes the device and the shape of its screen", { tag: "@portrait" }, async ({ phone }) => {
    const note = test.info().annotations.find(({ type }) => type === "screen");
    const { width, height } = await phone.run(() => ({ width: window.innerWidth, height: window.innerHeight }));

    expect(note?.description).toMatch(new RegExp(`^(iPhone|iPad) (portrait|landscape), ${width}x${height}$`));
});

// Every test fails if there is an error in Obsidian's console. These prove the
// check fails, one for each way an error can reach it.
for (const [how, cause] of [
    ["logged", () => console.error("A logged error")],
    [
        "thrown",
        () =>
            void setTimeout(() => {
                throw new Error("A thrown error");
            }),
    ],
    [
        "thrown behind a busy page",
        () => {
            setTimeout(() => {
                for (const end = performance.now() + 1000; performance.now() < end;);
            });
            setTimeout(() => {
                throw new Error("A thrown error, late");
            });
        },
    ],
    ["rejected", () => void Promise.reject(new Error("A rejected promise"))],
] as const)
    test(`an error ${how} on the phone fails the test`, async ({ phone }) => {
        test.fail();
        await phone.run(cause);
    });

// A stream that never settles must fail the test, not let it check a stream
// still moving.
test("rest fails a stream that never stops moving", async ({ phone }) => {
    await phone.openStream();
    await phone.run(() => {
        const stream = document.querySelector<HTMLElement>(".daily-notes-stream-container")!;
        let shift = 0;
        const move = () => {
            if (!stream.isConnected) return;
            stream.style.setProperty("--daily-notes-scroll-shift", `${++shift % 2}px`);
            requestAnimationFrame(move);
        };
        requestAnimationFrame(move);
    });
    try {
        await expect(phone.rest()).rejects.toThrow(/still moving/);
    } finally {
        await phone.openStream();
    }
});

// A flick that moved nothing once failed with no clue why. Whatever takes the
// touch, such as a notice over the stream, must show in the report.
test("a flick that moves nothing reports what took the touch", async ({ phone }) => {
    await phone.openStream();
    await phone.jumpTo("2026-09-12");
    await phone.run(() => {
        const cover = document.body.appendChild(document.createElement("div"));
        cover.className = "test-cover";
        Object.assign(cover.style, { position: "fixed", inset: "0", zIndex: "9999" });
    });
    try {
        await expect(phone.flick("down")).rejects.toThrow(/attached as "flick that moved nothing"/);

        const attached = test.info().attachments.find(({ name }) => name === "flick that moved nothing");
        const record = JSON.parse(attached!.body!.toString()) as {
            under: string;
            touches: { type: string; target: string }[];
            scrolls: number;
        };
        expect(record.under).toContain("test-cover");
        expect(record.touches[0]).toMatchObject({ type: "touchstart", target: expect.stringContaining("test-cover") });
        expect(record.scrolls).toBe(0);
    } finally {
        await phone.run(() => document.querySelector(".test-cover")?.remove());
    }
});

// pickDate taps no arrow: a test sets the month the picker opens on (D-216).
// One that did not fails at once, naming both months.
test("pickDate fails on a picker opened on another month", async ({ phone }) => {
    await phone.openStream();
    await phone.tapInHeader('[aria-label="Jump to date"]');
    await phone.tap(".daily-notes-jump-calendar");
    try {
        await expect(phone.pickDate("2020-01-15")).rejects.toThrow(/opened on \w+ \d{4}, not January 2020/);
    } finally {
        await phone.closePicker();
    }
});

// A failed test attaches what the page cannot show, such as a banner over
// Obsidian or the Home Screen. The fixture calls this only on a failure.
test("a failure attaches the whole screen and the app in front", async ({ phone }) => {
    await phone.attachFailure();

    const attached = (name: string) => test.info().attachments.find((a) => a.name === name);
    expect(attached("app in front at the failure")?.body?.toString()).toBe(OBSIDIAN);
    const screen = attached("screen at the failure");
    expect(screen?.contentType).toBe("image/png");
    expect(screen?.body?.subarray(1, 4).toString()).toBe("PNG");
});

// The status bar's clock changes, so two screenshots of a screen that is not
// moving would differ.
test("a screenshot leaves out the status bar", async ({ phone }) => {
    const shot = Buffer.from(await phone.screenshot(), "base64");
    const screen = await phone.run(() => window.innerHeight * window.devicePixelRatio);

    expect(shot.readUInt32BE(20), "the shot's height, in pixels").toBeLessThan(screen);
});

// Setting the scroll to the top left the anchor keeping a place from further
// down. A long newest note drew from its end and ended up about 250,000 px
// down.
test("a stream opened from deep in it is at its top, over a long newest note", async ({ phone }) => {
    const path = await phone.journalPath(0);
    const original = await phone.writeNote(path, longNote(10000));
    try {
        await phone.openStream();
        const atTop = await phone.newestOffset();
        await phone.jumpTo("2026-09-10");

        await phone.openStream();

        expect(await phone.scrollTop()).toBe(0);
        expect(await phone.newestOffset()).toBe(atTop);
    } finally {
        await phone.restoreNote(path, original);
    }
});

// The follower checks every scrolling test. A recording showed this jump, and
// no jump where a glide that owes stops (jump.spec.ts).
for (const at of ["middle", "top"] as const)
    test(`the reader's follower at the pane's ${at} reports a note above growing mid-glide, unshifted`, async ({
        phone,
    }) => {
        await phone.openStream();
        await phone.scrollBy(3000);
        await phone.followReader({ at });
        await phone.run(() => {
            const pane = document.querySelector(".daily-notes-stream-container")!.parentElement!;
            let heard = 0;
            // A pinned block's size is not observed, so the anchor never hears
            // about it (ADR 0013).
            const grow = () => {
                if (++heard < 5) return;
                pane.removeEventListener("scroll", grow);
                const paneTop = window.visibleTop(pane);
                const above = [...pane.querySelectorAll<HTMLElement>(".daily-note-block.is-pinned")].find(
                    (block) => block.getBoundingClientRect().bottom < paneTop
                )!;
                const height = parseFloat(above.style.getPropertyValue("--daily-note-pinned-height"));
                above.style.setProperty("--daily-note-pinned-height", `${height + 300}px`);
            };
            pane.addEventListener("scroll", grow);
        });

        await phone.flick("up");

        const { drifts } = await phone.stopFollowing();
        expect(
            drifts.filter((drift) => Math.abs(drift - 300) <= 1).length,
            `drifts: ${drifts.join(", ")}`
        ).toBeGreaterThan(0);
    });

// A size change above can cancel what the anchor owes. The shift drops to 0
// with nothing written to the scroll, and the text moves only with the scroll.
// This scrolls up the stream, because a step in the other direction, or none,
// can pass as one the stream set (`written`).
test("the reader's follower reports no drift when a size change above cancels the shift mid-scroll", async ({
    phone,
}) => {
    await phone.openStream();
    await phone.scrollBy(6000);
    await phone.followReader();

    const shifts = await phone.runAsync(async () => {
        const stream = document.querySelector<HTMLElement>(".daily-notes-stream-container")!;
        const pane = stream.parentElement!;
        const paneTop = window.visibleTop(pane);
        const above = [...stream.querySelectorAll<HTMLElement>(".daily-note-block.is-pinned")]
            .filter((block) => block.getBoundingClientRect().bottom < paneTop)
            .at(-1)!;
        const { anchor } = window.app.workspace.getLeavesOfType("daily-notes-stream-view")[0]!.view.stream.window;
        const scrollUp = async () => {
            for (let frames = 0; frames < 5; frames++) {
                await new Promise(requestAnimationFrame);
                pane.scrollTop -= 10;
            }
        };
        const resizeBy = (change: number) => {
            const height = parseFloat(above.style.getPropertyValue("--daily-note-pinned-height"));
            above.style.setProperty("--daily-note-pinned-height", `${height + change}px`);
            anchor.resized();
            return stream.style.getPropertyValue("--daily-notes-scroll-shift");
        };
        await scrollUp();
        const owing = resizeBy(60);
        await scrollUp();
        const cancelled = resizeBy(-60);
        await scrollUp();
        await new Promise(requestAnimationFrame);
        return [owing, cancelled];
    });

    const { drifts } = await phone.stopFollowing();
    expect(parseFloat(shifts[0]!)).toBeCloseTo(-60);
    expect(shifts[1]).toBe("");
    expect(Math.max(...drifts.map(Math.abs)), `drifts: ${drifts.join(", ")}`).toBeLessThan(5);
});

// Text under two Bases moves when either changes size, and a Base has to move
// what is below it. The Base further up moves the nearer one without changing
// its size.
test("the reader's follower counts a change in any Base on screen above its text as no drift", async ({ phone }) => {
    await phone.openStream();
    await phone.run(() => {
        const content = document.querySelector(".daily-note-block:not(.is-unloaded) .daily-note-content")!;
        const base = (height: number) => {
            const el = document.createElement("div");
            el.className = "daily-note-base";
            el.style.height = `${height}px`;
            return el;
        };
        const further = base(100);
        content.prepend(further, base(60));
        (window as unknown as { furtherBase: HTMLElement }).furtherBase = further;
    });
    await phone.followReader();

    await phone.runAsync(async () => {
        (window as unknown as { furtherBase: HTMLElement }).furtherBase.style.height = "40px";
        for (let frames = 0; frames < 5; frames++) await new Promise(requestAnimationFrame);
    });

    const { drifts, moves } = await phone.stopFollowing();
    expect(moves.at(-1), "the text moved with the Base").toBe(-60);
    expect(Math.max(...drifts.map(Math.abs)), `drifts: ${drifts.join(", ")}`).toBeLessThan(5);
});

// A glide can bring a Base on screen in the same read that it grows, as Bases
// draws its rows. It was above the pane at the read before, and it still moves
// what is below it.
test("the reader's follower counts a Base that grows as it comes on screen as no drift", async ({ phone }) => {
    await phone.openStream();
    await phone.scrollBy(6000);
    const placed = await phone.runAsync(async () => {
        const stream = document.querySelector<HTMLElement>(".daily-notes-stream-container")!;
        const pane = stream.parentElement!;
        const paneTop = window.visibleTop(pane);
        const block = [...stream.querySelectorAll<HTMLElement>(".daily-note-block.is-pinned")].find(
            (note) => note.getBoundingClientRect().height > 800
        )!;
        pane.scrollTop += block.getBoundingClientRect().top - paneTop + 500;
        for (let frames = 0; frames < 30; frames++) await new Promise(requestAnimationFrame);
        const last = [...block.querySelectorAll(".daily-note-content > *")]
            .filter((el) => el.getBoundingClientRect().bottom < paneTop - 110)
            .at(-1)!;
        const base = document.createElement("div");
        base.className = "daily-note-base";
        base.style.height = "100px";
        last.after(base);
        const pinned = parseFloat(block.style.getPropertyValue("--daily-note-pinned-height"));
        block.style.setProperty("--daily-note-pinned-height", `${pinned + 100}px`);
        const { anchor } = window.app.workspace.getLeavesOfType("daily-notes-stream-view")[0]!.view.stream.window;
        anchor.resized();
        for (let frames = 0; frames < 30; frames++) await new Promise(requestAnimationFrame);
        (window as unknown as { offScreenBase: HTMLElement }).offScreenBase = base;
        return base.getBoundingClientRect().bottom < paneTop;
    });
    expect(placed, "the Base starts above the pane").toBe(true);
    await phone.followReader();

    const bottom = await phone.runAsync(async () => {
        const base = (window as unknown as { offScreenBase: HTMLElement }).offScreenBase;
        const block = base.closest<HTMLElement>(".daily-note-block")!;
        const pane = block.closest(".daily-notes-stream-container")!.parentElement!;
        const paneTop = window.visibleTop(pane);
        const { anchor } = window.app.workspace.getLeavesOfType("daily-notes-stream-view")[0]!.view.stream.window;
        // iOS moves the scroll with no event, and a report reads the place.
        pane.scrollTop -= paneTop - base.getBoundingClientRect().bottom + 40;
        anchor.resized();
        // Now the place is in the Base, so its growth moves what is below it.
        base.style.height = "160px";
        const pinned = parseFloat(block.style.getPropertyValue("--daily-note-pinned-height"));
        block.style.setProperty("--daily-note-pinned-height", `${pinned + 60}px`);
        anchor.resized();
        for (let frames = 0; frames < 5; frames++) await new Promise(requestAnimationFrame);
        return base.getBoundingClientRect().bottom - paneTop;
    });

    const { drifts } = await phone.stopFollowing();
    expect(bottom, "the Base came on screen").toBeGreaterThan(0);
    expect(Math.max(...drifts.map(Math.abs)), `drifts: ${drifts.join(", ")}`).toBeLessThan(5);
});

// The anchor keeps the pane's top the same fraction of the way down a Base
// (D-056). So what a Base draws growing, a frame before its box does, shifts
// the whole stream.
test("the reader's follower counts the anchor keeping its fraction of a Base as no drift", async ({ phone }) => {
    await phone.openStream();
    await phone.scrollBy(6000);
    await phone.run(() => {
        const stream = document.querySelector<HTMLElement>(".daily-notes-stream-container")!;
        const pane = stream.parentElement!;
        const block = [...stream.querySelectorAll<HTMLElement>(".daily-note-block.is-pinned")].find(
            (note) => note.getBoundingClientRect().height > 800
        )!;
        pane.scrollTop += block.getBoundingClientRect().top - window.visibleTop(pane) + 500;
        (window as unknown as { tall: HTMLElement }).tall = block;
    });
    await phone.rest();
    await phone.run(() => {
        const { tall: block } = window as unknown as { tall: HTMLElement };
        const paneTop = window.visibleTop(document.querySelector(".daily-notes-stream-container")!.parentElement!);
        const first = [...block.querySelectorAll(".daily-note-content > *")].find(
            (el) => el.getBoundingClientRect().bottom > paneTop
        )!;
        const slot = document.createElement("div");
        slot.className = "daily-note-base";
        slot.style.height = "200px";
        const drawn = slot.appendChild(document.createElement("div"));
        drawn.style.height = "200px";
        first.before(slot);
        const pinned = parseFloat(block.style.getPropertyValue("--daily-note-pinned-height"));
        block.style.setProperty("--daily-note-pinned-height", `${pinned + 200}px`);
        const { anchor } = window.app.workspace.getLeavesOfType("daily-notes-stream-view")[0]!.view.stream.window;
        anchor.resized();
        (window as unknown as { slot: HTMLElement; drawnBase: HTMLElement }).slot = slot;
        (window as unknown as { slot: HTMLElement; drawnBase: HTMLElement }).drawnBase = drawn;
    });
    await phone.rest();
    await phone.run(() => {
        const { slot } = window as unknown as { slot: HTMLElement };
        const pane = document.querySelector(".daily-notes-stream-container")!.parentElement!;
        pane.scrollTop += slot.getBoundingClientRect().top - window.visibleTop(pane) + 100;
    });
    await phone.rest();
    const crossed = await phone.run(() => {
        const { slot } = window as unknown as { slot: HTMLElement };
        const paneTop = window.visibleTop(document.querySelector(".daily-notes-stream-container")!.parentElement!);
        const { top, bottom } = slot.getBoundingClientRect();
        return top < paneTop && bottom > paneTop;
    });
    expect(crossed, "the Base crosses the pane's top").toBe(true);
    await phone.followReader();

    await phone.runAsync(async () => {
        const drawn = (window as unknown as { drawnBase: HTMLElement }).drawnBase;
        drawn.style.height = "300px";
        for (let frames = 0; frames < 5; frames++) await new Promise(requestAnimationFrame);
    });

    const { drifts, moves } = await phone.stopFollowing();
    expect(Math.min(...moves), "the anchor shifted the stream").toBeLessThan(-5);
    expect(Math.max(...drifts.map(Math.abs)), `drifts: ${drifts.join(", ")}`).toBeLessThan(5);
});

// A note that is no longer drawn keeps its text in the page, hidden, and hidden
// text measures at the window's top. That is no move of the text. A spacer
// keeps its room, as a hidden run's does: when a note shrinks, the note below
// really moves, a frame later, as the note re-pins.
test("the reader's follower moves on from text that is hidden, reporting no drift", async ({ phone }) => {
    await phone.openStream();
    await phone.scrollBy(3000);
    await phone.followReader();

    await phone.runAsync(async () => {
        const text = (window as unknown as { streamReader: { text: () => HTMLElement } }).streamReader.text();
        const spacer = document.createElement("div");
        spacer.className = "daily-note-far-run";
        spacer.style.height = `${text.getBoundingClientRect().height}px`;
        spacer.style.margin = getComputedStyle(text).margin;
        text.before(spacer);
        text.style.display = "none";
        for (let frames = 0; frames < 3; frames++) await new Promise(requestAnimationFrame);
    });

    const { drifts } = await phone.stopFollowing();
    expect(Math.max(...drifts.map(Math.abs)), `drifts: ${drifts.join(", ")}`).toBeLessThan(5);
});

// Otherwise a test would pass on only the part of a glide the reader saw.
test("the reader's follower fails when it loses its text", async ({ phone }) => {
    await phone.openStream();
    await phone.followReader();
    try {
        await phone.runAsync(async () => {
            const hide = document.head.appendChild(document.createElement("style"));
            hide.id = "hide-notes";
            hide.textContent = ".daily-note-block > * { display: none !important; }";
            for (let frames = 0; frames < 3; frames++) await new Promise(requestAnimationFrame);
        });

        await expect(phone.stopFollowing()).rejects.toThrow("The reader lost its text");
    } finally {
        await phone.run(() => document.getElementById("hide-notes")?.remove());
    }
});

// To compare a cut glide's start with the starts of glides that were not cut.
test("a glide's ending comes with what the screen held as it started", async ({ phone }) => {
    await phone.openStream();
    const blocks = await phone.run(() => document.querySelectorAll(".daily-note-block").length);

    await phone.glide("up");

    const attached = test.info().attachments.find(({ name }) => name === "flick start");
    expect(attached, "no flick start attached").toBeDefined();
    const start = JSON.parse(attached!.body!.toString()) as FlickStart;
    expect(start.top).toBe(0);
    expect(start.blocks).toHaveLength(blocks);
    expect(start.blocks.some(({ rendered }) => !rendered)).toBe(true);
    expect(start.bases.some(({ rows }) => rows > 0)).toBe(true);
});

// A box that can scroll stops a glide (ADR 0008), even one that scrolls only
// for a few frames.
test("a glide records a box that could scroll for a moment", async ({ phone }) => {
    await phone.openStream();
    await phone.run(() => {
        const note = document.querySelector(".daily-note-block:not(.is-unloaded) .daily-note-content")!;
        document.addEventListener(
            "touchend",
            () =>
                requestAnimationFrame(() => {
                    const box = note.appendChild(document.createElement("div"));
                    box.className = "scroll-box-probe";
                    box.style.cssText = "overflow: auto; height: 10px";
                    requestAnimationFrame(() => requestAnimationFrame(() => box.remove()));
                }),
            { once: true }
        );
    });

    const { faults } = await phone.glide("up");

    expect(faults).toContainEqual(expect.stringContaining("a box that could scroll: div.scroll-box-probe"));
    const glides = test.info().attachments.filter(({ name }) => name === "glide");
    const { changes } = JSON.parse(glides.at(-1)!.body!.toString()) as { changes: { kind: string; what: string }[] };
    const probe = changes.filter(({ what }) => what.includes("scroll-box-probe")).map(({ kind }) => kind);
    expect(probe).toEqual(expect.arrayContaining(["scroll box", "scroll box gone"]));
});

// The stream must not set the scroll position while a glide moves (ADR 0013).
test("a glide records a write to the scroll position before it ended", async ({ phone }) => {
    await phone.openStream();
    await phone.scrollBy(3000);
    await phone.run(() => {
        const pane = document.querySelector(".daily-notes-stream-container")!.parentElement!;
        let heard = 0;
        const write = () => {
            if (++heard < 5) return;
            pane.removeEventListener("scroll", write);
            pane.scrollTop += 1;
        };
        document.addEventListener("touchend", () => pane.addEventListener("scroll", write), { once: true });
    });

    const { faults } = await phone.glide("up");

    expect(faults).toEqual([
        expect.stringMatching(/^scrollTop \d+ ms after the lift, \d+ ms after the scroll last moved$/),
    ]);
});

// The stream's own writes wait until the scroll is still (SCROLL_IDLE_MS).
test("a glide's faults leave out a write once the scroll is still", async ({ phone }) => {
    await phone.openStream();
    await phone.scrollBy(3000);
    await phone.run(() => {
        const pane = document.querySelector(".daily-notes-stream-container")!.parentElement!;
        let moved = 0;
        const heard = () => (moved = performance.now());
        document.addEventListener(
            "touchend",
            () => {
                heard();
                pane.addEventListener("scroll", heard);
                const wait = () => {
                    if (performance.now() - moved < 400) {
                        requestAnimationFrame(wait);
                        return;
                    }
                    pane.removeEventListener("scroll", heard);
                    pane.scrollTop += 1;
                };
                requestAnimationFrame(wait);
            },
            { once: true }
        );
    });

    const { faults } = await phone.glide("up");

    expect(faults).toEqual([]);
    const glides = test.info().attachments.filter(({ name }) => name === "glide");
    const { stops } = JSON.parse(glides.at(-1)!.body!.toString()) as { stops: unknown[] };
    expect(stops, "the write was recorded").toHaveLength(1);
});

// A scroll that ends while still fast, in the middle of the stream, is what
// something that stops scrolling causes (ADR 0008). Freezing the pane for a
// frame, as the stream's stop does, ends it in the same way.
test("a glide cut short mid-stream is told from one that slows to its end", async ({ phone }) => {
    await phone.openStream();
    await phone.scrollBy(3000);
    await phone.run(() => {
        const pane = document.querySelector(".daily-notes-stream-container")!.parentElement!;
        let heard = 0;
        const freeze = () => {
            if (++heard < 5) return;
            pane.removeEventListener("scroll", freeze);
            pane.classList.add("is-scroll-frozen");
            requestAnimationFrame(() => pane.classList.remove("is-scroll-frozen"));
        };
        // From the lift, so it cuts the glide, not a scroll before the stroke.
        document.addEventListener("touchend", () => pane.addEventListener("scroll", freeze), { once: true });
    });
    // Scrolls before the stroke, as a late load's can be, must not spend the
    // freeze.
    await phone.runAsync(async () => {
        const pane = document.querySelector(".daily-notes-stream-container")!.parentElement!;
        for (let i = 0; i < 5; i++) {
            pane.scrollTop += 1;
            await new Promise(requestAnimationFrame);
        }
    });

    const { ending, faults } = await phone.glide("up");

    expect(ending).toBe("cut short");
    expect(faults).toEqual([
        expect.stringMatching(/^freeze \d+ ms after the lift, \d+ ms after the scroll last moved$/),
    ]);
    // What happened around the cut is attached, to explain a cut no test made.
    const attached = test.info().attachments.find(({ name }) => name === "cut-short glide")!;
    const { events } = JSON.parse(attached.body!.toString()) as { events: { kind: string; what: string }[] };
    expect(events.map(({ kind }) => kind)).toEqual(expect.arrayContaining(["touchstart", "touchmove", "touchend"]));
    expect(events).toContainEqual(
        expect.objectContaining({ kind: "class", what: expect.stringContaining("is-scroll-frozen") })
    );
});
