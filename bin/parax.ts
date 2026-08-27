#!/usr/bin/env bun
/**
 * @fileoverview 分派 ParaX 公共命令行子命令
 */

import {spawnSync} from "node:child_process";
import {join} from "node:path";

// ParaX 运行时根目录
const ROOT = join(import.meta.dir, "..");
// 公共子命令对应的入口文件
const COMMAND_ENTRIES: Record<string, string> = {
    setup: join(ROOT, "setup.ts"),
    config: join(ROOT, "bin", "parax-config.ts"),
    routing: join(ROOT, "bin", "parax-routing.ts"),
    artifacts: join(ROOT, "bin", "parax-artifacts.ts"),
    branch: join(ROOT, "bin", "parax-branch-policy.ts"),
    doctor: join(ROOT, "bin", "parax-doctor.ts"),
    upgrade: join(ROOT, "bin", "parax-upgrade.ts"),
    uninstall: join(ROOT, "bin", "parax-uninstall.ts"),
    recovery: join(ROOT, "bin", "parax-claude-recovery.ts"),
};

const [command, ...args] = process.argv.slice(2);

/**
 * 输出公共命令帮助并退出
 * @param exitCode 进程退出码
 */
function usage(exitCode: number): never {
    process.stdout.write(
        "Usage: parax <setup|config|routing|artifacts|branch|doctor|upgrade|uninstall|recovery> [options]\n\n" +
        "  setup [--host claude|codex|both|auto] [--default|--custom] [--with <capabilities>] [--quiet]\n" +
        "  setup --repair [--quiet]\n" +
        "  config [list|defaults|get <key>|set <key> <value>|reset <key>|is-set <key>]\n" +
        "  routing <status|install|decline|reset|preset> --host <claude|codex> [options]\n" +
        "  artifacts <status|set> [options]\n" +
        "  branch <status|suggest|validate> [options]\n" +
        "  doctor\n" +
        "  upgrade\n" +
        "  uninstall [--force] [--keep-state]\n" +
        "  recovery status\n" +
        "  recovery cancel <session-id>\n",
    );
    process.exit(exitCode);
}

if (command === undefined || command === "--help" || command === "-h") {
    usage(0);
}
const entry = COMMAND_ENTRIES[command];
if (!entry) {
    usage(2);
}

const result = spawnSync("bun", [entry, ...args], {stdio: "inherit"});
process.exit(result.status ?? 1);
