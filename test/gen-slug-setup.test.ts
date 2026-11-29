/**
 * @fileoverview 验证项目标识说明的路径跟随状态目录
 */
import {describe, expect, test} from "bun:test";

import {genSlugSetup} from "../scripts/resolvers/preamble/gen-slug-setup.ts";

describe("genSlugSetup", () => {
    test("uses the printed slug or unknown for the learning directory only", () => {
        expect(genSlugSetup().split("\n")).toEqual([
            "If the preamble prints `SLUG: <value>`, it found the ParaX `bin` directory and got the project slug from `parax-slug.ts`; set `SLUG` to the printed value in any new shell that uses `$SLUG`.",
            "Project learnings go in `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<directory>/`: use the printed slug, or `unknown` if it consists only of dots; other commands use their own paths.",
        ]);
    });
});
