import tseslint from "typescript-eslint";
import obsidianmd from "eslint-plugin-obsidianmd";
import globals from "globals";
import { globalIgnores } from "eslint/config";
import prettier from "eslint-config-prettier/flat";
import stylistic from "@stylistic/eslint-plugin";

/**
 * Rules for code that runs inside the app: pop-out windows, mobile, and the
 * vault's config folder. Scripts and tests run in Node.
 */
const offOutsideTheApp = {
    "obsidianmd/no-nodejs-modules": "off",
    "obsidianmd/hardcoded-config-path": "off",
    "obsidianmd/prefer-window-timers": "off",
    "obsidianmd/prefer-instanceof": "off",
    // It sends `fetch` to Obsidian's `requestUrl`, which Node does not have.
    "no-restricted-globals": "off",
} as const;

/**
 * Files only checked for comment width. They run in Node or in Playwright, and
 * the full rules misfire on them: the type rules on untyped `page.evaluate`
 * code, and the rules for code that runs inside Obsidian.
 */
const commentWidthOnly = [
    "e2e-tests/**/*.ts",
    "playwright.config.ts",
    "playwright.ios.config.ts",
    "playwright.ios-explore.config.ts",
    "playwright.ios-probe.config.ts",
    "vitest.config.ts",
    "esbuild.config.mjs",
    "stryker.config.mjs",
    "eslint.config.mts",
];

/** `configs` with `commentWidthOnly` added to each one's ignores. */
const notForCommentWidthOnly = <T extends { ignores?: string[] }>(configs: T[]): T[] =>
    configs.map((config) => ({ ...config, ignores: [...(config.ignores ?? []), ...commentWidthOnly] }));

const WINDOW_APP_MESSAGE = "Use this.app.";
const VIEW_TIMER_MESSAGE = "Start a view's timers on its ViewTimers, so they end with it (D-199).";

/**
 * Syntax the code that ships may not use. A config that adds to it for some
 * files repeats it, as the later setting of a rule replaces the earlier one.
 */
const SRC_RESTRICTED_SYNTAX = [
    {
        selector: "ImportDeclaration[source.value='electron']",
        message: "Electron is desktop-only; the manifest promises mobile.",
    },
    // An empty block's height is measured while running, so custom
    // properties may be set from code (docs/DECISIONS.md, D-003).
    // An inline overflow-x may be cleared, because only !important
    // would beat it (D-172).
    {
        selector:
            "CallExpression[callee.property.name='setProperty'][callee.object.property.name='style'][arguments.0.value!=/^--/]",
        message: "Style through CSS classes; only custom properties may be set from code.",
    },
    {
        selector:
            "CallExpression[callee.property.name='removeProperty'][callee.object.property.name='style'][arguments.0.value!=/^(--|overflow-x$)/]",
        message: "Style through CSS classes; only custom properties may be set from code.",
    },
    {
        selector: "CallExpression[callee.property.name='setCssStyles']",
        message: "Style through CSS classes; only custom properties may be set from code.",
    },
    // Elements created again would pile up registrations on the
    // view. Use one listener on the container instead.
    {
        selector: "CallExpression[callee.property.name=/^(addEventListener|onClickEvent)$/]",
        message: "Register listeners through the owning component (registerDomEvent).",
    },
];

/** Waits that check again and again, or for a set time (D-279). */
const E2E_WAITS = [
    {
        selector: "MemberExpression[object.name='expect'][property.name='poll']",
        message: "expect.poll checks again and again. Wait for a signal, such as untilSettled.",
    },
    {
        selector: "MemberExpression[property.name='toPass']",
        message: "toPass checks again and again. Wait for a signal, such as untilSettled.",
    },
    {
        selector: "MemberExpression[property.name='waitForFunction']",
        message: "waitForFunction checks again and again. Wait for a signal, such as untilSettled.",
    },
    {
        selector: "MemberExpression[property.name='waitForTimeout']",
        message: "waitForTimeout waits for a set time. Wait for a signal, such as untilSettled.",
    },
    {
        selector: "NewExpression[callee.name='Promise'] CallExpression[callee.name='setTimeout']",
        message: "A promise around setTimeout waits for a set time. Wait for a signal, such as untilSettled.",
    },
    ...["waitForExist", "waitForDisplayed", "waitForClickable", "waitForEnabled", "waitForStable", "waitUntil"].map(
        (wait) => ({
            selector: `MemberExpression[property.name='${wait}']`,
            message: `WebdriverIO's ${wait} checks again and again. Wait for a signal, such as the phone's untilPage.`,
        })
    ),
];

