/**
 * @fileoverview 验证 Plan Skill 只消费 TypeScript 严格解析后的正式产物
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

import {codexSkillPath} from "./helpers/generated-host-products.ts";

const ROOT = join(import.meta.dir, "..");
const TEMPLATE = join(ROOT, "skills", "plan", "SKILL.md.tmpl");
const CLAUDE_PRODUCT = join(ROOT, "skills", "plan", "SKILL.md");
const CODEX_PRODUCT = codexSkillPath("plan");

/**
 * 读取 Plan 主模板
 * @returns Plan 模板正文
 */
function template(): string {
    return readFileSync(TEMPLATE, "utf8");
}

describe("Plan Skill artifact consumption", () => {
    test("routes related Plan discovery and published Plan readback through TypeScript", () => {
        const text = template().replace(/\s+/g, " ");
        expect(text).toContain("parax-plan-artifact.ts related-durable");
        expect(text).toContain("snapshot-durable \"$PLAN_FILE\"");
        expect(text).toContain("Retain the returned canonical `PLAN_FILE` and strict `PLAN_SNAPSHOT`");
        expect(text).toContain("TypeScript strictly parses every canonical Plan");
        expect(text).toContain("do not reopen their `planPath` values");
    });

    test("publishes one accepted semantic input as a new formal Plan", () => {
        const text = template().replace(/\s+/g, " ");
        expect(text).toContain("Only after Accept, create one transient semantic JSON input");
        expect(text).toContain("PLAN_INPUT=$(mktemp");
        expect(text).toContain("parax-plan-artifact.ts new-publish");
        expect(text).toContain("snapshot-durable \"$PLAN_FILE\"");
        expect(text).toContain("TypeScript owns the formal path, filename, current branch, `Supersedes`");
        expect(text).toContain("A readback error preserves `PLAN_INPUT` and stops the workflow");
    });

    test("preserves the typed read chain in both host products", () => {
        const products = [
            {name: "claude", text: readFileSync(CLAUDE_PRODUCT, "utf8")},
            {name: "codex", text: readFileSync(CODEX_PRODUCT, "utf8")},
        ];
        for (const {name, text} of products) {
            expect(text, name).toContain("parax-plan-artifact.ts related-durable");
            expect(text, name).toContain("snapshot-durable \"$PLAN_FILE\"");
            expect(text, name).toContain("parax-plan-artifact.ts new-publish");
            expect(text, name).toContain("TypeScript owns the formal path, filename, current branch, `Supersedes`");
        }
    });

    test("orders investigation and missing information before related Plan discovery", () => {
        const text = template();
        const investigate = text.indexOf("## Step 1 — Investigate the Requirement and Current Behavior");
        const questions = text.indexOf("## Step 2 — Resolve Material Missing Information");
        const discover = text.indexOf("## Step 3 — Related Plan Discovery");
        const premises = text.indexOf("## Step 5 — Confirm Engineering Premises");
        expect(investigate).toBeGreaterThan(-1);
        expect(investigate).toBeLessThan(questions);
        expect(questions).toBeLessThan(discover);
        expect(discover).toBeLessThan(premises);
    });
});
