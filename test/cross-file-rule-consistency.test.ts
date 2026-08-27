/**
 * @fileoverview 验证多处规则说明的语义一致性和判据完整性
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {evalsEnabled} from "./helpers/e2e-fixture.ts";
import {collectLines, judgeConsistency, makeAgentSdkCaller} from "./helpers/llm-judge.ts";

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
 * 跨文件语义对账规则
 */
interface RuleSet {
    name: string;
    intended: string;
    match: RegExp;
    files: readonly string[];
}

// 免费守卫先验证目标规则和证据抽取，模型只判断语义一致性
const RULES: readonly RuleSet[] = [
    {
        name: "type:review ledger writers keep the same field set",
        intended: [
            "A `type:\"review\"` row in the review ledger has TWO writers:",
            "  - `/review` itself (standalone or pipeline), which writes NO `via` field",
            "  - `/ship`'s pre-merge review, which writes the same row plus `via`:\"ship\"",
            "The read side takes only the MOST RECENT row per type, so the later write",
            "replaces the earlier one. Therefore both writers MUST emit the same field set.",
            "If one writer omits a field the other emits, that data is silently lost",
            "whenever that writer happens to run last.",
            "",
            "`via` is the ONE intended difference: the ship-side row carries `via`:\"ship\"",
            "to mark its provenance, and the standalone row must NOT carry it. Do not",
            "report the presence/absence of `via` as a contradiction.",
            "",
            "Every other key — type, plan, ts, status, issues_found, critical,",
            "informational, quality_score, checklists, findings, cases, commit — must",
            "appear on both sides. A key on one side only is a contradiction.",
        ].join("\n"),
        match: /parax-review-log\.ts["']?\s+write|"type":"review"/,
        files: [
            "skills/review/SKILL.md",
            "skills/ship/sections/pre-merge-review.md",
        ],
    },
    {
        name: "finding fingerprint writers use the same algorithm",
        intended: [
            "A finding's `fingerprint` is computed in TWO places and compared across rounds:",
            "  - the checklist MERGE step, when parallel checklists' findings are combined",
            "  - the cross-review DEDUP step, which recomputes it next round to match against",
            "    what the user previously skipped",
            "Both must use exactly the same rule, or suppression silently stops matching —",
            "no error, just previously-dismissed findings reappearing every round.",
            "",
            "The rule is:",
            "  1. If the finding already carries a `fingerprint` field, use it AS-IS.",
            "  2. Otherwise `path:line:category` when a line number is present.",
            "  3. Otherwise `path:category`.",
            "`path` is the repo-relative path. `category` is free text carried by the finding —",
            "there is no fixed vocabulary, and neither end may normalize or lowercase it.",
            "",
            "Wording may differ between files. Only report a contradiction when the two ends",
            "would produce a DIFFERENT fingerprint for the same finding.",
        ].join("\n"),
        match: /fingerprint/i,
        files: [
            "scripts/resolvers/gen-review-cross-dedup.ts",
            "scripts/resolvers/gen-review-parallel-checklists.ts",
            "skills/review/SKILL.md",
            "skills/ship/sections/pre-merge-review.md",
        ],
    },
];

describe("cross-file rule evidence", () => {
    test("defines the intended behavior for every rule", () => {
        for (const rule of RULES) {
            expect(rule.intended.trim().length, `${rule.name}: intended behavior is empty`)
                .toBeGreaterThan(80);
        }
    });

    test("registers at least two sources for every rule", () => {
        for (const rule of RULES) {
            expect(rule.files.length, `${rule.name}: only ${rule.files.length} source`)
                .toBeGreaterThan(1);
        }
    });

    test("extracts evidence from every registered source", () => {
        for (const rule of RULES) {
            for (const file of rule.files) {
                const lines = collectLines(read(file), rule.match);
                expect(lines.length, `${rule.name} / ${file}: no evidence lines extracted`)
                    .toBeGreaterThan(0);
            }
        }
    });
});

// 语义判定走付费门控，确定性证据检查始终免费执行
const paid = evalsEnabled("gate") ? describe : describe.skip;

paid("cross-file rule consistency", () => {
    for (const rule of RULES) {
        test(rule.name, async () => {
            const sources = rule.files.map((file) => ({
                file,
                lines: collectLines(read(file), rule.match),
            }));
            const call = await makeAgentSdkCaller({
                runtimeRoot: ROOT,
                workingDirectory: ROOT,
            });
            const result = await judgeConsistency(rule.intended, sources, call);
            process.stderr.write(
                `\n  [consistency:${rule.name}] score=${result.score} consistent=${result.consistent}\n` +
                (result.issues.length > 0
                    ? `  issues: ${JSON.stringify(result.issues, null, 2)}\n`
                    : "") +
                `  reasoning: ${result.reasoning}\n`,
            );
            expect(
                result.consistent,
                `Contradictions:\n${result.issues.join("\n")}`,
            ).toBe(true);
            expect(result.score).toBeGreaterThanOrEqual(4);
        }, 120_000);
    }
});
