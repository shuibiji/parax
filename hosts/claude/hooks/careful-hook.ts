/**
 * @fileoverview 检查 Claude PreToolUse 中可能造成破坏的 Bash 命令
 */

// 允许直接清理的生成目录
const RM_WHITELIST = [
    "node_modules",
    "dist",
    ".next",
    "build",
    "target",
    "coverage",
    "__pycache__",
    ".cache",
    ".turbo",
];

// Careful Hook 的命令判定结果
export const CAREFUL_VERDICT = {
    PASS: "PASS",
    ASK: "ASK",
} as const;

// Careful Hook 判定结果类型
export type CarefulVerdict = (typeof CAREFUL_VERDICT)[keyof typeof CAREFUL_VERDICT];

/**
 * 判断 Bash 命令是否需要用户确认
 * @param command Bash 命令或空值
 * @returns 直接放行或请求确认
 */
function checkCareful(command: string | null): CarefulVerdict {
    if (!command || command.trim().length === 0) {
        return CAREFUL_VERDICT.PASS;
    }
    const commandText = command;

    if (/\brm\s+(-[a-z]*[rf][a-z]*|--recursive|--force)\b/i.test(commandText)) {
        if (/(&&|\|\||;)/.test(commandText)) {
            return CAREFUL_VERDICT.ASK;
        }
        const targets = commandText
            .replace(/.*\brm\s+(?:-[a-z]*\s+|--recursive\s+)*/i, "")
            .split(/\s+/)
            .filter((target) => target.length > 0 && !target.startsWith("-"));
        for (const target of targets) {
            if (target.includes("..")) {
                return CAREFUL_VERDICT.ASK;
            }
            if (/[$\x60{}*?~]/.test(target)) {
                return CAREFUL_VERDICT.ASK;
            }
            const topDirectory = target.replace(/^\.?\//, "").split("/")[0]!;
            if (!RM_WHITELIST.includes(topDirectory)) {
                return CAREFUL_VERDICT.ASK;
            }
        }
        return CAREFUL_VERDICT.PASS;
    }

    if (/\b(DROP\s+(TABLE|DATABASE|SCHEMA)|TRUNCATE)\b/i.test(commandText)) {
        return CAREFUL_VERDICT.ASK;
    }
    if (/\bgit\s+push\b.*(--force(?!-with-lease)\b|(\s)-f\b)/i.test(commandText)) {
        return CAREFUL_VERDICT.ASK;
    }
    if (/\bgit\s+reset\s+--hard\b/i.test(commandText)) {
        return CAREFUL_VERDICT.ASK;
    }
    if (/\bgit\s+(checkout|restore)\s+\.(\s|$)/i.test(commandText)) {
        return CAREFUL_VERDICT.ASK;
    }
    if (/\bkubectl\s+delete\b/i.test(commandText)) {
        return CAREFUL_VERDICT.ASK;
    }
    if (
        /\bdocker\s+(rm\s+-f|container\s+rm|rmi\s+-f|system\s+prune|volume\s+rm|network\s+rm)\b/i.test(
            commandText,
        )
    ) {
        return CAREFUL_VERDICT.ASK;
    }

    return CAREFUL_VERDICT.PASS;
}

/**
 * 读取 Hook 输入并输出权限判定
 */
async function main(): Promise<void> {
    let input: {tool_input?: {command?: string}} = {};
    try {
        input = JSON.parse(await Bun.stdin.text());
    } catch {
        process.stdout.write(JSON.stringify({}));
        return;
    }
    const verdict = checkCareful(input.tool_input?.command ?? null);
    if (verdict === CAREFUL_VERDICT.ASK) {
        const command = input.tool_input?.command ?? "unknown";
        process.stdout.write(JSON.stringify({
            hookSpecificOutput: {
                hookEventName: "PreToolUse",
                permissionDecision: "ask",
                permissionDecisionReason: `[careful] potentially destructive command: ${command}. Confirm to proceed.`,
            },
        }));
    } else {
        process.stdout.write(JSON.stringify({}));
    }
}

if (import.meta.main) {
    main().catch((error) => {
        process.stderr.write(`[careful-hook] ${(error as Error).message}\n`);
        process.stdout.write(JSON.stringify({}));
    });
}
