/**
 * @fileoverview 验证首次使用提示的触发条件、项目建议和流程顺序
 */
import {describe, expect, test} from "bun:test";

import {genFirstRunGuidance} from "../scripts/resolvers/preamble/gen-first-run-guidance.ts";

const OUTPUT = genFirstRunGuidance();

describe("genFirstRunGuidance", () => {
    test("maps each of the five project kinds to its suggestion", () => {
        expect(OUTPUT.replace(/\s+/g, " ")).toContain("If `ACTIVATED` is `no` AND the preamble printed a non-empty `FIRST_TASK:` value that is NOT `nongit`: show ONE short, project-specific heads-up");
        expect(OUTPUT).toContain("- `greenfield` — say the repository is fresh and suggest shaping it first with `/parax-plan`.");
        expect(OUTPUT.replace(/\s+/g, " ")).toContain("- `code_node`/`code_python`/`code_rust`/`code_go`/`code_ruby`/`code_ios` — say the repository already contains code and suggest `/parax-qa` to see whether it works.");
        expect(OUTPUT).toContain("- `branch_ahead` — say the branch has work that has not shipped and suggest `/parax-review`, then `/parax-ship`.");
        expect(OUTPUT).toContain("- `dirty_default` — say there are uncommitted changes and suggest `/parax-review` before committing.");
        expect(OUTPUT).toContain("- `clean_default` — offer `/parax-plan` or `/parax-qa` as the next choice.");
    });

    test("shows nothing without a project kind or outside Git", () => {
        expect(OUTPUT).toContain("If `ACTIVATED` is `no` but `FIRST_TASK:` is empty or `nongit`: show nothing.");
    });

    test("shows the full loop once when only the loop tip is still pending", () => {
        const loop = OUTPUT.slice(
            OUTPUT.indexOf("Else if `ACTIVATED` is `yes` AND `FIRST_LOOP_SHOWN` is `no`"),
            OUTPUT.indexOf("Skip this section"),
        );
        expect(loop).toContain("**plan → autoplan → implement → review → ship**");
        expect(loop.match(/\/parax-[\w-]+/g)).toEqual([
            "/parax-plan", "/parax-autoplan", "/parax-implement", "/parax-review", "/parax-ship",
        ]);
        expect(OUTPUT).toContain("Autoplan already includes Plan Case Review.");
        expect(OUTPUT).not.toContain("/parax-plan-case-review");
    });

    test("uses the startup marker states and skips when both are yes", () => {
        expect(OUTPUT.replace(/\s+/g, " ")).toContain("prints whether each marker exists in the current state directory, then tries to write one marker if needed.");
        expect(OUTPUT).toContain("Skip this section if `ACTIVATED` and `FIRST_LOOP_SHOWN` are both `yes`.");
    });
});
