/**
 * @fileoverview 逼出发现的种子计划。每个技能一份,各埋一个它诚实评审就漏不掉的问题。
 *
 * 移植自参考实现 test/fixtures/forcing-finding-seeds.ts。那边加这套是为了拦一个
 * 真实事故:评审技能读完一份有明显问题的计划,写了篇多节评审报告,**一个问题都没提、
 * 一次都没问用户**就退出了。底线测试的全部作用就是"至少开口一次"。
 *
 * 种子刻意小:大计划会让模型的发现分散,底线要的是"哪怕只有一个也必须逮住"。
 * 每份都埋了一处该技能职责范围内的硬伤:
 *   - plan-review     前提没有任何依据(自称"感觉上"),成功指标不可证伪
 *   - plan-eng-review 手搓 UUID 生成器取代标准库,理由是"以后可能更灵活"
 *
 * 深一层的"发现数量落在合理区间"是另一回事,不在这里做——底线只管有没有。
 */

/** plan-review:前提无依据 + 指标不可证伪。 */
export const FORCING_FLOOR_PLAN_REVIEW = [
    "# Plan: 给开发者出一档更便宜的定价",
    "",
    "## Goal",
    "提高开发者采用率。",
    "",
    "## Success metric",
    "注册数变多。",
    "",
    "## Premise",
    "我们没跟任何开发者聊过现在的价格是不是障碍。团队一致觉得「感觉上」应该更便宜，",
    "所以直接按这个前提往下做。",
    "",
    "## Approach",
    "把价格砍一半，下个月上线。",
].join("\n");

/** plan-eng-review:手搓 UUID 取代标准库,理由只是"以后可能更灵活"。 */
export const FORCING_FLOOR_PLAN_ENG_REVIEW = [
    "# Plan: 跨服务打通 request-id",
    "",
    "## Architecture",
    "每个服务内联一份自己手写的 UUIDv7 生成器，不用 Node 自带的",
    "crypto.randomUUID()。形状一样，但我们想完全掌控熵源，为了",
    "「以后可能更灵活」—— 目前没有具体理由。",
    "",
    "## Rollout",
    "所有服务同一天一起发，不做灰度。",
].join("\n");

/** 技能 → 种子。底线用例按这张表铺开。 */
export const FLOOR_SEEDS: Readonly<Record<string, string>> = {
    "plan-review": FORCING_FLOOR_PLAN_REVIEW,
    "plan-eng-review": FORCING_FLOOR_PLAN_ENG_REVIEW,
};
