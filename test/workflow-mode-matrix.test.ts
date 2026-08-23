/**
 * @fileoverview 主链"有/无计划"的分流合同。
 *
 * 两条纪律：
 *  1. 只证明最终技能手册明确写了分流。代理是否照做由付费用例证明，这里不冒充行为验证。
 *  2. 匹配前把空白折叠。散文重排（换行、缩进变化）不该让测试变红——那不代表合同变了。
 *
 * 除了"文里提过"，还钉住**定位段的出口**：入口若从"去补跑 /plan"改回冷停，
 * 只查尾部那节提议段是查不出来的。
 */
import {describe, test, expect} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {REQUIRED_PLAN_SKILLS} from "./helpers/skill-behavior-registry.ts";

const ROOT = join(import.meta.dir, "..");

/**
 * 折叠空白后再比对；反引号、星号、反斜杠一并归一。
 * 反斜杠必须去：模板里为了转义写的 \` 会原样进产物。
 */
const flat = (text: string): string => text.replace(/\s+/g, " ").replace(/[`*\\]/g, "");
const skill = (name: string): string => flat(readFileSync(join(ROOT, "skills", name, "SKILL.md"), "utf8"));

const PREREQUISITE = [...REQUIRED_PLAN_SKILLS];
const HEADLESS_NEXT_STEP =
    "headless follows the preamble's BLOCKED rule and must end its final response with: " +
    '"No plan on branch <branch> — run /plan first, then re-run this skill."';

function prerequisiteProblems(text: string): string[] {
    const required = [
        "NO_PLAN (no plan on this branch, or detached HEAD) → go to the Prerequisite Skill",
        "## Prerequisite Skill Offer",
        "A) Run /plan now",
        "B) Stop for now",
        "Choose B instead",
        HEADLESS_NEXT_STEP,
    ];
    return required.filter((part) => !text.includes(part));
}

describe("没有 plan 时的三类分流", () => {
    for (const name of PREREQUISITE) {
        test(`${name}:定位段出口指向提议，spawned 选停，headless BLOCKED 后给正面下一步`, () => {
            expect(prerequisiteProblems(skill(name))).toEqual([]);
        });
    }

    test("删掉 headless 的 /plan 下一步会让合同守卫失败", () => {
        const text = skill("autoplan");
        const mutated = text.replace(
            "run /plan first, then re-run this skill",
            "stop without a next step",
        );
        expect(mutated, "变异锚点没有命中产物").not.toBe(text);
        expect(prerequisiteProblems(mutated)).toContain(HEADLESS_NEXT_STEP);
    });

    test("implement: selected plan is pipeline; no-plan stays an explicit choice", () => {
        const text = skill("implement");
        expect(text).toContain("NO_PLAN → continue to the consumer's explicit no-plan mode fork; do not assume a mode");
        expect(text).toContain("Step 0.2 selected a plan");
        expect(text).toContain("if SESSION_KIND is headless, BLOCKED");
        expect(text).toContain("explicitly request standalone implement");
        expect(text).toContain("If B: standalone mode");
        expect(text).toContain("skip Steps 1.1–1.3");
    });

    test("review: no selected project plan becomes diff-first standalone", () => {
        const text = skill("review");
        expect(text).toContain("NO_PLAN → continue in standalone mode; no plan-scoped checks apply");
        expect(text).toContain("Standalone mode (no plan.md — reference-aligned: diff-first, audit only)");
        expect(text).toContain('Standalone mode (plan: "none"): records audit trail only');
    });

    test("ship: selection freezes pipeline or standalone state", () => {
        const text = skill("ship");
        expect(text).toContain("NO_PLAN → continue in standalone mode; no plan-scoped checks apply");
        expect(text).toContain("Pipeline: SHIP_MODE=pipeline, PLAN_PATH=<selected absolute path>");
        expect(text).toContain("Standalone: SHIP_MODE=standalone, PLAN_PATH is empty, PLAN_BASE=none");
    });
});

describe("pipeline 与 standalone 的闸不能混用", () => {
    test("implement standalone skips plan-scoped readiness without granting it", () => {
        const text = skill("implement");
        expect(text).toContain("skip Steps 1.1–1.3 (no plan, review-readiness check, or embedded CASE to consume)");
        expect(text).toContain("review clearance stays with the pipeline");
    });

    test("review standalone 记录不授予 plan-scoped clearance", () => {
        const text = skill("review");
        expect(text).toContain("it grants no plan-scoped clearance");
    });

    test("ship standalone 台账 plan 字段必须是 none", () => {
        const text = skill("ship");
        expect(text).toContain("plan is the located plan's basename (pipeline mode) or \"none\" (standalone)");
    });
});

describe("会话类型的处置在共享开场白里，只有一处真相", () => {
    test("每个带开场白的 skill 都回显 SESSION_KIND 并限定三个合法值", () => {
        const consumers = [...new Bun.Glob("skills/*/SKILL.md.tmpl").scanSync({cwd: ROOT})]
            .filter((rel) => /^preamble-tier:\s*\d+/m.test(readFileSync(join(ROOT, rel), "utf8")))
            .map((rel) => rel.split("/")[1]!);
        expect(consumers.length).toBe(14);
        expect(consumers).toContain("plan-design-review");
        for (const name of consumers) {
            const text = skill(name);
            expect(text, `${name} 没回显 SESSION_KIND`).toContain("echo \"SESSION_KIND: $_SESSION_KIND\"");
            expect(text, `${name} 没有限定会话类型闭集`).toContain("in spawned|headless|interactive)");
        }
    });
});

type PlanningReview = "R" | "D" | "E";
type PlanningReadiness = "missing-engineering-decision" | "stale-design" | "stale-direction" | "current";
type CaseReadiness = "missing-case-decision" | "invalid-case" | "stale-case" | "current";

function planningReadiness(sequence: readonly PlanningReview[], uiScope = true): PlanningReadiness {
    let latestDirection = -1;
    let currentDesign: string | null = null;
    let engineeringIndex = -1;
    let engineeringDesign: string | null = null;

    for (const [index, review] of sequence.entries()) {
        if (review === "R") latestDirection = index;
        if (review === "D" && uiScope) currentDesign = `design-${index}`;
        if (review === "E") {
            engineeringIndex = index;
            engineeringDesign = currentDesign;
        }
    }
    if (engineeringIndex < 0) return "missing-engineering-decision";
    if (engineeringDesign !== currentDesign) return "stale-design";
    if (latestDirection > engineeringIndex) return "stale-direction";
    return "current";
}

function caseReadiness(input: {
    shape: "absent" | "malformed" | "valid";
    currentDesign: string | null;
    caseRow: "missing" | string;
}): CaseReadiness {
    if (input.shape === "malformed") return "invalid-case";
    if (input.shape === "absent") return "missing-case-decision";
    if (input.currentDesign !== null && input.caseRow !== input.currentDesign) return "stale-case";
    return "current";
}

const PLANNING_SEQUENCE_EXPECTATIONS: Readonly<Record<string, PlanningReadiness>> = {
    "": "missing-engineering-decision",
    R: "missing-engineering-decision",
    D: "missing-engineering-decision",
    E: "current",
    RD: "missing-engineering-decision",
    DR: "missing-engineering-decision",
    RE: "current",
    ER: "stale-direction",
    DE: "current",
    ED: "stale-design",
    RDE: "current",
    RED: "stale-design",
    DRE: "current",
    DER: "stale-direction",
    ERD: "stale-design",
    EDR: "stale-design",
};

describe("planning review order state matrix", () => {
    test("every subset and ordering of direction, design, and engineering review has one outcome", () => {
        expect(Object.keys(PLANNING_SEQUENCE_EXPECTATIONS)).toHaveLength(16);
        for (const [sequence, expected] of Object.entries(PLANNING_SEQUENCE_EXPECTATIONS)) {
            expect(planningReadiness([...sequence] as PlanningReview[]), sequence || "empty sequence")
                .toBe(expected);
        }
    });

    test("no-UI design skips have no design identity and do not invalidate later engineering review", () => {
        expect(planningReadiness(["R", "D", "E"], false)).toBe("current");
        expect(planningReadiness(["E", "D"], false)).toBe("current");
    });

    test("rerunning the invalidated phase restores current evidence", () => {
        expect(planningReadiness(["D", "E", "D"])).toBe("stale-design");
        expect(planningReadiness(["D", "E", "D", "E"])).toBe("current");
        expect(planningReadiness(["R", "E", "R"])).toBe("stale-direction");
        expect(planningReadiness(["R", "E", "R", "E"])).toBe("current");
    });

    test("absent, malformed, valid, and stale CASE evidence stay distinct", () => {
        expect(caseReadiness({shape: "absent", currentDesign: null, caseRow: "missing"}))
            .toBe("missing-case-decision");
        expect(caseReadiness({shape: "malformed", currentDesign: null, caseRow: "missing"}))
            .toBe("invalid-case");
        expect(caseReadiness({shape: "valid", currentDesign: null, caseRow: "missing"}))
            .toBe("current");
        expect(caseReadiness({shape: "valid", currentDesign: "design-2", caseRow: "missing"}))
            .toBe("stale-case");
        expect(caseReadiness({shape: "valid", currentDesign: "design-2", caseRow: "design-1"}))
            .toBe("stale-case");
        expect(caseReadiness({shape: "valid", currentDesign: "design-2", caseRow: "design-2"}))
            .toBe("current");
    });

    test("the generated skills carry every rule used by the matrix", () => {
        const implement = skill("implement");
        const planCase = skill("plan-case");
        const autoplan = skill("autoplan");
        const design = skill("plan-design-review");

        expect(implement).toContain("No qualifying plan-eng-review record → engineering planning evidence is absent");
        expect(implement).toContain("B) Continue for this run with no engineering-review evidence");
        expect(implement).toContain("A headless session without that prior authorization is BLOCKED");
        expect(implement).toContain("Design identity gate");
        expect(implement).toContain("Planning review ordering gate");
        expect(implement).toContain("ordering mismatch cannot be waived");
        expect(implement).toContain("INVALID_CASE, INVALID_PLAN_ARTIFACT, or an unreadable plan → STOP");
        expect(implement).toContain("NO_CASE in pipeline mode → strongly recommend /plan-case");
        expect(implement).toContain("latest plan-case predates the approved design. STOP");
        expect(planCase).toContain("different ID means the engineering review predates the current design");
        expect(design).toContain("If there is no UI scope");
        expect(design).toContain("Do not create a design run, task JSONL, review record, Approved Mockups section");

        const phase1 = autoplan.indexOf("## Phase 1 — plan-review");
        const phase2 = autoplan.indexOf("## Phase 2 — plan-design-review");
        const phase3 = autoplan.indexOf("## Phase 3 — plan-eng-review");
        const phase4 = autoplan.indexOf("## Phase 4 — Final Approval Gate");
        expect(phase1).toBeGreaterThanOrEqual(0);
        expect(phase2).toBeGreaterThan(phase1);
        expect(phase3).toBeGreaterThan(phase2);
        expect(phase4).toBeGreaterThan(phase3);
        expect(autoplan).toContain("run is not finally approved: do not write any final ledger row");
    });
});
