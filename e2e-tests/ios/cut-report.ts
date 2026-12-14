import type { Reporter, TestCase, TestResult } from "@playwright/test/reporter";

/** What a glide's attachment says about how it ended (`Phone.glide`). */
type GlideRecord = { ending: string; faults: string[]; tasksLogged?: boolean };

/**
 * A line on the glides iOS cut short with no fault in the stream, which no
 * test fails on, or null if there were none. A cut the harness makes, or one
 * the stream causes, comes with a fault.
 */
export function cutGlidesNote(glides: GlideRecord[], report: string): string | null {
    const cuts = glides.filter(({ ending, faults }) => ending === "cut short" && faults.length === 0);
    if (cuts.length === 0) return null;
    const logged = cuts.filter(({ tasksLogged }) => tasksLogged).length;
    const glide = cuts.length === 1 ? "glide" : "glides";
    return `${cuts.length} ${glide} cut short with no fault, ${logged} with a task log (D-270): ${report}`;
}

/**
 * Prints `cutGlidesNote` at the end of a run, so a cut is seen though the run
 * passes. `report` is the run's JSON report, which holds each glide.
 */
export default class CutReport implements Reporter {
    private readonly glides: GlideRecord[] = [];

    constructor(private readonly options: { report: string }) {}

    onTestEnd(_test: TestCase, result: TestResult): void {
        for (const { name, body } of result.attachments)
            if (name === "glide" && body) this.glides.push(JSON.parse(body.toString()) as GlideRecord);
    }

    onEnd(): void {
        const note = cutGlidesNote(this.glides, this.options.report);
        if (note) console.log(`\n${note}`);
    }

    printsToStdio(): boolean {
        return false;
    }
}
