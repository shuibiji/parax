/**
 * @fileoverview 验证启动脚本生成器的宿主参数、命令目录和报错说明
 */
import {describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {genPreambleBash} from "../scripts/resolvers/preamble/gen-preamble-bash.ts";

const BIN = "${PARAX_ROOT}/bin/";

describe("genPreambleBash", () => {
    test("reports an unreadable routing preference and continues", () => {
        const sandbox = mkdtempSync(join(tmpdir(), "parax-preamble-preferences-"));
        try {
            const state = join(sandbox, "state");
            mkdirSync(state);
            writeFileSync(join(state, "config.json"), "{broken\n");
            const root = join(import.meta.dir, "..");
            const output = genPreambleBash(root, `${root}/bin/`);
            const start = output.indexOf("ROUTING_DECLINED=");
            const end = output.indexOf("_BRANCH=", start);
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
        expect(note).toContain("use interactive mode");
        expect(note).toContain("Skip upgrade and routing prompts, Context Recovery, and Prior Decisions");
        expect(note).toContain("how to repair or reinstall the runtime");
        expect(note).toContain("continue with authorized work that does not need it");
    });

    test("continues independent work after project slug failures", () => {
        const note = genPreambleBash("${PARAX_ROOT}", BIN).split("\n\n")
            .find((paragraph) => paragraph.includes("`ERROR:`"));
        expect(note).toContain("report its stdout and stderr");
        expect(note).toMatch(/interactive mode, skip upgrade and routing prompts/);
        expect(note).toContain("continue with authorized work that does not need the missing state");
    });
});
