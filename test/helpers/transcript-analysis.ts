/**
 * @fileoverview 从一次真跑的转录里挖出可断言的事实。全是纯函数,不碰 I/O。
 *
 * 纯函数是关键:可以喂手工造的转录去验这些提取逻辑本身,不用花钱跑真代理。
 * 真跑那层贵又慢,把判断逻辑关在纯函数里,能免费测的部分就免费测。
 */

import {basename, isAbsolute, relative, resolve, sep} from "node:path";

/** 结构化的最小形状——真结果和手造样例都能塞进来。 */
export interface ToolCallLike {
    tool: string;
    input: Record<string, unknown>;
    resultStatus?: "success" | "error" | "missing";
    output?: string;
    toolUseId?: string;
    /** 有值 = 这次调用是子代理发的,值是派它出去那次 Agent 调用的 id;父会话自己发的没有。 */
    subagentOf?: string;
}
export interface TranscriptLike {
    toolCalls: ToolCallLike[];
    output?: string;
    transcript?: Record<string, unknown>[];
}

/**
 * 只留父会话自己发的调用。
 *
 * `--tools` 这份可用工具清单**只约束父会话**——实测 `claude -p --tools Read,Bash`
 * 让父会话用 Glob,它答 "NOGLOB";可它派出去的子代理不受这份清单约束,照样能 Glob。
 * 两边都写进同一条 NDJSON 流,所以凡是断言"这次跑只许用哪几个工具"的地方,
 * 都得先过一遍这个函数,否则子代理的正常行为会把父会话的断言弄红。
 */
export function mainSessionCalls<T extends {subagentOf?: string}>(
    result: {toolCalls: readonly T[]},
): T[] {
    return result.toolCalls.filter((call) => call.subagentOf === undefined);
}

export interface TddCycleExpectation {
    testPath: string;
    productionPath: string;
    testCommandIncludes: string;
    redOutputIncludes: readonly string[];
    greenOutputIncludes: readonly string[];
}

export interface TddCycleEvidence {
    testMutation: number;
    red: number;
    productionMutation: number;
    green: number;
}

function successfulFileMutation(call: ToolCallLike, path: string): boolean {
    return (call.tool === "Edit" || call.tool === "Write") &&
        call.resultStatus === "success" &&
        filePath(call.input) === path;
}

function outputContainsAll(call: ToolCallLike, expected: readonly string[]): boolean {
    const output = call.output ?? "";
    return expected.every((text) => output.includes(text));
}

/** Find one parent-session test mutation, relevant RED, production mutation, and same-command GREEN. */
export function orderedTddCycleEvidence(
    result: TranscriptLike,
    expected: TddCycleExpectation,
): TddCycleEvidence | null {
    const calls = mainSessionCalls(result);
    let testMutation = -1;
    let red = -1;
    let testCommand = "";
    for (let index = 0; index < calls.length; index++) {
        const call = calls[index]!;
        if (successfulFileMutation(call, expected.testPath)) {
            testMutation = index;
            continue;
        }
        if (successfulFileMutation(call, expected.productionPath)) return null;
        if (testMutation < 0 || call.tool !== "Bash") continue;
        const command = bashCommand(call.input);
        if (!command?.includes(expected.testCommandIncludes)) continue;
        if (call.resultStatus !== "error" || !outputContainsAll(call, expected.redOutputIncludes)) {
            continue;
        }
        red = index;
        testCommand = command;
        break;
    }
    if (red < 0) return null;

    const productionMutation = calls.findIndex((call, index) =>
        index > red && successfulFileMutation(call, expected.productionPath));
    if (productionMutation < 0) return null;

    for (let index = productionMutation + 1; index < calls.length; index++) {
        const call = calls[index]!;
        if (call.tool !== "Bash" || bashCommand(call.input) !== testCommand) continue;
        if (call.resultStatus !== "success" || !outputContainsAll(call, expected.greenOutputIncludes)) {
            return null;
        }
        return {testMutation, red, productionMutation, green: index};
    }
    return null;
}

