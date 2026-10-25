/**
 * @fileoverview 验证 standalone Plan Review 六阶段流程和深度评审合同
 */

import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {genOutsideVoice} from "../scripts/resolvers/gen-outside-voice.ts";
import {genPlanReviewRequirementClarification}
    from "../scripts/resolvers/gen-plan-review-requirement-clarification.ts";
import {genPlanningVoicePass} from "../scripts/resolvers/gen-planning-voice-protocol.ts";
import {codexSkillPath} from "./helpers/generated-host-products.ts";

const ROOT = join(import.meta.dir, "..");
const TEMPLATE = "skills/plan-review/SKILL.md.tmpl";
const SECTION_TEMPLATE = "skills/plan-review/sections/review-sections.md.tmpl";

/**
 * 读取仓库中的固定文本
 * @param path 仓库相对路径
 * @returns 文件正文
 */
function text(path: string): string {
    return readFileSync(join(ROOT, path), "utf8");
}

/**
 * 拼接主模板和 Claude 宿主的评审分段
 * @returns 可检查阶段顺序的模板正文
 */
function assembledTemplate(): string {
    const outsideVoice = genOutsideVoice({
        skillName: "plan-review",
        tier: 2,
        runtimeRootVar: "${PARAX_ROOT}",
        binDir: "${PARAX_ROOT}/bin",
        explainLevel: "default",
        hostName: "claude",
    });
    return text(TEMPLATE)
        .replace("{{SECTION:review-sections}}", text(SECTION_TEMPLATE))
        .replace("{{OUTSIDE_VOICE}}", outsideVoice);
}

/**
 * 断言标记按固定顺序出现
 * @param source 待检查正文
 * @param markers 有序标记
 */
function expectOrder(source: string, ...markers: string[]): void {
    let previous = -1;
    for (const marker of markers) {
        const current = source.indexOf(marker);
        expect(current, `${marker} missing`).toBeGreaterThan(previous);
        previous = current;
    }
}

/**
 * 统计固定字面量出现次数
 * @param source 待检查正文
 * @param value 目标字面量
 * @returns 出现次数
 */
function occurrences(source: string, value: string): number {
    return source.split(value).length - 1;
}

describe("standalone Plan Review workflow", () => {
    test("keeps the six phases in their fixed order", () => {
        const skill = assembledTemplate();
        expectOrder(
            skill,
            "## Phase 1: Context Gathering",
            "## Phase 2: Foundation Analysis",
            "## Phase 3: Scope Review and Plan Direction",
            "## Phase 4: Review Sections",
            "## Phase 5: Outside Voice",
            "## Phase 6: Finalize and Publish",
        );
    });

    test("generates both host-specific Outside Voice stages", () => {
        const claude = `${text("skills/plan-review/SKILL.md")}\n${text("skills/plan-review/sections/review-sections.md")}`;
        const codex = readFileSync(codexSkillPath("plan-review"), "utf8");

        expect(claude).not.toContain("{{");
        expect(claude).toContain(
            "standalone Plan Review requires one existing formal Plan, and recommend `/plan`",
        );
        expect(claude).toContain("parax-spec-review.ts write");
        expect(claude).toContain("## Phase 5: Outside Voice");
        expect(claude).toMatch(/Run fresh Claude first in the foreground/);
        expect(claude).toContain("parax-plan-review-voices.ts high claude");
        expect(claude).toContain("use `TaskOutput` with `block:true` as the only wait path");
        expect(claude).toContain("call `TaskOutput` again with the same task ID");
        expect(claude.replace(/\s+/g, " ")).toContain(
            "Starting the runner is dispatch, not completion",
        );
        expect(claude).toContain("byte-for-byte identical");
        expect(claude).toContain("300000ms without model progress");
        expect(claude).toContain("disables every reviewer tool at runtime");
        expect(claude).not.toContain("Invoke one fresh Claude Agent");
        expect(claude).not.toContain("parax-codex.ts run review high");
        expect(codex).not.toContain("{{");
        expect(codex).toContain("Spec Review unavailable on the Codex host");
        expect(codex).not.toContain("parax-spec-review.ts write");
        expect(codex).toContain("## Phase 5: Outside Voice");
        expect(codex).toMatch(/Run fresh Claude first in the foreground/);
        expect(codex).toContain("parax-plan-review-voices.ts high codex");
        expect(codex).toContain("synchronously in one foreground shell command without a host timeout");
        expect(codex.replace(/\s+/g, " ")).toContain(
            "The shell command itself is the only wait path",
        );
        expect(codex).toContain("never starts Codex as its own Outside Voice");
        expect(codex).not.toContain("TaskOutput");
        expect(codex).not.toContain("outside voices unavailable");
        expect(codex).not.toContain("Agent tool");
        expect(codex).not.toContain("parax-codex.ts run review high");
    });

    test("does not replace the Autoplan review pass", () => {
        const autoplan = genPlanningVoicePass({
            skillName: "autoplan",
            tier: 2,
            runtimeRootVar: "${PARAX_ROOT}",
            binDir: "${PARAX_ROOT}/bin",
            explainLevel: "default",
            hostName: "claude",
        }, "plan-review");

        expect(autoplan).toContain("blind and contextual outside voices");
        expect(autoplan).toContain("parax-codex.ts run review high");
        expect(autoplan).not.toContain("parax-plan-review-voices.ts");
    });

    test("limits nested Plan shaping and updates only the retained revision", () => {
        const clarification = genPlanReviewRequirementClarification();
        expectOrder(
            clarification,
            "Phase 1: Context Gathering",
            "Phase 2: Requirement Clarification",
            "Phase 2.5: Related Plan Discovery",
            "Phase 2.75: External Practices",
            "Phase 3: Premise Challenge",
            "Phase 4: Alternatives Generation",
            "Phase 4.5: Plan Synthesis",
            "Skip the Plan Skill's Preamble",
            'update-base "$PLAN_TEMP"',
            'read-revision "$PLAN_TEMP"',
        );
        expect(clarification).toContain("Follow only these named sections");
        expect(clarification).toContain("cannot replace `PLAN_FILE`, create a successor Plan");
        expect(clarification.replace(/\s+/g, " ")).toContain(
            "the same `PLAN_TEMP` path remains active",
        );
        expect(clarification).toContain("The model never edits `PLAN_FILE` directly");
    });

    test("runs foundation analysis before scope review", () => {
        const section = text(SECTION_TEMPLATE);
        expectOrder(
            section,
            "## Phase 2: Foundation Analysis",
            "### Premise Challenge",
            "### Existing Code Leverage",
            "### Dream State Mapping",
            "### Implementation Alternatives",
            "### Counter-evidence and Confidence",
            "## Phase 3: Scope Review and Plan Direction",
        );
        expect(section).toContain("Compare at least two genuinely different, implementable approaches");
        expect(section).toContain("When only one approach survives");
        expect(section).toContain("overall effort as `S | M | L | XL`");
    });

    test("uses the fixed scope modes and direct explicit-mode selection", () => {
        const section = text(SECTION_TEMPLATE);
        expectOrder(
            section,
            "## Phase 3: Scope Review and Plan Direction",
            "SCOPE_EXPANSION",
            "SELECTIVE_EXPANSION",
            "HOLD_SCOPE",
            "SCOPE_REDUCTION",
            "### Run the selected scope review",
        );
        expect(section).toContain("adopt that mode without asking again");
        expect(section).toContain("Once selected, do not drift to another mode silently");
        expect(section).toContain("All three values are zero for Hold and Reduction");
    });
});

