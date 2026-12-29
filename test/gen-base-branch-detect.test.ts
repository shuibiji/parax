/**
 * @fileoverview 验证各入口的基线探测段落和实际命令
 */
import {describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, rmSync, symlinkSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {genBaseBranchDetect} from "../scripts/resolvers/gen-base-branch-detect.ts";

describe("genBaseBranchDetect", () => {
    test.each([
        ["review", "main"],
        ["codex", "main"],
        ["ship", "release/trunk"],
    ])("%s generated command runs through a spaced installation path", (skillName, expected) => {
        const command = /```bash\n([\s\S]*?)```/.exec(genBaseBranchDetect(skillName))?.[1]?.trim();
        expect(command).toBeDefined();
        const home = mkdtempSync(join(tmpdir(), "parax-base-command-"));
        try {
            const runtime = join(home, "runtime with spaces");
            const commands = join(home, "commands");
            mkdirSync(commands);
            symlinkSync(join(import.meta.dir, ".."), runtime, process.platform === "win32" ? "junction" : "dir");
            symlinkSync(process.execPath, join(commands, "bun"));
            const result = Bun.spawnSync([Bun.which("bash")!, "-c", command!], {
                cwd: home,
                env: {HOME: home, TMPDIR: home, PATH: commands, PARAX_ROOT: runtime, SHIP_POLICY_BASE: "release/trunk",
                    CLAUDE_CONFIG_DIR: join(home, "claude"), CODEX_HOME: join(home, "codex")},
                stdout: "pipe", stderr: "pipe",
            });
            expect(result.exitCode, result.stderr.toString()).toBe(0);
            expect(result.stderr.toString()).toBe("BASE_SOURCE: fallback\n");
            expect(result.stdout.toString()).toBe(`PLATFORM: unknown\nBASE_BRANCH: ${expected}\n`);
        } finally {
            rmSync(home, {recursive: true, force: true});
        }
    });

    test("Ship uses the pre-flight policy fallback and delegates comparison refs to Step 1", () => {
        const output = genBaseBranchDetect("ship");
        const flat = output.replace(/\s+/g, " ");
        expect(output.startsWith("### Detect platform and base branch\n")).toBe(true);
        expect(flat).toContain("Use the validated `status.base` from this pre-flight as `SHIP_POLICY_BASE`");
        expect(output).toContain('bun "${PARAX_ROOT}/bin/parax-base-branch.ts" --fallback-base "$SHIP_POLICY_BASE"');
        expect(flat).toContain("If all fail, it uses the branch passed with `--fallback-base`");
        expect(flat).toContain("Use the printed `PLATFORM` for delivery");
        expect(flat).toContain("Where a delivery step takes a branch name, substitute the printed `BASE_BRANCH` for `<base>`");
        expect(flat).toContain("For Git comparisons, use the ref specified in Step 1");
    });

    test("Codex explains when to use the detected base and what happens if Git cannot resolve it", () => {
        const output = genBaseBranchDetect("codex");
        expect(output.startsWith("## Step 0.5 — Resolve the base branch")).toBe(true);
        expect(output).toContain("When a prompt uses the default base, substitute the printed `BASE_BRANCH` for `<base>`");
        expect(output).toMatch(/cannot resolve[^.\n]*,\s*it cannot compare the branches/);
    });

    test("other Skills get the lookup order, output fields, and instructions for using the base", () => {
        const output = genBaseBranchDetect("implement");
        expect(output.startsWith("## Detect platform and base branch")).toBe(true);
        const flat = output.replace(/\s+/g, " ");
        const order = [
            "current PR/MR's target branch",
            "If it gets no target, it asks for the repo's default branch",
            "`git symbolic-ref refs/remotes/origin/HEAD`",
            "`origin/main`",
            "`origin/master`",
            "If all fail, it falls back to `main`",
        ].map((step) => flat.indexOf(step));
        expect(order.every((position) => position > -1)).toBe(true);
        expect([...order].sort((a, b) => a - b)).toEqual(order);
        expect(output).toContain("`PLATFORM: github|gitlab|unknown`");
        expect(output).toContain("`BASE_BRANCH: <name>`");
        expect(flat).toContain("`BASE_BRANCH` is the bare branch name");
        expect(flat).toContain("In `git fetch origin <base>` and other commands that take a branch name, substitute the printed `BASE_BRANCH` for `<base>`");
        expect(flat).toContain("If a command already uses `origin/<base>`, replace only `<base>`");
        expect(flat).toContain("For local `git diff`, `git log`, `git merge-base`, and `git merge`, use `origin/<base>` when only the remote-tracking ref exists");
        expect(flat).toContain("`refs/remotes/origin/<base>`");
        expect(output).not.toContain("Only treat `main` as a fallback when stderr includes `BASE_SOURCE: fallback`");
        expect(output).not.toContain("If Step 0 selects `status.base`");
        const review = genBaseBranchDetect("review");
        expect(review).toContain("Only treat `main` as a fallback when stderr includes `BASE_SOURCE: fallback`");
        expect(review).toContain("If Step 0 selects `status.base`, set `BASE_BRANCH` to that selection");
    });
});
