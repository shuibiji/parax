/**
 * @fileoverview 验证回答详略的一次性提问、跳过条件和标记位置
 */
import {describe, expect, test} from "bun:test";

import {genExplainPrompt} from "../scripts/resolvers/preamble/gen-explain-prompt.ts";

const OUTPUT = genExplainPrompt("${PARAX_ROOT}/bin/");

describe("genExplainPrompt", () => {
    test("asks once with two options and their commands", () => {
        expect(OUTPUT).toContain("If `EXPLAIN_PROMPTED` is `no` AND `EXPLAIN_LEVEL_SET` is `false` AND `SESSION_KIND` is `interactive`: ask once via AskUserQuestion.");
        expect(OUTPUT).toContain("keep the literal `(recommended)` marker on this option — runs `bun ${PARAX_ROOT}/bin/parax-config.ts set explain_level default`");
        expect(OUTPUT).toContain("runs `bun ${PARAX_ROOT}/bin/parax-config.ts set explain_level terse`");
    });

    test("only writes the marker when the level was already set", () => {
        expect(OUTPUT).toContain("If `EXPLAIN_PROMPTED` is `no` but `EXPLAIN_LEVEL_SET` is `true`");
        expect(OUTPUT).toContain("don't ask, just run `touch \"${PARAX_STATE_ROOT:-$HOME/.parax}/.explain-prompted\" 2>/dev/null || true`.");
    });

    test("skips after prompting or outside interactive sessions", () => {
        expect(OUTPUT).toContain("Skip this section if `EXPLAIN_PROMPTED` is `yes` or the session is not `interactive`.");
    });

    test("keeps the marker under the state root", () => {
        expect(OUTPUT).toContain("touch \"${PARAX_STATE_ROOT:-$HOME/.parax}/.explain-prompted\" 2>/dev/null || true\n```");
        expect(OUTPUT).not.toContain("~/.parax");
    });
});
