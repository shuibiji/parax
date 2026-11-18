/**
 * @fileoverview 验证共享视觉流程和 Design Shotgun 的产物消费
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {getHostConfig} from "../hosts";
import {renderTemplate} from "../scripts/gen-skill-docs.ts";
import {RESOLVERS, type BuildContext} from "../scripts/resolvers";
import {
    genDesignRuntime,
    genDesignSetup,
    genDesignShotgunLoop,
} from "../scripts/resolvers/gen-design-runtime.ts";

const ROOT = join(import.meta.dir, "..");

/**
 * 构造生产模板的宿主上下文
 * @param skillName 父技能名称
 * @param hostName 宿主名称
 */
function context(skillName: string, hostName: string): BuildContext {
    return {skillName, hostName, tier: 2, runtimeRootVar: "${PARAX_ROOT}", binDir: "${PARAX_ROOT}/bin/", explainLevel: "default", model: hostName};
}

/**
 * 用生产构建器展开主模板或分段
 * @param skill 父技能名称
 * @param file 模板相对路径
 * @param host 宿主名称
 */
function render(skill: string, file: string, host = "claude"): string {
    return renderTemplate(readFileSync(join(ROOT, "skills", skill, file), "utf8"), skill, getHostConfig(host), 2);
}

/**
 * 核对各个必需边界按序执行
 * @param text 已展开的流程
 * @param steps 必需的顺序锚点
 */
function ordered(text: string, steps: string[]): void {
    let previous = -1;
    for (const step of steps) {
        const index = text.indexOf(step, previous + 1);
        expect(index, step).toBeGreaterThan(previous);
        previous = index;
    }
}

describe("shared visual runtime consumption", () => {
    test.each(["claude", "codex"])("composes shared stages for each entry on %s", (host) => {
        for (const mode of ["consultation", "shotgun"] as const) {
            const ctx = context(`design-${mode}`, host);
            const runtime = genDesignRuntime(ctx, mode);
            expect(runtime).toBe(`${genDesignSetup(ctx)}\n\n${genDesignShotgunLoop(ctx)}`);
            expect(runtime.replace(/\s+/g, " ")).toContain("complete design brief, exact design directory, and original-label/path list are confirmed");
            expect(runtime).toContain("ratings keys must exactly match the current retained label set");
            expect(runtime).toContain('"pass":true,"issues":""');
            expect(runtime).toContain('"pass":false,"issues":"<concrete issue>"');
            expect(runtime).toContain("skipped warning");
            expect(runtime).not.toContain("PLAN_SNAPSHOT");
            expect(runtime).not.toContain("Approved Mockups");
            expect(runtime).not.toContain("7/10");
            ordered(runtime, ["### Generate and Inspect", "### Comparison Board", "### Wait and Read Feedback", "### Confirm and Save Approval"]);
            expect(runtime).toContain(host === "codex" ? "current Codex host's `$imagegen`" : 'parax-design.ts" imagegen');
        }
    });

    test.each(["claude", "codex"])("renders only the current entry's unavailable-backend outcome on %s", (host) => {
        const outcomes = {
            "plan-design-review": "Continue the complete text review without a new image approval.",
            "design-consultation": "when the user has not skipped previews, the caller writes the HTML preview",
            "design-shotgun": "Retain the confirmed briefs and stop at the unfinished visual step.",
        };
        for (const [skill, outcome] of Object.entries(outcomes)) {
            const setup = genDesignSetup(context(skill, host)).replace(/\s+/g, " ");
            expect(setup).toContain(outcome);
            for (const [otherSkill, otherOutcome] of Object.entries(outcomes)) {
                if (otherSkill !== skill) {
                    expect(setup).not.toContain(otherOutcome);
                }
            }
        }
    });

    test("records explicit rejection before regeneration and approval taste after strict approval", () => {
        const runtime = genDesignRuntime(context("design-shotgun", "claude"), "shotgun");
        ordered(runtime, [
            'parax-design.ts" feedback read', 'parax-design.ts" taste rejected', 'parax-design.ts" taste show',
            'rm -- "$_DESIGN_DIR/feedback-pending.json"', 'parax-design.ts" board reload',
            'parax-design.ts" approval write', 'parax-design.ts" taste show', 'parax-design.ts" taste approved',
            'parax-design.ts" taste show',
        ]);
        expect(runtime).toContain("Omit `--reason` when no reason was confirmed");
        expect(runtime.replace(/\s+/g, " ")).toContain("The same confirmation can cover rejection and its reason");
        expect(runtime.replace(/\s+/g, " ")).toContain("return the approved image");
    });

    test("keeps PDR approval independent of taste and requires all fixed previews", () => {
        const pdr = genDesignShotgunLoop(context("plan-design-review", "claude"));
        expect(pdr).toContain('parax-design.ts" approval write');
        expect(pdr).not.toContain('parax-design.ts" taste');
        for (const skill of ["plan-design-review", "design-consultation"]) {
            const setup = genDesignSetup(context(skill, "claude"));
            expect(setup).toContain(skill === "plan-design-review" ? "A/B/C must all be generated" : "A/B/C must all succeed");
        }
        expect(genDesignSetup(context("design-shotgun", "claude")).replace(/\s+/g, " ")).toContain("Only after explicit user agreement, remove an item whose retries are exhausted from the current list");
    });

    test("registers identical UX rules in PDR and shotgun before concepts", () => {
        expect(typeof RESOLVERS.UX_PRINCIPLES).toBe("function");
        const rules = RESOLVERS.UX_PRINCIPLES!(context("design-shotgun", "claude"));
        const pdr = render("plan-design-review", "SKILL.md.tmpl");
        const exploration = render("design-shotgun", "sections/exploration.md.tmpl");
        expect(pdr).toContain(rules);
        expect(exploration).toContain(rules);
        ordered(exploration, ["### User Behavior Rules", "## Direction Concepts"]);
        expect(rules).toContain("touch targets of at least 44px");
    });
});

