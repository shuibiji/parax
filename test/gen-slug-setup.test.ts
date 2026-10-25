/**
 * @fileoverview 验证项目标识说明的路径跟随状态目录
 */
import {describe, expect, test} from "bun:test";

import {genSlugSetup} from "../scripts/resolvers/preamble/gen-slug-setup.ts";

describe("genSlugSetup", () => {
    test("points per-project paths at the state directory", () => {
        const output = genSlugSetup();
        expect(output).toContain("When the preamble printed `SLUG`, it has verified the ParaX runtime and set `$SLUG` (project slug).");
        expect(output).toContain("In that case, use `$SLUG` for all per-project store paths: `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/$SLUG/`.");
        expect(output).not.toContain("~/.parax");
    });
});
