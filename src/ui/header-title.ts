import type { Moment } from "../notes/moment";

/**
 * A note's date as the header shows it when "Short dates in the header" is on
 * (D-266): day and month, and the year only when it is not `today`'s. Month
 * names follow Obsidian's language.
 */
export function shortDate(date: Moment, today: Moment): string {
    return date.format(date.format("YYYY") === today.format("YYYY") ? "D MMM" : "D MMM YYYY");
}
