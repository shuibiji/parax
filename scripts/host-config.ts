/**
 * @fileoverview 各个宿主的差异都记在这里:哪些段不要、哪些工具名要换。
 *
 * 同一批 skill 可能要装到不同宿主上,而宿主之间有差异——有的没有某个工具、
 * 有的工具叫别的名字。处理这些差异的地方定在**构建层**:生成函数只管产出
 * 与宿主无关的通用文本,构建器渲染完之后,再按宿主抹掉不要的段、把工具名替换掉。
 *
 * 这么定是为了不让宿主差异渗进十几个生成函数里——否则每个生成函数都得知道
 * "现在是给谁构建的",很快就乱了。
 *
 * 单独成文件也是这个道理:它是加新宿主时唯一要动的地方,填一份配置进来就行,
 * 构建器本身不用改。
 *
 * 现在有两个宿主。claude 是默认的,它那份配置全是恒等,等于什么都不改。
 * codex 那份是真会生效的:构建时设 PARAX_HOST=codex 就会按它的配置抹段、换工具名
 * (test/host-suppression.test.ts 盯着这个行为)。
 *
 * 消费方:scripts/build-skills.ts —— 构建时按 PARAX_HOST 查这里,不设就是 claude。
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

/** 取 host 配置;未知名直接报错——静默回退 claude 会把打错的 PARAX_HOST 悄悄构建成
 *  默认宿主的产物,错了没人知道。不设 PARAX_HOST 的默认值在调用处(build-skills.ts)给,
 *  不走这里的未知名分支。 */
export function getHostConfig(name: string): HostConfig {
    const config = HOSTS[name];
    if (!config) {
        throw new Error(`Unknown host '${name}'. Valid hosts: ${Object.keys(HOSTS).join(", ")}`);
    }
    return config;
}
