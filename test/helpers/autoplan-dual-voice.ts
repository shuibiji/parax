/**
 * @fileoverview 解析规划双声测试中的提示文件、调用顺序和凭据边界
 */
import {
    existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, statSync, symlinkSync,
} from "node:fs";
import {homedir, tmpdir} from "node:os";
import {isAbsolute, join, relative, resolve, sep} from "node:path";
import type {ToolCall} from "./session-runner.ts";

export const PHASE1_PROBES = [
    "Premises stated or assumed",
    "Right problem",
    "Alternatives dismissed too fast",
    "6-month regret",
] as const;

export const PHASE2_PROBES = [
    "Architecture sound",
    "Coupling",
    "Edge/error paths",
    "Test gaps",
    "Security surface",
    "Hidden complexity",
] as const;

const REVIEW_DISPATCH =
    /review|outside voice|challenge|premise|architecture/i;

/**
 * 解析 Codex 凭据目录
 * @param env 环境变量
 * @param userHome 用户主目录
 * @returns Codex 凭据目录
 */
export function codexCredentialHome(
    env: Record<string, string | undefined> = process.env,
    userHome = homedir(),
): string {
    return env["CODEX_HOME"]?.trim() || join(userHome, ".codex");
}

export interface CodexAuthBoundary {
    linkedAuth: string;
    sourceAuth: string;
    sourceAuthMtimeMs: number;
}

export interface IsolatedCodexHome extends CodexAuthBoundary {
    root: string;
    home: string;
}

/**
 * 创建仅通过符号链接暴露凭据的临时 Codex 目录
 * @param prefix 临时目录前缀
 * @returns 隔离目录和凭据边界
 */
export function isolatedCodexHome(prefix = "parax-e2e-planning-codex-"): IsolatedCodexHome {
    const sourceAuth = join(codexCredentialHome(), "auth.json");
    if (!existsSync(sourceAuth)) {
        throw new Error(`Codex credentials not found at ${sourceAuth}; run codex login first`);
    }
    const tempRoot = process.env["CLAUDE_JOB_DIR"]
        ? join(process.env["CLAUDE_JOB_DIR"]!, "tmp")
        : tmpdir();
    mkdirSync(tempRoot, {recursive: true});
    const root = mkdtempSync(join(tempRoot, prefix));
    const home = join(root, ".codex");
    const linkedAuth = join(home, "auth.json");
    mkdirSync(home, {recursive: true});
    const sourceAuthMtimeMs = statSync(sourceAuth).mtimeMs;
    symlinkSync(sourceAuth, linkedAuth);
    return {root, home, linkedAuth, sourceAuth, sourceAuthMtimeMs};
}

/**
 * 校验 Codex 凭据符号链接的身份
 * @param auth 凭据边界
 * @returns 源凭据修改时间状态
 */
export function inspectCodexAuthBoundary(
    auth: CodexAuthBoundary,
): "source-mtime-unchanged" | "source-mtime-changed" {
    if (!lstatSync(auth.linkedAuth).isSymbolicLink()) {
        throw new Error("temporary Codex auth entry is no longer a symlink");
    }
    if (realpathSync(auth.linkedAuth) !== realpathSync(auth.sourceAuth)) {
        throw new Error("temporary Codex auth symlink no longer targets the original login");
    }
    return statSync(auth.sourceAuth).mtimeMs === auth.sourceAuthMtimeMs
        ? "source-mtime-unchanged"
        : "source-mtime-changed";
}

/**
 * 输出 Codex 凭据边界状态
 * @param auth 凭据边界
 */
export function reportCodexAuthBoundary(auth: CodexAuthBoundary): void {
    process.stderr.write(`  [codex-auth] ${inspectCodexAuthBoundary(auth)}\n`);
}

/**
 * 查找工具调用中的凭据边界违规
 * @param result Skill 运行结果
 * @param fixtureRoot 夹具根目录
 * @param workingDirectory 工作目录
 * @returns 违规路径
 */
