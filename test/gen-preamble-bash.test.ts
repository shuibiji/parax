/**
 * @fileoverview 验证启动脚本生成器的宿主参数、命令目录和报错说明
 */
import {describe, expect, test} from "bun:test";

import {genPreambleBash} from "../scripts/resolvers/preamble/gen-preamble-bash.ts";

const BIN = "${PARAX_ROOT}/bin/";

describe("genPreambleBash", () => {
    test("limits both tier one startup failure notes to the prompts it can skip", () => {
        const first = genPreambleBash(BIN, "claude", 1);
        expect(first).toContain("Skip upgrade and routing prompts. Tell the user how to repair or reinstall the runtime");
        expect(first).toContain("report its stdout and stderr. Use interactive mode for the remaining instructions. Skip upgrade and routing prompts for this run.");
        expect(first).not.toMatch(/Context Recovery|Prior Decisions/);
        expect(genPreambleBash(BIN, "claude", 2)).toBe(genPreambleBash(BIN));
    });

    test("passes the normalized host to the startup script", () => {
        expect(genPreambleBash(BIN, "claude"))
            .toContain("parax-preamble-start.ts\" --host claude");
        expect(genPreambleBash(BIN, "codex"))
            .toContain("parax-preamble-start.ts\" --host codex");
        expect(genPreambleBash(BIN, "agy"))
            .toContain("parax-preamble-start.ts\" --host agy");
        expect(genPreambleBash(BIN, "other"))
            .toContain("parax-preamble-start.ts\" --host claude");
    });

    test("checks the startup script path directly in the given command directory", () => {
        const output = genPreambleBash("/commands/");
        expect(output).toContain("if [ ! -f \"/commands/parax-preamble-start.ts\" ]; then");
        expect(output).toContain("echo \"PARAX_RUNTIME: unavailable (/commands/parax-preamble-start.ts not found)\"");
        expect(output).toContain("bun \"/commands/parax-preamble-start.ts\" --host claude");
        expect(output).not.toContain("${PARAX_ROOT}");
    });

    test("preserves spawned sessions and defaults to interactive when the runtime is missing", () => {
        const note = genPreambleBash(BIN).split("\n\n")
            .find((paragraph) => paragraph.includes("`PARAX_RUNTIME: unavailable`"));
        expect(note).toContain("use spawned mode when `PARAX_SESSION_KIND=spawned`; otherwise use interactive mode.");
        expect(note).toContain("Skip upgrade and routing prompts, Context Recovery, and Prior Decisions");
        expect(note).toContain("how to repair or reinstall the runtime");
        expect(note).toContain("continue with authorized work that does not need it");
    });

    test("continues independent work after project slug failures", () => {
        const note = genPreambleBash(BIN).split("\n\n")
            .find((paragraph) => paragraph.includes("`ERROR:`"));
        expect(note).toContain("report its stdout and stderr");
        expect(note).toContain("Use interactive mode for the remaining instructions. Skip upgrade and routing prompts, Context Recovery, and Prior Decisions for this run.");
        expect(note).toContain("Continue with authorized work that does not need the missing state");
    });
});
