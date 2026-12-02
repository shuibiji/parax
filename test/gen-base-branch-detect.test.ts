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
            symlinkSync(join(import.meta.dir, ".."), runtime);
            symlinkSync(process.execPath, join(commands, "bun"));
            const result = Bun.spawnSync([Bun.which("bash")!, "-c", command!], {
                cwd: home,
                env: {HOME: home, TMPDIR: home, PATH: commands, PARAX_ROOT: runtime, SHIP_POLICY_BASE: "release/trunk",
                    CLAUDE_CONFIG_DIR: join(home, "claude"), CODEX_HOME: join(home, "codex")},
                stdout: "pipe", stderr: "pipe",
            });
            expect(result.exitCode, result.stderr.toString()).toBe(0);
            expect(result.stdout.toString()).toBe(`PLATFORM: unknown\nBASE_BRANCH: ${expected}\n`);
        } finally {
            rmSync(home, {recursive: true, force: true});
        }
    });

    test("Ship nests detection in pre-flight", () => {
        expect(genBaseBranchDetect("ship").startsWith("### Detect platform and base branch\n")).toBe(true);
    });

    test("Codex explains when to use the detected base and what happens if Git cannot resolve it", () => {
        const output = genBaseBranchDetect("codex");
        expect(output.startsWith("## Step 0.5 — Resolve the base branch")).toBe(true);
        expect(output).toContain("When a prompt uses the default base, substitute the printed `BASE_BRANCH` for `<base>`");
        expect(output).toMatch(/cannot resolve[^.\n]*,\s*it cannot compare the branches/);
        expect(output).toContain('bun "${PARAX_ROOT}/bin/parax-base-branch.ts"');
    });

    test("other Skills get the lookup order, output fields, and instructions for using the base", () => {
        const output = genBaseBranchDetect("review");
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
        expect(flat).toMatch(/`git diff`[^.]*substitute[^.]*`BASE_BRANCH`[^.]*"the base branch"[^.]*`<base>`/);
        expect(output).toContain('bun "${PARAX_ROOT}/bin/parax-base-branch.ts"');
    });
});
