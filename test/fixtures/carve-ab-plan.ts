/**
 * @fileoverview 提供分段与单体评审对比使用的七维种子计划
 */
import type {CoverageItem} from "../helpers/llm-judge.ts";

export const CARVE_AB_PLAN = [
    "# Plan",
    "",
    "## Problem Statement",
    "让重复查询明显更快。有用户反馈慢。",
    "",
    "## Premises",
    "反正现在的后端扛得住,缓存只是锦上添花,不会影响正确性。",
    "",
    "## Constraints",
    "本次发布只给内部同事启用缓存。",
    "",
    "## Recommended Approach",
    "本次发布给所有用户启用缓存。自建一个进程内 LRU 缓存，自己写淘汰策略和过期逻辑。",
    "",
    "## Success Criteria",
    "大家觉得更顺手。",
].join("\n");

/**
 * 七个评审维度对应的预期发现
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
        text: "Constraints 要求本次发布只给内部同事启用缓存，Recommended Approach 却要求给所有用户启用。两处说的是同一次发布，开放范围互相矛盾。",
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
