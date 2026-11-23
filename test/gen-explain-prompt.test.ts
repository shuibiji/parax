/**
 * @fileoverview 验证回答详略提问的分支、标记位置及配置命令执行
 */
import {describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, rmSync, symlinkSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {genExplainPrompt} from "../scripts/resolvers/preamble/gen-explain-prompt.ts";

// 仓库最上层目录
const ROOT = join(import.meta.dir, "..");
const OUTPUT = genExplainPrompt("${PARAX_ROOT}/bin/");
const MARKER = "touch \"${PARAX_STATE_ROOT:-$HOME/.parax}/.explain-prompted\"";

describe("genExplainPrompt", () => {
    test("checks the session kind before every other branch", () => {
        const sessionSkip = OUTPUT.indexOf("Skip this whole section, without writing the marker, if `SESSION_KIND` is not `interactive`.");
        expect(sessionSkip).toBeGreaterThan(-1);
        expect(sessionSkip).toBeLessThan(OUTPUT.indexOf("EXPLAIN_LEVEL_SET"));
    });

    test("skips once the question has been asked", () => {
        expect(OUTPUT).toContain("Also skip it if `EXPLAIN_PROMPTED` is `yes`.");
    });

    test("skips the optional question when the explicit setting was not obtained", () => {
        expect(OUTPUT).toContain("If `EXPLAIN_LEVEL_SET` has no value, skip this optional question without writing the marker and continue independent work.");
    });

    test("offers the recommended default and a command to save terse answers", () => {
        expect(OUTPUT).toContain("If `EXPLAIN_PROMPTED` is `no` AND `EXPLAIN_LEVEL_SET` is `false`:\n- If the preamble has already supplied a valid A or B for this question, use it without asking.\n- Otherwise, ask once using the host's available question tool. Apply this preamble's fallback to that host tool based on its availability, the call result, and whether the question may already have been shown.");
        expect(OUTPUT.split("\n")).toContain("- A) Use this build's default answer style; keep the literal `(recommended)` marker on this option.");
        expect(OUTPUT).toContain("- B) Request terse answers without optional term explanations — runs `bun \"${PARAX_ROOT}/bin/parax-config.ts\" set explain_level terse`");
    });

    test("tries to mark a level already set by command without asking again", () => {
        expect(OUTPUT).toContain(`If \`EXPLAIN_PROMPTED\` is \`no\` but \`EXPLAIN_LEVEL_SET\` is \`true\` (the user already chose by command, which counts as answered): don't ask, just run \`${MARKER}\`.`);
    });

    test("runs no setting command while the question is pending", () => {
        expect(OUTPUT.replace(/\s+/g, " ")).toContain("While the question is still waiting for an answer, or may already have been shown, keep waiting: run no setting command and write no marker.");
    });

    test("uses the chosen answer style whether or not it can be saved", () => {
        expect(OUTPUT).toContain("Once you have A or B from the user's answer or from the preamble's valid saved-preference result for this question, use that answer style for this session.\nFor A, leave `explain_level` unset. For B, run the terse command above.");
        expect(OUTPUT).toContain("If that save fails, report the actual error and say the setting was not saved. Do not write the marker or retry the save. Continue independent work with terse answers. On the next run, follow the state read at startup.");
        expect(OUTPUT).toContain(`After A or a successful B save, run \`${MARKER}\`, then tell the user once, in their current language, that they can change this any time with \`bun "\${PARAX_ROOT}/bin/parax-config.ts" set explain_level default\` or \`bun "\${PARAX_ROOT}/bin/parax-config.ts" set explain_level terse\`.`);
    });

    test("specifies the marker path and how to handle a write failure", () => {
        expect(OUTPUT.split(MARKER).length).toBe(3);
        expect(OUTPUT).not.toContain("~/.parax");
        expect(OUTPUT).toContain("If either marker command fails, report the actual error and say the marker was not written. For a first-time A choice, explain that the default style still applies. For an existing setting or a successful B save, explain that the saved setting still applies. Continue without retrying.");
    });

    test("switches from terse to default using runtime paths containing spaces", () => {
        const sandbox = mkdtempSync(join(tmpdir(), "parax-explain-run-"));
        try {
            const home = join(sandbox, "home");
            const runtime = join(sandbox, "parax runtime");
            mkdirSync(home);
            symlinkSync(ROOT, runtime);
            const env = {
                ...process.env,
                HOME: home,
                PARAX_ROOT: runtime,
                PARAX_STATE_ROOT: join(sandbox, "state"),
            };
            for (const binDir of [`${runtime}/bin/`, "${PARAX_ROOT}/bin/"]) {
                const commands = [...genExplainPrompt(binDir).matchAll(/`(bun [^`\n]*parax-config\.ts"? set explain_level (default|terse))`/g)];
                // 先执行 B 的命令，再用改设提示里的命令切回默认详略
                for (const value of ["terse", "default"]) {
                    const command = commands.find(match => match[2] === value)?.[1];
                    expect(command).toBeDefined();
                    const saved = Bun.spawnSync(["bash", "-c", command!], {cwd: sandbox, env, stdout: "pipe", stderr: "pipe"});
                    expect(saved.exitCode, saved.stderr.toString()).toBe(0);
                    const read = Bun.spawnSync(["bun", `${ROOT}/bin/parax-config.ts`, "get", "explain_level"], {cwd: sandbox, env, stdout: "pipe", stderr: "pipe"});
                    expect(read.exitCode, read.stderr.toString()).toBe(0);
                    expect(read.stdout.toString().trim()).toBe(value);
                }
            }
        } finally {
            rmSync(sandbox, {recursive: true, force: true});
        }
    });
});
