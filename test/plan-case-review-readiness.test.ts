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
    const from = body.indexOf("3. **Review gate from one typed state.**");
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
    const required = [
        ["typed Review Ledger reader", "parax-review-log.ts read-plan-case"],
        ["closed review state", "PLAN_CASE_REVIEW_STATE"],
        ["review selection ownership", "selects the newest exact-plan `plan-review` and `plan-eng-review` records"],
        ["ready review pair", "engineering `record.ts` is not older than the plan-review `record.ts`"],
        ["reverse review order", "plan-review `record.ts` is later than the engineering `record.ts`"],
        ["standalone engineering review", "Engineering is ready or risk-accepted but plan-review is `absent`"],
        ["missing engineering review", "Plan-review is ready but engineering is `absent`"],
        ["unresolved review", "Either state is `unresolved`"],
        ["no review state", "Both states are `absent`"],
        ["seven-day age", "olderThanSevenDays:true"],
        ["commit distance", "newestReview.commitsSince"],
        ["risk acceptance", "risk-accepted"],
        ["accepted mitigation coverage", "carry every behavior-level mitigation into CASE coverage"],
    ] as const;
    for (const [name, marker] of required) {
        if (!gate.includes(marker)) {
            problems.push(`${name} is missing`);
        }
    }
    if (gate.includes("Read the raw JSON array")) {
        problems.push("model still parses the raw Review Ledger array");
    }
    if (gate.includes("git rev-list --count <record-commit>..HEAD")) {
        problems.push("shell still computes Review Ledger freshness");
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
            "Engineering is ready or risk-accepted but plan-review is `absent`",
            "Engineering review has another state",
        );
        expect(readinessProblems(body)).toContain(
            "standalone engineering review is missing",
        );
    });

    test("rejects removal of the reverse-order check", () => {
        const source = read(PRODUCTS[0]);
        const body = source.replace(
            /plan-review `record\.ts` is later than\s+the engineering `record\.ts`/,
            "the reviews have another order",
        );
        expect(body, "mutation did not reach the reverse-order branch").not.toBe(source);
        expect(readinessProblems(body)).toContain(
            "reverse review order is missing",
        );
    });

    test("rejects loss of accepted-risk case coverage", () => {
        const source = read(PRODUCTS[0]);
        const body = source.replace(
            /carry every behavior-level\s+mitigation into CASE coverage/,
            "mention the accepted risk in conversation",
        );
        expect(body, "mutation did not reach the plan-case template").not.toBe(source);
        expect(readinessProblems(body)).toContain(
            "accepted mitigation coverage is missing",
        );
    });
});
