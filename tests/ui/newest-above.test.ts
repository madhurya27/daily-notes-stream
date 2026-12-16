import { describe, it, expect, beforeEach } from "vitest";
import { NewestAboveCue } from "../../src/ui/newest-above";

/** The stream's notes, newest first, and whether the newest is in sight. */
class FakeStream {
    paths: string[] = ["2026-03-14", "2026-03-13"];
    inSight = false;
    readonly source = {
        newest: () => this.paths[0] ?? null,
        indexOf: (path: string) => this.paths.indexOf(path),
        newestInSight: () => this.inSight,
    };
}

describe("NewestAboveCue", () => {
    let stream: FakeStream;
    let cue: NewestAboveCue;
    let shown: boolean[];

    beforeEach(() => {
        stream = new FakeStream();
        shown = [];
        cue = new NewestAboveCue(stream.source, (on) => shown.push(on));
        cue.start();
    });

    it("shows once a note newer than the newest arrives out of sight", () => {
        stream.paths.unshift("2026-03-15");
        cue.notesChanged();
        cue.check();
        expect(shown).toEqual([true]);
    });

    it("shows nothing when the new newest note arrives in sight", () => {
        stream.paths.unshift("2026-03-15");
        stream.inSight = true;
        cue.notesChanged();
        cue.check();
        expect(shown).toEqual([]);
    });

    it("shows nothing for a note added below the newest", () => {
        stream.paths.splice(1, 0, "2026-03-13a");
        cue.notesChanged();
        cue.check();
        expect(shown).toEqual([]);
    });

    it("shows nothing when the newest note is deleted", () => {
        stream.paths.shift();
        cue.notesChanged();
        cue.check();
        expect(shown).toEqual([]);
    });

    it("shows nothing when the newest note is renamed", () => {
        stream.paths[0] = "2026-03-14 renamed";
        cue.notesChanged();
        cue.check();
        expect(shown).toEqual([]);
    });

    it("shows nothing for the notes listed as the stream opens", () => {
        const opening = new FakeStream();
        opening.paths = [];
        const seen: boolean[] = [];
        const fresh = new NewestAboveCue(opening.source, (on) => seen.push(on));
        fresh.start();
        opening.paths = ["2026-03-14", "2026-03-13"];
        fresh.notesChanged();
        fresh.check();
        expect(seen).toEqual([]);
    });

    it("waits for a check before it shows", () => {
        stream.paths.unshift("2026-03-15");
        cue.notesChanged();
        expect(shown).toEqual([]);
    });

    it("hides once the newest note comes into sight", () => {
        stream.paths.unshift("2026-03-15");
        cue.notesChanged();
        cue.check();
        stream.inSight = true;
        cue.check();
        expect(shown).toEqual([true, false]);
    });

    it("stays hidden when the reader scrolls away from the newest after seeing it", () => {
        stream.paths.unshift("2026-03-15");
        cue.notesChanged();
        cue.check();
        stream.inSight = true;
        cue.check();
        stream.inSight = false;
        cue.check();
        expect(shown).toEqual([true, false]);
    });

    it("stays while the newest note is still out of sight", () => {
        stream.paths.unshift("2026-03-15");
        cue.notesChanged();
        cue.check();
        cue.check();
        expect(shown).toEqual([true]);
    });

    it("tells nothing when nothing changed and the newest is in sight", () => {
        stream.inSight = true;
        cue.check();
        expect(shown).toEqual([]);
    });

    it("shows again for the next new note after it hid", () => {
        stream.paths.unshift("2026-03-15");
        cue.notesChanged();
        cue.check();
        stream.inSight = true;
        cue.check();
        stream.inSight = false;
        stream.paths.unshift("2026-03-16");
        cue.notesChanged();
        cue.check();
        expect(shown).toEqual([true, false, true]);
    });
});