/** Signals that a helper in e2e-tests/obsidian.ts already waits on. */
const E2E_HELPER_SIGNALS = [
    {
        selector: "CallExpression[callee.property.name='saveSettings']",
        message: "Change the plugin's settings with setPluginSettings or untilSettingsSaved from ./obsidian.",
    },
    {
        selector: "CallExpression[callee.property.name='on'][arguments.0.value='raw']",
        message: "Wait for a config file's write with untilConfigWritten from ./obsidian.",
    },
    {
        selector: "CallExpression[callee.property.name='on'][arguments.0.value='resolve']",
        message: "Wait for links to resolve with createNotes or untilIndexed from ./obsidian.",
    },
    {
        selector: "MemberExpression[property.name='onCleanCache']",
        message: "Wait for Obsidian's index with untilIndexed from ./obsidian.",
    },
    {
        selector: "CallExpression[callee.property.name='addEventListener'][arguments.0.value='scrollend']",
        message: "Wait for a smooth scroll with untilScrollEnds from ./obsidian.",
    },
    {
        selector: "CallExpression[callee.property.name='getAnimations']",
        message: "Wait for animations with untilAnimationsEnd from ./obsidian.",
    },
    {
        selector: "CallExpression[callee.property.name='activateView']",
        message: "Open the stream with openStream or untilStreamOpened from ./obsidian.",
    },
];

