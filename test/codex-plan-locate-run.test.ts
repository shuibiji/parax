/**
 * @fileoverview 验证 Codex 共享项目计划定位器且不强制计划存在
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {genPlanSelectionPolicy} from "../scripts/resolvers/gen-plan-selection-policy.ts";

const ROOT = join(import.meta.dir, "..");

/**
 * 读取 Codex Skill 生成正文
 * @returns 生成正文
 */
const generated = (): string => readFileSync(join(ROOT, "skills", "codex", "SKILL.md"), "utf8");

/**
 * 读取 Codex Skill 模板正文
 * @returns 模板正文
 */
const template = (): string => readFileSync(join(ROOT, "skills", "codex", "SKILL.md.tmpl"), "utf8");

describe("Codex project-plan selection", () => {
    test("the template selects the shared skip-mode policy", () => {
        expect(template()).toContain("{{PLAN_SELECTION_POLICY:skip}}");
    });

    test("the generated product contains the exact shared policy", () => {
        expect(generated()).toContain(genPlanSelectionPolicy("skip"));
    });

    test("no-plan is a valid standalone Codex run", () => {
        const text = generated();
        expect(text).toContain("NO_PLAN` → skip this plan-file report");
        expect(text).toContain("the run remains valid without a plan");
    });

    test("an active exact path is kept without rescanning", () => {
        const text = generated();
        expect(text).toContain("including one named by the user, keep that exact path and do not scan");
        expect(text).toContain("If it cannot be read");
        expect(text).toContain("silently substituting another plan would act on the wrong requirement");
    });

    test("candidate ambiguity shows every option and never takes newest", () => {
        const text = generated();
        expect(text).toContain("Show every candidate");
        expect(text).toContain("never select the first or newest candidate");
        expect(text).toMatch(/spawned or headless session[\s\S]*BLOCKED/);
    });

    test("the former private glob and output dialect are retired", () => {
        const text = generated();
        expect(text).not.toMatch(/ls -t.*plan-\*\.md/);
        expect(text).not.toMatch(/PLANS=\$\(ls -t/);
        expect(text).not.toContain("Several `PLAN:` lines");
        expect(text).not.toContain("AMBIGUOUS:");
        expect(text).not.toContain("the first line is the current one");
    });

    test("plan relevance is checked from content rather than provenance metadata", () => {
        const text = generated().replace(/\s+/g, " ");
        expect(text).toContain("Read the selected plan in full");
        expect(text).toContain("filename, branch hint, timestamp, or mtime is not proof of relevance");
    });
});
