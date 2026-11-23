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
            const stdout = result.stdout.toString();
            expect(stdout).toMatch(/^ROUTING_DECLINED: ?$/m);
            expect(stdout).toMatch(/^EXPLAIN_LEVEL_SET: ?$/m);
            expect(stdout).toMatch(/^EXPLAIN_LEVEL: default$/m);
            expect(stdout).toContain("AFTER_PREFERENCES");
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

    test("uses the given command directory for slug and learning stats", () => {
        const output = genPreambleBash("/rt", "/commands/");
        expect(output).toContain("if [ ! -d \"/rt/bin\" ]; then");
        expect(output).toContain("bun \"/commands/parax-slug.ts\"");
        expect(output).toContain("bun \"/commands/parax-learning.ts\" stats");
        expect(output).not.toContain("${PARAX_ROOT}");
    });

    test("continues with safe defaults when the runtime is missing", () => {
        const note = genPreambleBash("${PARAX_ROOT}", BIN).split("\n\n")
            .find((paragraph) => paragraph.includes("`PARAX_RUNTIME: unavailable`"));
        expect(note).toContain("treat `SESSION_KIND` as `interactive`");
        expect(note).toMatch(/skip the one-time prompts[^.]*next healthy run/);
        expect(note).toMatch(/reinstall or repair[^.]*continue\b[^.]*the user's task/);
    });

    test("continues independent work after project slug failures", () => {
        const note = genPreambleBash("${PARAX_ROOT}", BIN).split("\n\n")
            .find((paragraph) => paragraph.includes("`ERROR:`"));
        expect(note).toContain("report the exact stdout and stderr");
        expect(note).toContain("remaining startup commands stopped");
        expect(note).toMatch(/`SESSION_KIND` as `interactive`[^.]*skip one-time prompts/);
        expect(note).toContain("Stop Skill steps that depend on unavailable ParaX state or startup values that were not obtained");
        expect(note).toContain("continue independently useful work");
    });
});
