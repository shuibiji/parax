#!/usr/bin/env bun
/**
 * @fileoverview 在 Codex PreToolUse 中执行 Careful 和 Freeze 安全检查
 */

import {createHash} from "node:crypto";
import {
    existsSync,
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
import {slugify} from "../../../bin/parax-slug.ts";

/**
 * Codex Hook 输入字段
 */
interface CodexHookInput {
    session_id?: string;
    cwd?: string;
    hook_event_name?: string;
    tool_name?: string;
    tool_input?: {
        command?: string;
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
 * 将会话标识转换为安全目录名
 * @param sessionId Codex 会话标识
 * @returns 会话状态目录
 */
function sessionStateDir(sessionId: string): string {
    const key = createHash("sha256").update(sessionId).digest("hex");
    return join(stateRoot(), "codex-hooks", "sessions", key);
}

/**
 * 生成命令的一次性确认令牌
 * @param command 待确认命令
 * @returns 六十四位十六进制令牌
 */
function approvalToken(command: string): string {
    return createHash("sha256").update(command).digest("hex");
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
 * 读取待确认命令
 * @param path 状态文件路径
 * @returns 有效记录或空值
 */
function readPending(path: string): PendingApproval | null {
    try {
        const value = JSON.parse(readFileSync(path, "utf8")) as Partial<PendingApproval>;
        if (
            typeof value.command === "string"
            && typeof value.token === "string"
            && /^[a-f0-9]{64}$/.test(value.token)
        ) {
            return value as PendingApproval;
        }
    } catch {
        return null;
    }
    return null;
}

/**
 * 处理 Careful 激活和批准控制命令
 * @param input Hook 输入
 * @param command Bash 命令
 * @returns 是否已经处理控制命令
 */
function handleCarefulControl(input: CodexHookInput, command: string): boolean {
    if (!input.session_id) {
        return false;
    }
    const dir = sessionStateDir(input.session_id);
    if (/\bparax-codex-safety\.ts\s+careful-enable\s*$/.test(command)) {
        mkdirSync(dir, {recursive: true});
        writeFileAtomic(join(dir, "careful"), "active\n");
        pass();
        return true;
    }
    const approval = command.match(
        /\bparax-codex-safety\.ts\s+careful-approve\s+([a-f0-9]{64})\s*$/,
    );
    if (!approval) {
        return false;
    }
    const pendingPath = join(dir, "pending.json");
    const pending = readPending(pendingPath);
    if (!pending || pending.token !== approval[1]) {
        block("[careful] approval token does not match the pending command.");
        return true;
    }
    writeFileAtomic(join(dir, "approved"), `${pending.token}\n`);
    pass();
    return true;
}

/**
 * 检查已激活的 Careful 会话
 * @param input Hook 输入
 * @param command Bash 命令
 * @returns 是否输出了阻止决定
 */
function enforceCareful(input: CodexHookInput, command: string): boolean {
    if (!input.session_id) {
        return false;
    }
    const dir = sessionStateDir(input.session_id);
    if (!existsSync(join(dir, "careful"))) {
        return false;
    }
    if (checkCareful(command) !== CAREFUL_VERDICT.ASK) {
        return false;
    }
    const token = approvalToken(command);
    const approvedPath = join(dir, "approved");
    let approved = "";
    try {
        approved = readFileSync(approvedPath, "utf8").trim();
    } catch {
        approved = "";
    }
    if (approved === token) {
        rmSync(approvedPath, {force: true});
        rmSync(join(dir, "pending.json"), {force: true});
        return false;
    }
    mkdirSync(dir, {recursive: true});
    writeFileAtomic(
        join(dir, "pending.json"),
        `${JSON.stringify({command, token})}\n`,
    );
    block(
        `[careful] potentially destructive command blocked pending explicit user approval. `
        + `Ask the user to approve this exact command. Only after approval, run `
        + `parax-codex-safety.ts careful-approve ${token}, then retry the unchanged command once.`,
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
    const remote = Bun.spawnSync(["git", "-C", cwd, "remote", "get-url", "origin"], {
        stdout: "pipe",
        stderr: "pipe",
    });
    const url = remote.stdout.toString().trim();
    return slugify(url || cwd);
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
    let input: CodexHookInput;
    try {
        input = JSON.parse(await Bun.stdin.text()) as CodexHookInput;
    } catch {
        pass();
        return;
    }
    if (input.hook_event_name === "SessionEnd") {
        if (input.session_id) {
            rmSync(sessionStateDir(input.session_id), {recursive: true, force: true});
        }
        pass();
        return;
    }
    if (input.hook_event_name !== "PreToolUse") {
        pass();
        return;
    }
    const command = input.tool_input?.command ?? "";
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
