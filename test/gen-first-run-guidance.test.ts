/**
 * @fileoverview 验证首次使用提示的四种情况和标记位置
 */
import {describe, expect, test} from "bun:test";

import {genFirstRunGuidance} from "../scripts/resolvers/preamble/gen-first-run-guidance.ts";

const OUTPUT = genFirstRunGuidance();

describe("genFirstRunGuidance", () => {
    test("maps each project kind to a suggestion", () => {
        expect(OUTPUT).toContain("- `greenfield` — say the repository is fresh and suggest `/parax-plan`.");
        expect(OUTPUT).toContain("- `code_node`/`code_python`/`code_rust`/`code_go`/`code_ruby`/`code_ios`");
        expect(OUTPUT).toContain("- `branch_ahead` — say the branch has work that has not shipped and suggest `/parax-review`.");
        expect(OUTPUT).toContain("- `dirty_default` — say there are uncommitted changes and suggest `/parax-review` before committing.");
        expect(OUTPUT).toContain("- `clean_default` — offer `/parax-plan`, `/parax-review`, or `/parax-learn` as the next choice.");
    });

    test("only writes the marker when there is no project kind", () => {
        expect(OUTPUT).toContain("If `ACTIVATED` is `no` but `FIRST_TASK:` is empty or `nongit`");
        expect(OUTPUT).toContain("show nothing, just run `touch \"${PARAX_STATE_ROOT:-$HOME/.parax}/.activated\" 2>/dev/null || true`.");
    });

    test("shows the full loop once and records it", () => {
        expect(OUTPUT).toContain("**plan → autoplan → plan-case → implement → review → ship**");
        expect(OUTPUT).toContain("Then run `touch \"${PARAX_STATE_ROOT:-$HOME/.parax}/.first-loop-tip-shown\" 2>/dev/null || true`.");
    });

    test("skips when both markers are set", () => {
        expect(OUTPUT).toContain("Skip this section if `ACTIVATED` and `FIRST_LOOP_SHOWN` are both `yes`.");
    });

    test("keeps markers under the state root", () => {
        expect(OUTPUT).toContain("touch \"${PARAX_STATE_ROOT:-$HOME/.parax}/.activated\" 2>/dev/null || true");
        expect(OUTPUT).not.toContain("~/.parax");
    });
});
