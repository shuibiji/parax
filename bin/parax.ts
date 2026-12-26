#!/usr/bin/env bun
/**
 * @fileoverview 分派 ParaX 公共命令行子命令
 */

import {spawnSync} from "node:child_process";
import {existsSync, readFileSync} from "node:fs";
import {join} from "node:path";

// ParaX 运行时根目录
const ROOT = join(import.meta.dir, "..");
// 公共子命令对应的入口文件
const COMMAND_ENTRIES: Record<string, string> = {
    setup: join(ROOT, "setup.ts"),
    config: join(ROOT, "bin", "parax-config.ts"),
    branch: join(ROOT, "bin", "parax-branch-guard.ts"),
    doctor: join(ROOT, "bin", "parax-doctor.ts"),
    upgrade: join(ROOT, "bin", "parax-upgrade.ts"),
    uninstall: join(ROOT, "bin", "parax-uninstall.ts"),
    recovery: join(ROOT, "bin", "parax-recovery.ts"),
    search: join(ROOT, "bin", "parax-search.ts"),
    export: join(ROOT, "bin", "parax-export.ts"),
    monitor: join(ROOT, "bin", "parax-monitor.ts"),
};

/**
 * 输出公共命令帮助并退出
 * @param exitCode 进程退出码
 */
function usage(exitCode: number): never {
    process.stdout.write(
        "Usage: parax <setup|config|branch|doctor|upgrade|uninstall|recovery|search|export> [options]\n" +
        "       parax <orchestrate|status|stop|resume|monitor> [options]\n\n" +
        "  setup [--host claude|codex|agy|both|all|auto] [--model <model>] [--quiet]\n" +
        "  setup --repair [--model <model>] [--quiet]\n" +
        "  config [list|defaults|get <key>|set <key> <value>|reset <key>|is-set <key>|careful-patterns|show [--agent H] [--json]|review H T|model add T M|model remove T M|refresh [H|all]|concurrency [N]]\n" +
        "  branch <status|suggest|validate|configure> [options]\n" +
        "  doctor\n" +
        "  upgrade [--version <X.Y.Z>] [--base-url <url>]\n  --version, -v\n" +
        "  uninstall [--host agy] [--force] [--keep-state]\n" +
        "  search <query>\n" +
        "  export <source_table> <source_id>\n" +
        "  orchestrate [--mode standard] [--skill <skill>] [--agent claude|codex|agy] [--assignment <text>]\n" +
        "  orchestrate --mode guided [--skill implement] [--agent claude|codex|agy] [--assignment <plan-uri>]\n" +
        "  orchestrate --mode auto [--accept <decision-id>] [--parallel <dispatch.json> --approve] [--agent claude|codex|agy] [--assignment <text>]\n" +
        "  orchestrate --mode autopilot --assignment <text> [--agent claude|codex|agy]\n" +
        "  orchestrate --parallel <dispatch.json> [--approve]\n" +
        "  status [--batch <id>] [--json]\n" +
        "  stop <job-or-batch-id>                          Keep worktrees and evidence\n" +
        "  stop <parallel-job-or-batch-id> --cancel        Cancel the entire batch (supported parallel batches only)\n" +
        "  resume <job-or-batch-id>\n" +
        "  monitor [--batch <id>]\n" +
        "  recovery status [--host claude|codex|agy]\n" +
        "  recovery cancel <session-id> [--host claude|codex|agy]\n",
    );
    process.exit(exitCode);
}

if (import.meta.main) {
    const [command, ...args] = process.argv.slice(2);

    if (command === undefined || command === "--help" || command === "-h") {
        usage(0);
    }
    if (command === "--version" || command === "-v") {
        console.log(JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version);
        process.exit(0);
    }
    const managed = ["orchestrate", "status", "stop", "resume"].includes(command);
    if (managed) {
        try {
            const {handleMode} = await import("../lib/orchestrator/mode-router.ts");
            if (await handleMode(command, args)) {
                process.exit(process.exitCode ?? 0);
            }
        } catch (error) {
            console.error(JSON.stringify({error: (error as Error).message}));
            process.exit(1);
        }
    }
    const commandEntry = Object.hasOwn(COMMAND_ENTRIES, command) ? COMMAND_ENTRIES[command] : undefined;
    const entry = managed ? join(ROOT, "lib", "orchestrator", "runtime-runner.ts") : commandEntry;
    if (!entry) {
        usage(2);
    }

    if (command === "setup" && !existsSync(entry)) {
        console.error("Run parax setup through the installed launcher or bun setup.ts from the source checkout.");
        process.exit(1);
    }
    const result = spawnSync(process.execPath, [entry, ...(managed ? [command, ...args] : args)], {stdio: "inherit"});
    process.exit(result.status ?? 1);
}
