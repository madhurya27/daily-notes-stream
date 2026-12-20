/**
 * The Obsidian app object the page puts on window. Its type is loose on
 * purpose.
 */
declare global {
    interface Window {
        app: any;
        /** The moment.js that Obsidian includes and makes available. */
        moment: any;
        /** Obsidian's Electron bridge. The tests hide the window through it. */
        electron: any;
        /** Obsidian's Notice class, which the page makes global. */
        Notice: any;
        /**
         * The stream's place as history.spec reads it, defined by its
         * `measurePlaces`.
         */
        streamPlace?: () => string | undefined;
        /**
         * Each place the stream shows, frame by frame, until it stops changing
         * or until `deadline`. Also defined by `measurePlaces`.
         */
        streamPlaces?: (deadline: number) => Promise<string[]>;
        /**
         * The top of what shows of the stream's pane, below a phone's floating
         * header (D-249). Defined by `openStream`.
         */
        visibleTop: (pane: Element) => number;
        /** Obsidian's `Platform`, put here by `phoneAs`. */
        obsidianPlatform?: { isIosApp: boolean };
        /**
         * Resolves once Obsidian has read the Daily notes settings again. Set
         * by `setDailyNotesConfig`.
         */
        dailyNotesReread?: Promise<void>;
        /** Resolves once a leaf has opened a note. Set by `untilOpened`. */
        noteOpened?: Promise<void>;
        /**
         * Resolves once the stream view has heard a resize. Set by
         * `resizeStream`.
         */
        streamResized?: Promise<void>;
        /**
         * Resolves once a smooth scroll has ended. Set by `untilScrollEnds`.
         */
        scrollEnded?: Promise<void>;
        /**
         * Resolves once Obsidian reports a write to a file in the config
         * folder. Set by `untilConfigWritten`.
         */
        configWritten?: Promise<void>;
        /** Resolves once a stream has opened. Set by `untilStreamOpened`. */
        streamOpened?: Promise<void>;
    }
}
export {};
