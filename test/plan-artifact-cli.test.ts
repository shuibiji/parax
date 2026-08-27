/**
 * @fileoverview 验证计划产物 CLI 的替换、读取和完整性检查
 */
import {afterEach, describe, expect, test} from "bun:test";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-plan-artifact.ts");
const dirs: string[] = [];

/**
 * 创建计划产物夹具
 * @returns 计划和分段文件路径
 */
function fixture(): {dir: string; plan: string; body: string} {
    const dir = mkdtempSync(join(tmpdir(), "parax-plan-artifact-"));
    dirs.push(dir);
    const plan = join(dir, "tester-main-plan-20260820-000000.md");
    const body = join(dir, "case-body.md");
    writeFileSync(plan, "# Plan\n\n## Problem Statement\nBuild it.\n");
    writeFileSync(body, "### S1: Build it\nGiven valid input\nWhen it runs\nThen it returns HTTP 200\n");
    return {dir, plan, body};
}

/**
 * 运行计划产物 CLI
 * @param args CLI 参数
 * @returns 子进程结果
 */
function run(...args: string[]): {status: number; stdout: string; stderr: string} {
    const result = Bun.spawnSync(["bun", CLI, ...args], {stdout: "pipe", stderr: "pipe"});
    return {
        status: result.exitCode ?? -1,
        stdout: result.stdout.toString(),
        stderr: result.stderr.toString(),
    };
}

/**
 * 通过生产定位器查找计划
 * @param plan 计划路径
 * @returns 定位器输出
 */
function locate(plan: string): string {
    const result = Bun.spawnSync([
        "bun",
        join(ROOT, "bin", "parax-plan-locate.ts"),
        "--dir",
        dirname(plan),
        "--branch",
        "main",
    ], {stdout: "pipe", stderr: "pipe"});
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    return result.stdout.toString().trim();
}

afterEach(() => {
    for (const dir of dirs.splice(0)) {
        rmSync(dir, {recursive: true, force: true});
    }
});

