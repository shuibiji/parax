/**
 * @fileoverview 范围漂移检测段的合同。
 *
 * 这 71 行散文此前**实质零守卫** —— 全项目只有 `test/host-suppression.test.ts`
 * 一处提到它，查的是标题在不在。
 *
 * ## 与上游的关系
 *
 * gstack 同一机制在 `scripts/resolvers/review.ts:430-468`。28 条机制逐条对完，
 * 结构一致（提法、三个意图源、两类信号各三条、输出块、INFORMATIONAL）。
 * **parax 更严 3 处**，这一组主要就守那 3 处 —— 它们是本仓库单方面加的，
 * 最容易在"向上游看齐"时被当成多余而删掉：
 *
 *  1. `merge-base` 的空值处置。gstack 裸调 `git merge-base origin/<base> HEAD`。
 *     base 解不出时 `DIFF_BASE` 为空，`git diff ""` 报坏 revision，
 *     退一步用 `git diff HEAD` 又是工作树而不是分支 —— 后者最毒：
 *     它会把"分支改了什么"答成"工作树脏不脏"，范围判断全错且无声。
 *  2. 完成度审计结果的**映射写死**。gstack 只说"如果有就并进来"，
 *     没说并成什么。不写映射，两个步骤的结论就对不上账。
 *  3. INFORMATIONAL 的**兑现**。只写"informational"挡不住发现被算进裁决闸计数
 *     —— 那个词描述的是意图，不是行为。必须明写不进 findings 表、不进计数。
 *
 * ## 这一组不证明什么
 *
 * 只证明散文里立了这些判据，**不证明代理运行时真的照做**。
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {genReviewScopeDrift} from "../scripts/resolvers/gen-review-scope-drift.ts";

const ROOT = join(import.meta.dir, "..");
const out = genReviewScopeDrift();
/** 匹配前折叠空白：散文换行位置变了不代表合同变了。 */
const flat = out.replace(/\s+/g, " ");

describe("差异基准解不出时，不许退回工作树", () => {
    /*
     * 两处都用 merge-base：第 1 步取提交记录、第 2 步取 --stat。
     * 两处都必须有空值处置 —— 少一处，那一处就静默答错。
     */
    test("★ 两处 merge-base 都带回落与空值兜底", () => {
        const calls = out.match(/git merge-base [^\n]*/g) ?? [];
        expect(calls.length, "merge-base 的调用处少于 2 个 —— 判据锚点变了，先核对散文")
            .toBeGreaterThanOrEqual(2);
        for (const c of calls) {
            expect(c, `这处 merge-base 没有 origin/<base> 失败后的回落: ${c}`)
                .toContain("|| git merge-base <base> HEAD");
            expect(c, `这处 merge-base 没有兜底成空串: ${c}`).toContain('|| echo ""');
        }
    });

    test("★ 明写不许拿 git diff HEAD 顶替分支 diff", () => {
        // 这是最毒的那条退路：它答的是工作树脏不脏，不是分支改了什么。
        expect(flat, "没挡住 git diff HEAD 这条退路")
            .toContain("never substitute `git diff HEAD` (that is the worktree, not the branch)");
    });

    test("★ 解不出时说'不可用'，不是'空'", () => {
        // "空 diff" 会让每条需求都被判成未交付，报出一个不存在的交付缺口。
        expect(flat, "没区分'差异不可用'与'差异为空'")
            .toContain("UNAVAILABLE — not empty");
    });

    test("★ 提交记录那处挡住了空 base 下的 git log", () => {
        // git 把 `..HEAD` 读成 `HEAD..HEAD`，打印空、退出 0 —— 意图源静默变空。
        expect(flat, "没挡住空 base 下的 git log")
            .toMatch(/never run `git log \.\.HEAD` with an empty base/);
    });
});

describe("完成度审计的结果要有明确去处", () => {
    test("★ NOT DONE 并进需求缺失", () => {
        expect(flat, "没写 NOT DONE 条目并成什么 —— 两步结论会对不上账")
            .toContain("NOT DONE items become MISSING REQUIREMENTS");
    });

    test("★ diff 里对不上计划条目的并进范围蔓延", () => {
        expect(flat, "没写 diff 里的多余改动并成什么")
            .toContain("don't match any plan item become SCOPE CREEP");
    });
});

describe("INFORMATIONAL 要兑现，不能只是个词", () => {
    /*
     * 「这一步不拦人」写成一个形容词是没有约束力的。
     * 真正决定拦不拦的是：发现有没有进 findings 表、有没有进裁决闸的计数。
     */
    test("★ 明写不进 findings 表与裁决闸计数", () => {
        expect(flat, "只说了 informational，没说发现去哪 —— 那个词管不住计数")
            .toContain("do NOT carry them into the findings table or the Verdict Gate count");
    });

    test("★ 结论留在自己的输出块里", () => {
        expect(flat, "没说清发现留在哪")
            .toContain("stay in the Scope Check block above");
    });
});

describe("意图取不到时的处置", () => {
    test("★ 一个源都问不出来时，直说'意图不明'往下走，不是卡住", () => {
        expect(flat, "没写意图完全取不到时怎么办")
            .toContain('state "intent unresolvable" and proceed');
    });

    test("★ 没有 PR 是常态，不许当成发现报", () => {
        // 上游 gstack `review.ts:440` 有这条，parax 此前没有。
        // /review 是 /ship 之前的闸，PR 由 /ship 建 —— 评审时通常还没有 PR。
        // 不写这句，模型会去翻找，或把"找不到 PR"当异常报出来。
        expect(flat, "没写'没有 PR 是常态' —— 模型会把它当异常")
            .toContain("No PR is the normal case, not a problem to report.");
        expect(flat, "没说清为什么通常没有 PR")
            .toContain("/review is the gate that runs BEFORE /ship");
    });
});

describe("输出块的形状", () => {
    test("★ Scope Check 三态齐全", () => {
        expect(flat, "Scope Check 的三个状态不全")
            .toContain("Scope Check: [CLEAN / DRIFT DETECTED / REQUIREMENTS MISSING]");
    });

    test("★ Intent 与 Delivered 两行都在", () => {
        // 少一行就没法对照"要做什么"与"做了什么"，这一步的全部价值就在这个对照。
        expect(flat).toContain("Intent:");
        expect(flat).toContain("Delivered:");
    });
});

describe("两处产物与生成器同源", () => {
    const SITES = ["skills/review/SKILL.md", "skills/ship/sections/plan-completion.md"];

    test("两处都带这段，且逐字相同", () => {
        // 一处漂了就会出现"同一个分支，/review 说范围干净、/ship 说漂了"。
        for (const rel of SITES) {
            expect(readFileSync(join(ROOT, rel), "utf8"), `${rel} 与生成器不一致`)
                .toContain(out);
        }
    });
});
