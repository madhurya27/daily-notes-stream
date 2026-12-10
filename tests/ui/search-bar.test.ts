import { describe, it, expect, beforeEach, afterEach, vi, type Mock } from "vitest";
import { Component } from "obsidian";
import { SearchBar, SEARCH_DEBOUNCE_MS } from "../../src/ui/search-bar";
import { ViewTimers } from "../../src/stream/view-timers";

describe("SearchBar", () => {
    let actions: {
        search: Mock<(query: string) => void>;
        next: Mock<() => Promise<void>>;
        previous: Mock<() => Promise<void>>;
        close: Mock<() => void>;
    };
    let bar: SearchBar;
    let input: HTMLInputElement;
    let component: Component;

    /** Reports the sizes a test gives it, for what it observes. */
    class FakeResizeObserver {
        static made: FakeResizeObserver[] = [];
        static get last() {
            return FakeResizeObserver.made.at(-1);
        }
        readonly observed = new Set<Element>();
        constructor(readonly callback: ResizeObserverCallback) {
            FakeResizeObserver.made.push(this);
        }
        observe(el: Element) {
            this.observed.add(el);
        }
        disconnect() {
            this.observed.clear();
        }
    }
    const resized = (el: Element, width: number) => {
        el.getBoundingClientRect = () => ({ width }) as DOMRect;
        const observer = FakeResizeObserver.last;
        if (observer?.observed.has(el)) observer.callback([], observer as unknown as ResizeObserver);
    };

    let timers: ViewTimers;

    beforeEach(() => {
        vi.useFakeTimers();
        vi.stubGlobal("ResizeObserver", FakeResizeObserver);
        FakeResizeObserver.made = [];
        actions = {
            search: vi.fn(),
            next: vi.fn(() => Promise.resolve()),
            previous: vi.fn(() => Promise.resolve()),
            close: vi.fn(),
        };
        component = new Component();
        component.load();
        timers = new ViewTimers();
        bar = new SearchBar(component, timers, actions);
        document.body.appendChild(bar.el);
        input = bar.el.querySelector("input")!;
    });

    afterEach(() => {
        bar.el.remove();
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    const press = (key: string, init: KeyboardEventInit = {}) => {
        const evt = new KeyboardEvent("keydown", { key, cancelable: true, ...init });
        input.dispatchEvent(evt);
        return evt;
    };
    const type = (text: string) => {
        input.value = text;
        input.dispatchEvent(new Event("input"));
    };
    const button = (label: string) => bar.el.querySelector<HTMLElement>(`[aria-label="${label}"]`)!;

    it("is Obsidian's own find bar, so its stylesheet draws it", () => {
        expect(bar.el.matches(".document-search-container")).toBe(true);
        expect(input.closest(".document-search-input")).not.toBeNull();
        expect(input.placeholder).toBe("Find...");
        // Obsidian's stylesheet matches the attribute, and an empty value still
        // counts as text.
        expect(input.getAttribute("type")).toBe("text");
        expect(button("Previous").dataset.icon).toBe("arrow-up");
        expect(button("Next").dataset.icon).toBe("arrow-down");
        expect(button("Exit search").dataset.icon).toBe("x");
        expect(input.closest(".document-search-container > .document-search")).not.toBeNull();
        expect(button("Next").matches(".document-search-buttons > .clickable-icon.document-search-button")).toBe(true);
        expect(
            button("Exit search").matches(".document-search-buttons > .clickable-icon.document-search-close-button")
        ).toBe(true);
    });

    it("watches nothing until it first opens", () => {
        expect(FakeResizeObserver.made).toHaveLength(0);
    });

    it("keeps room in the field for the count, as wide as it is", () => {
        const count = bar.el.querySelector(".document-search-count")!;
        const field = bar.el.querySelector<HTMLElement>(".document-search-input")!;
        bar.open();

        resized(count, 57.5);
        expect(field.style.getPropertyValue("--daily-notes-search-count-width")).toBe("57.5px");
        resized(count, 33);
        expect(field.style.getPropertyValue("--daily-notes-search-count-width")).toBe("33px");
    });

    it("watches the count with one observer, however often it opens", () => {
        bar.open();
        bar.close();
        bar.open();

        expect(FakeResizeObserver.made).toHaveLength(1);
    });

    it("stops watching the count when the view closes", () => {
        const count = bar.el.querySelector(".document-search-count")!;
        bar.open();
        expect(FakeResizeObserver.last?.observed.has(count)).toBe(true);

        component.unload();

        expect(FakeResizeObserver.last?.observed.has(count)).toBe(false);
    });

    it("closes with the view without ever having opened", () => {
        expect(() => component.unload()).not.toThrow();
    });

    it("starts closed", () => {
        expect(bar.isOpen).toBe(false);
        expect(bar.el.hasClass("is-closed")).toBe(true);
    });

    it("opens with the query focused and selected, to type over", () => {
        input.value = "milk";
        const select = vi.spyOn(input, "select");

        bar.open();

        expect(bar.isOpen).toBe(true);
        expect(bar.el.hasClass("is-closed")).toBe(false);
        expect(document.activeElement).toBe(input);
        expect(select).toHaveBeenCalled();
    });

    it("searches once typing pauses", () => {
        type("mi");
        type("milk");
        expect(actions.search).not.toHaveBeenCalled();

        vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS);

        expect(actions.search.mock.calls).toEqual([["milk"]]);
    });

    it("waits for typing to pause, not for its first key", () => {
        type("m");
        vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS - 1);
        type("mi");
        vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS - 1);
        expect(actions.search).not.toHaveBeenCalled();

        vi.advanceTimersByTime(1);
        expect(actions.search.mock.calls).toEqual([["mi"]]);
    });

    it("searches what was typed before Enter steps to the next match", () => {
        type("milk");

        const evt = press("Enter");

        expect(actions.search.mock.calls).toEqual([["milk"]]);
        expect(actions.next).toHaveBeenCalledOnce();
        expect(actions.search.mock.invocationCallOrder[0]).toBeLessThan(actions.next.mock.invocationCallOrder[0]!);
        expect(evt.defaultPrevented).toBe(true);
    });

    it("steps back on Shift+Enter", () => {
        press("Enter", { shiftKey: true });

        expect(actions.previous).toHaveBeenCalledOnce();
        expect(actions.next).not.toHaveBeenCalled();
    });

    // A held key repeats about 30 times a second, faster than a step can load
    // and scroll to its note (D-262).
    it("ignores a held Enter's repeats while its step still runs", async () => {
        let finish!: () => void;
        actions.next.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));

        press("Enter");
        const repeat = press("Enter", { repeat: true });
        finish();
        await Promise.resolve();
        press("Enter", { repeat: true });

        expect(actions.next).toHaveBeenCalledTimes(2);
        expect(repeat.defaultPrevented).toBe(true);
    });

    it("ignores a held Shift+Enter's repeats while its step still runs", () => {
        actions.previous.mockReturnValueOnce(new Promise(() => {}));

        press("Enter", { shiftKey: true });
        press("Enter", { shiftKey: true, repeat: true });

        expect(actions.previous).toHaveBeenCalledOnce();
    });

    it("ignores a held Enter's repeats while a later press's step still runs", async () => {
        let finishFirst!: () => void;
        actions.next.mockReturnValueOnce(new Promise((resolve) => (finishFirst = resolve)));
        actions.next.mockReturnValueOnce(new Promise(() => {}));

        press("Enter");
        press("Enter");
        finishFirst();
        await Promise.resolve();
        press("Enter", { repeat: true });

        expect(actions.next).toHaveBeenCalledTimes(2);
    });

    it("steps on every separate press, even while a step runs", () => {
        actions.next.mockReturnValue(new Promise(() => {}));

        press("Enter");
        press("Enter");

        expect(actions.next).toHaveBeenCalledTimes(2);
    });

    it("closes on Escape", () => {
        bar.open();

        const evt = press("Escape");

        expect(bar.isOpen).toBe(false);
        expect(actions.close).toHaveBeenCalledOnce();
        expect(evt.defaultPrevented).toBe(true);
    });

    it("leaves other keys to the input", () => {
        const evt = press("a");

        expect(evt.defaultPrevented).toBe(false);
        expect(actions.next).not.toHaveBeenCalled();
    });

    it("steps and closes from its buttons", () => {
        bar.open();

        button("Next").click();
        button("Previous").click();
        button("Exit search").click();

        expect(actions.next).toHaveBeenCalledOnce();
        expect(actions.previous).toHaveBeenCalledOnce();
        expect(actions.close).toHaveBeenCalledOnce();
        expect(bar.isOpen).toBe(false);
    });

    it("drops a search still waiting when it closes", () => {
        type("milk");

        bar.close();
        vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS);

        expect(actions.search).not.toHaveBeenCalled();
    });

    it("searches nothing as it opens with no query", () => {
        bar.open();

        expect(actions.search).not.toHaveBeenCalled();
    });

    it("re-runs the kept query when it opens again", () => {
        type("milk");
        bar.close();

        bar.open();

        expect(actions.search.mock.calls).toEqual([["milk"]]);
    });

    it("shows the count it is given", () => {
        bar.setStatus("2 / 5");

        expect(bar.el.querySelector(".document-search-count")!.textContent).toBe("2 / 5");
    });

    // A search typed just before the view closed ran on a closed view.
    it("does not search for what was typed once the view's timers end", async () => {
        bar.open();
        input.value = "Effort";
        input.dispatchEvent(new Event("input"));

        timers.cancelAll();
        await vi.runAllTimersAsync();

        expect(actions.search).not.toHaveBeenCalled();
    });
});
