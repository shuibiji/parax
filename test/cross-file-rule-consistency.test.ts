/**
 * @fileoverview 同一条规则写在多处时，它们说的是不是同一套 —— 拿模型判。
 *
 * ## 为什么非要模型
 *
 * 前七类手段都能查"某句话在不在"，**查不出"这两句话互相矛盾"**。
 *
 * 2026-08-01 的 `9be14a8` 就是这一类，而且当时全套测试是绿的：
 *
 *   scripts/resolvers/gen-review-cross-dedup.ts  跳过的发现要带 fingerprint / file
 *   skills/ship/sections/pre-merge-review.md     只列了 fingerprint / severity / action
 *
 * 两处都在、都通过静态检查，合起来却是矛盾的。模型照后一份写，记录就残缺，
 * 下一轮被静默丢掉 —— 用户说过"不用管"的问题又冒出来，而且不报错。
 *
 * ## 做法照抄上游，两处设计逐字保留
 *
 * `~/.cache/parax-gstack-ref/test/skill-llm-eval.test.ts:407-455`：
 *
 *  1. **先把"本来应该是什么"写进 prompt**。不写的话模型只能猜哪边对，结果不可复现。
 *  2. **只抽相关行**。整份文件塞进去，噪音会淹掉真矛盾，而且很贵。
 *
 * 上游只对 greptile 那一处做了这件事、没有推广 —— 所以它自己的字段清单打架也没抓到。
 *
 * ## 分层：抽取先免费判，判不动才花钱
 *
 * 抽不到行、少于两处出处，都是判据空转，必须当失败报出来，**不许静默通过**。
 * 这两条免费、每次跑；只有真要比语义那一步才调模型，走 `PARAX_EVALS` 门控。
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {evalsEnabled} from "./helpers/e2e-fixture.ts";
import {collectLines, judgeConsistency, makeAgentSdkCaller} from "./helpers/llm-judge.ts";

const ROOT = join(import.meta.dir, "..");
const read = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");

/**
 * 一组要对账的规则。新增一条就自动进入下面两组检查 —— 免费那组每次跑，
 * 付费那组按门控跑。
 */
interface RuleSet {
    name: string;
    /** 本来应该是什么。判据的地基：没有它模型只能凭感觉。 */
    intended: string;
    /** 抽哪些行。 */
    match: RegExp;
    /** 哪几份文件说这件事。少于两份就没得比。 */
    files: readonly string[];
}

const RULES: readonly RuleSet[] = [
    {
        name: "跳过的发现要写哪些字段",
        intended: [
            "A finding the user skipped is recorded in the review ledger so the next round can",
            "suppress it. For that suppression to work, a `skipped` entry MUST carry all of:",
            "  - `fingerprint` (non-empty string)",
            "  - `file` (non-empty string, the repo-relative path)",
            "  - `file_sha` (non-empty string, `git hash-object` of that file at skip time)",
            "  - `confidence`",
            "`fixed` and `auto-fixed` entries do NOT need `file`/`file_sha` — dedup never reads them.",
            "Any file that lists the fields of a skipped finding must list all four; listing a",
            "subset is a contradiction, because an entry written to the shorter list is dropped.",
            "",
            "SEPARATELY, the READ side must tolerate old entries that predate `file_sha`: when",
            "one is missing the field, raise the finding rather than suppress it. That is a",
            "read-side fallback for legacy rows, NOT permission to write new entries without it —",
            "do not report the two as contradicting each other.",
        ].join("\n"),
        match: /file_sha|"action":"skipped"|action.*skipped|fingerprint/i,
        files: [
            "scripts/resolvers/gen-review-cross-dedup.ts",
            "skills/review/SKILL.md",
            "skills/ship/sections/pre-merge-review.md",
        ],
    },
];

describe("对账规则本身立得住（免费，每次跑）", () => {
    test("登记的每条规则都写了「本来应该是什么」", () => {
        // 没有这一段，模型只能猜哪边对 —— 上游那处设计的要害。
        for (const r of RULES) {
            expect(r.intended.trim().length, `${r.name}: intended 是空的`).toBeGreaterThan(80);
        }
    });

    test("每条规则至少两处出处", () => {
        // 一处无从比对，判据会永远绿。
        for (const r of RULES) {
            expect(r.files.length, `${r.name}: 只有 ${r.files.length} 处出处`).toBeGreaterThan(1);
        }
    });

    test("每处都真抽得到行 —— 抽空等于判据静默失效", () => {
        // 抽不到通常是匹配串写错、或那条规则已经从这个文件搬走。两种都要当场知道，
        // 而不是等到某天模型说"一致"其实什么都没比。
        for (const r of RULES) {
            for (const f of r.files) {
                const lines = collectLines(read(f), r.match);
                expect(lines.length, `${r.name} / ${f}: 一行都没抽到`).toBeGreaterThan(0);
            }
        }
    });
});

const paid = evalsEnabled("gate") ? describe : describe.skip;

paid("多处说法一致（真调模型，花钱）", () => {
    for (const r of RULES) {
        test(r.name, async () => {
            const sources = r.files.map((f) => ({file: f, lines: collectLines(read(f), r.match)}));
            const call = await makeAgentSdkCaller({runtimeRoot: ROOT, workingDirectory: ROOT});
            const res = await judgeConsistency(r.intended, sources, call);
            process.stderr.write(
                `\n  [一致性:${r.name}] score=${res.score} consistent=${res.consistent}\n` +
                (res.issues.length > 0 ? `  issues: ${JSON.stringify(res.issues, null, 2)}\n` : "") +
                `  理由: ${res.reasoning}\n`,
            );
            expect(res.consistent, `矛盾:\n${res.issues.join("\n")}`).toBe(true);
            expect(res.score).toBeGreaterThanOrEqual(4);
        }, 120_000);
    }
});
