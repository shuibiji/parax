#!/usr/bin/env bun
/**
 * @fileoverview parax npm CLI. The package install is inert; explicit commands own
 * host setup and uninstall side effects.
 */
import {spawnSync} from "node:child_process";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const [command, ...args] = process.argv.slice(2);

function usage(): never {
    process.stdout.write(
        "Usage: parax <setup|uninstall> [options]\n\n" +
        "  setup [--host claude|codex|auto] [--quiet]\n" +
        "  uninstall [--force] [--keep-state]\n",
    );
    process.exit(command ? 2 : 0);
}

const entry = command === "setup"
    ? join(ROOT, "setup.ts")
    : command === "uninstall"
        ? join(ROOT, "bin", "parax-uninstall.ts")
        : null;

if (!entry) {
    usage();
}

const result = spawnSync("bun", [entry, ...args], {stdio: "inherit"});
process.exit(result.status ?? 1);
