import { describe, it, expect } from "vitest";
import { spawn, spawnSync } from "child_process";
import { once } from "events";
import { existsSync, mkdtempSync, readdirSync, readFileSync } from "fs";
import { tmpdir } from "os";
import { join, resolve } from "path";

const SCRIPT = resolve("scripts/test-log.mjs");
const STAMP = "2026-12-22T10-00-00";

/** Runs `command` as `pnpm run test:e2e <args>` would, in an empty folder. */
function run(
    command: string,
    { args = [], env = {} }: { args?: string[]; env?: Record<string, string | undefined> } = {}
) {
    const repo = mkdtempSync(join(tmpdir(), "test-log-"));
    const logs = join(repo, ".dev", "logs");
    const result = spawnSync(process.execPath, [SCRIPT, command, ...args], {
        cwd: repo,
        encoding: "utf8",
        // These tests may themselves run on CI, or under the script.
        env: {
            ...process.env,
            CI: undefined,
            TEST_LOG: undefined,
            RUN_STAMP: STAMP,
            npm_lifecycle_event: "test:e2e",
            ...env,
        },
    });
    const names = existsSync(logs) ? readdirSync(logs) : [];
    return { ...result, names, log: names.map((name) => readFileSync(join(logs, name), "utf8")).join("") };
}

describe("the log of a test script", () => {
    it("holds what the terminal showed, errors included", () => {
        const { stdout, stderr, log } = run("echo shown; echo failed >&2");

        expect(stdout).toBe("shown\n");
        expect(stderr).toContain("failed\n");
        expect(log.split("\n").sort()).toEqual(["", "failed", "shown"]);
    });

    it("is named by the script and the run's start, and the run says where it is", () => {
        const { names, stderr } = run("true");

        expect(names).toEqual([`test-e2e-${STAMP}.log`]);
        expect(stderr).toContain(`.dev/logs/test-e2e-${STAMP}.log`);
    });

    it("shares its time with the run's own report", () => {
        const { names, stdout } = run('echo "$RUN_STAMP"', { env: { RUN_STAMP: undefined } });

        expect(stdout).toMatch(/^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\n$/);
        expect(names).toEqual([`test-e2e-${stdout.trim()}.log`]);
    });

    it("leaves out the terminal's colors", () => {
        const { stdout, log } = run(String.raw`printf '\033[31mred\033[0m\n'`);

        expect(stdout).toBe("\u001b[31mred\u001b[0m\n");
        expect(log).toBe("red\n");
    });

    it("keeps a last line with no line break", () => {
        expect(run("printf unfinished").log).toBe("unfinished");
    });

    it("is one file, named by the outer script, when a script runs another", () => {
        const inner = `npm_lifecycle_event=test:ios "${process.execPath}" "${SCRIPT}" "echo inner"`;

        const { names, log } = run(inner, { env: { npm_lifecycle_event: "test:ipados" } });

        expect(names).toEqual([`test-ipados-${STAMP}.log`]);
        expect(log).toBe("inner\n");
    });

    it("holds what a run prints after Ctrl-C", async () => {
        const repo = mkdtempSync(join(tmpdir(), "test-log-"));
        const command = "trap 'echo stopped; exit 130' INT; echo started; while :; do sleep 0.05; done; true";
        // Ctrl-C signals the whole process group, so the run gets its own.
        const child = spawn(process.execPath, [SCRIPT, command], {
            cwd: repo,
            detached: true,
            env: { ...process.env, CI: undefined, TEST_LOG: undefined, RUN_STAMP: STAMP, npm_lifecycle_event: "test" },
        });
        await once(child.stdout, "data");
        process.kill(-child.pid!, "SIGINT");
        const [status] = (await once(child, "close")) as [number | null];

        expect(status).toBe(130);
        expect(readFileSync(join(repo, ".dev", "logs", `test-${STAMP}.log`), "utf8")).toBe("started\nstopped\n");
    });

    it("is not written on CI", () => {
        const { stdout, names } = run("echo shown", { env: { CI: "true" } });

        expect(stdout).toBe("shown\n");
        expect(names).toEqual([]);
    });
});

describe("a test script that saves a log", () => {
    it("ends with its command's exit code", () => {
        expect(run("exit 3").status).toBe(3);
    });

    it("fails when a signal stops its command", () => {
        expect(run("kill -TERM $$").status).toBe(143);
    });

    it("passes its arguments to the last command, spaces kept", () => {
        expect(run("true && printf '[%s]'", { args: ["-g", "two words"] }).stdout).toBe("[-g][two words]");
    });

    it("is every test script in package.json", () => {
        const { scripts } = JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> };

        const unlogged = Object.entries(scripts)
            .filter(([name]) => /^test(:|$)/.test(name))
            .filter(([, command]) => !command.includes("node scripts/test-log.mjs "));

        expect(unlogged).toEqual([]);
    });
});
