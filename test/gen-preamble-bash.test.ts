/**
 * @fileoverview 验证启动脚本生成器的宿主参数、命令目录、状态目录和报错说明
 */
import {describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {genPreambleBash} from "../scripts/resolvers/preamble/gen-preamble-bash.ts";

const BIN = "${PARAX_ROOT}/bin/";

describe("genPreambleBash", () => {
    test("reports unreadable preferences without offering first-use choices", () => {
        const sandbox = mkdtempSync(join(tmpdir(), "parax-preamble-preferences-"));
        try {
            const state = join(sandbox, "state");
            mkdirSync(state);
            writeFileSync(join(state, "config.json"), "{broken\n");
            const root = join(import.meta.dir, "..");
            const output = genPreambleBash(root, `${root}/bin/`);
            const start = output.indexOf("ROUTING_DECLINED=");
            const end = output.indexOf("_QUESTION_TUNING=", start);
            expect(start).toBeGreaterThan(-1);
            expect(end).toBeGreaterThan(start);
            const result = Bun.spawnSync(["bash", "-c", `${output.slice(start, end)}\nprintf 'AFTER_PREFERENCES\n'`], {
                cwd: sandbox,
                env: {...process.env, HOME: sandbox, TMPDIR: sandbox, PARAX_STATE_ROOT: state},
                stdout: "pipe", stderr: "pipe",
            });
            expect(result.exitCode).toBe(0);
            expect(result.stderr.toString()).not.toBe("");
            expect(result.stdout.toString()).not.toContain("ROUTING_DECLINED: false");
            expect(result.stdout.toString()).not.toContain("EXPLAIN_LEVEL_SET: false");
            expect(result.stdout.toString()).toContain("AFTER_PREFERENCES");
        } finally {
            rmSync(sandbox, {recursive: true, force: true});
        }
    });

    test("passes the host to the routing status check", () => {
        expect(genPreambleBash("${PARAX_ROOT}", BIN, "claude"))
            .toContain("parax-routing-write.ts\" status --host claude --project-root \"$REPO_ROOT\"");
        expect(genPreambleBash("${PARAX_ROOT}", BIN, "codex"))
            .toContain("parax-routing-write.ts\" status --host codex --project-root \"$REPO_ROOT\"");
    });

    test("keeps one-time markers under the state directory", () => {
        const output = genPreambleBash("${PARAX_ROOT}", BIN);
        expect(output).toContain("_STATE_ROOT=\"${PARAX_STATE_ROOT:-$HOME/.parax}\"");
        for (const marker of [".explain-prompted", ".activated", ".first-loop-tip-shown"]) {
            expect(output).toContain(`[ -f "$_STATE_ROOT/${marker}" ]`);
        }
        expect(output).not.toContain("~/.parax");
    });

    test("uses the given command directory for every command", () => {
        const output = genPreambleBash("/rt", "/rt/bin/");
        expect(output).toContain("if [ ! -d \"/rt/bin\" ]; then");
        expect(output).toContain("bun \"/rt/bin/parax-slug.ts\"");
        expect(output).toContain("bun \"/rt/bin/parax-learning.ts\" stats");
        expect(output).not.toContain("${PARAX_ROOT}");
    });

    test("continues with safe defaults when the runtime is missing", () => {
        expect(genPreambleBash("${PARAX_ROOT}", BIN)).toContain(
            "**Degraded mode:** if the preamble prints `PARAX_RUNTIME: unavailable`, the runtime is missing and no other status value was printed. Apply the safe defaults: treat `SESSION_KIND` as `interactive`, skip the one-time prompts (their markers were not written, so they wait for the next healthy run), tell the user to reinstall or repair the ParaX runtime, and continue the user's task.",
        );
    });

    test("continues independent work after project slug failures", () => {
        expect(genPreambleBash("${PARAX_ROOT}", BIN)).toContain(
            "If the preamble prints `ERROR:` and exits, report the exact stdout and stderr. Keep the remaining startup commands stopped. Treat `SESSION_KIND` as `interactive` and skip one-time prompts. Stop Skill steps that depend on unavailable ParaX state or startup values that were not obtained, and continue independently useful work within the user's request and existing authorization.",
        );
    });
});