export default tseslint.config(
    {
        ignores: commentWidthOnly,
        languageOptions: {
            globals: {
                ...globals.browser,
            },
            parserOptions: {
                projectService: {
                    allowDefaultProject: ["eslint.config.js", "manifest.json"],
                },
                tsconfigRootDir: import.meta.dirname,
                extraFileExtensions: [".json"],
            },
        },
    },
    ...notForCommentWidthOnly(obsidianmd.configs.recommended),
    // The obsidian mock gives tests the real moment, because the plugin calls
    // Obsidian's own moment when it runs. A fake that only understood ISO would
    // pass tests that a vault dated DD-MM-YYYY fails. Only used in development:
    // `obsidian` is not bundled, so the bundle gets moment from the app.
    {
        files: ["package.json"],
        rules: { "depend/ban-dependencies": ["error", { allowed: ["moment"] }] },
    },
    // The plugin's name is a proper noun, in title case as in the manifest
    // (D-162).
    {
        files: ["src/**/*.ts"],
        rules: {
            "obsidianmd/ui/sentence-case": [
                "warn",
                { enforceCamelCaseLower: true, ignoreRegex: ["^Daily Notes Stream$"] },
            ],
        },
    },
    // Submission rules that the recommended config does not include, for the
    // code that ships.
    {
        files: ["src/**/*.ts"],
        rules: {
            "no-console": ["error", { allow: ["error"] }],
            // The global app exists for debugging and may be removed.
            "no-restricted-properties": ["error", { object: "window", property: "app", message: WINDOW_APP_MESSAGE }],
            "no-restricted-syntax": ["error", ...SRC_RESTRICTED_SYNTAX],
        },
    },
    {
        files: ["src/**/*.ts"],
        ignores: ["src/notes/moment.ts"],
        rules: {
            "no-restricted-imports": [
                "error",
                {
                    paths: [
                        {
                            name: "obsidian",
                            importNames: ["moment"],
                            message: "Import moment from src/notes/moment.ts, which the scorecard can type (D-152).",
                        },
                    ],
                },
            ],
        },
    },
    // Only NoteWindowManager.repin changes a rendered block's height, and
    // tells the scroll anchor in the same task (ADR 0013).
    {
        files: ["src/**/*.ts"],
        ignores: ["src/stream/note-window.ts"],
        rules: {
            "no-restricted-syntax": [
                "error",
                ...SRC_RESTRICTED_SYNTAX,
                {
                    selector:
                        "CallExpression[callee.property.name='setProperty'][arguments.0.value='--daily-note-pinned-height']",
                    message: "Change a rendered block's height with NoteWindowManager.repin (ADR 0013).",
                },
            ],
        },
    },
    // manifest.json, for validate-manifest. The TS parser reads it as JSON.
    // A view's timers end with it only if they start on its ViewTimers (D-199).
    // A note's own timers, in render/, end with the note's component. Memory
    // shared by all views has no view to end with.
    {
        files: ["src/stream/**/*.ts", "src/ui/**/*.ts"],
        ignores: ["src/stream/view-timers.ts", "src/stream/layout-memory.ts"],
        rules: {
            "no-restricted-properties": [
                "error",
                { object: "window", property: "app", message: WINDOW_APP_MESSAGE },
                { object: "window", property: "setTimeout", message: VIEW_TIMER_MESSAGE },
                { object: "window", property: "setInterval", message: VIEW_TIMER_MESSAGE },
            ],
            "no-restricted-globals": [
                "error",
                { name: "setTimeout", message: VIEW_TIMER_MESSAGE },
                { name: "setInterval", message: VIEW_TIMER_MESSAGE },
            ],
            "no-restricted-imports": [
                "error",
                {
                    paths: [
                        {
                            name: "obsidian",
                            importNames: ["moment"],
                            message: "Import moment from src/notes/moment.ts, which the scorecard can type (D-152).",
                        },
                        { name: "obsidian", importNames: ["debounce"], message: VIEW_TIMER_MESSAGE },
                    ],
                },
            ],
        },
    },
    {
        files: ["manifest.json"],
        languageOptions: { parser: tseslint.parser },
        plugins: { obsidianmd },
        rules: { "obsidianmd/validate-manifest": "error" },
    },
    // Node scripts, not plugin code: Node globals, and no type-aware linting to
    // set up, because they are outside every tsconfig.
    {
        files: ["scripts/**/*.mjs"],
        languageOptions: {
            globals: { ...globals.node },
            parserOptions: { projectService: false },
        },
        extends: [tseslint.configs.disableTypeChecked],
        rules: {
            ...offOutsideTheApp,
            // A script's console output is what it is for.
            "obsidianmd/rule-custom-message": "off",
        },
    },
    // Tests run in Node with vitest, never inside the app, so the rules that
    // protect the shipped plugin while it runs don't apply. unbound-method
    // misunderstands `expect(mock.method)`, which never calls the method.
    {
        files: ["tests/**/*.ts"],
        languageOptions: { globals: { ...globals.node } },
        rules: {
            ...offOutsideTheApp,
            "import/no-nodejs-modules": "off",
            "@microsoft/sdl/no-inner-html": "off",
            "no-unsanitized/property": "off",
            "no-restricted-imports": "off",
            "@typescript-eslint/no-restricted-imports": "off",
            "obsidianmd/no-global-this": "off",
            "obsidianmd/prefer-create-el": "off",
            "@typescript-eslint/unbound-method": "off",
            // Tests act as Obsidian and Bases, which set inline styles.
            "obsidianmd/no-static-styles-assignment": "off",
        },
    },
    // The fixture closes each view after its test. An open view keeps its
    // timers waiting, and one that fires after the file's jsdom is gone fails
    // the run.
    {
        files: ["tests/**/*.ts"],
        ignores: ["tests/stream-view-fixture.ts"],
        rules: {
            "no-restricted-syntax": [
                "error",
                {
                    selector: "NewExpression[callee.name='DailyNotesStreamView']",
                    message:
                        "Make a view with makeView, makeStubbedView or makeViewSetup from tests/stream-view-fixture.ts.",
                },
            ],
        },
    },
    // Turns off style rules that would conflict with Prettier.
    prettier,
    // Parsed without type information, for the comment width rule below.
    {
        files: commentWidthOnly,
        languageOptions: { parser: tseslint.parser, parserOptions: { projectService: false } },
    },
    // Obsidian saves a setting a second after `setConfig`, and can load it
    // again from the file after a test set it back. `withSetting` saves at
    // once.
    {
        files: ["e2e-tests/**/*.ts"],
        ignores: ["e2e-tests/obsidian.ts"],
        rules: {
            "no-restricted-properties": [
                "error",
                { property: "setConfig", message: "Change a setting with withSetting from ./obsidian." },
            ],
        },
    },
    // A test waits for a signal from the stream or Obsidian, not by checking
    // again and again or for a set time (D-279). A real exception disables the
    // rule on its line and says why. Outside the shared helpers, obsidian.ts
    // and ios/phone.ts, a test uses them rather than the signals they wait on.
    {
        files: ["e2e-tests/**/*.ts"],
        rules: { "no-restricted-syntax": ["error", ...E2E_WAITS] },
    },
    {
        files: ["e2e-tests/**/*.ts"],
        ignores: ["e2e-tests/obsidian.ts", "e2e-tests/settle.ts", "e2e-tests/ios/phone.ts"],
        rules: { "no-restricted-syntax": ["error", ...E2E_WAITS, ...E2E_HELPER_SIGNALS] },
    },
    // After Prettier's config, which turns max-len off. Prettier wraps code but
    // never comments, so this checks comment lines only: 80 columns, counting
    // indentation. Directive lines, JSDoc type definitions and URLs cannot
    // wrap, so they may be longer.
    {
        plugins: { "@stylistic": stylistic },
        rules: {
            "@stylistic/max-len": [
                "error",
                {
                    code: 1000,
                    comments: 80,
                    ignoreUrls: true,
                    ignorePattern: "(Stryker (disable|restore)|eslint-disable|@typedef)",
                },
            ],
        },
    },
    globalIgnores(["node_modules", "coverage", "dist", "versions.json", "main.js", ".dev"])
);
