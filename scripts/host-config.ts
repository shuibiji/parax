/**
 * @fileoverview 多 host 构建的配置中心(dev 工具,build 期用)。
 * 单消费方(build-skills)但独立成文件:这是 per-host 的扩展缝,新增 host(如 codex)只填本文件,不动构建器。
 * host 之间的差异焊在 build 层:渲染出通用文本后,按 host 抑制宏 + 改工具名。
 * 不让差异渗进 generate 函数 —— 它们只产出与 host 无关的通用文本。
 * 今天只有 claude 真用(全恒等,输出不变);codex 为已知的近期需求占位。
 */

/**
 * 一个 host 的构建配置。字段只放当前/近期用得上的;
 * 新 host 落地时按实际差异扩字段,不预先堆砌。
 */
export interface HostConfig {
    /** host 标识。 */
    name: string;
    /** 这个 host 要清空的宏:值 = RESOLVERS 注册表里的占位符名(如 "OUTSIDE_VOICE",不带花括号)。空 = 不抑制。 */
    suppressedMacros: string[];
    /** 渲染后的工具名替换:claude 工具名 → 这个 host 的对应名。空 = 不改。 */
    toolRewrites: Record<string, string>;
}

// claude:恒等配置(不抑制宏、不替换工具名),保证产出与单 host 时完全一致。
const CLAUDE: HostConfig = {
    name: "claude",
    suppressedMacros: [],
    toolRewrites: {},
};

// codex:剥两类宏。
// 一类是"会指示 Codex 调用 Codex"的——OUTSIDE_VOICE 和 REVIEW_ADVERSARIAL_STEP
// (后者的 Pass 2/3 走 Codex),留着就成了自己叫自己。
// 一类是"依赖 Agent 工具起子代理"的——REVIEW_PARALLEL_CHECKLISTS 要求同时派出
// 多个清单子代理,Codex 宿主根本没有 Agent 工具,这段文字留着就是让它执行不存在的动作。
// 其余差异(工具名替换等)集成时再填。
const CODEX: HostConfig = {
    name: "codex",
    suppressedMacros: ["OUTSIDE_VOICE", "REVIEW_ADVERSARIAL_STEP", "REVIEW_PARALLEL_CHECKLISTS"],
    toolRewrites: {},
};

const HOSTS: Record<string, HostConfig> = {claude: CLAUDE, codex: CODEX};

/** 取 host 配置;未知名回退 claude。 */
export function getHostConfig(name: string): HostConfig {
    return HOSTS[name] ?? CLAUDE;
}