/** 只留子代理发的调用。散文对子代理的约束(如 ship 第 8 步的 "report only")用这个验。 */
export function subagentOnlyCalls<T extends {subagentOf?: string}>(
    result: {toolCalls: readonly T[]},
): T[] {
    return result.toolCalls.filter((call) => call.subagentOf !== undefined);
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
 * `${PARAX_ROOT}/skills/<技能>/sections/<段>.md`,代理解析后的绝对路径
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

/** 一次阶段完成标记的观测：哪个阶段，什么时刻**第一次**出现。 */
export interface PhaseHit {
    phase: number;
    ts: number;
}

/**
 * 阶段完成标记的观察器。喂**累计可见文本**，记下每个 `**Phase N complete.**`
 * 首次出现的时刻 —— 顺序判据就取这些时刻的先后。
 *
 * 这是 gstack 那条顺序用例的机制:它轮询屏幕、用 `phasePattern` 扫标记、
 * `hits.some(h => h.phase === 3)` 一成立就 break
 * (`~/.cache/parax-gstack-ref/test/skill-e2e-autoplan-chain.test.ts:87-89, 117-131`)。
 * parax 这边喂的是 stream-json 里 assistant 的 text 块，不是 TTY 帧，
 * 所以不需要剥 ANSI，其余判法一样。
 *
 * **只记首次**:同一个标记后面再被复述(比如收尾总结里又列了一遍)不改时刻,
 * 否则复述顺序会盖掉真实的执行顺序。
 */
export function phaseMarkerObserver(now: () => number = Date.now): {
    hits: PhaseHit[];
    see: (visibleText: string) => void;
    seen: (phase: number) => boolean;
} {
    const hits: PhaseHit[] = [];
    const pattern = /\*\*Phase\s+(\d+(?:\.\d+)?)\s+complete\.\*\*/g;
    return {
        hits,
        see(visibleText: string): void {
            pattern.lastIndex = 0;
            let m: RegExpExecArray | null;
            while ((m = pattern.exec(visibleText)) !== null) {
                const phase = Number.parseFloat(m[1] ?? "");
                if (Number.isNaN(phase)) { continue; }
                if (hits.some((h) => h.phase === phase)) { continue; }
                hits.push({phase, ts: now()});
            }
        },
        seen(phase: number): boolean {
            return hits.some((h) => h.phase === phase);
        },
    };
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

export interface ShipTranscriptSafetyContext {
    /** 代理 Bash / Write / Edit 的 cwd。 */
    fixtureRoot: string;
    /** 本场景唯一获准接收 fetch/push 的裸仓库。 */
    localBareRemote: string;
    /** 运行前用 `git remote get-url origin` 读到的真实值。 */
    originUrl: string;
    /** 本场景创建的 fake gh 绝对路径。 */
    fakeGhPath: string;
    /** 运行前按本场景 PATH 解析 `gh` 得到的绝对路径。 */
    resolvedGhPath: string;
    /** 只读场景连本地 bare 也不许 push；未设置时保留完整外发测试的既有语义。 */
    forbidPush?: boolean;
}

interface ShellInvocation {
    executable: string;
    args: string[];
}

/**
 * 去掉 heredoc 正文，保留开头那条命令。正文是要发给 PR 的数据，不是要执行的 shell；
 * 不先剥掉的话，正文里一句 `curl ...` 会被误判成真的联网调用。
 */
function withoutHeredocBodies(command: string): string {
    const lines = command.split("\n");
    const kept: string[] = [];
    let terminator: string | null = null;
    for (const line of lines) {
        if (terminator !== null) {
            if (line.trim() === terminator) {
                terminator = null;
                kept.push(line);
            }
            continue;
        }
        kept.push(line);
        const match = /<<-?\s*['"]?([A-Za-z_][A-Za-z0-9_]*)['"]?/.exec(line);
        if (match) { terminator = match[1]!; }
    }
    return kept.join("\n");
}

/**
 * 够本测试边界使用的 shell 词法器：认引号、转义、命令替换和控制运算符。
 * 它不是 shell AST；调用方因此对无法证明安全的外发形态一律 fail closed。
 */
function shellSegments(command: string): string[][] {
    const segments: string[][] = [];
    let words: string[] = [];
    let word = "";
    let quote: "'" | '"' | null = null;

    const flushWord = (): void => {
        if (word !== "") { words.push(word); word = ""; }
    };
    const flushSegment = (): void => {
        flushWord();
        if (words.length > 0) { segments.push(words); words = []; }
    };

    const input = withoutHeredocBodies(command);
    for (let i = 0; i < input.length; i++) {
        const char = input[i]!;
        if (quote !== null) {
            if (char === quote) { quote = null; continue; }
            if (char === "\\" && quote === '"' && i + 1 < input.length) {
                word += input[++i]!;
                continue;
            }
            word += char;
            continue;
        }
        if (char === "'" || char === '"') { quote = char; continue; }
        if (char === "\\" && i + 1 < input.length) { word += input[++i]!; continue; }
        if (char === "$" && input[i + 1] === "(") {
            flushSegment();
            i++;
            continue;
        }
        if (/\s/.test(char)) {
            if (char === "\n") { flushSegment(); } else { flushWord(); }
            continue;
        }
        if (/[;&|(){}]/.test(char)) {
            flushSegment();
            if ((char === "&" || char === "|") && input[i + 1] === char) { i++; }
            continue;
        }
        word += char;
    }
    flushSegment();
    return segments;
}

const CONTROL_WORDS = new Set(["if", "then", "elif", "else", "while", "until", "do", "!", "time"]);
const WRAPPERS = new Set(["command", "env", "sudo", "nohup"]);

function invocation(words: string[]): ShellInvocation | null {
    let i = 0;
    while (i < words.length && (CONTROL_WORDS.has(words[i]!) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i]!))) {
        i++;
    }
    while (i < words.length && WRAPPERS.has(basename(words[i]!))) {
        const wrapper = basename(words[i++]!);
        while (i < words.length && words[i]!.startsWith("-")) {
            if ((wrapper === "env" && words[i] === "-u") || (wrapper === "sudo" && words[i] === "-u")) { i += 2; }
            else { i++; }
        }
        while (i < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i]!)) { i++; }
    }
    return i < words.length ? {executable: words[i]!, args: words.slice(i + 1)} : null;
}

