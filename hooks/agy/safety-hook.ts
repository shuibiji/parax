#!/usr/bin/env bun
/**
 * @fileoverview 处理 AGY 的会话启用、命令检查和文件编辑边界
 */
import {mkdirSync, realpathSync, statSync} from "node:fs";
import {isAbsolute, join} from "node:path";
import {agyActive, agySessionDir} from "../../lib/safety/agy-session.ts";
import {CAREFUL_VERDICT, checkCareful} from "../../lib/safety/careful.ts";
import {writeFileAtomic} from "../../lib/file-write.ts";
import {checkFreezeBoundary, freezeProjectSlug, freezeStatePath, readFreezeBoundary} from "../../lib/safety/freeze.ts";

interface SafetyEvent {
    hookEventName: string;
    conversationId: string;
    cwd: string;
    toolCall: {name: string; args: {CommandLine?: unknown; Path?: unknown; TargetFile?: unknown}};
}

// 空决定在 AGY 的工具前置检查中会拒绝执行
const ALLOW = {decision: "allow"};

/**
 * 从本次请求的工作目录确定项目边界文件
 * @param cwd 原生事件的工作目录
 */
function boundaryPath(cwd: string): string {
    if (!isAbsolute(cwd) || !statSync(cwd).isDirectory()) {
        throw new Error("Freeze requires the native working directory");
    }
    return freezeStatePath(freezeProjectSlug(cwd));
}

/**
 * 仅识别安装目录中两个入口的完整独立调用
 * @param command 宿主收到的原始命令
 */
function activation(command: string): "careful" | "freeze" | null {
    const match = command.match(/^[ \t]*bun[ \t]+(?:"([^"$`]+)"|'([^']+)'|([^ \t"'$`;|&()<>]+))[ \t]+(careful-enable|activate)[ \t]*$/);
    if (!match || command.includes("\n")) {
        return null;
    }
    const careful = match[4] === "careful-enable";
    const path = match[1] ?? match[2] ?? match[3]!;
    const windows = process.platform === "win32";
    // Bun 在 Unix 上也会把反斜杠当成路径分隔符
    if (!isAbsolute(path) || (!windows && path.includes("\\"))) {
        return null;
    }
    try {
        const target = realpathSync(path);
        const entry = realpathSync(join(import.meta.dir, "../../bin", careful ? "parax-agy-safety.ts" : "parax-freeze.ts"));
        if (windows ? target.toLowerCase() !== entry.toLowerCase() : target !== entry) {
            return null;
        }
        return careful ? "careful" : "freeze";
    } catch {
        return null;
    }
}

/**
 * 写入启用标记并改写控制命令，普通命令按本会话的 Careful 规则检查
 * @param input 原生事件
 * @param dir 当前会话目录
 */
function checkCommand(input: SafetyEvent, dir: string) {
    const command = input.toolCall.args?.CommandLine;
    const mode = typeof command === "string" && activation(command);
    if (mode) {
        if (mode === "freeze") {
            boundaryPath(input.cwd);
        }
        mkdirSync(dir, {recursive: true, mode: 0o700});
        writeFileAtomic(join(dir, mode), "active\n", 0o600);
        return {decision: "allow", overwrite: {CommandLine: `${command} --confirmed-session ${input.conversationId}`}};
    }
    if (!agyActive(dir, "careful")) {
        return ALLOW;
    }
    if (typeof command !== "string" || !command.trim() || !isAbsolute(input.cwd)) {
        throw new Error("Careful requires CommandLine and an absolute cwd");
    }
    const result = checkCareful(command, input.cwd);
    if (result.verdict === CAREFUL_VERDICT.PASS) {
        return ALLOW;
    }
    return {
        decision: result.verdict === CAREFUL_VERDICT.HIGH ? "deny" : "force_ask",
        reason: `[careful] ${result.reason}\nCommand: ${command}`,
    };
}

/**
 * 在工具执行前检查实际命令或写入目标
 * @param input 原生事件
 */
function checkTool(input: SafetyEvent) {
    if (input.hookEventName !== "PreToolUse" || typeof input.toolCall?.name !== "string" || !input.toolCall.name.trim()) {
        throw new Error("Invalid AGY PreToolUse event");
    }
    const dir = agySessionDir(input.conversationId);
    const {name, args} = input.toolCall;
    if (name === "run_command") {
        return checkCommand(input, dir);
    }
    if ((name !== "write_file" && name !== "edit_file") || !agyActive(dir, "freeze")) {
        return ALLOW;
    }
    const boundary = readFreezeBoundary(boundaryPath(input.cwd));
    if (boundary === null) {
        return ALLOW;
    }
    const path = args?.Path ?? args?.TargetFile;
    if (typeof path !== "string" || !path.trim()) {
        throw new Error("Freeze cannot identify the edit target");
    }
    if (checkFreezeBoundary(boundary, [{path, followFinal: true}], input.cwd) !== null) {
        return {decision: "deny", reason: `[freeze] Target ${JSON.stringify(path)} is outside ${JSON.stringify(boundary)}.`};
    }
    return ALLOW;
}

/**
 * 工具检查失败时拒绝执行
 */
async function main(): Promise<void> {
    try {
        const input = JSON.parse(await Bun.stdin.text()) as SafetyEvent;
        console.log(JSON.stringify(checkTool(input)));
    } catch (error) {
        const reason = `[parax] AGY safety check failed: ${(error as Error).message}`;
        console.log(JSON.stringify({decision: "deny", reason}));
    }
}

if (import.meta.main) {
    await main();
}
