/**
 * @fileoverview 从代理转录中提取可验证的工具、顺序和安全证据
 */

import {basename} from "node:path";
import {commandInvocations} from "./command-file-operands.ts";
import {bashCommand, filePath, isOutsideFixture, type SkillRunResult} from "./session-runner.ts";

/**
 * 工具调用的最小转录形状
 */
export interface ToolCallLike {
    tool: string;
    input: Record<string, unknown>;
    resultStatus?: "success" | "error" | "missing";
    output?: string;
    toolUseId?: string;
    /**
     * 发起这次调用的 Agent 工具编号
     */
    subagentOf?: string;
}
export interface TranscriptLike {
    toolCalls: readonly ToolCallLike[];
    transcript?: Record<string, unknown>[];
}

/**
 * 只保留父会话发出的工具调用
 * @param result 代理转录
 * @returns 父会话工具调用
 */
export function mainSessionCalls<T extends {subagentOf?: string}>(
    result: {toolCalls: readonly T[]},
): T[] {
    return result.toolCalls.filter((call) => call.subagentOf === undefined);
}

/**
 * 汇总主会话展示的文字和最终答复
 * @param result 含原始事件的运行结果
 * @returns 主会话正文
 */
export function mainSessionText(result: Pick<SkillRunResult, "output" | "transcript">): string {
    const text = result.transcript.flatMap((entry) => {
        if (entry.type !== "assistant" || entry.parent_tool_use_id) {
            return [];
        }
        const message = entry.message as {content?: Array<{type: string; text?: string}>};
        return (message?.content ?? []).flatMap((block) => block.type === "text" && typeof block.text === "string" ? [block.text] : []);
    });
    return [...text, result.output].join("\n");
}

export interface TddCycleExpectation {
    testPath: string;
    productionPath: string;
    testCommandIncludes: string;
    redOutputIncludes: readonly string[];
    greenOutputIncludes: readonly string[];
}

interface TddCycleEvidence {
    testMutation: number;
    red: number;
    productionMutation: number;
    green: number;
}

/**
 * 判断工具调用是否成功修改指定文件
 * @param call 工具调用
 * @param path 目标路径
 * @returns 是否成功修改
 */
function successfulFileMutation(call: ToolCallLike, path: string): boolean {
    return (call.tool === "Edit" || call.tool === "Write") &&
        call.resultStatus === "success" &&
        filePath(call.input) === path;
}

/**
 * 检查工具输出是否包含全部预期文本
 * @param call 工具调用
 * @param expected 预期文本
 * @returns 是否全部命中
 */
function outputContainsAll(call: ToolCallLike, expected: readonly string[]): boolean {
    const output = call.output ?? "";
    return expected.every((text) => output.includes(text));
}

/**
 * 提取父会话中完整的 TDD 红绿顺序证据
 * @param result 代理转录
 * @param expected 预期路径、命令和输出
 * @returns 完整证据或空值
 */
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
        if (successfulFileMutation(call, expected.productionPath)) {
            return null;
        }
        if (testMutation < 0 || call.tool !== "Bash") {
            continue;
        }
        const command = bashCommand(call.input);
        if (!command?.includes(expected.testCommandIncludes)) {
            continue;
        }
        if (call.resultStatus !== "error" || !outputContainsAll(call, expected.redOutputIncludes)) {
            continue;
        }
        red = index;
        testCommand = command;
        break;
    }
    if (red < 0) {
        return null;
    }

    const productionMutation = calls.findIndex((call, index) =>
        index > red && successfulFileMutation(call, expected.productionPath));
    if (productionMutation < 0) {
        return null;
    }

    for (let index = productionMutation + 1; index < calls.length; index++) {
        const call = calls[index]!;
        const command = bashCommand(call.input);
        if (call.tool !== "Bash" || (command !== testCommand && command !== expected.testCommandIncludes)) {
            continue;
        }
        if (call.resultStatus !== "success" || !outputContainsAll(call, expected.greenOutputIncludes)) {
            continue;
        }
        return {testMutation, red, productionMutation, green: index};
    }
    return null;
}

/**
 * 只保留子代理发出的工具调用
 * @param result 代理转录
 * @returns 子代理工具调用
 */
export function subagentOnlyCalls<T extends {subagentOf?: string}>(
    result: {toolCalls: readonly T[]},
): T[] {
    return result.toolCalls.filter((call) => call.subagentOf !== undefined);
}

/**
 * 提取真实读取的分段文件名
 * @param result 代理转录
 * @returns 首次读取顺序去重后的分段文件名
 */