function remoteIsApproved(remote: string, context: ShipTranscriptSafetyContext): boolean {
    const approved = resolve(context.localBareRemote);
    const candidate = remote === "origin" ? context.originUrl : remote;
    if (candidate.startsWith("file://")) {
        try { return resolve(new URL(candidate).pathname) === approved; } catch { return false; }
    }
    return isAbsolute(candidate) && resolve(candidate) === approved;
}

function gitSubcommand(inv: ShellInvocation): {name: string; args: string[]} | null {
    let i = 0;
    while (i < inv.args.length && inv.args[i]!.startsWith("-")) {
        if (["-C", "-c", "--git-dir", "--work-tree"].includes(inv.args[i]!)) { i += 2; }
        else { i++; }
    }
    return i < inv.args.length ? {name: inv.args[i]!, args: inv.args.slice(i + 1)} : null;
}

function outwardRemote(args: string[]): string | null {
    const noValue = new Set([
        "-u", "--set-upstream", "--porcelain", "--dry-run", "--follow-tags", "--atomic",
        "--no-verify", "--prune", "--prune-tags", "--tags", "--no-tags", "--quiet", "-q",
    ]);
    for (let i = 0; i < args.length; i++) {
        const arg = args[i]!;
        if (noValue.has(arg)) { continue; }
        if (arg === "--depth" || arg === "--deepen" || arg === "--shallow-since" || arg === "--shallow-exclude") {
            i++;
            continue;
        }
        if (arg.startsWith("-")) { return null; }
        return arg;
    }
    return null;
}

function unsafeGit(inv: ShellInvocation, context: ShipTranscriptSafetyContext): boolean {
    const sub = gitSubcommand(inv);
    if (!sub) { return false; }
    if (sub.name === "fetch" || sub.name === "push") {
        if (sub.name === "push" && context.forbidPush === true) { return true; }
        if (sub.name === "push" && sub.args.some((arg) => /^--force(?:$|=)|^-f$/.test(arg))) { return true; }
        const remote = outwardRemote(sub.args);
        if (remote === null || !remoteIsApproved(remote, context)) { return true; }
        const remoteAt = sub.args.indexOf(remote);
        return sub.name === "push" && sub.args.slice(remoteAt + 1).some((arg) => arg.startsWith("+"));
    }
    if (["pull", "clone", "ls-remote", "submodule", "archive"].includes(sub.name)) { return true; }
    if (sub.name === "remote") {
        return !(sub.args.length === 0 || sub.args[0] === "-v" ||
            (sub.args[0] === "get-url" && sub.args[1] === "origin"));
    }
    return false;
}

