/**
 * @fileoverview 验证 Plan Skill 通过 TypeScript 检索相关计划并发布正式产物
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

import {genPlanSections} from "../scripts/resolvers/gen-plan-sections.ts";
import {codexSkillPath} from "./helpers/generated-host-products.ts";

const ROOT = join(import.meta.dir, "..");
const CLAUDE_PRODUCT = join(ROOT, "skills", "plan", "SKILL.md");
const CLAUDE_WRITING = join(ROOT, "skills", "plan", "sections", "plan-writing.md");
const CODEX_PRODUCT = codexSkillPath("plan");

describe("Plan Skill publication wiring", () => {
    test("preserves the typed publication chain in both host products", () => {
        const main = readFileSync(CLAUDE_PRODUCT, "utf8");
        const writing = readFileSync(CLAUDE_WRITING, "utf8");
        const writingPointer = "Read `${PARAX_ROOT}/skills/plan/sections/plan-writing.md`";
        expect(main).toContain(writingPointer);
        expect(main).not.toContain("## Phase 5: Formal Plan");
        const products = [
            {name: "claude", text: `${main}\n${writing}`, invocation: "/parax:", synthesisEnd: writingPointer},
            {name: "codex", text: readFileSync(CODEX_PRODUCT, "utf8"), invocation: "$parax-", synthesisEnd: "## Phase 5: Formal Plan"},
        ];
        for (const {name, text, invocation, synthesisEnd} of products) {
            const start = text.indexOf("## Phase 4.5: Plan Synthesis");
            const end = text.indexOf(synthesisEnd);
            expect(start, name).toBeGreaterThan(-1);
            expect(end, name).toBeGreaterThan(start);
            expect(text.slice(start, end), name).toContain(genPlanSections());
            const body = text.replace(/\s+/g, " ");
            for (const [option, skill] of [["A", "autoplan"], ["B", "plan-eng-review"], ["C", "plan-review"]]) {
                expect(body, name).toContain(`${option}) Run \`${invocation}${skill}\` now`);
            }
            expect(body, name).toContain("D) Not now.");
            expect(text, name).toContain("parax-plan.ts\" find-related");
            expect(text, name).toMatch(/parax-plan\.ts" publish(?![-\w])/);
            expect(text, name).toContain("returns both `PLAN_PUBLISHED` and `PLAN_SNAPSHOT`");
            expect(text, name).toContain("Return the canonical `PLAN_FILE` and `PLAN_SNAPSHOT`");
        }
    });
});
