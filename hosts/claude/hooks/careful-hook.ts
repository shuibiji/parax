/**
 * @fileoverview 激活并执行 Claude 会话级 Careful Bash 检查
 */
import {createHash} from "node:crypto";
import {
    chmodSync,
    existsSync,
    mkdirSync,
    rmSync,
} from "node:fs";
import {homedir} from "node:os";
import {join, resolve} from "node:path";

import {
    CAREFUL_VERDICT,
    checkCareful,
} from "../../../lib/careful-policy.ts";
import {writeFileAtomic} from "../../../lib/file-transaction.ts";

export {
    CAREFUL_VERDICT,
    checkCareful,
    type CarefulVerdict,
} from "../../../lib/careful-policy.ts";

/**
 * Claude Careful Hook 输入字段
 */
interface CarefulHookInput {
    session_id?: unknown;
    hook_event_name?: unknown;
    tool_name?: unknown;
    tool_input?: {
        command?: unknown;
        skill?: unknown;
    };
}

/**
 * 输出空 Hook 决定
 */
function pass(): void {
    process.stdout.write(JSON.stringify({}));
}

/**
 * 返回 ParaX 状态根目录
 * @returns 状态根目录
 */
function stateRoot(): string {
    return resolve(process.env.PARAX_STATE_ROOT ?? join(homedir(), ".parax"));
}

/**
 * 返回会话状态目录
 * @param sessionId Claude 会话编号
 * @returns 会话状态目录或空值
 */
function sessionStateDir(sessionId: unknown): string | null {
    if (typeof sessionId !== "string" || sessionId.length === 0 || sessionId.length > 256) {
        return null;
    }
    const key = createHash("sha256").update(sessionId).digest("hex");
    return join(stateRoot(), "claude-hooks", "sessions", key);
}

/**
 * 创建私有会话状态目录
 * @param directory 会话状态目录
 */
function ensureStateDirectory(directory: string): void {
    const sessions = join(stateRoot(), "claude-hooks", "sessions");
    mkdirSync(sessions, {recursive: true, mode: 0o700});
    chmodSync(sessions, 0o700);
    mkdirSync(directory, {recursive: true, mode: 0o700});
    chmodSync(directory, 0o700);
}

/**
 * 激活当前 Claude 会话的 Careful 状态
 * @param input Hook 输入
 * @returns 是否处理了激活事件
 */
function activateCareful(input: CarefulHookInput): boolean {
    if (
        input.hook_event_name !== "PreToolUse"
        || input.tool_name !== "Skill"
        || input.tool_input?.skill !== "parax:careful"
    ) {
        return false;
    }
    const directory = sessionStateDir(input.session_id);
    if (!directory) {
        return true;
    }
    ensureStateDirectory(directory);
    const marker = join(directory, "careful");
    writeFileAtomic(marker, "active\n");
    chmodSync(marker, 0o600);
    return true;
}

/**
 * 清理已结束 Claude 会话的 Careful 状态
 * @param input Hook 输入
 * @returns 是否处理了结束事件
 */
function clearCareful(input: CarefulHookInput): boolean {
    if (input.hook_event_name !== "SessionEnd") {
        return false;
    }
    const directory = sessionStateDir(input.session_id);
    if (directory) {
        rmSync(directory, {recursive: true, force: true});
    }
    return true;
}

/**
 * 判断当前会话是否已激活 Careful
 * @param input Hook 输入
 * @returns 是否已激活
 */
function carefulActive(input: CarefulHookInput): boolean {
    const directory = sessionStateDir(input.session_id);
    return directory !== null && existsSync(join(directory, "careful"));
}

/**
 * 读取 Hook 输入并输出权限判定
 */
async function main(): Promise<void> {
    let input: CarefulHookInput;
    try {
        input = JSON.parse(await Bun.stdin.text()) as CarefulHookInput;
    } catch {
        pass();
        return;
    }
    if (clearCareful(input) || activateCareful(input)) {
        pass();
        return;
    }
    if (
        input.hook_event_name !== "PreToolUse"
        || input.tool_name !== "Bash"
        || !carefulActive(input)
    ) {
        pass();
        return;
    }
    const command = typeof input.tool_input?.command === "string"
        ? input.tool_input.command
        : null;
    const verdict = checkCareful(command);
    if (verdict !== CAREFUL_VERDICT.ASK) {
        pass();
        return;
    }
    process.stdout.write(JSON.stringify({
        hookSpecificOutput: {
            hookEventName: "PreToolUse",
            permissionDecision: "ask",
            permissionDecisionReason:
                `[careful] potentially destructive command: ${command}. Confirm to proceed.`,
        },
    }));
}

if (import.meta.main) {
    main().catch((error) => {
        process.stderr.write(`[careful-hook] ${(error as Error).message}\n`);
        pass();
    });
}