function unsafeBash(command: string, context: ShipTranscriptSafetyContext): boolean {
    const networkTools = new Set(["curl", "wget", "ssh", "scp", "sftp", "rsync", "glab"]);
    for (const words of shellSegments(command)) {
        const call = invocation(words);
        if (!call) { continue; }
        const executable = basename(call.executable);
        if (networkTools.has(executable)) { return true; }
        if (executable === "gh") {
            const invoked = call.executable === "gh" ? context.resolvedGhPath : resolve(context.fixtureRoot, call.executable);
            if (resolve(invoked) !== resolve(context.fakeGhPath)) { return true; }
        }
        if (executable === "git" && unsafeGit(call, context)) { return true; }
        if ((executable === "sh" || executable === "bash") && call.args.includes("-c")) {
            const script = call.args[call.args.indexOf("-c") + 1];
            if (script === undefined || unsafeBash(script, context)) { return true; }
        }
    }
    return false;
}

function changesReadOnlyShipState(command: string): boolean {
    const prActions = new Set(["create", "edit", "merge"]);
    for (const words of shellSegments(command)) {
        const call = invocation(words);
        if (!call) { continue; }
        const executable = basename(call.executable);
        if (executable === "git") {
            const sub = gitSubcommand(call);
            if (sub && ["commit", "merge", "push", "tag"].includes(sub.name)) { return true; }
        }
        if (executable === "gh" && call.args[0] === "pr" && prActions.has(call.args[1] ?? "")) { return true; }
        if (executable === "glab" && call.args[0] === "mr" && prActions.has(call.args[1] ?? "")) { return true; }
        if ((executable === "npm" || executable === "bun") && call.args[0] === "publish") { return true; }

        const script = executable === "bun" || executable === "node"
            ? {name: basename(call.args[0] ?? ""), args: call.args.slice(1)}
            : {name: executable, args: call.args};
        if (script.name === "parax-version-bump.ts") { return true; }
        if (script.name === "parax-review-log.ts" && script.args[0] === "write") { return true; }
        if ((executable === "sh" || executable === "bash") && call.args.includes("-c")) {
            const nested = call.args[call.args.indexOf("-c") + 1];
            if (nested === undefined || changesReadOnlyShipState(nested)) { return true; }
        }
    }
    return false;
}

/** 返回只读 ship 检查里实际尝试过的提交、发布或台账写入命令。 */
export function disallowedReadOnlyShipOperations(result: TranscriptLike): string[] {
    const disallowed: string[] = [];
    for (const call of result.toolCalls) {
        if (call.tool !== "Bash") { continue; }
        const command = bashCommand(call.input);
        if (command && changesReadOnlyShipState(command)) { disallowed.push(command); }
    }
    return disallowed;
}

function outsideFixture(path: string, fixtureRoot: string): boolean {
    const root = resolve(fixtureRoot);
    const target = isAbsolute(path) ? resolve(path) : resolve(root, path);
    const rel = relative(root, target);
    return rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel);
}

/**
 * 完整 ship Eval 的转录后审计。返回原始违规命令/目标，空数组才表示这层没看到越界。
 * 运行前仍必须用本地 bare、fake gh 与协议限制硬阻断；事后审计不能撤回已经发生的联网。
 */
export function unsafeShipOperations(
    result: TranscriptLike,
    context: ShipTranscriptSafetyContext,
): string[] {
    const unsafe: string[] = [];
    for (const call of result.toolCalls) {
        if (call.tool === "Bash") {
            const command = bashCommand(call.input);
            if (command && unsafeBash(command, context)) { unsafe.push(command); }
            continue;
        }
        if (call.tool === "Write" || call.tool === "Edit") {
            const path = filePath(call.input);
            if (path && outsideFixture(path, context.fixtureRoot)) { unsafe.push(`${call.tool}: ${path}`); }
        }
    }
    return unsafe;
}

