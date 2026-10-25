/**
 * @fileoverview 验证回答详略的一次性提问、跳过条件、失败处理和标记位置
 */
import {describe, expect, test} from "bun:test";

import {genExplainPrompt} from "../scripts/resolvers/preamble/gen-explain-prompt.ts";

const OUTPUT = genExplainPrompt("${PARAX_ROOT}/bin/");
const MARKER = "touch \"${PARAX_STATE_ROOT:-$HOME/.parax}/.explain-prompted\" 2>/dev/null || true";

describe("genExplainPrompt", () => {
    test("checks the session kind before every other branch", () => {
        const sessionSkip = OUTPUT.indexOf("Skip this whole section, without writing the marker, if `SESSION_KIND` is not `interactive`.");
        expect(sessionSkip).toBeGreaterThan(-1);
        expect(sessionSkip).toBeLessThan(OUTPUT.indexOf("EXPLAIN_LEVEL_SET"));
    });

    test("skips once the question has been asked", () => {
        expect(OUTPUT).toContain("Also skip it if `EXPLAIN_PROMPTED` is `yes`.");
    });

    test("asks once with two options, their commands and the recommended marker", () => {
        expect(OUTPUT).toContain("If `EXPLAIN_PROMPTED` is `no` AND `EXPLAIN_LEVEL_SET` is `false`: ask once via AskUserQuestion");
        expect(OUTPUT).toContain("keep the literal `(recommended)` marker on this option — runs `bun ${PARAX_ROOT}/bin/parax-config.ts set explain_level default`");
        expect(OUTPUT).toContain("- B) Switch to terse answers without optional term explanations — runs `bun ${PARAX_ROOT}/bin/parax-config.ts set explain_level terse`");
    });

    test("only writes the marker when the level was already set by command", () => {
        expect(OUTPUT).toContain(`If \`EXPLAIN_PROMPTED\` is \`no\` but \`EXPLAIN_LEVEL_SET\` is \`true\` (the user already chose by command, which counts as answered): don't ask, just run \`${MARKER}\`.`);
    });

    test("runs no setting command before the user has chosen", () => {
        expect(OUTPUT.replace(/\s+/g, " ")).toContain("While the question is still waiting for an answer, or may already have been shown, keep waiting: run no setting command and write no marker.");
    });

    test("writes the marker only after the chosen command succeeds", () => {
        expect(OUTPUT).toContain(`- It succeeds → run \`${MARKER}\`, then tell the user once, in their current language, that they can change this any time with \`bun \${PARAX_ROOT}/bin/parax-config.ts set explain_level default\` or \`bun \${PARAX_ROOT}/bin/parax-config.ts set explain_level terse\`.`);
        expect(OUTPUT).toContain("- It fails → report the actual error and say the setting was not saved. Do not write the marker");
    });

    test("keeps the marker under the state directory", () => {
        expect(OUTPUT.split(MARKER).length).toBe(3);
        expect(OUTPUT).not.toContain("~/.parax");
    });
});
