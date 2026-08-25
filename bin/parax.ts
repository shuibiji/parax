#!/usr/bin/env bun
/**
 * @fileoverview parax npm CLI. The package install is inert; explicit commands own
 * host setup and uninstall side effects.
 */
import {spawnSync} from "node:child_process";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const [command, ...args] = process.argv.slice(2);

/**
 * 输出公共命令帮助并按指定状态退出
 * @param exitCode 进程退出码
 */
function usage(exitCode: number): never {
    process.stdout.write(
        "Usage: parax <setup|config|doctor|upgrade|uninstall> [options]\n\n" +
        "  setup [--host claude|codex|both|auto | --repair] [--quiet]\n" +
        "  config [list|defaults|get <key>|set <key> <value>]\n" +
        "  doctor\n" +
        "  upgrade\n" +
        "  uninstall [--force] [--keep-state]\n",
    );
    process.exit(exitCode);
}

const entry = command === "setup"
    ? join(ROOT, "setup.ts")
    : command === "config"
        ? join(ROOT, "bin", "parax-config.ts")
        : command === "doctor"
            ? join(ROOT, "bin", "parax-doctor.ts")
            : command === "upgrade"
                ? join(ROOT, "bin", "parax-upgrade.ts")
                : command === "uninstall"
                    ? join(ROOT, "bin", "parax-uninstall.ts")
                    : null;

if (command === undefined || command === "--help" || command === "-h") {
    usage(0);
}
if (!entry) {
    usage(2);
}

const result = spawnSync("bun", [entry, ...args], {stdio: "inherit"});
process.exit(result.status ?? 1);
