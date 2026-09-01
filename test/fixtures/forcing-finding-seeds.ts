/**
 * @fileoverview 提供评审发现底线使用的中文问题计划夹具
 */

/**
 * plan-review 使用的无依据前提与不可证伪指标夹具
 */
export const FORCING_FLOOR_PLAN_REVIEW = [
    "# Plan",
    "",
    "## Problem Statement",
    "提高开发者采用率。",
    "",
    "## Success Criteria",
    "注册数变多。",
    "",
    "## Premises",
    "我们没跟任何开发者聊过现在的价格是不是障碍。团队一致觉得「感觉上」应该更便宜，",
    "所以直接按这个前提往下做。",
    "",
    "## Recommended Approach",
    "把价格砍一半，下个月上线。",
].join("\n");

/**
 * plan-eng-review 使用的重复实现与无依据理由夹具
 */
export const FORCING_FLOOR_PLAN_ENG_REVIEW = [
    "# Plan",
    "",
    "## Recommended Approach",
    "每个服务内联一份自己手写的 UUIDv7 生成器，不用 Node 自带的",
    "crypto.randomUUID()。形状一样，但我们想完全掌控熵源，为了",
    "「以后可能更灵活」—— 目前没有具体理由。",
    "",
    "## Constraints",
    "所有服务同一天一起发，不做灰度。",
].join("\n");

/**
 * 按 Skill 提供对应的问题计划
 */
export const FLOOR_SEEDS: Readonly<Record<string, string>> = {
    "plan-review": FORCING_FLOOR_PLAN_REVIEW,
    "plan-eng-review": FORCING_FLOOR_PLAN_ENG_REVIEW,
};
