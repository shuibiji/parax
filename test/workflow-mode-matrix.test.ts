/**
 * @fileoverview 验证主工作流有无计划时的分流和证据时序
 */
import {describe, test, expect} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {REQUIRED_PLAN_SKILLS} from "./helpers/skill-behavior-registry.ts";

const ROOT = join(import.meta.dir, "..");

/**
 * 折叠并归一化散文空白和标记
 * @param text 原始正文
 * @returns 归一化正文
 */
const flat = (text: string): string => text.replace(/\s+/g, " ").replace(/[`*\\]/g, "");

/**
 * 读取并归一化指定 Skill 正文
 * @param name Skill 名称
 * @returns 归一化正文
 */
const skill = (name: string): string =>
    flat(readFileSync(join(ROOT, "skills", name, "SKILL.md"), "utf8"));

const PREREQUISITE = [...REQUIRED_PLAN_SKILLS];
const HEADLESS_NEXT_STEP =
    "headless follows the preamble's BLOCKED rule and must end its final response with: " +
    '"No plan on branch <branch> — run /plan first, then re-run this skill."';

/**
 * 找出缺少的计划前置分流规则
 * @param text Skill 正文
 * @returns 缺失规则
 */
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

describe("no-plan routing by session type", () => {
    for (const name of PREREQUISITE) {
        test(`${name}: locator offers plan, spawned stops, and headless reports the next step`, () => {
            expect(prerequisiteProblems(skill(name))).toEqual([]);
        });
    }

    test("the contract guard fails when the headless plan next step is removed", () => {
        const text = skill("autoplan");
        const mutated = text.replace(
            "run /plan first, then re-run this skill",
            "stop without a next step",
        );
        expect(mutated, "Mutation anchor did not match the product").not.toBe(text);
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

describe("pipeline and standalone gates remain separate", () => {
    test("implement standalone skips plan-scoped readiness without granting it", () => {
        const text = skill("implement");
        expect(text).toContain("skip Steps 1.1–1.3 (no plan, review-readiness check, or embedded CASE to consume)");
        expect(text).toContain("review clearance stays with the pipeline");
    });

    test("review standalone records do not grant plan-scoped clearance", () => {
        const text = skill("review");
        expect(text).toContain("it grants no plan-scoped clearance");
    });

    test("ship standalone ledger records use none for plan", () => {
        const text = skill("ship");
        expect(text).toContain("plan is the located plan's basename (pipeline mode) or \"none\" (standalone)");
    });
});

describe("session handling has one source in the shared preamble", () => {
    test("every preamble consumer prints SESSION_KIND and validates its two values", () => {
        const consumers = [...new Bun.Glob("skills/*/SKILL.md.tmpl").scanSync({cwd: ROOT})]
            .filter((rel) => /^preamble-tier:\s*\d+/m.test(readFileSync(join(ROOT, rel), "utf8")))
            .map((rel) => rel.split("/")[1]!);
        expect(consumers.length).toBe(20);
        expect(consumers).toContain("plan-design-review");
        for (const name of consumers) {
            const text = skill(name);
            expect(text, `${name} does not print SESSION_KIND`)
                .toContain("echo \"SESSION_KIND: $_SESSION_KIND\"");
            expect(text, `${name} does not constrain the session-kind enum`)
                .toContain("in spawned|interactive)");
        }
    });
});

type PlanningReview = "R" | "D" | "E";
type PlanningReadiness = "missing-engineering-decision" | "stale-design" | "stale-direction" | "current";
type CaseReadiness = "missing-case-decision" | "invalid-case" | "stale-case" | "current";

/**
 * 计算规划评审序列的就绪状态
 * @param sequence 评审阶段序列
 * @param uiScope 是否包含界面范围
 * @returns 规划就绪状态
 */
function planningReadiness(sequence: readonly PlanningReview[], uiScope = true): PlanningReadiness {
    let latestDirection = -1;
    let currentDesign: string | null = null;
    let engineeringIndex = -1;
    let engineeringDesign: string | null = null;

    for (const [index, review] of sequence.entries()) {
        if (review === "R") {
            latestDirection = index;
        }
        if (review === "D" && uiScope) {
            currentDesign = `design-${index}`;
        }
        if (review === "E") {
            engineeringIndex = index;
            engineeringDesign = currentDesign;
        }
    }
    if (engineeringIndex < 0) {
        return "missing-engineering-decision";
    }
    if (engineeringDesign !== currentDesign) {
        return "stale-design";
    }
    if (latestDirection > engineeringIndex) {
        return "stale-direction";
    }
    return "current";
}

/**
 * 计算 CASE 证据的就绪状态
 * @param input CASE 形状和设计身份
 * @returns CASE 就绪状态
 */
function caseReadiness(input: {
    shape: "absent" | "malformed" | "valid";
    currentDesign: string | null;
    caseRow: "missing" | string;
}): CaseReadiness {
    if (input.shape === "malformed") {
        return "invalid-case";
    }
    if (input.shape === "absent") {
        return "missing-case-decision";
    }
    if (input.currentDesign !== null && input.caseRow !== input.currentDesign) {
        return "stale-case";
    }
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
        const planCase = skill("plan-case-review");
        const autoplan = skill("autoplan");
        const design = skill("plan-design-review");

        expect(implement).toContain("No qualifying plan-eng-review record → engineering planning evidence is absent");
        expect(implement).toContain("B) Continue for this run with no engineering-review evidence");
        expect(implement).toContain("A headless session without that prior authorization is BLOCKED");
        expect(implement).toContain("Design identity gate");
        expect(implement).toContain("Planning review ordering gate");
        expect(implement).toContain("ordering mismatch cannot be waived");
        expect(implement).toContain("INVALID_CASE, INVALID_PLAN_ARTIFACT, or an unreadable plan → STOP");
        expect(implement).toContain("NO_CASE in pipeline mode → strongly recommend /plan-case-review");
        expect(implement).toContain("latest plan-case-review predates the approved design. STOP");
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
