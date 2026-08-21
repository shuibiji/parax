/**
 * @fileoverview /plan-case distinguishes every standalone planning-review combination.
 *
 * Tier: gate · Cost: free · Method: static template and generated-product contract.
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {getHostConfig} from "../hosts/index.ts";
import {buildExternalSkill} from "../scripts/gen-skill-docs.ts";

const ROOT = join(import.meta.dir, "..");
const read = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");

function reviewGate(body: string): string {
    const from = body.indexOf("2. **Review gate**");
    const to = body.indexOf("\n## Step 2 —", from);
    if (from < 0 || to < 0 || to <= from) {
        throw new Error("plan-case review gate boundaries are missing");
    }
    return body.slice(from, to);
}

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

const PRODUCTS = [
    "skills/plan-case/SKILL.md.tmpl",
    "skills/plan-case/SKILL.md",
] as const;

describe("plan-case 的手动评审组合", () => {
    for (const rel of PRODUCTS) {
        test(`${rel}:工程评审单跑与反序运行都有明确分支`, () => {
            expect(readinessProblems(read(rel))).toEqual([]);
        });
    }

    test("Codex 生成产物保留相同的评审组合", () => {
        const generated = buildExternalSkill(
            getHostConfig("codex"),
            "plan-case",
            join(ROOT, PRODUCTS[0]),
            ROOT,
        ).files.find((file) => file.rel.endsWith("/SKILL.md"));
        expect(generated, "Codex plan-case product is missing").toBeDefined();
        expect(readinessProblems(generated!.content)).toEqual([]);
    });

    test("判据会咬:删掉工程评审单跑分支就会失败", () => {
        const body = read(PRODUCTS[0]).replace(
            "No plan-review yet",
            "No direction-review warning",
        );
        expect(readinessProblems(body)).toContain(
            "clean plan-eng-review without plan-review has no warning",
        );
    });

    test("判据会咬:删掉反序检查就会失败", () => {
        const body = read(PRODUCTS[0]).replace(
            "latest plan-review record has a later `ts`",
            "reviews were recorded in another order",
        );
        expect(readinessProblems(body)).toContain(
            "a later plan-review does not stale the earlier engineering review",
        );
    });

    test("the guard rejects loss of accepted-risk case coverage", () => {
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
