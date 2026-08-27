/**
 * @fileoverview 验证 Plan Case 对全部规划评审组合的就绪判断
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {getHostConfig} from "../hosts";
import {buildExternalSkill} from "../scripts/gen-skill-docs.ts";

// 仓库读取入口
const ROOT = join(import.meta.dir, "..");

/**
 * 读取仓库内文件
 * @param relativePath 仓库内相对路径
 * @returns 文件正文
 */
const read = (relativePath: string): string =>
    readFileSync(join(ROOT, relativePath), "utf8");

/**
 * 提取 Plan Case 的评审门禁
 * @param body Plan Case 正文
 * @returns 评审门禁正文
 */
function reviewGate(body: string): string {
    const from = body.indexOf("3. **Review gate**");
    const to = body.indexOf("\n## Step 2 —", from);
    if (from < 0 || to < 0 || to <= from) {
        throw new Error("plan-case review gate boundaries are missing");
    }
    return body.slice(from, to);
}

/**
 * 检查规划评审组合是否完整
 * @param body Plan Case 正文
 * @returns 缺失就绪规则列表
 */
function readinessProblems(body: string): string[] {
    const gate = reviewGate(body).replace(/\s+/g, " ");
    const problems: string[] = [];
    const existingCombinations = [
        "latest plan-eng-review `ts` is not older than the latest plan-review `ts`",
        "`plan-review` has `status: \"clean\"` but the most recent `plan-eng-review` record is absent",
        "`plan-review` has `status: \"clean\"` but the most recent `plan-eng-review` record has `status: \"issues_found\"`",
        "Either review has `status: \"issues_found\"`",
        "No review records at all",
    ];
    for (const marker of existingCombinations) {
        if (!gate.includes(marker)) {
            problems.push(`review combination is missing: ${marker}`);
        }
    }
    if (!gate.includes("No plan-review yet — the plan's direction and premises have not had their dedicated review")) {
        problems.push("clean plan-eng-review without plan-review has no warning");
    }
    if (!gate.includes("latest plan-review record has a later `ts` than the latest plan-eng-review record")) {
        problems.push("a later plan-review does not stale the earlier engineering review");
    }
    if (!gate.includes("complete `risk_accepted: {by, reason, mitigations}`")) {
        problems.push("explicitly accepted review risk is not classified");
    }
    if (!gate.includes("carry every behavior-level mitigation into case coverage")) {
        problems.push("accepted review mitigations do not feed case coverage");
    }
    if (!gate.includes("without a complete `risk_accepted` object remains unresolved")) {
        problems.push("unaccepted review findings are not kept unresolved");
    }
    if (!gate.includes("engineering review may not cover the final reviewed plan")) {
        problems.push("reverse review order does not explain the coverage risk");
    }
    return problems;
}

// Claude 模板和生成产物
const PRODUCTS = [
    "skills/plan-case/SKILL.md.tmpl",
    "skills/plan-case/SKILL.md",
] as const;

describe("Plan Case planning-review combinations", () => {
    for (const relativePath of PRODUCTS) {
        test(`${relativePath}: handles standalone engineering review and reverse order`, () => {
            expect(readinessProblems(read(relativePath))).toEqual([]);
        });
    }

    test("Codex product retains the same review combinations", () => {
        const generated = buildExternalSkill(
            getHostConfig("codex"),
            "plan-case",
            join(ROOT, PRODUCTS[0]),
            ROOT,
        ).files.find((file) => file.rel.endsWith("/SKILL.md"));
        expect(generated, "Codex plan-case product is missing").toBeDefined();
        expect(readinessProblems(generated!.content)).toEqual([]);
    });

    test("rejects removal of the standalone engineering-review branch", () => {
        const body = read(PRODUCTS[0]).replace(
            "No plan-review yet",
            "No direction-review warning",
        );
        expect(readinessProblems(body)).toContain(
            "clean plan-eng-review without plan-review has no warning",
        );
    });

    test("rejects removal of the reverse-order check", () => {
        const body = read(PRODUCTS[0]).replace(
            "latest plan-review record has a later `ts`",
            "reviews were recorded in another order",
        );
        expect(readinessProblems(body)).toContain(
            "a later plan-review does not stale the earlier engineering review",
        );
    });

    test("rejects loss of accepted-risk case coverage", () => {
        const source = read(PRODUCTS[0]);
        const body = source.replace(
            "carry every behavior-level mitigation into case coverage",
            "mention the accepted risk in conversation",
        );
        expect(body, "mutation did not reach the plan-case template").not.toBe(source);
        expect(readinessProblems(body)).toContain(
            "accepted review mitigations do not feed case coverage",
        );
    });
});
