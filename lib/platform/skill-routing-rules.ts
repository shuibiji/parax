/**
 * @fileoverview 生成各宿主的 Skill 路由规则并核对调用名
 */

import type * as hosts from "../../hosts";

/**
 * 路由规则支持的宿主
 */
export type RoutingHost = "claude" | "codex" | "agy";

/**
 * 只在生成或核对调用名时加载宿主配置，升级检查只用路由文件路径
 * @param host 目标宿主
 */
function routingPrefix(host: RoutingHost): string {
    const {getHostConfig}: typeof hosts = require("../../hosts");
    return getHostConfig(host).skillPrefix;
}

// 用户意图和对应 Skill 的路由表，一个意图可以对应两个 Skill
const ROUTING_RULES: readonly (readonly [intent: string, skills: readonly string[]])[] = [
    ["New requirement, feature breakdown, or an implementable spec", ["plan"]],
    ["Requirement direction and scope review", ["plan-review"]],
    ["Architecture and engineering plan review", ["plan-eng-review"]],
    ["Design system or plan design review", ["design-consultation", "plan-design-review"]],
    ["Full plan review pipeline", ["autoplan"]],
    ["Prepare and review BDD behavior cases for a formal Plan", ["plan-case-review"]],
    ["Write the code", ["implement"]],
    ["Inspect a page, take a screenshot, or check browser logs", ["browse"]],
    ["Test a running site or feature", ["qa", "qa-only"]],
    ["Code review / check my diff", ["review"]],
    ["Explicit external review", ["codex"]],
    ["Visual polish of a page", ["design-review"]],
    ["Ship / open a PR", ["ship"]],
    ["Save progress", ["context-save"]],
    ["Resume context", ["context-restore"]],
];

/**
 * 生成指定宿主的路由规则块，提问展示和写入文件都用这一份
 * @param host 目标宿主
 * @returns 路由规则 Markdown
 */
export function routingBlockForHost(host: RoutingHost): string {
    const skillPrefix = routingPrefix(host);
    const rules = ROUTING_RULES.map(([intent, skills]) => {
        const invocations = skills.map((skill) => `${skillPrefix}${skill}`);
        return `- ${intent} → invoke ${invocations.join(" or ")}`;
    }).join("\n");
    return `## Skill routing

When the user's request matches an available ParaX skill, invoke that skill through this host's own skill invocation, using its exact ParaX name for this host. When in doubt, invoke the skill.

Key routing rules:
${rules}`;
}

/**
 * 列出路由节里缺少的完整调用名
 * @param host 目标宿主
 * @param section 路由节正文
 */
export function missingRoutingInvocations(host: RoutingHost, section: string): string[] {
    const skillPrefix = routingPrefix(host);
    const present = new Set(section.match(/(?<![\w/.-])(?:\/parax[:-]|\$parax-)[\w-]+(?![\w/-]|\.\w)/g));
    return ROUTING_RULES.flatMap(([, skills]) => skills.map((skill) => `${skillPrefix}${skill}`))
        .filter((name) => !present.has(name));
}
