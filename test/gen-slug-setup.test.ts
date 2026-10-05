/**
 * @fileoverview 验证项目标识说明使用状态根目录
 */
import {describe, expect, test} from "bun:test";

import {genSlugSetup} from "../scripts/resolvers/preamble/gen-slug-setup.ts";

describe("genSlugSetup", () => {
    test("points per-project paths at the state root", () => {
        const output = genSlugSetup();
        expect(output).toContain("Preamble bash has verified the plugin and set `$SLUG` (project slug).");
        expect(output).toContain("`${PARAX_STATE_ROOT:-$HOME/.parax}/projects/$SLUG/`");
        expect(output).not.toContain("~/.parax");
    });
});