describe("Design Shotgun entry consumption", () => {
    test("consumes the selected Plan mockup image and recorded constraints", () => {
        const text = render("design-shotgun", "sections/exploration.md.tmpl");
        ordered(text, ["consume its exact path, direction, and notes", "then Read that exact PNG", "use the image with those constraints"]);
    });

    test.each(["claude", "codex"])("expands the runtime only at generation on %s", (host) => {
        const main = render("design-shotgun", "SKILL.md.tmpl", host);
        ordered(main, ["## Step 0", "## Step 1", "## Step 2", "## Step 3"]);
        const selection = host === "codex" ? main : render("design-shotgun", "sections/feedback-and-approval.md.tmpl", host);
        ordered(selection, ["### Design Setup", "### Confirm and Save Approval", "## Optional Plan Writeback"]);
        expect(main).not.toContain("{{");
        const exploration = render("design-shotgun", "sections/exploration.md.tmpl", host);
        expect(exploration).toContain("at most two rounds");
        expect(exploration).toContain("1–8 variants, default 3");
        expect(exploration).toContain("reverse path order, at most five");
        expect(exploration).toContain("parax-design.ts approval read");
        expect(exploration).toContain("parax-plan.ts read-published");
        expect(exploration).toContain("## Revisit");
        expect(exploration).toContain("current disk PNGs");
    });

    test("consumes a current-page capture before confirmed briefs", () => {
        const text = render("design-shotgun", "sections/exploration.md.tmpl");
        ordered(text, ["parax-browser.ts status", 'parax-browser.ts goto "<exact-page-url>"', "parax-browser.ts snapshot", 'parax-browser.ts screenshot "<exact-browser-input-png>"', 'cp -- "<exact-browser-input-png>" "$_DESIGN_DIR/current.png"', 'Read `$_DESIGN_DIR/current.png`', "## Direction Concepts"]);
        expect(text).toContain("visible text, hierarchy, colors, font characteristics, spacing, alignment");
        expect(text).toContain("source analysis, exact source path, retained elements, and confirmed changes");
        expect(text).toContain("stop at the source-image step");
    });

    test("publishes optional Plan mockups with full-list input and every strict read", () => {
        const text = render("design-shotgun", "sections/feedback-and-approval.md.tmpl");
        ordered(text, ["separate writeback question", "parax-plan.ts prepare-revision", "parax-plan.ts read-revision", "parax-plan.ts replace-mockups", "parax-plan.ts publish-revision", "parax-plan.ts read-published"]);
        expect(text.match(/parax-plan\.ts read-revision/g)).toHaveLength(2);
        expect(text).toContain('"mockups":[{"screen":');
        expect(text).toContain("preserve unrelated screens");
        expect(text).toContain('"$PLAN_TEMP" "$APPROVED_MOCKUPS_INPUT"');
    });
});
