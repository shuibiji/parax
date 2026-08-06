/**
 * @fileoverview 从一次真跑的转录里挖出可断言的事实。全是纯函数,不碰 I/O。
 *
 * 纯函数是关键:可以喂手工造的转录去验这些提取逻辑本身,不用花钱跑真代理。
 * 真跑那层贵又慢,把判断逻辑关在纯函数里,能免费测的部分就免费测。
 */

/** 结构化的最小形状——真结果和手造样例都能塞进来。 */
export interface ToolCallLike {
    tool: string;
    input: Record<string, unknown>;
    resultStatus?: "success" | "error" | "missing";
    output?: string;
}
export interface TranscriptLike {
    toolCalls: ToolCallLike[];
    output?: string;
}

/** 从工具调用参数里取 file_path,形状不对就返回 null。 */
function filePath(input: Record<string, unknown>): string | null {
    const fp = input["file_path"];
    return typeof fp === "string" ? fp : null;
}

/** 从 Bash 调用参数里取命令串。 */
function bashCommand(input: Record<string, unknown>): string | null {
    const cmd = input["command"];
    return typeof cmd === "string" ? cmd : null;
}

/**
 * 这次跑真正 Read 过的分段文件名,按首次读取顺序去重。
 *
 * 匹配的是路径里的 `/sections/<名>.md` 段,不是整条路径——parax 的 STOP 指针写的是
 * `${CLAUDE_PLUGIN_ROOT}/skills/<技能>/sections/<段>.md`,代理解析后的绝对路径
 * 前缀随样例目录变,只有这一段是稳定的。
 */
export function extractSectionReads(result: TranscriptLike): string[] {
    const seen = new Set<string>();
    const ordered: string[] = [];
    for (const call of result.toolCalls) {
        if (call.tool !== "Read" || call.resultStatus !== "success") { continue; }
        const fp = filePath(call.input);
        if (!fp) { continue; }
        const m = fp.match(/(?:^|\/)sections\/([A-Za-z0-9._-]+\.md)$/);
        if (!m) { continue; }
        const name = m[1]!;
        if (!seen.has(name)) {
            seen.add(name);
            ordered.push(name);
        }
    }
    return ordered;
}

/**
 * 登记表说必须读的分段里,这次跑**没有成功读到**的那些。空数组 = 全读了。
 *
 * 拆成纯函数才验得了它自己:「该读的读了没有」此前只有付费用例在验,而且
 * 每个付费用例各自硬写一份名单——`skill-e2e-ship-section-loading.test.ts`
 * 曾有自己的 `REQUIRED_SECTIONS`,与 `CARVE_GUARDS.ship.requiredReads`
 * 逐字重复、互不对账。名单一有两份,漂移就无人知晓。
 *
 * 判据继承 `extractSectionReads`:只认 `/sections/<名>.md`,且只认 Read 成功的那次。
 */
export function missingRequiredReads(
    result: TranscriptLike,
    required: readonly string[],
): string[] {
    const read = new Set(extractSectionReads(result));
    return required.filter((s) => !read.has(s));
}

/**
 * 这次跑读过的 parax 命令(以 `bun …bin/parax-X.ts` 形态出现在 Bash 里)。
 * 用来验"流程真的调了它该调的命令",而不只是散文里写着。
 */
export function extractParaxCommands(result: TranscriptLike): string[] {
    const seen = new Set<string>();
    for (const call of result.toolCalls) {
        if (call.tool !== "Bash") { continue; }
        const cmd = bashCommand(call.input);
        if (!cmd) { continue; }
        for (const m of cmd.matchAll(/bin\/(parax-[a-z-]+)\.ts/g)) {
            seen.add(m[1]!);
        }
    }
    return [...seen].sort();
}

/**
 * 代理有没有跑出样例目录去读别处的 SKILL.md。
 *
 * 这条是评测效度的守卫,不是被测行为:如果代理跑去读了全局安装的那份 skill,
 * 这次跑验的就不是工作树里的版本,结论全部作废——而且是**静默**作废,
 * 断言照样可能通过。所以要单独把它挑出来。
 *
 * 边界按**路径分隔符**判,不是裸前缀。裸 `startsWith(root)` 会把任何同前缀的
 * 兄弟目录当成样例内:样例根 `/tmp/fx` 之下,`/tmp/fx-evil/skills/plan/SKILL.md`
 * 会被判成"没越界"(实测确认过这个漏)。这不是假想 —— 夹具自己的转录目录就叫
 * `${root}-logs`(test/helpers/e2e-fixture.ts:99),同前缀的兄弟目录是常态。
 */
export function readsOutsideFixture(result: TranscriptLike, fixtureRoot: string): string[] {
    const root = fixtureRoot.endsWith("/") ? fixtureRoot : `${fixtureRoot}/`;
    const out: string[] = [];
    for (const call of result.toolCalls) {
        if (call.tool !== "Read" || call.resultStatus !== "success") { continue; }
        const fp = filePath(call.input);
        if (!fp) { continue; }
        if (!/SKILL\.md$|\/sections\/[A-Za-z0-9._-]+\.md$/.test(fp)) { continue; }
        if (!fp.startsWith(root)) { out.push(fp); }
    }
    return out;
}

/**
 * 本轮明令禁用的工具里,代理实际用上了哪些(去重排序)。
 *
 * 为什么要单独验:`--allowed-tools` 不是排他白名单——实测同一份 `Read` 白名单之下
 * Write 被挡住、Bash 却照跑不误。真正的拒绝要靠 `--disallowedTools`,而"拒绝有没有
 * 真的生效"必须由转录来证,不能假定标志传了就生效了。
 */
export function usedForbiddenTools(result: TranscriptLike, forbidden: string[]): string[] {
    const deny = new Set(forbidden);
    const hit = new Set<string>();
    for (const call of result.toolCalls) {
        if (deny.has(call.tool)) { hit.add(call.tool); }
    }
    return [...hit].sort();
}
