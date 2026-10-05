/**
 * @fileoverview 验证 Plan Skill 通过 TypeScript 检索相关计划并发布正式产物
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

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
        expect(text).toContain("parax-plan.ts find-related");
        expect(text).toContain("parax-plan.ts publish");
        expect(text).toContain("Retain that exact path as `PLAN_FILE`");
        expect(text).toContain("use the returned snapshot");
        expect(text).toContain("Return the canonical `PLAN_FILE` and `PLAN_SNAPSHOT`");
    });

    test("publishes accepted Plan fields only after approval", () => {
        const text = template().replace(/\s+/g, " ");
        const approval = text.indexOf("Ask for one final decision through AskUserQuestion");
        const publication = text.indexOf("parax-plan.ts publish");
        expect(text).toContain("serialize the accepted complete Plan fields as one JSON string");
        expect(text).toContain("parax-plan.ts publish");
        expect(text).toContain("printf '%s' \"$PLAN_JSON\" | bun ${PARAX_ROOT}/bin/parax-plan.ts publish");
        expect(text).toContain("Do not write an intermediate semantic file");
        expect(text).not.toContain("exactly two top-level fields");
        expect(approval).toBeGreaterThan(-1);
        expect(publication).toBeGreaterThan(approval);
        expect(text).toContain("returns both `PLAN_PUBLISHED` and `PLAN_SNAPSHOT`");
    });

    test("preserves the typed publication chain in both host products", () => {
        const products = [
            {
                name: "claude",
                text: `${readFileSync(CLAUDE_PRODUCT, "utf8")}\n${readFileSync(CLAUDE_WRITING, "utf8")}`,
            },
            {name: "codex", text: readFileSync(CODEX_PRODUCT, "utf8")},
        ];
        for (const {name, text} of products) {
            expect(text, name).toContain("parax-plan.ts find-related");
            expect(text, name).toContain("parax-plan.ts publish");
            expect(text, name).toContain("returns both `PLAN_PUBLISHED` and `PLAN_SNAPSHOT`");
            expect(text, name).toContain("Return the canonical `PLAN_FILE` and `PLAN_SNAPSHOT`");
        }
    });

    test("orders related Plan discovery before the first clarifying question", () => {
        const text = template();
        const context = text.indexOf("## Phase 1: Context Gathering");
        const discover = text.indexOf("## Phase 2.5: Related Plan Discovery");
        const questions = text.indexOf("## Phase 2: Requirement Clarification");
        const premises = text.indexOf("## Phase 3: Premise Challenge");
        expect(context).toBeGreaterThan(-1);
        expect(context).toBeLessThan(discover);
        expect(discover).toBeLessThan(questions);
        expect(questions).toBeLessThan(premises);
    });
});