describe("plan artifact CLI", () => {
    test("replaces and reads one embedded CASE", () => {
        const {plan, body} = fixture();
        expect(run("case-replace", plan, body)).toEqual({
            status: 0,
            stdout: "CASE_REPLACED\n",
            stderr: "",
        });
        expect(run("case-read", plan).stdout).toBe(readFileSync(body, "utf8"));
        expect(run("check", plan).stdout).toBe("VALID_PLAN_ARTIFACT\n");
    });

    test("rejects an invalid CASE before changing the plan", () => {
        const {plan, body} = fixture();
        const before = readFileSync(plan, "utf8");
        writeFileSync(body, "### S1: Partial\nGiven input\nWhen it runs\n");
        const result = run("case-replace", plan, body);
        expect(result.status).toBe(2);
        expect(result.stderr).toContain("INVALID_CASE");
        expect(readFileSync(plan, "utf8")).toBe(before);
    });

    test("replaces a complete validated plan without a file lock", () => {
        const source = readFileSync(CLI, "utf8");
        expect(source).toContain("writeFileAtomic(planPath, revised)");
        expect(source).not.toContain("withFileLock");

        const {dir, plan} = fixture();
        const revised = join(dir, "revised.md");
        const text = [
            "# Plan",
            "",
            "## Problem Statement",
            "Build the corrected requirement.",
            "",
            "## PARAX REVIEW REPORT",
            "",
            "NO UNRESOLVED DECISIONS",
            "",
            "## PARAX CASE REPORT",
            "",
            "### S1: Build it",
            "Given valid input",
            "When it runs",
            "Then it returns HTTP 200",
            "",
        ].join("\n");
        writeFileSync(revised, text);

        expect(run("plan-replace", plan, revised)).toEqual({
            status: 0,
            stdout: "PLAN_REPLACED\n",
            stderr: "",
        });
        expect(readFileSync(plan, "utf8")).toBe(text);
    });

    test("keeps the current plan visible after a failed staged revision and accepts a corrected rerun", () => {
        const {dir, plan} = fixture();
        const revised = join(dir, "tester-main-plan-20260820-000000.md.revision.partial");
        const before = readFileSync(plan, "utf8");
        writeFileSync(revised, [
            "# Plan",
            "",
            "## PARAX CASE REPORT",
            "",
            "### S1: Build it",
            "Given input",
            "When it runs",
            "Then it works",
            "",
            "## Notes",
            "Misplaced after CASE.",
            "",
        ].join("\n"));

        expect(locate(plan)).toBe(`PLAN: ${plan}`);
        const rejected = run("plan-replace", plan, revised);
        expect(rejected.status).toBe(2);
        expect(rejected.stderr).toContain("INVALID_PLAN_ARTIFACT");
        expect(readFileSync(plan, "utf8")).toBe(before);
        expect(locate(plan)).toBe(`PLAN: ${plan}`);

        const corrected = [
            "# Plan",
            "",
            "## Problem Statement",
            "Build the corrected requirement.",
            "",
            "## PARAX CASE REPORT",
            "",
            "### S1: Build it",
            "Given input",
            "When it runs",
            "Then it returns HTTP 200",
            "",
        ].join("\n");
        writeFileSync(revised, corrected);
        expect(run("plan-replace", plan, revised)).toEqual({
            status: 0,
            stdout: "PLAN_REPLACED\n",
            stderr: "",
        });
        expect(readFileSync(plan, "utf8")).toBe(corrected);
        expect(locate(plan)).toBe(`PLAN: ${plan}`);
    });

    test("replaces and reads approved Design proposal sections without hand-editing the Plan", () => {
        const {dir, plan} = fixture();
        const proposal = join(dir, "design.md");
        const direction = join(dir, "direction.md");
        writeFileSync(proposal, [
            "# Design System — Fixture",
            "",
            "## Product Context",
            "Fixture context.",
            "",
            "## Aesthetic Direction",
            "Industrial.",
            "",
        ].join("\n"));
        writeFileSync(direction, "- **Run ID:** consultation-fixture\n- **Direction:** Use the approved system\n");

        expect(run("design-proposal-replace", plan, proposal)).toEqual({
            status: 0,
            stdout: "DESIGN_PROPOSAL_REPLACED\n",
            stderr: "",
        });
        expect(run("design-direction-replace", plan, direction)).toEqual({
            status: 0,
            stdout: "DESIGN_DIRECTION_REPLACED\n",
            stderr: "",
        });
        expect(run("design-proposal-read", plan).stdout).toBe(`${readFileSync(proposal, "utf8").trimEnd()}\n`);
        expect(run("design-direction-read", plan).stdout).toBe(readFileSync(direction, "utf8"));
        expect(run("check", plan).stdout).toBe("VALID_PLAN_ARTIFACT\n");
    });

    test("rejects an empty staged Plan revision without changing the selected Plan", () => {
        const {dir, plan} = fixture();
        const staged = join(dir, "empty-plan.md");
        const before = readFileSync(plan, "utf8");
        writeFileSync(staged, "  \n\t\n");

        const result = run("plan-replace", plan, staged);

        expect(result.status).toBe(2);
        expect(result.stderr).toContain("Plan artifact cannot be empty");
        expect(readFileSync(plan, "utf8")).toBe(before);
    });

    test("rejects an empty review report without changing the selected Plan", () => {
        const {dir, plan} = fixture();
        const staged = join(dir, "empty-report.md");
        const before = readFileSync(plan, "utf8");
        writeFileSync(staged, "  \n");

        const result = run("report-replace", plan, staged);

        expect(result.status).toBe(2);
        expect(result.stderr).toContain("PARAX REVIEW REPORT cannot be empty");
        expect(readFileSync(plan, "utf8")).toBe(before);
    });

    test("reports an absent CASE without fabricating content", () => {
        const {plan} = fixture();
        const result = run("case-read", plan);
        expect(result.status).toBe(3);
        expect(result.stdout).toBe("NO_CASE\n");
    });
});
