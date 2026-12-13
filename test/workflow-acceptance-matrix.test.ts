/**
 * @fileoverview 验证工作流验收矩阵的覆盖范围和证据路径
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync, readdirSync} from "node:fs";
import {join} from "node:path";
import {agySkillsRoot, codexSkillNames} from "./helpers/generated-host-products.ts";

// 生产验收矩阵
const ROOT = join(import.meta.dir, "..");
const MATRIX_PATH = join(ROOT, "test", "fixtures", "workflow-acceptance-matrix.md");

/**
 * 读取验收矩阵正文
 * @returns 验收矩阵
 */
const matrix = (): string => readFileSync(MATRIX_PATH, "utf8");

/**
 * 提取矩阵引用的测试文件
 * @param text 验收矩阵正文
 * @returns 去重并排序后的测试路径
 */
function evidenceFiles(text: string): string[] {
    return [...new Set(
        [...text.matchAll(/`(test\/[A-Za-z0-9._/-]+\.test\.ts)(?::\d+)?`/g)]
            .map((match) => match[1]!),
    )].sort();
}

describe("workflow acceptance matrix", () => {
    test("the matrix names every required chain, pause point, and disorder family", () => {
        const text = matrix();
        for (const required of [
            "`plan → autoplan → implement → review → ship`",
            "`implement → review → ship` standalone",
            "Stop after `plan`",
            "Stop after `autoplan`",
            "Stop after `plan-case-review`",
            "Stop after `implement`",
            "Stop after `review`",
            "Shuffled or partial planning reviews",
            "Pipeline design or direction changes after engineering",
            "Two Plans on one branch",
            "Design review stops before publication",
            "Design review publishes before its ledger write",
            "Pipeline CASE malformed",
            "Pipeline CASE conflicts with an approved image",
            "Pipeline CASE corrected at the same path",
            "Review runs before implementation and there is no diff",
            "All three hosts include the `codex` Skill for explicit external review",
            "`/parax:codex` and `/parax-codex` default to Codex; `$parax-codex` defaults to Claude",
            "Antigravity discovery and routing",
            "Codex recovery",
            "Antigravity recovery",
            "`bdd`, `checklists`, and `tdd`",
            "`careful`, `freeze`, and `unfreeze`",
            "Claude StopFailure recovery",
            "Manual StopFailure injection",
            "Repeated Setup",
        ]) {
            expect(text, `workflow matrix omits ${required}`).toContain(required);
        }
    });

    test("every evidence path named by the matrix exists", () => {
        const files = evidenceFiles(matrix());
        expect(files.length).toBeGreaterThan(20);
        expect(files.filter((file) => !existsSync(join(ROOT, file)))).toEqual([]);
    });

    test("the matrix accounts for every current Skill", () => {
        const text = matrix();
        const skills = readdirSync(join(ROOT, "skills"), {withFileTypes: true})
            .filter((entry) => entry.isDirectory() && existsSync(join(ROOT, "skills", entry.name, "SKILL.md")))
            .map((entry) => entry.name)
            .sort();
        const expected = skills.map((skill) => `parax-${skill}`).sort();
        const codex = codexSkillNames();
        const agy = readdirSync(agySkillsRoot()).sort();
        expect(skills).toHaveLength(29);
        expect(codex).toEqual(expected);
        expect(agy).toEqual(expected);
        expect(text).toContain(`${skills.length} Claude Skills, ${codex.length} Codex Skills and ${agy.length} Antigravity Skills`);
        expect(skills.filter((skill) => !text.includes(`\`${skill}\``))).toEqual([]);
    });

    test("coverage rows name an observing test or state the evidence gap", () => {
        for (const line of matrix().split("\n")) {
            if (!line.startsWith("|") || !line.endsWith("|")) {
                continue;
            }
            const cells = line.split("|").slice(1, -1).map((cell) => cell.trim());
            const status = cells.at(-1)!;
            if (status.startsWith("Covered")) {
                expect(evidenceFiles(cells.at(-2)!), line).not.toHaveLength(0);
            } else if (cells.some((cell) => cell.includes("`test/")) && cells.length === 4) {
                expect(status, line).toMatch(/^(?:Gap|Contract only): .+/);
            }
        }
    });
});
