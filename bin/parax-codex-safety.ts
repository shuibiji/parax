#!/usr/bin/env bun
/**
 * @fileoverview 为 Codex safety Hook 提供可识别的激活和批准命令
 */

const ACTIONS = ["careful-enable", "careful-approve"] as const;
type SafetyAction = (typeof ACTIONS)[number];

/**
 * 解析并执行 Codex safety 控制命令
 * @param argv 命令参数
 * @returns 进程退出码
 */
export function runCodexSafetyCommand(argv: readonly string[]): number {
    const [action, token, ...rest] = argv;
    if (!(ACTIONS as readonly string[]).includes(action ?? "") || rest.length > 0) {
        process.stderr.write(
            "usage: parax-codex-safety.ts careful-enable | careful-approve <token>\n",
        );
        return 2;
    }
    if (action === "careful-enable") {
        if (token !== undefined) {
            process.stderr.write("careful-enable does not accept a token\n");
            return 2;
        }
        process.stdout.write("Codex careful mode activation requested.\n");
        return 0;
    }
    if (!/^[a-f0-9]{64}$/.test(token ?? "")) {
        process.stderr.write("careful-approve requires the exact 64-character approval token\n");
        return 2;
    }
    process.stdout.write("One-time Codex careful approval requested.\n");
    return 0;
}

if (import.meta.main) {
    process.exitCode = runCodexSafetyCommand(process.argv.slice(2));
}
