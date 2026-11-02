#!/usr/bin/env bun
/**
 * @fileoverview 在 Codex PreToolUse 中执行 Careful 和 Freeze 安全检查
 */

import {randomUUID} from "node:crypto";
import {
    mkdirSync,
    readFileSync,
    rmSync,
} from "node:fs";
import {homedir} from "node:os";
import {isAbsolute, join, resolve} from "node:path";

import {
    CAREFUL_VERDICT,
    checkCareful,
} from "../../../lib/careful-policy.ts";
import {writeFileAtomic} from "../../../lib/file-transaction.ts";
import {
    checkFreezeBoundary,
    freezeStatePath,
    readFreezeBoundary,
} from "../../../lib/freeze-policy.ts";
import {deriveSlug} from "../../../bin/parax-slug.ts";

/**
 * Codex Hook 输入字段
 */
interface CodexHookInput {
    session_id?: unknown;
    cwd?: string;
    hook_event_name?: string;
    tool_name?: string;
    tool_input?: {
        command?: unknown;
    };
}

/**
 * 待确认的破坏性命令
 */
interface PendingApproval {
    command: string;
    token: string;
}

/**
 * 返回 ParaX 状态根目录
 * @returns 状态根目录
 */
function stateRoot(): string {
    return resolve(process.env.PARAX_STATE_ROOT ?? join(homedir(), ".parax"));
}

/**
 * 将原生会话编号转换为独立的安全目录名
 * @param sessionId Codex 会话编号
 */
function sessionStateDir(sessionId: unknown): string {
    if (typeof sessionId !== "string" || !sessionId) {
        throw new Error("current session identity is unavailable");
    }
    return join(stateRoot(), "codex-hooks", "sessions", `session-${encodeURIComponent(sessionId)}`);
}

/**
 * 输出 Codex 支持的阻止决定
 * @param reason 阻止原因
 */
function block(reason: string): void {
    process.stdout.write(JSON.stringify({decision: "block", reason}));
}

/**
 * 输出空 Hook 决定
 */
function pass(): void {
    process.stdout.write(JSON.stringify({}));
}

/**
 * 读取可缺席的会话文件，其他读取错误交由调用方报告
 * @param path 会话文件路径
 */
function readState(path: string): string | null {
    try {
        return readFileSync(path, "utf8");
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            return null;
        }
        throw error;
    }
}

/**
 * 读取当前待批准记录
 * @param path 待批准记录路径
 */
function readPending(path: string): PendingApproval | null {
    const text = readState(path);
    if (text === null) {
        return null;
    }
    const value = JSON.parse(text) as Partial<PendingApproval> | null;
    if (typeof value?.command !== "string" || typeof value.token !== "string" || !value.token) {
        throw new Error("pending approval is invalid");
    }
    return value as PendingApproval;
}

/**
 * 处理安装目录中控制入口的完整独立调用
 * @param input Hook 输入
 * @param command Bash 命令
 */
function handleCarefulControl(input: CodexHookInput, command: string): boolean {
    if (command.includes("\n")) {
        return false;
    }
    const control = command.match(/^[ \t]*bun[ \t]+(?:"([^"$`]+)"|'([^']+)'|([^ \t"'$`;|&()<>]+))[ \t]+(careful-enable|careful-approve)(?:[ \t]+([A-Za-z0-9-]+))?[ \t]*$/);
    const entry = resolve(import.meta.dir, "../../../bin/parax-codex-safety.ts");
    if (!control || (control[1] ?? control[2] ?? control[3]) !== entry) {
        return false;
    }
    const [, , , , action, token] = control;
    if ((action === "careful-enable" && token) || (action === "careful-approve" && !token)) {
        return false;
    }
    const dir = sessionStateDir(input.session_id);
    if (action === "careful-enable") {
        mkdirSync(dir, {recursive: true, mode: 0o700});
        const marker = join(dir, "careful");
        writeFileAtomic(marker, "active\n");
        if (readFileSync(marker, "utf8") !== "active\n") {
            throw new Error("Careful activation could not be confirmed");
        }
        process.stdout.write(JSON.stringify({
            hookSpecificOutput: {
                hookEventName: "PreToolUse",
                additionalContext: JSON.stringify({mode: "careful", active: true, session_id: input.session_id}),
            },
        }));
        return true;
    }
    const pending = readPending(join(dir, "pending.json"));
    if (!pending || pending.token !== token) {
        block("[careful] approval token does not match the pending command.");
        return true;
    }
    writeFileAtomic(join(dir, "approved"), `${pending.token}\n`);
    pass();
    return true;
}

/**
 * 重新检查命令并消费与原文相符的一次批准
 * @param input Hook 输入
 * @param command Bash 命令
 */