describe("standalone Plan Review field evidence", () => {
    test("names every current Plan semantic field", () => {
        const source = `${text(TEMPLATE)}\n${text(SECTION_TEMPLATE)}`;
        for (const field of [
            "problemStatement",
            "motivation",
            "constraints",
            "narrowestWedge",
            "nonGoals",
            "premises",
            "approachesConsidered",
            "recommendedApproach",
            "risksAndDrawbacks",
            "dependencies",
            "openQuestions",
            "successCriteria",
            "distributionPlan",
            "nextSteps",
            "independentReviewEvidence",
        ]) {
            expect(source, `${field} is not addressed`).toContain(`\`${field}\``);
        }
        expect(source).toContain("`PLAN_SNAPSHOT`");
        expect(source).toContain("quote its current text when present");
        expect(source).toContain("name the missing field");
    });
});

describe("standalone Plan Review deep review", () => {
    test("keeps all eleven technical sections", () => {
        const section = text(SECTION_TEMPLATE);
        for (const heading of [
            "### 1. Architecture",
            "### 2. Error & Rescue",
            "### 3. Security",
            "### 4. Data Flow & Interaction",
            "### 5. Code Quality",
            "### 6. Tests",
            "### 7. Performance",
            "### 8. Observability",
            "### 9. Deployment",
            "### 10. Long-Term Trajectory",
            "### 11. Design & UX",
        ]) {
            expect(section, `${heading} missing`).toContain(heading);
        }
        expect(section).toContain("Sections 1-10 always run");
        expect(section).toContain("Run Section 11 only when `UI_SCOPE=yes`");
    });

    test("requires one user decision and pause for every section", () => {
        const section = text(SECTION_TEMPLATE);
        const flattened = section.replace(/\s+/g, " ");
        expect(section).toContain("Every substantive finding receives its own AskUserQuestion");
        expect(occurrences(
            flattened,
            "Resolve each finding, state the Section result, and pause.",
        )).toBe(11);
    });

    test("keeps every required output and the critical-gap rule", () => {
        const section = text(SECTION_TEMPLATE);
        for (const output of [
            "NOT in scope",
            "What already exists",
            "Dream state delta",
            "Error & Rescue Registry",
            "Failure Modes Registry",
            "TODO proposals",
            "Scope Expansion Decisions",
            "Architecture`, `Data Flow`, `State Machine`, `Error Flow`, `Deployment`, and `Rollback`",
            "Stale Diagram Audit",
            "Implementation Tasks",
            "Completion Summary",
            "Unresolved Decisions",
        ]) {
            expect(section, `${output} output missing`).toContain(output);
        }
        expect(section.replace(/\s+/g, " ")).toContain(
            "A row with `rescued:no`, no test, and a silent user result is a `CRITICAL GAP`",
        );
    });
});
