/**
 * Runs a `test:*` script's command and saves everything it prints to
 * `.dev/logs/<script>-<start time>.log`, still shown in the terminal (D-294).
 * Arguments go to the command, as pnpm passes them. On CI it writes no log.
 * Uses only Node's own modules.
 */
import { spawn } from "child_process";
import { appendFileSync, mkdirSync } from "fs";
import { constants } from "os";
import { stripVTControlCharacters } from "util";
import { isMain } from "./is-main.mjs";

const LOGS = ".dev/logs";

/** Runs `command` in a shell, with `args` added to its end. */
function runInShell(command, args, options) {
    return spawn("sh", ["-c", `${command} "$@"`, "sh", ...args], options);
}

/**
 * Copies `stream` to `terminal` as it comes, and to the file `log` by whole
 * lines, so a line of errors never lands inside a line of output, and a color
 * code never arrives in halves.
 */
function copyTo(terminal, log, stream) {
    let unfinished = "";
    const save = (text) => appendFileSync(log, stripVTControlCharacters(text));
    // The terminal's end can close early, as in `pnpm test | head`. The log
    // must still get the rest.
    terminal.on("error", () => {});
    stream.setEncoding("utf8");
    stream.on("data", (text) => {
        terminal.write(text);
        const lines = unfinished + text;
        const end = lines.lastIndexOf("\n") + 1;
        save(lines.slice(0, end));
        unfinished = lines.slice(end);
    });
    stream.on("end", () => save(unfinished));
}

/** Runs `command` for the script `name`, and saves what it prints. */
function runLogged(name, command, args) {
    // Playwright's configs name a run's report by the same variable.
    const stamp = process.env.RUN_STAMP ?? new Date().toISOString().slice(0, 19).replace(/:/g, "-");
    const log = `${LOGS}/${name.replaceAll(":", "-")}-${stamp}.log`;
    mkdirSync(LOGS, { recursive: true });

    const env = { ...process.env, RUN_STAMP: stamp, TEST_LOG: log };
    // The command writes to a pipe, where it would leave out its colors.
    if (process.stdout.isTTY && !process.env.NO_COLOR) env.FORCE_COLOR ??= "1";
    const child = runInShell(command, args, { env, stdio: ["inherit", "pipe", "pipe"] });
    copyTo(process.stdout, log, child.stdout);
    copyTo(process.stderr, log, child.stderr);
    // Ctrl-C reaches the command too. Wait for the last of what it prints.
    process.on("SIGINT", () => {});
    child.on("close", () => console.error(`Full output: ${log}`));
    return child;
}

function main([command, ...args]) {
    // A script that runs another, as test:ipados runs test:ios, has one log.
    const plain = process.env.CI || process.env.TEST_LOG;
    const child = plain
        ? runInShell(command, args, { stdio: "inherit" })
        : runLogged(process.env.npm_lifecycle_event ?? "test", command, args);
    child.on("close", (code, signal) => {
        process.exitCode = code ?? 128 + constants.signals[signal];
    });
}

if (isMain(import.meta.url)) main(process.argv.slice(2));
