/**
 * @fileoverview 验证 Implement 对计划内嵌 CASE 的读取和校验
 *
 * Tier: gate · Cost: free · Method: execute the generated Bash consumer against synthetic plans.
 */
import {afterEach, describe, expect, test} from "bun:test";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";

const ROOT = join(import.meta.dir, "..");
const SKILL = join(ROOT, "skills", "implement", "SKILL.md");
const dirs: string[] = [];
const CASE = [
    "### S1: Returns the saved value",
    "Given a saved value exists",
    "When the value is requested",
    "Then the saved value is returned",
    "",
].join("\n");

/**
 * 提取 Implement 的 CASE 消费脚本
 * @returns Bash 脚本
 */
function consumerBlock(): string {
    const text = readFileSync(SKILL, "utf8");
    const blocks = [...text.matchAll(/```bash\n([\s\S]*?)```/g)].map((match) => match[1]!);
    const found = blocks.filter((block) =>
        block.includes('parax-plan-artifact.ts case-read "$PLAN_FILE"') &&
        block.includes('parax-case-validate.ts "$PLAN_FILE"')
    );
    expect(found).toHaveLength(1);
    return found[0]!;
}

/**
 * 创建带可选 CASE 的计划文件
 * @param caseBody CASE 正文
 * @returns 计划文件路径
 */
function plan(caseBody: string | null): string {
    const dir = mkdtempSync(join(tmpdir(), "parax-implement-embedded-case-"));
    dirs.push(dir);
    const path = join(dir, "plan.md");
    writeFileSync(path, [
        "# Plan",
        "",
        "## Problem Statement",
        "Build it.",
        ...(caseBody === null ? [] : ["", "## PARAX CASE REPORT", "", caseBody]),
    ].join("\n"));
    return path;
}

/**
 * 执行 CASE 消费脚本
 * @param planPath 计划文件路径
 * @returns 子进程结果
 */
function run(planPath: string) {
    return spawnSync("bash", ["-u", "-o", "pipefail", "-c", consumerBlock()], {
        encoding: "utf8",
        timeout: 20_000,
        env: {...process.env, PARAX_ROOT: ROOT, PLAN_FILE: planPath},
    });
}

afterEach(() => {
    for (const dir of dirs.splice(0)) {
        rmSync(dir, {recursive: true, force: true});
    }
});

describe("implement embedded CASE consumer", () => {
    test("validates CASE from the selected plan", () => {
        const result = run(plan(CASE));
        expect(result.status, result.stderr).toBe(0);
        expect(result.stdout).toContain("VALID_CASE");
    });

    test("reports NO_CASE without blocking the primary plan", () => {
        const result = run(plan(null));
        expect(result.status, result.stderr).toBe(0);
        expect(result.stdout).toContain("NO_CASE");
    });

    test("rejects a damaged embedded CASE", () => {
        const result = run(plan("### S1: Partial\nGiven input\nWhen it runs\n"));
        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain("INVALID_CASE");
    });

    test("contains no independent CASE path or mtime freshness logic", () => {
        const text = readFileSync(SKILL, "utf8");
        expect(text).not.toContain("plan-case.md");
        expect(text).not.toContain("case older than");
        expect(text).not.toContain("CASE_MTIME");
        expect(text).toMatch(/plan[\s\S]{0,80}primary requirement/i);
    });
});
