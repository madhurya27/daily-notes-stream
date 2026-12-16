import { describe, it, expect } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { spawnSync } from "child_process";
import { tmpdir } from "os";
import { join, resolve } from "path";
import { parse } from "yaml";

const repoRoot = resolve(__dirname, "../..");
const workflowPath = resolve(repoRoot, ".github/workflows/release.yml");

interface Step {
    uses?: string;
    run?: string;
    with?: Record<string, unknown>;
}
interface Workflow {
    permissions?: Record<string, string>;
    on: { push?: { tags?: string[] } };
    jobs: Record<string, { steps: Step[] }>;
}

const workflow = existsSync(workflowPath) ? (parse(readFileSync(workflowPath, "utf8")) as Workflow) : null;
const steps = () => Object.values(workflow!.jobs).flatMap((job) => job.steps);
const script = () =>
    steps()
        .map((step) => step.run ?? "")
        .join("\n");

/** The three files Obsidian's reviewers download from a release. */
const RELEASE_ASSETS = ["main.js", "manifest.json", "styles.css"];

describe("release workflow", () => {
    it("installs from the lockfile so a release matches the pinned dependencies", () => {
        expect(script()).toContain("pnpm install --frozen-lockfile");
    });

    it("builds the plugin rather than releasing whatever is committed", () => {
        expect(script()).toContain("pnpm run build");
    });

    it("attaches each release asset individually", () => {
        for (const asset of RELEASE_ASSETS) expect(script()).toContain(asset);
    });

    // Lets anyone check, with `gh attestation verify`, that a release file was
    // built here from this repo. The directory's review recommends it.
    it("attests each release asset's provenance before it releases them", () => {
        const all = steps();
        const attest = all.findIndex((step) => step.uses?.startsWith("actions/attest-build-provenance@"));
        const release = all.findIndex((step) => step.run?.includes("gh release create"));
        expect(attest, "no attestation step").toBeGreaterThanOrEqual(0);
        expect(attest).toBeLessThan(release);
        const subjects = String(all[attest]!.with?.["subject-path"]).split(/\s+/);
        expect(subjects).toEqual(expect.arrayContaining(RELEASE_ASSETS));
        expect(workflow!.permissions).toMatchObject({ "id-token": "write", attestations: "write" });
    });

    // Obsidian's review bot only catches a tag that does not match after
    // submission. The release itself should catch it first.
    describe("its check of the tag against the manifest version", () => {
        const check = () => {
            const step = Object.values(workflow!.jobs)
                .flatMap((job) => job.steps)
                .find((s) => s.run?.includes("GITHUB_REF_NAME") && s.run.includes("manifest.json"));
            expect(step, "no step checks the tag").toBeDefined();
            return step!.run!;
        };
        /** Runs the check in a folder whose manifest is at 1.2.3. */
        const runFor = (tag: string) => {
            const dir = mkdtempSync(join(tmpdir(), "release-tag-"));
            writeFileSync(join(dir, "manifest.json"), JSON.stringify({ version: "1.2.3" }));
            try {
                return spawnSync("sh", ["-c", check()], { cwd: dir, env: { ...process.env, GITHUB_REF_NAME: tag } })
                    .status;
            } finally {
                rmSync(dir, { recursive: true });
            }
        };

        it("refuses a tag that does not match", () => {
            expect(runFor("1.2.4")).not.toBe(0);
        });

        it("lets the matching tag through", () => {
            expect(runFor("1.2.3")).toBe(0);
        });
    });

    it("runs the quality gates before it builds a release", () => {
        const commands = steps().map((step) => step.run ?? "");
        const buildIndex = commands.findIndex((run) => run.includes("pnpm run build"));
        for (const gate of ["pnpm run format:check", "pnpm run lint", "pnpm run test:coverage"]) {
            const gateIndex = commands.findIndex((run) => run.includes(gate));
            expect(gateIndex, `${gate} is missing`).toBeGreaterThanOrEqual(0);
            expect(gateIndex, `${gate} runs after the build`).toBeLessThan(buildIndex);
        }
    });

    it("pins the pnpm version the setup action resolves", () => {
        // pnpm/action-setup gets no version here, so it reads
        // package.json#packageManager. Without that, the job fails at once.
        const pkg = JSON.parse(readFileSync(resolve(repoRoot, "package.json"), "utf8")) as {
            packageManager?: string;
        };
        expect(pkg.packageManager).toMatch(/^pnpm@\d+\.\d+\.\d+$/);
    });

    it("runs a Node version the pinned pnpm can start under", () => {
        // setup-node's `cache: pnpm` runs pnpm before anything else, so a Node
        // older than pnpm's minimum fails the job at setup. pnpm 11 needs Node
        // 22.13 or later, and jsdom and vitest do not support 21 and 23.
        const PNPM_NODE_FLOOR: Record<string, number> = { "11": 22 };
        const pkg = JSON.parse(readFileSync(resolve(repoRoot, "package.json"), "utf8")) as {
            packageManager: string;
        };
        const pnpmMajor = /^pnpm@(\d+)\./.exec(pkg.packageManager)?.[1];
        const floor = PNPM_NODE_FLOOR[pnpmMajor!];
        expect(floor, `no known Node floor for pnpm ${pnpmMajor}`).toBeDefined();

        const setupNode = steps().find((step) => step.uses?.startsWith("actions/setup-node@"));
        expect(Number(setupNode?.with?.["node-version"])).toBeGreaterThanOrEqual(floor!);
    });
});
