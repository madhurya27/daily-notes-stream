import { describe, it, expect, vi } from "vitest";
import { Component } from "obsidian";

// tests/setup.ts and tests/mocks/obsidian.ts stand in for Obsidian. Each case
// here is what Obsidian 1.15.1 did when asked the same, so code that works in
// the unit tests works in Obsidian.
describe("the stand-ins for Obsidian's DOM helpers", () => {
    it("refuse a class with a space in it, as the browser does", () => {
        const el = document.createElement("div");
        expect(() => el.addClass("a b")).toThrow();
        expect(() => el.removeClass("a b")).toThrow();
    });

    it("remove a class toggled with no value given", () => {
        const el = document.createElement("div");
        el.toggleClass("on", undefined as unknown as boolean);
        expect(el.className).toBe("");
    });

    it("hear a middle click on an element's click handler", () => {
        const el = document.createElement("div");
        const handler = vi.fn();
        el.onClickEvent(handler);
        el.dispatchEvent(new MouseEvent("auxclick", { button: 1 }));
        expect(handler).toHaveBeenCalledOnce();
    });
});

describe("the stand-in for Obsidian's Component", () => {
    /** A component that logs as it loads and unloads. */
    const logged = (log: string[], name: string) =>
        Object.assign(new Component(), {
            onload: () => log.push(`${name} loads`),
            onunload: () => log.push(`${name} unloads`),
        });

    it("loads itself before its children, and unloads in the reverse order", () => {
        const log: string[] = [];
        const parent = logged(log, "parent");
        parent.addChild(logged(log, "a"));
        parent.addChild(logged(log, "b"));
        parent.register(() => log.push("cleanup 1"));
        parent.register(() => log.push("cleanup 2"));

        parent.load();
        parent.unload();

        expect(log).toEqual([
            "parent loads",
            "a loads",
            "b loads",
            "b unloads",
            "a unloads",
            "cleanup 2",
            "cleanup 1",
            "parent unloads",
        ]);
    });

    it("leaves alone a component removed that was not its child", () => {
        const log: string[] = [];
        const stranger = logged(log, "stranger");
        stranger.load();

        new Component().removeChild(stranger);

        expect(log).toEqual(["stranger loads"]);
    });
});
