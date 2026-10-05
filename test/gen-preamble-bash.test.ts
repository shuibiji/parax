/**
 * @fileoverview 验证启动脚本生成器的宿主参数、路由状态和状态目录
 */
import {describe, expect, test} from "bun:test";

import {genPreambleBash} from "../scripts/resolvers/preamble/gen-preamble-bash.ts";

const BIN = "${PARAX_ROOT}/bin/";

describe("genPreambleBash", () => {
    test("passes the host to the routing status check", () => {
        expect(genPreambleBash("${PARAX_ROOT}", BIN, "claude"))
            .toContain("parax-routing-write.ts status --host claude --project-root \"$REPO_ROOT\"");
        expect(genPreambleBash("${PARAX_ROOT}", BIN, "codex"))
            .toContain("parax-routing-write.ts status --host codex --project-root \"$REPO_ROOT\"");
    });

    test("maps routing status exit codes to yes, no and error", () => {
        const output = genPreambleBash("${PARAX_ROOT}", BIN);
        expect(output).toContain("if [ \"$ROUTING_STATUS\" -eq 0 ]; then\n  HAS_ROUTING=\"yes\"");
        expect(output).toContain("elif [ \"$ROUTING_STATUS\" -eq 3 ]; then\n  HAS_ROUTING=\"no\"");
        expect(output).toContain("else\n  HAS_ROUTING=\"error\"");
    });

    test("keeps one-time markers under the state root", () => {
        const output = genPreambleBash("${PARAX_ROOT}", BIN);
        for (const marker of [".explain-prompted", ".activated", ".first-loop-tip-shown"]) {
            expect(output).toContain(`[ -f "\${PARAX_STATE_ROOT:-$HOME/.parax}/${marker}" ]`);
        }
        expect(output).not.toContain("~/.parax");
    });

    test("uses the given command directory for every command", () => {
        const output = genPreambleBash("/rt", "/rt/bin/");
        expect(output).toContain("if [ ! -d \"/rt/bin\" ]; then");
        expect(output).toContain("bun /rt/bin/parax-slug.ts");
        expect(output).not.toContain("${PARAX_ROOT}");
    });
});
