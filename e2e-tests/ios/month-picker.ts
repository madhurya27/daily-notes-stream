/** iOS's calendar popup: the month it shows, and its arrows. */
export type MonthPicker = {
    /** The month shown, such as "September 2026", or undefined if none is. */
    shown(): Promise<string | undefined>;
    /** Taps the arrow to the month before, or after. */
    step(earlier: boolean): Promise<void>;
};

/**
 * How many times the month is read before giving up. Each read asks the device,
 * which takes about 0.2 s, so this is about 5 s.
 */
const READS = 25;

/** The most months away a date is picked. */
const MOST_STEPS = 24;

/**
 * Taps the picker's arrows until it shows `day`'s month. After each tap, waits
 * until it shows the next month: the label keeps the old month while the
 * months slide, and is briefly missing as it is replaced (2026-12-20, iPad).
 */
export async function showMonth(picker: MonthPicker, day: Date): Promise<void> {
    const month = day.toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
    let shown = await monthOtherThan(picker, undefined);
    if (!shown) throw new Error("The picker showed no month.");
    for (let steps = 0; shown !== month; steps++) {
        if (steps === MOST_STEPS) throw new Error(`The picker never showed ${month}.`);
        await picker.step(new Date(`1 ${shown} UTC`) > day);
        const next = await monthOtherThan(picker, shown);
        if (!next) throw new Error(`The picker stayed on ${shown} after a tap toward ${month}.`);
        shown = next;
    }
}

/** The month shown once there is one other than `old`, or undefined. */
async function monthOtherThan(picker: MonthPicker, old: string | undefined): Promise<string | undefined> {
    for (let read = 0; read < READS; read++) {
        const shown = await picker.shown();
        if (shown !== undefined && shown !== old) return shown;
    }
    return undefined;
}
