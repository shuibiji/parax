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
const MARKER = "touch \"${PARAX_STATE_ROOT:-$HOME/.parax}/.explain-prompted\" 2>/dev/null || true";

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

    test("asks once with two options, their commands and the recommended marker", () => {
        expect(OUTPUT).toContain("If `EXPLAIN_PROMPTED` is `no` AND `EXPLAIN_LEVEL_SET` is `false`: ask once via AskUserQuestion");
        expect(OUTPUT).toContain("keep the literal `(recommended)` marker on this option — runs `bun \"${PARAX_ROOT}/bin/parax-config.ts\" set explain_level default`");
        expect(OUTPUT).toContain("- B) Switch to terse answers without optional term explanations — runs `bun \"${PARAX_ROOT}/bin/parax-config.ts\" set explain_level terse`");
    });

    test("only writes the marker when the level was already set by command", () => {
        expect(OUTPUT).toContain(`If \`EXPLAIN_PROMPTED\` is \`no\` but \`EXPLAIN_LEVEL_SET\` is \`true\` (the user already chose by command, which counts as answered): don't ask, just run \`${MARKER}\`.`);
    });

    test("runs no setting command before the user has chosen", () => {
        expect(OUTPUT.replace(/\s+/g, " ")).toContain("While the question is still waiting for an answer, or may already have been shown, keep waiting: run no setting command and write no marker.");
    });

    test("writes the marker only after the chosen command succeeds", () => {
        expect(OUTPUT).toContain(`- It succeeds → run \`${MARKER}\`, then tell the user once, in their current language, that they can change this any time with \`bun "\${PARAX_ROOT}/bin/parax-config.ts" set explain_level default\` or \`bun "\${PARAX_ROOT}/bin/parax-config.ts" set explain_level terse\`.`);
        expect(OUTPUT).toContain("- It fails → report the actual error and say the setting was not saved. Do not write the marker");
    });

    test("keeps the marker under the state directory", () => {
        expect(OUTPUT.split(MARKER).length).toBe(3);
        expect(OUTPUT).not.toContain("~/.parax");
    });

    test("saves every generated setting from runtime paths containing spaces", () => {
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
                const commands = [...genExplainPrompt(binDir).matchAll(/`(bun [^`]*parax-config\.ts"? set explain_level (default|terse))`/g)];
                expect(commands).toHaveLength(4);
                for (const [, command, value] of commands) {
                    const saved = Bun.spawnSync(["bash", "-c", command!], {cwd: sandbox, env, stdout: "pipe", stderr: "pipe"});
                    expect(saved.exitCode, saved.stderr.toString()).toBe(0);
                    const read = Bun.spawnSync(["bun", `${ROOT}/bin/parax-config.ts`, "get", "explain_level"], {cwd: sandbox, env, stdout: "pipe", stderr: "pipe"});
                    expect(read.exitCode, read.stderr.toString()).toBe(0);
                    expect(read.stdout.toString().trim()).toBe(value!);
                }
            }
        } finally {
            rmSync(sandbox, {recursive: true, force: true});
        }
    });
});