function enforceCareful(input: CodexHookInput, command: string): boolean {
    if (!command.trim()) {
        return false;
    }
    const dir = sessionStateDir(input.session_id);
    const active = readState(join(dir, "careful"));
    if (active === null) {
        return false;
    }
    if (active !== "active\n") {
        throw new Error("Careful activation state cannot be confirmed");
    }
    const result = checkCareful(command, input.cwd ?? process.cwd());
    if (result.verdict === CAREFUL_VERDICT.HIGH) {
        block(`[careful] ${result.reason}\nCommand: ${command}`);
        return true;
    }
    const pendingPath = join(dir, "pending.json");
    const approvedPath = join(dir, "approved");
    const pending = readPending(pendingPath);
    const approved = readState(approvedPath)?.trim();
    if (pending?.command === command && pending.token === approved) {
        rmSync(approvedPath);
        rmSync(pendingPath, {force: true});
        return false;
    }
    if (result.verdict === CAREFUL_VERDICT.PASS) {
        return false;
    }
    const token = pending?.command === command ? pending.token : randomUUID();
    writeFileAtomic(pendingPath, `${JSON.stringify({command, token})}\n`);
    const entry = resolve(import.meta.dir, "../../../bin/parax-codex-safety.ts");
    block(
        `[careful] potentially destructive command blocked pending explicit user approval. ${result.reason}\n`
        + `Exact command: ${command}\n`
        + `Only after the user approves this exact command, run bun ${JSON.stringify(entry)} careful-approve ${token}, `
        + "then retry the unchanged command once.",
    );
    return true;
}

/**
 * 从 apply_patch 命令提取所有目标路径
 * @param patch apply_patch 输入
 * @param cwd 当前工作目录
 * @returns 绝对目标路径
 */
function patchPaths(patch: string, cwd: string): string[] {
    const paths: string[] = [];
    const pattern = /^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm;
    for (const match of patch.matchAll(pattern)) {
        const path = match[1]!.trim();
        paths.push(isAbsolute(path) ? resolve(path) : resolve(cwd, path));
    }
    const moves = /^\*\*\* Move to: (.+)$/gm;
    for (const match of patch.matchAll(moves)) {
        const path = match[1]!.trim();
        paths.push(isAbsolute(path) ? resolve(path) : resolve(cwd, path));
    }
    return [...new Set(paths)];
}

/**
 * 从 Hook 工作目录推导项目标识
 * @param cwd Hook 当前工作目录
 * @returns 当前项目标识
 */
function freezeSlug(cwd: string): string {
    const explicit = process.env.SLUG?.trim();
    if (explicit) {
        return explicit;
    }
    return deriveSlug(cwd);
}

/**
 * 检查已激活的 Freeze 边界
 * @param input Hook 输入
 * @param command apply_patch 输入
 * @returns 是否输出了阻止决定
 */
function enforceFreeze(input: CodexHookInput, command: string): boolean {
    if (input.tool_name !== "apply_patch") {
        return false;
    }
    const cwd = input.cwd ?? process.cwd();
    const freezePath = freezeStatePath(freezeSlug(cwd));
    let boundary: string | null;
    try {
        boundary = readFreezeBoundary(freezePath);
    } catch {
        block("[freeze] freeze state is unreadable or corrupt; edit blocked fail-closed.");
        return true;
    }
    if (boundary === null) {
        return false;
    }
    const paths = patchPaths(command, cwd);
    if (paths.length === 0) {
        block("[freeze] apply_patch contains no parseable file path; edit blocked fail-closed.");
        return true;
    }
    const outside = paths.find((path) => checkFreezeBoundary(boundary, path) === "DENY");
    if (outside) {
        block(`[freeze] edit to "${outside}" blocked: outside frozen boundary "${boundary}".`);
        return true;
    }
    return false;
}

/**
 * 处理 Codex Hook 事件
 */
async function main(): Promise<void> {
    const raw = await Bun.stdin.text();
    if (!raw) {
        pass();
        return;
    }
    let input: CodexHookInput | null;
    try {
        input = JSON.parse(raw) as CodexHookInput | null;
    } catch {
        block("[careful] Could not parse the tool payload to safety-check this command; no approval token was issued.");
        return;
    }
    if (!input) {
        pass();
        return;
    }
    if (input.hook_event_name === "SessionEnd") {
        try {
            rmSync(sessionStateDir(input.session_id), {recursive: true, force: true});
            pass();
        } catch (error) {
            process.stderr.write(`[parax] Session cleanup could not be confirmed: ${(error as Error).message}\n`);
            process.exitCode = 1;
        }
        return;
    }
    if (input.hook_event_name !== "PreToolUse") {
        pass();
        return;
    }
    const command = typeof input.tool_input?.command === "string" ? input.tool_input.command : "";
    if (input.tool_name === "Bash") {
        if (handleCarefulControl(input, command) || enforceCareful(input, command)) {
            return;
        }
    }
    if (enforceFreeze(input, command)) {
        return;
    }
    pass();
}

if (import.meta.main) {
    main().catch((error) => {
        block(`[parax] Codex safety Hook failed: ${(error as Error).message}`);
    });
}
