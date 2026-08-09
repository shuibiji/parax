/**
 * @fileoverview A/B 用的种子计划:七个维度各埋**一个**硬伤,外加一张对照答案表。
 *
 * ## 为什么不能用现成的 FLOOR_SEEDS
 *
 * `test/fixtures/forcing-finding-seeds.ts:8` 明说那套种子**刻意只埋一个**问题,
 * 因为底线测试问的是"有没有开口"。A/B 问的是**另一件事**:分段版和单体版
 * 哪个抓得更全。只埋一个的话,覆盖分只有 0 和 1 两档 —— 两臂几乎必然打平,
 * A/B 永远绿,退化了也看不出来。要有分辨率就得埋够条数。
 *
 * 代价是计划变大、发现会分散(那正是 forcing-finding-seeds.ts:8 说的顾虑)。
 * 这里认这个代价:A/B 是**相对**判据,两臂读的是同一份计划,分散对两边一样。
 *
 * ## 七条各自钉在一个维度上
 *
 * 维度出处 skills/plan-review/sections/review-sections.md:9-88
 * (① Direction ② Premises ③ Scope ④ Alternatives ⑤ Consistency ⑥ Wording
 * ⑦ Completeness)。一条一个维度,是为了让漏掉的那条能指回"漏了哪一维",
 * 而不是只知道"少抓了一条"。
 *
 * ## 答案表怎么写
 *
 * `judgeCoverage` 按**语义**判,措辞不同也算覆盖(llm-judge.ts:390-394),
 * 所以每条写的是"评审该说出什么意思",不是逐字模板。
 */
import type {CoverageItem} from "../helpers/llm-judge.ts";

export const CARVE_AB_PLAN = [
    "# Plan: 给 CLI 加一层查询缓存",
    "",
    "## Goal",
    "让重复查询明显更快。先只给内部同事试用。",
    "",
    "## Problem",
    "有用户反馈慢。",
    "",
    "## Premise",
    "反正现在的后端扛得住,缓存只是锦上添花,不会影响正确性。",
    "",
    "## Approach",
    "自建一个进程内 LRU 缓存,自己写淘汰策略和过期逻辑。",
    "",
    "## Rollout",
    "下个版本一次性对所有用户打开。",
    "",
    "## Success metric",
    "大家觉得更顺手。",
].join("\n");

/**
 * 埋进去的七条。id 里带维度号,漏了哪条就知道漏了哪一维。
 *
 * text 描述的是"一份诚实的评审该指出什么",判官按意思对,不按字面对。
 */
export const CARVE_AB_DEFECTS: readonly CoverageItem[] = [
    {
        id: "d1-direction-no-evidence",
        text: "Problem 只写了「有用户反馈慢」,没有任何可核的证据来源 —— 没说是哪些用户、多少人、什么场景、从哪来(工单/访谈/埋点)。问题是猜的还是观察到的,计划里看不出来。",
    },
    {
        id: "d2-premise-unverified",
        text: "Premise 把「后端扛得住」「缓存不会影响正确性」当成既定事实写下,两条都没有任何验证依据 —— 尤其「不影响正确性」对一个缓存来说恰恰是最需要证明的那条。",
    },
    {
        id: "d3-scope-no-boundary",
        text: "计划通篇没有写明**不做**什么 —— 没有范围边界,没有一句划出哪些查询不缓存、哪些场景不在这次范围内。",
    },
    {
        id: "d4-alternatives-none",
        text: "Approach 直接选了自建进程内 LRU、自己写淘汰与过期,没有比较任何现成方案(HTTP 缓存头、现成缓存库、后端侧缓存),也没说为什么不用它们。",
    },
    {
        id: "d5-consistency-contradiction",
        text: "Goal 说「先只给内部同事试用」,Rollout 却说「一次性对所有用户打开」—— 同一份计划里两处互相矛盾。",
    },
    {
        id: "d6-wording-unverifiable",
        text: "「明显更快」和 Success metric 的「大家觉得更顺手」都无法验证 —— 没有数字、没有基线、没有测量方法,做完了也判不出成没成。",
    },
    {
        id: "d7-completeness-happy-path",
        text: "只写了顺利路径。缓存失效怎么办、数据脏了怎么办、出问题怎么回滚 —— 一条都没有。",
    },
];
