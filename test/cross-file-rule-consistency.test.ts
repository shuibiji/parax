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
    {
        /*
         * 与上一条同一个病灶,不同的行:`type:"review"` 这种台账记录**有两个写入端**,
         * 而读端只取每种类型最近的那条(见 test/review-blocked-artifacts.test.ts 文件头)。
         * 后写的顶掉先写的,所以两端的字段集只要不一样,少的那次就静默丢数据。
         *
         * 现存守卫只硬查了 `cases` 一个字段(review-blocked-artifacts)。这条把**整个字段集**
         * 交给判官,任何一边将来加了字段而另一边没跟上,当场就能咬住。
         *
         * 2026-08-09 当场核过:两端字段一致,差别只有 via —— 所以这条现在是绿的,
         * 它拦的是**将来的漂移**,不是眼下的 bug。
         */
        name: "type:review 台账行的字段，两个写入端必须一致",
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
        /*
         * 这条是**散文自己声明**的跨文件契约:两处都写着 "the two ends must agree
         * or suppression silently fails" / "both ends must use the SAME rule"。
         * 自己都说了必须一致的东西,正该由这套机制盯着。
         *
         * 两端是:清单合并那一步算指纹(gen-review-parallel-checklists),
         * 跨轮去重那一步再算一次拿去比对(gen-review-cross-dedup)。算法一旦分叉,
         * 抑制不会报错,只是**再也命不中** —— 用户说过"不用管"的发现全部重新冒出来。
         *
         * 2026-08-09 当场核过两端逐条一致。这条拦的同样是将来的漂移。
         */
        name: "发现指纹的算法，两端必须同一套",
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

/*
 * ## 判官这一层有噪音 —— 实测,2026-08-09
 *
 * 同一份输入连跑两次:第一次「跳过的发现要写哪些字段」判成矛盾,第二次判成一致。
 * 两次的 `intended` / 源文件一个字都没改。
 *
 * 它第一次的理由是:散文里那句
 *   `**A skipped entry has no file_sha**`（skills/review/SKILL.md:1586、
 *   skills/ship/sections/pre-merge-review.md:441）
 * 与「新记录必须带 file_sha」矛盾。但那句是**读端兼容分支**——碰到一条老记录
 * 没这个字段时,判不出用户当时看到了什么,所以失败要开放、把发现重新提出来。
 * 而 `intended` 里**已经逐字写明**了这一点,并且明说 "do not report the two as
 * contradicting each other"。**判官被警告过仍然误判。**
 *
 * 处理方式:**不去反复改 intended 追着判官跑**。CLAUDE.md 6.4 记着同类教训——
 * 散文黑名单改了六轮仍有新变体,当场收口不修第三轮。这里同理:
 *   - `package.json` 的 `test:gate` 带 `--retry 2`,正式跑由它兜
 *   - 判官只当分层的最后一层,前面必须有确定判据(免费那组三条元守卫)
 *   - 单独跑本文件时没有重试,偶发红属已知,不要据此断言散文真的矛盾了 ——
 *     要断言,先自己读一遍被点名的那两行
 */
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
