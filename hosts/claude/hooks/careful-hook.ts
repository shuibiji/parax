/**
 * @fileoverview PreToolUse hook:careful(破坏性 Bash 命令 ask)。
 * Claude Code 从 stdin 读 hook JSON payload,输出 permissionDecision。
 * 用法: settings.json PreToolUse hook → hosts/claude/hooks/careful-hook
 */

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

function checkCareful(command: string | null): "PASS" | "ASK" {
    if (!command || command.trim().length === 0) {
        return "PASS";
    }
    const cmd = command;

    if (
        /\brm\s+(-[a-z]*[rf][a-z]*|--recursive|--force)\b/i.test(cmd)
    ) {
        if (/(&&|\|\||;)/.test(cmd)) {
            return "ASK";
        }
        const targets = cmd
            .replace(/.*\brm\s+(?:-[a-z]*\s+|--recursive\s+)*/i, "")
            .split(/\s+/)
            .filter((t) => t.length > 0 && !t.startsWith("-"));
        for (const t of targets) {
            if (t.includes("..")) {
                return "ASK";
            }
            if (/[$\x60{}*?~]/.test(t)) {
                return "ASK";
            }
            const head = t.replace(/^\.?\//, "").split("/")[0]!;
            if (!RM_WHITELIST.includes(head)) {
                return "ASK";
            }
        }
        return "PASS";
    }

    if (/\b(DROP\s+(TABLE|DATABASE|SCHEMA)|TRUNCATE)\b/i.test(cmd)) {
        return "ASK";
    }
    if (/\bgit\s+push\b.*(--force(?!-with-lease)\b|(\s)-f\b)/i.test(cmd)) {
        return "ASK";
    }
    if (/\bgit\s+reset\s+--hard\b/i.test(cmd)) {
        return "ASK";
    }
    if (/\bgit\s+(checkout|restore)\s+\.(\s|$)/i.test(cmd)) {
        return "ASK";
    }
    if (/\bkubectl\s+delete\b/i.test(cmd)) {
        return "ASK";
    }
    if (
        /\bdocker\s+(rm\s+-f|container\s+rm|rmi\s+-f|system\s+prune|volume\s+rm|network\s+rm)\b/i.test(
            cmd,
        )
    ) {
        return "ASK";
    }

    return "PASS";
}

async function main(): Promise<void> {
    let input: { tool_input?: { command?: string } } = {};
    try {
        input = JSON.parse(await Bun.stdin.text());
    } catch {
        process.stdout.write(JSON.stringify({}));
        return;
    }
    const verdict = checkCareful(input.tool_input?.command ?? null);
    if (verdict === "ASK") {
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
    main().catch((e) => {
        process.stderr.write(`[careful-hook] ${(e as Error).message}\n`);
        process.stdout.write(JSON.stringify({}));
    });
}
