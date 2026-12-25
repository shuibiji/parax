#!/usr/bin/env bun
/**
 * @fileoverview 解析升级检查参数并输出暂缓回执
 */
import {runUpgradeCheck, writeSnooze} from "../lib/platform/upgrade-check.ts";
import {VERSION_PATTERN} from "../lib/services/version.ts";

// CLI 帮助文本
const UPGRADE_CHECK_USAGE = "Usage: parax-upgrade-check [--force | --snooze <version>]\n";

/**
 * 执行更新检查并输出状态
 */
async function main(): Promise<void> {
    const args = process.argv.slice(2);
    if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) {
        process.stdout.write(UPGRADE_CHECK_USAGE);
        return;
    }
    if (args[0] === "--snooze") {
        if (args.length !== 2 || !VERSION_PATTERN.test(args[1]!)) {
            process.stderr.write(`${UPGRADE_CHECK_USAGE.trimEnd()}\n`);
            process.exit(2);
        }
        const entry = writeSnooze(args[1]!);
        process.stdout.write(
            `SNOOZED ${entry.version} ${entry.level} ${entry.duration}\n`,
        );
        return;
    }
    if (args.length > 1 || (args.length === 1 && args[0] !== "--force")) {
        const argument = args.find((value) => value !== "--force") ?? args[1] ?? args[0];
        process.stderr.write(
            `parax-upgrade-check: unknown argument "${argument}"\n${UPGRADE_CHECK_USAGE}`,
        );
        process.exit(2);
    }

    await runUpgradeCheck(args[0] === "--force", args[0] === "--force" ? console.warn : () => {});
}

if (import.meta.main) {
    await main();
}
