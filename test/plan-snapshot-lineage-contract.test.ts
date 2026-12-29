/**
 * @fileoverview 验证计划快照从严格读取到事务写回及业务闸门的完整接线
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {getHostConfig} from "../hosts";
import {buildExternalSkill} from "../scripts/gen-skill-docs.ts";
import {expectOrder} from "./helpers/test-contract-patterns.ts";

const ROOT = join(import.meta.dir, "..");

/**
 * 读取仓库内的 UTF-8 文本
 * @param relative 仓库相对路径
 * @returns 文件正文
 */
function text(relative: string): string {
    return readFileSync(join(ROOT, relative), "utf8");
}

describe("Plan snapshot lineage", () => {
    test("Plan Case publishes one complete typed revision", () => {
        const main = text("skills/plan-case-review/SKILL.md");
        expectOrder(main, 'parax-plan.ts" prepare-revision "$PLAN_FILE"', 'parax-plan.ts" read-revision "$PLAN_TEMP"',
            "## Prepare and save scenarios", `printf '%s\\n' "$PLAN_SNAPSHOT" | bun -e`,
            "savePlanCase(plan, (await Bun.stdin.json()).body, await Bun.file(input).text())", '"${PARAX_ROOT}" "$PLAN_FILE" "$CASE_INPUT"');
        const section = text("skills/plan-case-review/sections/review-sections.md");
        expectOrder(section, 'parax-plan.ts" read-revision "$PLAN_TEMP"', 'parax-plan.ts" publish-revision "$PLAN_FILE" "$PLAN_TEMP"',
            'parax-plan.ts" read-published "$PLAN_FILE"', "### Ledger write", 'parax-review-log.ts" write');
    });

    test("review report publication uses a fresh staged transaction", () => {
        const report = text("skills/codex/SKILL.md").split("### Publish the report to the selected Plan")[1]!.split("\n## ")[0]!;
        expectOrder(report,
            'parax-plan.ts" prepare-revision "$PLAN_FILE"',
            'parax-plan.ts" replace-review-report "$PLAN_TEMP" "$REPORT_TEMP"',
            'parax-plan.ts" read-revision "$PLAN_TEMP"',
            'parax-plan.ts" publish-revision "$PLAN_FILE" "$PLAN_TEMP"',
            'parax-plan.ts" read-published "$PLAN_FILE"',
        );
    });

    test("Implement requires corrective reviews for the selected Plan", () => {
        const implement = text("skills/implement/SKILL.md");
        const gaps = implement.split("**Planning gaps apply at every step.**")[1]!.split("**Before the implementation is complete:**")[0]!;
        expect(gaps).toContain("for incorrect CASE, `/parax:plan-case-review`");
        expect(gaps).toContain("Recheck the requirements and affected engineering, CASE, design, phase evidence and progress for that exact identity");
        const evidence = implement.split("2. **Engineering evidence**")[1]!.split("3. **Independent CASE**")[0]!;
        expectOrder(evidence, "No applicable record", "explicitly continue for this run", "without writing a false pass");
    });

    test.each(["codex", "agy"])("%s products require reviews for the same Plan", (name) => {
        for (const skill of ["plan-eng-review", "plan-case-review", "implement"]) {
            const product = buildExternalSkill(getHostConfig(name), skill, join(ROOT, "skills", skill, "SKILL.md.tmpl"), ROOT);
            const generated = product.files.filter(file => file.rel.endsWith(".md")).map(file => file.content).join("");
            if (skill === "implement") {
                const evidence = generated.split("2. **Engineering evidence**")[1]!.split("3. **Independent CASE**")[0]!;
                expectOrder(evidence, "`plan` equal to the exact Plan basename", 'Use `type: "plan-eng-review"`');
            } else {
                const marker = skill === "plan-eng-review" ? "Start a single business revision:" : "For a new review prepare one business revision immediately:";
                const preparation = generated.split(marker)[1]!.split("\n## ")[0]!;
                expectOrder(preparation, 'parax-plan.ts" prepare-revision "$PLAN_FILE"', 'parax-plan.ts" read-revision "$PLAN_TEMP"');
            }
        }
    });

    test("production prose has no durable partial Plan writer", () => {
        const files = [
            ...new Bun.Glob("skills/**/*.md.tmpl").scanSync({cwd: ROOT}),
            ...new Bun.Glob("skills/**/*.md").scanSync({cwd: ROOT}),
            ...new Bun.Glob("scripts/**/*.ts").scanSync({cwd: ROOT}),
        ];
        const writers = ["update-base", "set-restore-point", "replace-base", "replace-failure-modes", "replace-eng-failure-modes",
            "replace-tasks", "replace-mockups", "replace-review-report", "replace-design-proposal", "replace-design-direction"];
        const space = String.raw`(?:\\+\r?\n|\s)+`;
        const forbidden = new RegExp(String.raw`parax-plan\.ts["']?${space}(?:${writers.join("|")})${space}"\$PLAN_FILE"`);
        expect(files.filter(relative => forbidden.test(text(relative)))).toEqual([]);
    });
});
