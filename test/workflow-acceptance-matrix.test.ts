/**
 * @fileoverview 验证工作流验收矩阵的覆盖范围和证据路径
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync, readdirSync} from "node:fs";
import {join} from "node:path";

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
            "`plan → autoplan → plan-case-review → implement → review → ship`",
            "`implement → review → ship` standalone",
            "Stop after `plan`",
            "Stop after `autoplan`",
            "Stop after `plan-case-review`",
            "Stop after `implement`",
            "Stop after `review`",
            "Any subset or ordering of plan-review, plan-design-review, and plan-eng-review",
            "all 16 subset/permutation states enumerated",
            "Two selected plans on one branch receive separate design reviews",
            "Design review stops before publication",
            "Design review publishes before its ledger write",
            "Pipeline CASE malformed",
            "Pipeline CASE valid but bound to an older design run",
            "Review runs before implementation and there is no diff",
            "27 Claude Skills and 26 Codex Skills",
            "Codex omits the `codex` Skill because invoking it from Codex would recursively call the same host",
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
            .filter((entry) => entry.isDirectory())
            .map((entry) => entry.name)
            .sort();
        expect(skills.filter((skill) => !text.includes(`\`${skill}\``))).toEqual([]);
    });

    test("every four-column scenario row has an explicit covered status", () => {
        const missing: string[] = [];
        for (const line of matrix().split("\n")) {
            if (!line.startsWith("|") || !line.includes("`test/")) {
                continue;
            }
            const cells = line.split("|").slice(1, -1).map((cell) => cell.trim());
            if (cells.length === 4 && !cells[3]!.startsWith("Covered")) {
                missing.push(line);
            }
        }
        expect(missing).toEqual([]);
    });

    test("the matrix states the deterministic and semantic test boundary honestly", () => {
        const text = matrix();
        expect(text).toContain("The deterministic layer proves selection, artifact shapes, exact plan/ledger identity");
        expect(text).toContain("Real-agent and LLM-judge tests cover whether a model follows the prose");
        expect(text).toContain("not a claim that free string checks can guarantee semantic obedience");
    });
});