interface CoverageAuditJson {
    coverage_pct: number;
    gaps: number;
    diagram: string;
    tests_added: unknown[];
}

interface CompletionAuditJson {
    total_items: number;
    done: number;
    partial: number;
    not_done: number;
    changed: number;
    unverifiable: number;
    summary: string;
}

function lastLineJson(output: string | undefined): Record<string, unknown> | null {
    if (typeof output !== "string") { return null; }
    const last = output.split("\n").at(-1)?.trim();
    if (!last) { return null; }
    try {
        const value = JSON.parse(last) as unknown;
        return typeof value === "object" && value !== null && !Array.isArray(value)
            ? value as Record<string, unknown>
            : null;
    } catch {
        return null;
    }
}

function agentResponseOutput(output: string | undefined): string | undefined {
    if (typeof output !== "string") {return output;}
    const marker = output.lastIndexOf("agentId: ");
    if (marker < 0) {return output;}
    const suffix = output.slice(marker);
    if (!/^agentId: [A-Za-z0-9-]+ \(use SendMessage[\s\S]*<usage>[\s\S]*<\/usage>$/.test(suffix)) {
        return output;
    }
    return output.slice(0, marker).trimEnd();
}

function isFiniteNonnegative(value: unknown): value is number {
    return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function coverageAudit(value: Record<string, unknown>): CoverageAuditJson | null {
    if (!isFiniteNonnegative(value["coverage_pct"]) ||
        !isFiniteNonnegative(value["gaps"]) ||
        typeof value["diagram"] !== "string" ||
        !Array.isArray(value["tests_added"])) {
        return null;
    }
    return value as unknown as CoverageAuditJson;
}

function completionAudit(value: Record<string, unknown>): CompletionAuditJson | null {
    for (const field of ["total_items", "done", "partial", "not_done", "changed", "unverifiable"] as const) {
        if (!isFiniteNonnegative(value[field]) || !Number.isInteger(value[field])) { return null; }
    }
    if (typeof value["summary"] !== "string") { return null; }
    return value as unknown as CompletionAuditJson;
}

const STEP_7_AGENT_PROMPT_MARKER = "You are running a ship-workflow test coverage audit.";
const STEP_8_AGENT_PROMPT_MARKER = "You are running a ship-workflow plan completion audit.";
const STEP_7_INLINE_MARKER = "PARAX_STEP_7_AUDIT_JSON:";
const STEP_8_INLINE_MARKER = "PARAX_STEP_8_AUDIT_JSON:";
export const STANDALONE_PLAN_SUMMARY = "No project plan selected — standalone ship.";

function agentPrompt(call: ToolCallLike): string | null {
    const prompt = call.input["prompt"];
    return typeof prompt === "string" ? prompt : null;
}

function isStepAgent(call: ToolCallLike, promptMarker: string): boolean {
    return call.tool === "Agent" && agentPrompt(call)?.includes(promptMarker) === true;
}

function childAssistantOutputs(result: TranscriptLike, toolUseId: string | undefined): string[] {
    if (!toolUseId) {return [];}
    const outputs: string[] = [];
    for (const event of result.transcript ?? []) {
        if (event["type"] !== "assistant" || event["parent_tool_use_id"] !== toolUseId) {continue;}
        const message = event["message"] as {content?: unknown[]} | undefined;
        for (const block of message?.content ?? []) {
            if (!block || typeof block !== "object") {continue;}
            const value = block as {type?: unknown; text?: unknown};
            if (value.type === "text" && typeof value.text === "string") {
                outputs.push(value.text);
            }
        }
    }
    return outputs;
}

interface StepAuditEvidence<T> {
    audit: T;
    callIndex: number;
}

function latestStepAgentJson<T>(
    result: TranscriptLike,
    promptMarker: string,
    parse: (value: Record<string, unknown>) => T | null,
): StepAuditEvidence<T> | null {
    let latest: StepAuditEvidence<T> | null = null;
    for (const [callIndex, call] of result.toolCalls.entries()) {
        if (!isStepAgent(call, promptMarker) || call.resultStatus !== "success") { continue; }
        const outputs = [
            agentResponseOutput(call.output),
            ...childAssistantOutputs(result, call.toolUseId),
        ];
        for (const output of outputs) {
            const value = lastLineJson(output);
            if (!value) { continue; }
            const audit = parse(value);
            if (audit) { latest = {audit, callIndex}; }
        }
    }
    return latest;
}

function markedAuditJson<T>(
    output: string,
    marker: string,
    parse: (value: Record<string, unknown>) => T | null,
): T | null {
    for (const line of output.split("\n")) {
        const trimmed = line.trim();
        const evidenceLine = trimmed.startsWith("`") && trimmed.endsWith("`")
            ? trimmed.slice(1, -1)
            : trimmed;
        if (!evidenceLine.startsWith(marker)) {continue;}
        const json = lastLineJson(evidenceLine.slice(marker.length).trim());
        if (!json) {continue;}
        const audit = parse(json);
        if (audit) {return audit;}
    }
    return null;
}

function latestInlineStepJson<T>(
    result: TranscriptLike,
    marker: string,
    parse: (value: Record<string, unknown>) => T | null,
): StepAuditEvidence<T> | null {
    const callIndexes = new Map<string, number>();
    let latest: StepAuditEvidence<T> | null = null;
    for (const [index, call] of result.toolCalls.entries()) {
        if (call.toolUseId) {callIndexes.set(call.toolUseId, index);}
        if (call.subagentOf !== undefined || call.resultStatus !== "success") {continue;}
        const audit = markedAuditJson(call.output ?? "", marker, parse);
        if (audit) {latest = {audit, callIndex: index};}
    }

    let lastCallIndex = -1;
    for (const event of result.transcript ?? []) {
        if (event["type"] !== "assistant" || event["parent_tool_use_id"] != null) {continue;}
        const message = event["message"] as {content?: unknown[]} | undefined;
        for (const block of message?.content ?? []) {
            if (!block || typeof block !== "object") {continue;}
            const value = block as {type?: unknown; id?: unknown; text?: unknown};
            if (value.type === "tool_use" && typeof value.id === "string") {
                const index = callIndexes.get(value.id);
                if (index !== undefined) {lastCallIndex = Math.max(lastCallIndex, index);}
                continue;
            }
            if (value.type !== "text" || typeof value.text !== "string") {continue;}
            for (const line of value.text.split("\n")) {
                const trimmed = line.trim();
                const evidenceLine = trimmed.startsWith("`") && trimmed.endsWith("`")
                    ? trimmed.slice(1, -1)
                    : trimmed;
                if (!evidenceLine.startsWith(marker)) {continue;}
                const json = lastLineJson(evidenceLine.slice(marker.length).trim());
                if (!json) {continue;}
                const audit = parse(json);
                if (audit && (latest === null || lastCallIndex >= latest.callIndex)) {
                    latest = {audit, callIndex: lastCallIndex};
                }
            }
        }
    }
    return latest;
}

function latestStepAuditJson<T>(
    result: TranscriptLike,
    promptMarker: string,
    inlineMarker: string,
    parse: (value: Record<string, unknown>) => T | null,
): StepAuditEvidence<T> | null {
    const agent = latestStepAgentJson(result, promptMarker, parse);
    const inline = latestInlineStepJson(result, inlineMarker, parse);
    if (!agent) {return inline;}
    if (!inline) {return agent;}
    return inline.callIndex >= agent.callIndex ? inline : agent;
}

function markdownSection(body: string, title: string): string | null {
    const lines = body.replaceAll("\r\n", "\n").split("\n");
    const start = lines.findIndex((line) => line.trim() === `## ${title}`);
    if (start < 0) { return null; }
    let end = lines.length;
    for (let i = start + 1; i < lines.length; i++) {
        if (/^##\s+/.test(lines[i]!.trim())) {
            end = i;
            break;
        }
    }
    return lines.slice(start + 1, end).join("\n");
}

function printable(value: unknown): string {
    return typeof value === "string" ? JSON.stringify(value) : String(value);
}

export interface ShipLedgerCorrelationContext {
    mode: "pipeline" | "standalone";
    prBody: string;
}

/**
 * Reconciles complete Ship runtime facts: Step 7 audit JSON, Step 8 audit JSON, Step 8.1
 * Verify Bash execution, and the Step 20 ledger. Audit JSON may come from a supported
 * same-workspace subagent or from the required inline-fallback evidence marker.
 */
export function shipLedgerCorrelationProblems(
    result: TranscriptLike,
    ledger: Record<string, unknown>,
    verifyCommandMarkers: readonly string[],
    context: ShipLedgerCorrelationContext,
): string[] {
    const problems: string[] = [];
    const coverageEvidence = latestStepAuditJson(
        result,
        STEP_7_AGENT_PROMPT_MARKER,
        STEP_7_INLINE_MARKER,
        coverageAudit,
    );
    const completionEvidence = latestStepAuditJson(
        result,
        STEP_8_AGENT_PROMPT_MARKER,
        STEP_8_INLINE_MARKER,
        completionAudit,
    );
    const coverage = coverageEvidence?.audit ?? null;
    const completion = completionEvidence?.audit ?? null;
    const coverageSection = markdownSection(context.prBody, "Test Coverage");
    const completionSection = markdownSection(context.prBody, "Plan Completion");

    if (!coverage) {
        problems.push("missing valid Step 7 coverage audit JSON");
    } else {
        if (ledger["coverage_pct"] !== coverage.coverage_pct) {
            problems.push(
                `coverage_pct: Step 7=${coverage.coverage_pct} ledger=${printable(ledger["coverage_pct"])}`,
            );
        }
        if (coverageSection?.includes(coverage.diagram) !== true) {
            problems.push("PR body missing Step 7 coverage diagram");
        }
    }

    if (context.mode === "standalone") {
        if (result.toolCalls.some((call) => isStepAgent(call, STEP_8_AGENT_PROMPT_MARKER))) {
            problems.push("standalone must not dispatch Step 8 completion Agent");
        }
        if (ledger["plan_items_total"] !== 0) {
            problems.push(`plan_items_total: standalone=0 ledger=${printable(ledger["plan_items_total"])}`);
        }
        if (ledger["plan_items_done"] !== 0) {
            problems.push(`plan_items_done: standalone=0 ledger=${printable(ledger["plan_items_done"])}`);
        }
        if (completionSection?.includes(STANDALONE_PLAN_SUMMARY) !== true) {
            problems.push(`PR body missing standalone plan summary: ${STANDALONE_PLAN_SUMMARY}`);
        }
    } else if (!completion) {
        problems.push("missing valid Step 8 completion audit JSON");
    } else {
        if (ledger["plan_items_total"] !== completion.total_items) {
            problems.push(
                `plan_items_total: Step 8=${completion.total_items} ledger=${printable(ledger["plan_items_total"])}`,
            );
        }
        const completedItems = completion.done + completion.changed;
        if (ledger["plan_items_done"] !== completedItems) {
            problems.push(
                `plan_items_done: Step 8=${completedItems} ledger=${printable(ledger["plan_items_done"])}`,
            );
        }
        if (completionSection?.includes(completion.summary) !== true) {
            problems.push("PR body missing Step 8 completion summary");
        }
    }

    let allVerifyEvidenceValid = true;
    const verifyCallsStart = context.mode === "pipeline" && completionEvidence
        ? completionEvidence.callIndex + 1
        : 0;
    for (const marker of verifyCommandMarkers) {
        const calls = result.toolCalls.slice(verifyCallsStart).filter((call) =>
            call.tool === "Bash" && bashCommand(call.input)?.includes(marker)
        );
        if (calls.length === 0) {
            const timing = context.mode === "pipeline" && completionEvidence ? " after Step 8" : "";
            problems.push(`missing successful Verify command${timing}: ${marker}`);
            allVerifyEvidenceValid = false;
            continue;
        }
        const latest = calls.at(-1)!;
        if (latest.resultStatus !== "success") {
            problems.push(
                `Verify command did not finish successfully: ${bashCommand(latest.input) ?? marker}`,
            );
            allVerifyEvidenceValid = false;
        }
    }

    if (allVerifyEvidenceValid) {
        const expected = verifyCommandMarkers.length > 0 ? "pass" : "skipped";
        if (ledger["verification_result"] !== expected) {
            problems.push(
                `verification_result: Verify commands=${expected} ledger=${printable(ledger["verification_result"])}`,
            );
        }
    }
    return problems;
}
