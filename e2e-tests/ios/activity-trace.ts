import { spawn } from "child_process";

/**
 * How long Instruments may take to start recording, and to save once stopped.
 */
const START_MS = 60_000;
const SAVE_MS = 120_000;

/**
 * Records the CPU and memory of the device and of each of its processes, about
 * once a second, with Instruments' Activity Monitor, into `output` (a
 * `.trace`). Resolves once the recording has started, with a function that
 * stops it and resolves once the file is saved. So a glide cut in a streak can
 * be compared with what the device was doing.
 */
export async function startActivityTrace(udid: string, output: string): Promise<() => Promise<void>> {
    const xctrace = spawn(
        "xcrun",
        [
            "xctrace",
            "record",
            "--template",
            "Activity Monitor",
            "--device",
            udid,
            "--all-processes",
            "--output",
            output,
        ],
        { stdio: ["ignore", "pipe", "pipe"] }
    );
    let said = "";
    const exited = new Promise<number | null>((resolve) => xctrace.on("exit", resolve));
    // Stopped if it never starts, which ends the wait below with an error.
    const guard = setTimeout(() => xctrace.kill("SIGKILL"), START_MS);
    await new Promise<void>((started, failed) => {
        const hear = (chunk: Buffer) => {
            said += chunk.toString();
            if (said.includes("Ctrl-C to stop")) started();
        };
        xctrace.stdout.on("data", hear);
        xctrace.stderr.on("data", hear);
        void exited.then((code) => failed(new Error(`Instruments stopped with ${code}: ${said}`)));
    }).finally(() => clearTimeout(guard));
    return async () => {
        // Ctrl-C, which saves the recording.
        xctrace.kill("SIGINT");
        const timer = setTimeout(() => xctrace.kill("SIGKILL"), SAVE_MS);
        await exited;
        clearTimeout(timer);
    };
}
