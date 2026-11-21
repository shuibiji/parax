/**
 * @fileoverview 验证 Plan Review 借用 /plan 需求梳理的范围、写回方式和复核统计
 */
import {describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {genPlanReviewRequirementClarification} from "../scripts/resolvers/gen-plan-review-requirement-clarification.ts";

const ROOT = join(import.meta.dir, "..");
const OUTPUT = genPlanReviewRequirementClarification();
// 连续空白换成一个空格后的生成文字
const FLAT = OUTPUT.replace(/\s+/g, " ");

/**
 * 读取生成后的 /plan 主文件和全部分段
 */
function planText(): string {
    const sections = join(ROOT, "skills", "plan", "sections");
    return [readFileSync(join(ROOT, "skills", "plan", "SKILL.md"), "utf8")]
        .concat(readdirSync(sections).filter((name) => name.endsWith(".md")).map((name) => readFileSync(join(sections, name), "utf8")))
        .join("\n");
}

/**
 * 用模拟的 parax-plan.ts 执行含指定命令的写回 Bash 块
 * @param marker 用来找到 Bash 块的命令片段
 * @param failAt 让模拟命令失败的子命令，不传时全部成功
 * @returns 退出码、模拟命令依次收到的调用，以及暂存输入是否还在
 */
function runWriteBlock(marker: string, failAt?: string): {status: number; calls: string[]; inputKept: boolean} {
    const block = [...OUTPUT.matchAll(/```bash\n([\s\S]*?)```/g)]
        .map((match) => match[1]!)
        .find((value) => value.includes(marker))!;
    const dir = mkdtempSync(join(tmpdir(), "parax clarification block-"));
    try {
        mkdirSync(join(dir, "bin"));
        const calls = join(dir, "calls.txt");
        writeFileSync(join(dir, "bin", "parax-plan.ts"), `import {appendFileSync} from "node:fs";
const input = process.argv[2] === "update-base" ? await Bun.stdin.text() : "";
appendFileSync(${JSON.stringify(calls)}, \`\${process.argv.slice(2).join(" ")}\${input ? " <" + input : ""}\\n\`);
if (process.argv[2] === ${JSON.stringify(failAt ?? "")}) {
    process.exit(1);
}
`);
        const input = join(dir, "input.json");
        writeFileSync(input, "{}");
        const child = Bun.spawnSync(["bash", "-c", block], {
            cwd: dir,
            env: {...process.env, PARAX_ROOT: dir, PLAN_TEMP: "plan-temp.md", PLAN_BASE_UPDATE_INPUT: input, PLAN_BASE_REPLACE_INPUT: input},
            stdout: "pipe",
            stderr: "pipe",
        });
        return {
            status: child.exitCode ?? -1,
            calls: existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n") : [],
            inputKept: existsSync(input),
        };
    } finally {
        rmSync(dir, {recursive: true, force: true});
    }
}

describe("genPlanReviewRequirementClarification", () => {
    test("uses the parent decision and keeps the selected Plan", () => {
        expect(FLAT).toContain("In a standalone Plan Review, ask the user once");
        expect(FLAT).toContain("When the user agrees or Autoplan selects clarification");
        expect(FLAT).toContain("Ask about reuse only if it would change the proposed solution.");
        expect(FLAT).toContain("If the user declines, continue this Plan Review from the current evidence and do not ask again during this run.");
    });

    test("continues without inventing rules when /plan cannot be loaded", () => {
        expect(FLAT).toContain("If that file cannot be loaded, report the read error, state that Plan clarification is unavailable, and continue this review from the current `PLAN_TEMP`; never invent the missing Plan rules.");
    });

    test("runs the borrowed phases in order, with Related Plan Discovery right after the requirement statement", () => {
        const steps = OUTPUT.slice(OUTPUT.indexOf("Execute these existing steps:"), OUTPUT.indexOf("Before Phase 5"));
        const names = [...steps.matchAll(/`(Phase [^`]+)`/g)].map((match) => match[1]!);
        expect(names).toEqual([
            "Phase 1: Context Gathering",
            "Phase 2: Requirement Clarification",
            "Phase 2.5: Related Plan Discovery",
            "Phase 2.75: External Practices",
            "Phase 3: Premise Challenge",
            "Phase 4: Alternatives Generation",
            "Phase 4.5: Plan Synthesis",
            "Phase 5: Formal Plan",
        ]);
        expect(FLAT).toContain("as soon as the requirement statement is obtained, run `Phase 2.5: Related Plan Discovery`, then continue the remaining clarification");
        const text = planText();
        for (const name of names) {
            expect(text.match(new RegExp(`^#{2,4} ${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "gm"))?.length).toBe(1);
        }
    });

    test("skips publication, handoff and the shared parts", () => {
        expect(FLAT).toContain("Skip the Plan Skill's Preamble, Prior Decisions, Prior Learnings, standalone Plan write, publication, Decision Log, Learning, Exit, Handoff, and next-step recommendation.");
    });

    test("retains the existing independent and draft reviews and says when the draft review is unavailable", () => {
        const independent = OUTPUT.indexOf("Independent Review (optional)");
        expect(independent).toBeGreaterThan(OUTPUT.indexOf("Phase 3: Premise Challenge"));
        expect(independent).toBeLessThan(OUTPUT.indexOf("Phase 4: Alternatives Generation"));
        expect(OUTPUT).toContain("five checks, at most three rounds");
        expect(FLAT).toContain("If a later round fails, keep the usable findings, identify the draft they covered, and say whether the current draft was reviewed.");
        expect(FLAT).toContain("On Codex, use the Phase 5 text already included in the loaded Skill.");
        expect(FLAT).toContain("With no usable round, say that this candidate was not reviewed and keep the existing concerns.");
    });

    test("keeps nested decisions and publication with the parent", () => {
        expect(OUTPUT).toContain("Accept adopts this candidate; it does not publish the Plan");
        expect(OUTPUT).toContain("Autoplan's single final business gate");
        expect(OUTPUT).toContain("public permissions still apply");
        expect(FLAT).toContain("continue the original Foundation Analysis");
    });

    test("merges real review evidence without erasing unrelated concerns", () => {
        expect(OUTPUT).toContain("`independentReviewEvidence` and `reviewerConcerns`");
        expect(OUTPUT).toContain("preserve the existing evidence");
        expect(OUTPUT).toContain("Decision Audit Trail");
        expect(OUTPUT).toContain("Do not include `null`");
        expect(FLAT).toContain("Borrowed reviews never replace the parent's own Outside Voice or Autoplan phase reviews.");
    });

    test("records the Spec Review statistic as soon as the loop ends with a usable round", () => {
        expect(FLAT).toMatch(/When this Spec Review loop ends, before the candidate decision,.*`parax-spec-review\.ts write plan`.*exact current `PLAN_FILE`/);
        expect(FLAT).toContain("Whether the candidate is later adopted or the parent publishes does not change this record, and the parent does not write it again.");
        expect(FLAT).toContain("If a required value is missing, skip the statistic without requesting another review.");
        expect(FLAT).toContain("If staging fails or the writer rejects the input before saving, say that no record was written.");
        expect(FLAT).toContain("If the append may have succeeded before the error, report the save as unconfirmed and do not append again automatically.");
    });

    test("keeps an unfinished or cancelled candidate out of the revision but keeps a recorded statistic", () => {
        expect(FLAT).toContain("If the candidate is unfinished or cancelled before adoption, state the unadopted work and keep the original revision; a statistic already recorded for this attempt stays as recorded.");
        expect(OUTPUT).toContain("After adoption, compare the permitted fields");
    });

    test("a missing writing Section uses the same unavailable exit as a missing Skill", () => {
        expect(FLAT).toContain("On Claude, read the referenced writing Section if it has not already been loaded. If that read fails, use the same unavailable exit as for the Skill.");
        expect(FLAT).toContain("Revise updates and redisplays the candidate without another Spec Review. Restart returns to discovery and clarification in the loaded Plan.");
        expect(OUTPUT).toContain("declined, unavailable or omitted review must preserve the existing evidence");
        expect(FLAT).toContain("not write null or claim that old evidence came from this attempt");
    });

    test("never replaces the current Plan", () => {
        expect(FLAT).toContain("this nested run cannot replace `PLAN_FILE`, create a successor Plan, or change the current Plan's identity.");
    });

    test("writes back only fields that actually changed", () => {
        expect(FLAT).toContain("containing only fields whose confirmed non-empty string value actually changed.");
        expect(OUTPUT).toContain("An empty difference means no update command is needed.");
    });

    test("updates the current revision and reads it back", () => {
        expect(OUTPUT).toContain("bun \"${PARAX_ROOT}/bin/parax-plan.ts\" update-base \"$PLAN_TEMP\" < \"$PLAN_BASE_UPDATE_INPUT\" || exit $?");
        expect(OUTPUT).toContain("bun \"${PARAX_ROOT}/bin/parax-plan.ts\" read-revision \"$PLAN_TEMP\" || exit $?");
    });

    test("an accepted section deletion rewrites the complete base body and keeps evidence and concern updates on update-base", () => {
        expect(FLAT).toContain("If adoption removes a whole base section, start with the replacement below instead of running this patch first.");
        expect(FLAT).toContain("Copy unchanged values and the prior independent evidence from the latest strict snapshot. Set each deleted section to `null`.");
        expect(FLAT).toContain("After this replacement and its strict readback succeed, use the patch above only for adopted changes to `independentReviewEvidence` or `reviewerConcerns`.");
        const replace = OUTPUT.indexOf("bun \"${PARAX_ROOT}/bin/parax-plan.ts\" replace-base \"$PLAN_TEMP\" \"$PLAN_BASE_REPLACE_INPUT\" || exit $?");
        expect(replace).toBeGreaterThan(-1);
        expect(OUTPUT.indexOf("bun \"${PARAX_ROOT}/bin/parax-plan.ts\" read-revision \"$PLAN_TEMP\" || exit $?", replace)).toBeGreaterThan(replace);
        expect(FLAT).toContain("that every deleted section is gone");
    });

    test("stops and keeps the files when the update fails", () => {
        expect(FLAT).toContain("If a write, strict readback, or comparison fails, keep `PLAN_TEMP` and the staged inputs.");
        expect(FLAT).toContain("Remove the inputs only after these checks pass. Report a cleanup error separately; keep the confirmed revision.");
    });

    test("write blocks call read-revision after a successful write and keep the inputs for comparison", () => {
        expect(runWriteBlock("update-base")).toEqual({status: 0, calls: ["update-base plan-temp.md <{}", "read-revision plan-temp.md"], inputKept: true});
        expect(runWriteBlock("update-base", "update-base")).toEqual({status: 1, calls: ["update-base plan-temp.md <{}"], inputKept: true});
        expect(runWriteBlock("update-base", "read-revision")).toEqual({status: 1, calls: ["update-base plan-temp.md <{}", "read-revision plan-temp.md"], inputKept: true});
        const replaced = runWriteBlock("replace-base");
        expect(replaced.status).toBe(0);
        expect(replaced.calls).toEqual([expect.stringMatching(/^replace-base plan-temp\.md .*input\.json$/), "read-revision plan-temp.md"]);
        expect(replaced.inputKept).toBe(true);
        expect(runWriteBlock("replace-base", "read-revision")).toMatchObject({status: 1, inputKept: true});
        expect(runWriteBlock("replace-base", "replace-base")).toMatchObject({status: 1, inputKept: true});
    });
});
