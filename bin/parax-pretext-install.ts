#!/usr/bin/env bun
import {existsSync, readFileSync, statSync} from "node:fs";
import {dirname, join, parse, resolve} from "node:path";

import {PRETEXT_VERSION} from "../lib/pretext-contract.ts";

type PackageManager = "bun" | "pnpm" | "yarn" | "npm";

const LOCKS: Array<{manager: PackageManager; file: string}> = [
    {manager: "bun", file: "bun.lock"},
    {manager: "pnpm", file: "pnpm-lock.yaml"},
    {manager: "yarn", file: "yarn.lock"},
    {manager: "npm", file: "package-lock.json"},
];
const COMMANDS: Record<PackageManager, string[]> = {
    bun: ["add", "--exact", `@chenglou/pretext@${PRETEXT_VERSION}`],
    pnpm: ["add", "--save-exact", `@chenglou/pretext@${PRETEXT_VERSION}`],
    yarn: ["add", "--exact", `@chenglou/pretext@${PRETEXT_VERSION}`],
    npm: ["install", "--save-exact", `@chenglou/pretext@${PRETEXT_VERSION}`],
};

function owningPackage(from: string): {dir: string; manifestPath: string} {
    const target = resolve(from);
    if (!existsSync(target)) {throw new Error(`Pretext handoff path does not exist: ${target}`);}
    let current = statSync(target).isDirectory() ? target : dirname(target);
    const root = parse(current).root;
    while (true) {
        const manifestPath = join(current, "package.json");
        if (existsSync(manifestPath) && statSync(manifestPath).isFile()) {return {dir: current, manifestPath};}
        if (current === root) {break;}
        current = dirname(current);
    }
    throw new Error(`cannot find an owning package.json from ${target}`);
}

function packageManager(packageDir: string): {manager: PackageManager; lockPath: string} {
    let current = packageDir;
    const root = parse(current).root;
    while (true) {
        const found = LOCKS.filter(({file}) => existsSync(join(current, file)));
        if (found.length > 1) {throw new Error(`multiple package-manager locks found in ${current}`);}
        if (found.length === 1) {
            return {manager: found[0]!.manager, lockPath: join(current, found[0]!.file)};
        }
        if (current === root) {break;}
        current = dirname(current);
    }
    throw new Error(`cannot determine package manager from ${packageDir}; a lockfile is required`);
}

function manifest(path: string): Record<string, unknown> {
    let parsed: unknown;
    try {
        parsed = JSON.parse(readFileSync(path, "utf8"));
    } catch (error) {
        throw new Error(`cannot read package manifest ${path}: ${(error as Error).message}`);
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        throw new Error(`invalid package manifest: ${path}`);
    }
    return parsed as Record<string, unknown>;
}

function installed(manifestPath: string, lockPath: string): boolean {
    const pkg = manifest(manifestPath);
    const dependencies = pkg.dependencies;
    const exact = typeof dependencies === "object" && dependencies !== null && !Array.isArray(dependencies)
        && (dependencies as Record<string, unknown>)["@chenglou/pretext"] === PRETEXT_VERSION;
    if (!exact) {return false;}
    const lock = readFileSync(lockPath, "utf8");
    return lock.includes("@chenglou/pretext") && lock.includes(PRETEXT_VERSION);
}

function inspect(from: string) {
    const owner = owningPackage(from);
    const selected = packageManager(owner.dir);
    return {
        ...owner,
        ...selected,
        installed: installed(owner.manifestPath, selected.lockPath),
    };
}

function install(from: string) {
    const state = inspect(from);
    if (state.installed) {
        return {changed: false, installed: true, manager: state.manager, packageDir: state.dir, version: PRETEXT_VERSION};
    }
    const beforeLock = readFileSync(state.lockPath, "utf8");
    const result = Bun.spawnSync([state.manager, ...COMMANDS[state.manager]], {
        cwd: state.dir,
        env: process.env,
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
    });
    if (result.exitCode !== 0) {
        throw new Error(`${state.manager} failed to install Pretext: ${result.stderr.toString().trim() || `exit ${result.exitCode}`}`);
    }
    if (!installed(state.manifestPath, state.lockPath)) {
        throw new Error("Pretext install did not produce the exact direct dependency and lock entry");
    }
    if (readFileSync(state.lockPath, "utf8") === beforeLock) {
        throw new Error("Pretext install did not update the package-manager lockfile");
    }
    return {changed: true, installed: true, manager: state.manager, packageDir: state.dir, version: PRETEXT_VERSION};
}

function main(): number {
    const [command, from, ...rest] = process.argv.slice(2);
    if ((command !== "check" && command !== "install") || !from || rest.length > 0) {
        throw new Error("usage: parax-pretext-install.ts <check|install> <source-path>");
    }
    if (command === "check") {
        const state = inspect(from);
        process.stdout.write(`${JSON.stringify({
            installed: state.installed,
            manager: state.manager,
            packageDir: state.dir,
            version: PRETEXT_VERSION,
        })}\n`);
        return state.installed ? 0 : 3;
    }
    process.stdout.write(`${JSON.stringify(install(from))}\n`);
    return 0;
}

if (import.meta.main) {
    try {
        process.exitCode = main();
    } catch (error) {
        process.stderr.write(`${(error as Error).message}\n`);
        process.exitCode = 2;
    }
}
