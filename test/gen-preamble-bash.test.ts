/**
 * @fileoverview 验证启动脚本生成器的宿主参数、命令目录和报错说明
 */
import {describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {genPreambleBash} from "../scripts/resolvers/preamble/gen-preamble-bash.ts";

import {npmStub} from "./helpers/npm-stub.ts";

const BIN = "${PARAX_ROOT}/bin/";

describe("genPreambleBash", () => {
    test("limits both tier one startup failure notes to the prompts it can skip", () => {
        const first = genPreambleBash("${PARAX_ROOT}", BIN, "claude", 1);
        expect(first).toContain("Skip upgrade and routing prompts. Tell the user how to repair or reinstall the runtime");
        expect(first).toContain("report its stdout and stderr. Use interactive mode for the remaining instructions. Skip upgrade and routing prompts for this run.");
        expect(first).not.toMatch(/Context Recovery|Prior Decisions/);
        expect(genPreambleBash("${PARAX_ROOT}", BIN, "claude", 2)).toBe(genPreambleBash("${PARAX_ROOT}", BIN));
    });

    test("reports an unreadable routing preference and continues", () => {
        const sandbox = mkdtempSync(join(tmpdir(), "parax-preamble-preferences-"));
        const npm = npmStub("1.0.0");
        try {
            const state = join(sandbox, "state");
            mkdirSync(state);
            writeFileSync(join(state, "config.json"), "{broken\n");
            const root = join(import.meta.dir, "..");
            const output = genPreambleBash(root, `${root}/bin/`);
            const block = output.match(/```bash\n([\s\S]*?)```/)![1];
            const result = Bun.spawnSync(["bash", "-c", `${block}\nprintf 'AFTER_PREFERENCES\n'`], {
                cwd: sandbox,
                env: npm.env({...process.env, HOME: sandbox, TMPDIR: sandbox, PARAX_STATE_ROOT: state, PARAX_SESSION_KIND: "interactive"}),
                stdout: "pipe", stderr: "pipe",
            });
            expect(result.exitCode).toBe(0);
            expect(result.stderr.toString()).not.toBe("");
            const stdout = result.stdout.toString();
            expect(stdout).toMatch(/^ROUTING_DECLINED: ?$/m);
            expect(stdout).toContain("AFTER_PREFERENCES");
        } finally {
            npm.dispose();
            rmSync(sandbox, {recursive: true, force: true});
        }
    });

    test("passes the host to the routing status check", () => {
        expect(genPreambleBash("${PARAX_ROOT}", BIN, "claude"))
            .toContain("parax-preamble-start.ts\" --host claude");
        expect(genPreambleBash("${PARAX_ROOT}", BIN, "codex"))
            .toContain("parax-preamble-start.ts\" --host codex");
    });

    test("uses the given command directory for startup without learning prefetch", () => {
        const output = genPreambleBash("/rt", "/commands/");
        expect(output).toContain("if [ ! -d \"/rt/bin\" ]; then");
        expect(output).toContain("bun \"/commands/parax-preamble-start.ts\" --host claude");
        expect(output).not.toContain("parax-learning.ts");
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
        expect(note).toContain("Use interactive mode for the remaining instructions. Skip upgrade and routing prompts, Context Recovery, and Prior Decisions for this run.");
        expect(note).toContain("Continue with authorized work that does not need the missing state");
    });
});
