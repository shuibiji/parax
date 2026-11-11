#!/usr/bin/env bun
/**
 * @fileoverview 在 Codex PreToolUse 中执行 Careful 和 Freeze 安全检查
 */

import {randomUUID} from "node:crypto";
import {
    chmodSync,
    lstatSync,
    mkdirSync,
    readFileSync,
    rmSync,
    statSync,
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
 * 返回当前 Freeze 会话目录并校验固定状态位置
 * @param sessionId 原生会话编号
 */
function freezeSessionDir(sessionId: unknown): string {
    if (process.env.PARAX_STATE_ROOT !== undefined && !isAbsolute(process.env.PARAX_STATE_ROOT)) {
        throw new Error("Freeze state root must be absolute");
    }
    return sessionStateDir(sessionId);
}

/**
 * 严格读取本会话的 Freeze 开启记录
 * @param dir 当前会话目录
 */
function freezeActive(dir: string): boolean {
    const path = join(dir, "freeze");
    let stats;
    try {
        stats = lstatSync(path);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            return false;
        }
        throw error;
    }
    if (!stats.isFile() || readFileSync(path, "utf8") !== "active\n") {
        throw new Error("Freeze session activation record is invalid");
    }
    return true;
}

/**
 * 处理独立的 Freeze 启用请求并返回本次原生确认
 * @param input 原生 Hook 事件
 * @param command Bash 命令
 */
function handleFreezeControl(input: CodexHookInput, command: string): boolean {
    const control = command.match(/^[ \t]*bun[ \t]+(?:"([^"$`]+)"|'([^']+)'|([^ \t"'$`;|&()<>]+))[ \t]+activate[ \t]*$/);
    const entry = resolve(import.meta.dir, "../../../bin/parax-freeze.ts");
    if (command.includes("\n") || !control || (control[1] ?? control[2] ?? control[3]) !== entry) {
        return false;
    }
    const dir = freezeSessionDir(input.session_id);
    if (typeof input.cwd !== "string" || !isAbsolute(input.cwd) || !statSync(input.cwd).isDirectory()) {
        throw new Error("Freeze activation requires the native request cwd");
    }
    const slug = process.env.SLUG ?? deriveSlug(input.cwd);
    freezeStatePath(slug);
    mkdirSync(dir, {recursive: true, mode: 0o700});
    chmodSync(dir, 0o700);
    writeFileAtomic(join(dir, "freeze"), "active\n", 0o600);
    if (!freezeActive(dir)) {
        throw new Error("Freeze activation could not be confirmed");
    }
    process.stdout.write(JSON.stringify({hookSpecificOutput: {
        hookEventName: "PreToolUse",
        additionalContext: JSON.stringify({
            mode: "freeze", active: true, session_id: input.session_id, slug, state_root: stateRoot(),
        }),
    }}));
    return true;
}

/**
 * 完整提取补丁目标，并区分内容写入与目录项变动
 * @param patch 原生 apply_patch 输入
 */
function patchPaths(patch: string): Array<{path: string; followFinal: boolean}> {
    const lines = patch.trim().split(/\r?\n/);
    if (lines.shift()?.trim() !== "*** Begin Patch" || lines.pop()?.trim() !== "*** End Patch") {
        throw new Error("Freeze cannot determine all apply_patch targets");
    }
    const targets: Array<{path: string; followFinal: boolean}> = [];
    let action = "";
    let canMove = false;
    for (const line of lines) {
        const headerLine = action === "Update" ? line.trimEnd() : line.trim();
        const header = headerLine.match(/^\*\*\* (Add|Update|Delete) File: (.+)$/);
        if (header) {
            action = header[1]!;
            canMove = action === "Update";
            targets.push({path: header[2]!, followFinal: action !== "Delete"});
            continue;
        }
        const move = headerLine.match(/^\*\*\* Move to: (.+)$/);
        if (move && canMove) {
            targets.at(-1)!.followFinal = false;
            targets.push({path: move[1]!, followFinal: true});
            canMove = false;
            continue;
        }
        canMove = false;
        if ((action === "Add" && line.startsWith("+"))
            || (action === "Update" && (line === "" || /^[ +\-]/.test(line)
                || headerLine === "@@" || headerLine.startsWith("@@ ") || headerLine === "*** End of File"))) {
            continue;
        }
        throw new Error("Freeze cannot determine all apply_patch targets");
    }
    if (targets.length === 0) {
        throw new Error("Freeze apply_patch has no editing target");
    }
    return targets;
}

/**
 * 在已启用会话中检查补丁全部受影响的位置
 * @param input 原生 Hook 事件
 * @param command apply_patch 输入
 */
function enforceFreeze(input: CodexHookInput, command: string): boolean {
    if (input.tool_name !== "apply_patch") {
        return false;
    }
    if (!freezeActive(freezeSessionDir(input.session_id))) {
        return false;
    }
    const cwd = input.cwd === undefined ? process.cwd() : input.cwd;
    if (typeof cwd !== "string" || !isAbsolute(cwd)) {
        throw new Error("Freeze request cwd must be absolute");
    }
    const slug = process.env.SLUG ?? deriveSlug(cwd);
    const boundary = readFreezeBoundary(freezeStatePath(slug));
    if (boundary === null) {
        return false;
    }
    for (const target of patchPaths(command)) {
        if (checkFreezeBoundary(boundary, target.path, cwd, target.followFinal) === "DENY") {
            block(`[freeze] Target ${JSON.stringify(target.path)} is outside the frozen boundary ${JSON.stringify(boundary)}.`);
            return true;
        }
    }
    return false;
}

/**
 * 处理 Codex Hook 事件
 */
async function main(): Promise<void> {
    const raw = await Bun.stdin.text();
    let input: CodexHookInput | null;
    try {
        input = JSON.parse(raw) as CodexHookInput | null;
    } catch {
        block("[parax] Could not parse the native Hook event; safety checks could not run.");
        return;
    }
    if (!input || typeof input !== "object" || Array.isArray(input)
        || typeof input.hook_event_name !== "string" || !input.hook_event_name) {
        block("[freeze] Hook event cannot be identified; edit protection is unconfirmed.");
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
    if (typeof input.tool_name !== "string" || !input.tool_name
        || (input.tool_input !== undefined && (input.tool_input === null
            || typeof input.tool_input !== "object" || Array.isArray(input.tool_input)))) {
        block("[freeze] Hook tool input has an invalid shape.");
        return;
    }
    const command = typeof input.tool_input?.command === "string" ? input.tool_input.command : "";
    if (input.tool_name === "Bash") {
        if (handleFreezeControl(input, command) || handleCarefulControl(input, command) || enforceCareful(input, command)) {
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