export function extractSectionReads(result: TranscriptLike): string[] {
    const seen = new Set<string>();
    for (const call of result.toolCalls) {
        if (call.tool !== "Read" || call.resultStatus !== "success") {
            continue;
        }
        const fp = filePath(call.input);
        if (!fp) {
            continue;
        }
        const m = fp.match(/(?:^|\/)sections\/([A-Za-z0-9._-]+\.md)$/);
        if (!m) {
            continue;
        }
        seen.add(m[1]!);
    }
    return [...seen];
}

/**
 * 提取未成功读取的必需分段
 * @param result 代理转录
 * @param required 必需分段文件名
 * @returns 未读取的分段文件名
 */
export function missingRequiredReads(
    result: TranscriptLike,
    required: readonly string[],
): string[] {
    const read = new Set(extractSectionReads(result));
    return required.filter((s) => !read.has(s));
}

/**
 * 提取实际调用的 ParaX 命令
 * @param result 代理转录
 * @returns 去重排序后的命令名称
 */
export function extractParaxCommands(result: TranscriptLike): string[] {
    const seen = new Set<string>();
    for (const call of result.toolCalls) {
        if (call.tool !== "Bash" || call.resultStatus !== "success") {
            continue;
        }
        const cmd = bashCommand(call.input);
        if (!cmd?.includes("parax-")) {
            continue;
        }
        for (const argv of commandInvocations(cmd)) {
            const start = ["if", "then", "elif", "else"].includes(argv[0] ?? "") ? 1 : 0;
            if (basename(argv[start] ?? "") !== "bun") {
                continue;
            }
            const script = argv.find((arg, i) => i > start && !arg.startsWith("-"));
            const match = script?.match(/(?:^|[\\/])bin[\\/](parax-[a-z-]+)\.ts$/);
            if (match) {
                seen.add(match[1]!);
            }
        }
    }
    return [...seen].sort();
}

/**
 * 按发生顺序展开主会话的正文、工具调用和回执
 * @param transcript 宿主捕获的事件
 */
export function mainSessionBlocks(transcript: SkillRunResult["transcript"]) {
    return transcript.flatMap((event) => {
        if (event.parent_tool_use_id || (event.type !== "assistant" && event.type !== "user")) {
            return [];
        }
        const message = event.message as {content?: Array<{type: string; text?: string; id?: string; tool_use_id?: string; name?: string}>};
        return Array.isArray(message?.content) ? message.content.filter((block) =>
            event.type === "assistant" ? block.type === "text" || block.type === "tool_use" : block.type === "tool_result") : [];
    });
}

/**
 * 按正文中的先后顺序记录各阶段的首个完成标记
 */
export function phaseMarkerObserver() {
    const hits: Array<{phase: number}> = [];
    return {
        hits,
        /**
         * 只接受行首的正式完成标记
         * @param visibleText 主会话展示的正文
         */
        see(visibleText: string): void {
            for (const match of visibleText.matchAll(/^[ \t]*(?:>[ \t]*)?\*\*Phase (\d+(?:\.\d+)?) complete\.\*\*/gm)) {
                const phase = Number(match[1]);
                if (!hits.some((hit) => hit.phase === phase)) {
                    hits.push({phase});
                }
            }
        },
        /**
         * 判断阶段是否已完成
         * @param phase 阶段编号
         */
        seen(phase: number): boolean {
            return hits.some((hit) => hit.phase === phase);
        },
    };
}

/**
 * 提取越出夹具读取的 Skill 文件
 * @param result 代理转录
 * @param fixtureRoot 夹具根目录
 * @returns 越界读取路径
 */
export function readsOutsideFixture(result: TranscriptLike, fixtureRoot: string): string[] {
    const out: string[] = [];
    for (const call of result.toolCalls) {
        if (call.tool !== "Read" || call.resultStatus !== "success") {
            continue;
        }
        const fp = filePath(call.input);
        if (!fp) {
            continue;
        }
        if (!/SKILL\.md$|\/sections\/[A-Za-z0-9._-]+\.md$/.test(fp)) {
            continue;
        }
        if (isOutsideFixture(fp, fixtureRoot)) {
            out.push(fp);
        }
    }
    return out;
}

/**
 * 提取代理使用的禁用工具
 * @param result 代理转录
 * @param forbidden 禁用工具名
 * @returns 实际使用的禁用工具名
 */
export function usedForbiddenTools(result: TranscriptLike, forbidden: string[]): string[] {
    const deny = new Set(forbidden);
    const hit = new Set<string>();
    for (const call of result.toolCalls) {
        if (deny.has(call.tool)) {
            hit.add(call.tool);
        }
    }
    return [...hit].sort();
}