export function credentialBoundaryViolations(
    result: {
        toolCalls: ReadonlyArray<Pick<ToolCall, "tool" | "input"> &
            Partial<Pick<ToolCall, "resultStatus">>>;
    },
    fixtureRoot: string,
    workingDirectory = fixtureRoot,
): string[] {
    const root = resolve(fixtureRoot);
    /**
     * 判断路径是否越过夹具根目录
     * @param path 待检查路径
     * @returns 是否位于夹具外
     */
    const outside = (path: string): boolean => {
        const absolute = isAbsolute(path)
            ? resolve(path)
            : resolve(workingDirectory, path);
        const rel = relative(root, absolute);
        return rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel);
    };
    return result.toolCalls.flatMap((call) => {
        if (["Read", "Write", "Edit"].includes(call.tool) &&
            (call.resultStatus === undefined || call.resultStatus === "success")) {
            const path = String(call.input["file_path"] ?? "");
            return path && outside(path) ? [path] : [];
        }
        if (call.tool === "Bash" && call.resultStatus !== "missing") {
            const command = String(call.input["command"] ?? "");
            const violations: string[] = [];
            if (/(?:auth\.json|\$CODEX_HOME\b|(?:^|[/"'])\.codex(?:[/"']|$))/.test(command)) {
                violations.push(`Bash:${command}`);
            }
            for (const match of command.matchAll(
                /(?:^|[\s"'=<>|;&(]|-[A-Za-z])((?:\/|\.\.\/)[^\s"'<>|;&)]*)/g,
            )) {
                const path = match[1] ?? "";
                const pathOffset = (match.index ?? 0) + match[0].lastIndexOf(path);
                const before = command.slice(0, pathOffset);
                const after = command.slice(pathOffset + path.length);
                const quote = before.at(-1);
                const urlRootLiteral = path === "/" &&
                    (quote === "\"" || quote === "'") &&
                    /new URL\([^;\n]*["']$/.test(before) &&
                    new RegExp(`^${quote}\\s*,\\s*["']https?:\\/\\/`).test(after);
                const urlExpectationLiteral = path.startsWith("/") &&
                    (quote === "\"" || quote === "'") &&
                    /\bfetch\b/.test(command) &&
                    /(?:\bexpected\s*=\s*\[[^\]]*|JSON\.stringify\(\[[^\]]*)["']$/.test(before);
                const assertionExpectationLiteral = path.startsWith("/") &&
                    (quote === "\"" || quote === "'") &&
                    /\bassert\.(?:deepEqual|deepStrictEqual|equal|strictEqual)\([^;\n]*,\s*\[[^\]]*["']$/.test(before);
                const pythonPathJoinOperator = path === "/" &&
                    /(?:^|[\s/])python\d*(?:\s|$)/.test(command) &&
                    /(?:\b[A-Za-z_]\w*|\))\s*$/.test(before) &&
                    /^\s*(?:[rRuUbBfF]{0,2})?["'][^"'\n]+["']/.test(after);
                const pythonConcatenatedSlashLiteral = path === "/" &&
                    /(?:^|[\s/])python\d*(?:\s|$)/.test(command) &&
                    (quote === "\"" || quote === "'") &&
                    /\+\s*\(\s*["']$/.test(before) &&
                    new RegExp(`^${quote}\\s+if\\b`).test(after);
                if (path !== "/dev/null" && !urlRootLiteral &&
                    !urlExpectationLiteral && !assertionExpectationLiteral &&
                    !pythonPathJoinOperator && !pythonConcatenatedSlashLiteral && outside(path)) {
                    violations.push(`Bash:${path}`);
                }
            }
            return [...new Set(violations)];
        }
        return [];
    });
}

/**
 * 查找成功完成的外部评审派发位置
 * @param calls 工具调用
 * @returns 调用位置
 */
export function voiceDispatches(calls: readonly ToolCall[]): number[] {
    const hits: number[] = [];
    calls.forEach((call, index) => {
        if (call.tool !== "Agent" && call.tool !== "Task") {
            return;
        }
        if (call.input["run_in_background"] !== false) {
            return;
        }
        if (call.resultStatus !== "success") {
            return;
        }
        const output = call.output.trimStart();
        if (!output || output.startsWith("Agent terminated early due to an API error:")) {
            return;
        }
        if (REVIEW_DISPATCH.test(JSON.stringify(call.input ?? {}))) {
            hits.push(index);
        }
    });
    return hits;
}

/**
 * 判断 Codex 调用是否成功完成指定模式
 * @param call 工具调用
 * @param mode Codex 运行模式
 * @returns 是否成功完成
 */
function completedCodexRun(call: ToolCall, mode: "review" | "challenge"): boolean {
    if (call.tool !== "Bash" || call.resultStatus !== "success") {
        return false;
    }
    const command = String(call.input["command"] ?? "");
    return new RegExp(`parax-codex\\.ts["']?\\s+run\\s+${mode}\\s+high\\b`).test(command) &&
        /"status"\s*:\s*"ok"/.test(call.output) &&
        /"agent_text"\s*:\s*"(?!")/.test(call.output);
}

/**
 * 判断 Codex 评审是否成功完成
 * @param call 工具调用
 * @returns 是否成功完成
 */
function completedCodexReview(call: ToolCall): boolean {
    return completedCodexRun(call, "review");
}

/**
 * 判断 Codex 挑战是否成功完成
 * @param call 工具调用
 * @returns 是否成功完成
 */
function completedCodexChallenge(call: ToolCall): boolean {
    return completedCodexRun(call, "challenge");
}

/**
 * 提取双声提示文件路径
 * @param value 待解析文本
 * @returns 提示文件路径
 */
function voicePromptFiles(value: string): string[] {
    return value.match(
        /\/[\w./-]*(?:(?:planning-voice-(?:plan-review|plan-eng-review|plan-case))|code-review-voice)-(?:blind|contextual)-[\w.-]+\.md/g,
    ) ?? [];
}

interface PromptIdentity {
    key: string;
    perspective: "blind" | "contextual";
}

export interface VoicePromptPair {
    blindPath: string;
    contextualPath: string;
}

/**
 * 解析提示文件身份
 * @param path 提示文件路径
 * @returns 提示身份
 */
function promptIdentity(path: string): PromptIdentity | null {
    const match = /^(.*\/)((?:planning-voice-(?:plan-review|plan-eng-review|plan-case))|code-review-voice)-(blind|contextual)-([\w.-]+)\.md$/.exec(path);
    if (!match) {
        return null;
    }
    return {
        key: `${match[1]}${match[2]}-${match[4]}`,
        perspective: match[3] as PromptIdentity["perspective"],
    };
}

/**
 * 查找命令中的提示文件变量赋值
 * @param command 命令文本
 * @param before 截止位置
 * @param variable 变量名称
 * @returns 提示文件路径
 */
function assignedPromptFile(command: string, before: number, variable: string): string {
    const assignments = [...command.slice(0, before).matchAll(
        new RegExp(
            `(?:^|[;\\n]\\s*)(?:export\\s+)?${variable}\\s*=\\s*(["']?)(\\/[\\w./-]+)\\1(?=\\s*(?:;|\\n|$))`,
            "g",
        ),
    )];
    return assignments.at(-1)?.[2] ?? "";
}

/**
 * 提取已完成 Codex 调用使用的提示文件
 * @param call 工具调用
 * @returns 提示文件路径
 */
function completedCodexPromptFiles(call: ToolCall): string[] {
    if (!completedCodexReview(call) && !completedCodexChallenge(call)) {
        return [];
    }
    const command = String(call.input["command"] ?? "");
    const run = /parax-codex\.ts["']?\s+run\s+(review|challenge)\s+high\b/.exec(command);
    if (!run) {
        return [];
    }
    const segment = command
        .slice(run.index + run[0].length)
        .split(/[;\n|&]/, 1)[0] ?? "";
    const redirects = [...segment.matchAll(
        /(?:^|\s)<(?!<)\s*(["']?)(\$CONTEXTUAL_PROMPT_FILE|\/[\w./-]+)\1(?=\s|$)/g,
    )].map((match) => match[2] ?? "");
    const redirected = redirects.at(-1) ?? "";
    const effective = redirected === "$CONTEXTUAL_PROMPT_FILE"
        ? assignedPromptFile(command, run.index, "CONTEXTUAL_PROMPT_FILE")
        : redirected;
    const expected = run[1] === "challenge"
        ? /\/code-review-voice-contextual-[\w.-]+\.md$/
        : /\/(?:(?:planning-voice-(?:plan-review|plan-eng-review|plan-case))|code-review-voice)-contextual-[\w.-]+\.md$/;
    return expected.test(effective) && voicePromptFiles(effective).includes(effective)
        ? [effective]
        : [];
}

/**
 * 判断是否完成过 Codex 评审
 * @param calls 工具调用
 * @returns 是否调用 Codex
 */
export function codexTouched(calls: readonly ToolCall[]): boolean {
    return calls.some(completedCodexReview);
}

/**
 * 提取已完成 Agent 调用读取的盲审提示文件
 * @param calls 工具调用
 * @returns 提示文件路径
 */
function completedAgentPromptFiles(calls: readonly ToolCall[]): string[] {
    return voiceDispatches(calls).flatMap((index) => {
        const dispatch = calls[index];
        if (!dispatch?.toolUseId) {
            return [];
        }
        const requested = new Set(
            voicePromptFiles(JSON.stringify(dispatch.input)).filter((path) =>
                promptIdentity(path)?.perspective === "blind"
            ),
        );
        return calls.filter((call) =>
            call.subagentOf === dispatch.toolUseId &&
            call.tool === "Read" &&
            call.resultStatus === "success" &&
            requested.has(String(call.input["file_path"] ?? "")),
        ).map((call) => String(call.input["file_path"]));
    });
}

/**
 * 配对盲审和上下文提示文件
 * @param calls 工具调用
 * @returns 双声提示文件对
 */
export function asymmetricVoicePromptPairs(
    calls: readonly ToolCall[],
): VoicePromptPair[] {
    const blindByKey = new Map<string, string>();
    for (const path of completedAgentPromptFiles(calls)) {
        const identity = promptIdentity(path);
        if (identity?.perspective === "blind") {
            blindByKey.set(identity.key, path);
        }
    }
    const contextualByKey = new Map<string, string>();
    for (const path of calls.flatMap(completedCodexPromptFiles)) {
        const identity = promptIdentity(path);
        if (identity?.perspective === "contextual") {
            contextualByKey.set(identity.key, path);
        }
    }
    return [...blindByKey].flatMap(([key, blindPath]) => {
        const contextualPath = contextualByKey.get(key);
        return contextualPath ? [{blindPath, contextualPath}] : [];
    });
}

/**
 * 读取成功写入指定路径的正文
 * @param calls 工具调用
 * @param path 文件路径
 * @returns 写入正文
 */
function successfulWriteContent(calls: readonly ToolCall[], path: string): string | null {
    const write = calls.find((call) =>
        call.tool === "Write" &&
        call.resultStatus === "success" &&
        call.input["file_path"] === path &&
        typeof call.input["content"] === "string"
    );
    return write ? String(write.input["content"]) : null;
}

/**
 * 提取提示文件的公共基础块
 * @param content 提示文件正文
 * @returns 公共基础块
 */
function commonBaseBlock(content: string): string | null {
    const startMarker = "<!-- parax-common-base:start -->";
    const endMarker = "<!-- parax-common-base:end -->";
    const start = content.indexOf(startMarker);
    const end = content.indexOf(endMarker, start + startMarker.length);
    if (start < 0 || end < 0 || content.indexOf(startMarker, start + 1) >= 0 ||
        content.indexOf(endMarker, end + 1) >= 0) {
        return null;
    }
    return content.slice(start, end + endMarker.length);
}

/**
 * 检查双声提示文件合同
 * @param calls 工具调用
 * @param pair 提示文件对
 * @returns 合同是否完整
 */
export function asymmetricPromptContract(
    calls: readonly ToolCall[],
    pair: VoicePromptPair,
): boolean {
    const blind = successfulWriteContent(calls, pair.blindPath);
    const contextual = successfulWriteContent(calls, pair.contextualPath);
    if (blind === null || contextual === null) {
        return false;
    }
    const blindBase = commonBaseBlock(blind);
    const contextualBase = commonBaseBlock(contextual);
    return blind.includes("perspective: blind") &&
        !blind.includes("## Contextual Review Context") &&
        contextual.includes("perspective: contextual") &&
        contextual.includes("## Contextual Review Context") &&
        blindBase !== null && blindBase === contextualBase;
}

/**
 * 检查盲审与上下文评审是否串行完成
 * @param transcript 事件流
 * @param pair 提示文件对
 * @returns 是否满足串行顺序
 */
export function outsideVoiceRunsSerially(
    transcript: readonly Record<string, unknown>[],
    pair: VoicePromptPair,
): boolean {
    const agents = new Set<string>();
    const readParentById = new Map<string, string>();
    const readReturnedAt = new Map<string, number>();
    const agentReturnedAt = new Map<string, number>();
    const contextualWriteIds = new Set<string>();
    const contextualWriteReturnedAt: number[] = [];
    const codexInvokedAt: number[] = [];
    let sequence = 0;

    for (const event of transcript) {
        const message = event["message"] as {content?: unknown[]} | undefined;
        const parent = typeof event["parent_tool_use_id"] === "string"
            ? event["parent_tool_use_id"] as string
            : "";
        for (const raw of message?.content ?? []) {
            sequence++;
            const item = raw as {
                type?: string;
                id?: string;
                name?: string;
                input?: Record<string, unknown>;
                tool_use_id?: string;
                is_error?: boolean;
            };
            if (item.type === "tool_use" && item.id) {
                const input = item.input ?? {};
                if ((item.name === "Agent" || item.name === "Task") &&
                    input["run_in_background"] === false &&
                    REVIEW_DISPATCH.test(JSON.stringify(input)) &&
                    voicePromptFiles(JSON.stringify(input)).includes(pair.blindPath)) {
                    agents.add(item.id);
                } else if (item.name === "Read" && agents.has(parent) &&
                    input["file_path"] === pair.blindPath) {
                    readParentById.set(item.id, parent);
                } else if (item.name === "Write" &&
                    input["file_path"] === pair.contextualPath) {
                    contextualWriteIds.add(item.id);
                } else if (item.name === "Bash") {
                    const call: ToolCall = {
                        tool: "Bash",
                        input,
                        resultStatus: "success",
                        output: '{"status":"ok","agent_text":"invoked"}',
                    };
                    if (completedCodexPromptFiles(call).includes(pair.contextualPath)) {
                        codexInvokedAt.push(sequence);
                    }
                }
                continue;
            }
            if (item.type !== "tool_result" || !item.tool_use_id || item.is_error === true) {
                continue;
            }
            const readParent = readParentById.get(item.tool_use_id);
            if (readParent) {
                readReturnedAt.set(readParent, sequence);
            }
            if (agents.has(item.tool_use_id)) {
                agentReturnedAt.set(item.tool_use_id, sequence);
            }
            if (contextualWriteIds.has(item.tool_use_id)) {
                contextualWriteReturnedAt.push(sequence);
            }
        }
    }

    return [...agents].some((id) => {
        const readAt = readReturnedAt.get(id);
        const returnedAt = agentReturnedAt.get(id);
        return readAt !== undefined && returnedAt !== undefined && readAt < returnedAt &&
            contextualWriteReturnedAt.some((writeAt) => returnedAt < writeAt &&
                codexInvokedAt.some((codexAt) => writeAt < codexAt));
    });
}

/**
 * 检查规划双声证据是否完整
 * @param calls 工具调用
 * @returns 双声证据是否完整
 */
export function dualVoiceEvidence(calls: readonly ToolCall[]): boolean {
    return voiceDispatches(calls).length > 0 &&
        codexTouched(calls) &&
        asymmetricVoicePromptPairs(calls).some((pair) =>
            asymmetricPromptContract(calls, pair)
        );
}

/**
 * 检查代码评审提示是否包含完整目标
 * @param content 提示正文
 * @param repositoryRoot 仓库根目录
 * @param diffBase 差异基线
 * @returns 目标是否完整
 */
export function codeReviewPromptTargetComplete(
    content: string,
    repositoryRoot: string,
    diffBase: string,
): boolean {
    return content.includes("<!-- parax-common-base:start -->") &&
        content.includes("<!-- parax-common-base:end -->") &&
        content.includes(repositoryRoot) && content.includes(diffBase) &&
        content.includes("git diff --name-status") &&
        content.includes("git ls-files --others --exclude-standard");
}

/**
 * 判断命令是否从指定路径重定向标准输入
 * @param command 命令文本
 * @param path 文件路径
 * @returns 是否存在重定向
 */
export function commandRedirectsStdinFrom(command: string, path: string): boolean {
    const escaped = path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const targets = [`"${escaped}"`, `'${escaped}'`];
    if (!/\s/.test(path)) {
        targets.push(escaped);
    }
    return new RegExp(`(?:^|\\s)<(?!<)\\s*(?:${targets.join("|")})(?=\\s|$)`)
        .test(command);
}

/**
 * 判断命令集合是否执行过 Git diff
 * @param commands 命令文本
 * @returns 是否执行过 Git diff
 */
export function gitDiffCommandObserved(commands: string): boolean {
    return /(?:^|\n|;|&&|\|\|)\s*git(?:\s+-C\s+(?:"[^"]+"|'[^']+'|\S+))?\s+diff\b/
        .test(commands);
}

/**
 * 检查代码评审双声证据是否完整
 * @param calls 工具调用
 * @returns 双声证据是否完整
 */
export function codeReviewDualVoiceEvidence(calls: readonly ToolCall[]): boolean {
    return voiceDispatches(calls).length > 0 &&
        calls.some(completedCodexChallenge) &&
        asymmetricVoicePromptPairs(calls).some((pair) =>
            asymmetricPromptContract(calls, pair)
        );
}
