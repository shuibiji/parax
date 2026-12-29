/**
 * @fileoverview 验证 Plan Skill 通过 TypeScript 检索相关计划并发布正式产物
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

import {genPlanSections} from "../scripts/resolvers/gen-plan-sections.ts";
import {codexSkillPath} from "./helpers/generated-host-products.ts";

const ROOT = join(import.meta.dir, "..");
const TEMPLATE = join(ROOT, "skills", "plan", "SKILL.md.tmpl");
const WRITING_TEMPLATE = join(ROOT, "skills", "plan", "sections", "plan-writing.md.tmpl");
const CLAUDE_PRODUCT = join(ROOT, "skills", "plan", "SKILL.md");
const CLAUDE_WRITING = join(ROOT, "skills", "plan", "sections", "plan-writing.md");
const CODEX_PRODUCT = codexSkillPath("plan");

/**
 * 读取 Plan 主模板和写作分段
 * @returns Plan 模板正文
 */
function template(): string {
    return `${readFileSync(TEMPLATE, "utf8")}\n${readFileSync(WRITING_TEMPLATE, "utf8")}`;
}

describe("Plan Skill publication wiring", () => {
    test("routes related Plan discovery and accepted publication through TypeScript", () => {
        const text = template().replace(/\s+/g, " ");
        expect(text).toContain("parax-plan.ts\" find-related");
        expect(text).toContain("parax-plan.ts\" publish");
        expect(text).toContain("Retain that exact `parax-plan://<slug>/<plan_key>` reference as `PLAN_FILE`");
        expect(text).toContain("use the returned snapshot");
        expect(text).toContain("Return the canonical `PLAN_FILE` and `PLAN_SNAPSHOT`");
    });

    test("publishes accepted Plan fields only after approval", () => {
        const text = template().replace(/\s+/g, " ");
        const approval = text.indexOf("Ask for one final decision using the host's choice tool");
        const publication = text.indexOf("parax-plan.ts\" publish");
        expect(text).toContain("serialize the accepted complete Plan fields as one JSON string");
        expect(text).toContain("parax-plan.ts\" publish");
        expect(text).toContain("printf '%s' \"$PLAN_JSON\" | bun \"${PARAX_ROOT}/bin/parax-plan.ts\" publish");
        expect(text).toContain("Do not write an intermediate semantic file");
        expect(text).not.toContain("exactly two top-level fields");
        expect(approval).toBeGreaterThan(-1);
        expect(publication).toBeGreaterThan(approval);
        expect(text).toContain("returns both `PLAN_PUBLISHED` and `PLAN_SNAPSHOT`");
    });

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
            expect(body, name).toContain("**Spec Review.** Before showing the first draft");
            expect(body, name).toContain("each unresolved issue in `reviewerConcerns`");
            expect(body, name).toContain("report the actual error and keep the accepted content");
            expect(body, name).toContain("use `read-published` to match its title and fields against the accepted Plan");
            expect(body, name).toContain("use its `planPath` as `PLAN_FILE` and its full result as `PLAN_SNAPSHOT`");
            expect(body, name).toContain("Retry only after confirming nothing was written and resolving the cause");
            expect(body, name).toContain("stop without guessing the newest Plan or repeating the write");
            expect(body, name).toContain("If staging fails, report the actual error, skip the statistic and continue with the published Plan");
            expect(body, name).toContain("For a standalone `spawned` session, recommend");
            for (const [option, skill] of [["A", "autoplan"], ["B", "plan-eng-review"], ["C", "plan-review"]]) {
                expect(body, name).toContain(`${option}) Run \`${invocation}${skill}\` now`);
            }
            expect(body, name).toContain("D) Not now.");
            expect(text, name).toContain("parax-plan.ts\" find-related");
            expect(text, name).toContain("parax-plan.ts\" publish");
            expect(text, name).toContain("returns both `PLAN_PUBLISHED` and `PLAN_SNAPSHOT`");
            expect(text, name).toContain("Return the canonical `PLAN_FILE` and `PLAN_SNAPSHOT`");
        }
    });

    test("runs discovery as soon as the requirement is known during clarification", () => {
        const text = template();
        const context = text.indexOf("## Phase 1: Context Gathering");
        const discover = text.indexOf("## Phase 2.5: Related Plan Discovery");
        const questions = text.indexOf("## Phase 2: Requirement Clarification");
        const premises = text.indexOf("## Phase 3: Premise Challenge");
        expect(context).toBeGreaterThan(-1);
        expect(context).toBeLessThan(questions);
        expect(questions).toBeLessThan(discover);
        expect(discover).toBeLessThan(premises);
        expect(text).toContain("before the first clarifying question");
        expect(text).toContain("immediately after the first answer");
    });
});
