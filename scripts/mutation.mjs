/**
 * Runs Stryker for `pnpm run test:mutation`. On macOS it runs under the utility
 * QoS clamp, which runs the workers at lower clock speeds and lets the
 * reader's apps go first (D-275). Uses only Node's own modules.
 */
import { spawnSync } from "child_process";
import { isMain } from "./is-main.mjs";

/** The program and arguments that run Stryker with `args` on `platform`. */
export function mutationCommand(platform, args) {
    const stryker = ["stryker", "run", ...args];
    return platform === "darwin" ? ["taskpolicy", ["-c", "utility", ...stryker]] : [stryker[0], stryker.slice(1)];
}

/** Stryker's share of the cores on `platform`. More fit under the clamp. */
export function mutationWorkers(platform) {
    return platform === "darwin" ? "60%" : "30%";
}

if (isMain(import.meta.url)) {
    const [program, args] = mutationCommand(process.platform, process.argv.slice(2));
    process.exitCode = spawnSync(program, args, { stdio: "inherit" }).status ?? 1;
}
