#!/usr/bin/env bun
/**
 * @fileoverview 在隔离环境核验不可变 npm 版本和公共命令
 */
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

/**
 * npm 包身份字段
 */
interface PackageManifest {
    name: string;
    version: string;
    description: string;
}

/**
 * 读取并核验发布包身份字段
 * @param path package.json 路径
 * @returns 已校验的包身份
 */
function manifest(path: string): PackageManifest {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<PackageManifest>;
    if (typeof parsed.name !== "string"
        || typeof parsed.version !== "string"
        || !/^\d+\.\d+\.\d+$/.test(parsed.version)
        || typeof parsed.description !== "string"
        || parsed.description.trim() === "") {
        throw new Error(`invalid package identity ${path}`);
    }
    return {
        name: parsed.name,
        version: parsed.version,
        description: parsed.description,
    };
}

/**
 * 创建不读取操作者 npm 凭据的子进程环境
 * @param root 临时验证根目录
 * @returns 隔离后的环境变量
 */
function isolatedEnvironment(root: string): Record<string, string> {
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env)) {
        if (value === undefined) {
            continue;
        }
        const credentialLike = /^(?:npm|node_auth)/i.test(key)
            && /(?:token|auth|password|credential)/i.test(key);
        if (!credentialLike) {
            env[key] = value;
        }
    }
    return {
        ...env,
        HOME: join(root, "home"),
        npm_config_cache: join(root, "npm-cache"),
        npm_config_prefix: join(root, "npm-prefix"),
        npm_config_userconfig: join(root, "npmrc"),
        npm_config_globalconfig: join(root, "global-npmrc"),
        npm_config_update_notifier: "false",
        XDG_CACHE_HOME: join(root, "xdg-cache"),
        XDG_CONFIG_HOME: join(root, "xdg-config"),
        BUN_INSTALL_CACHE_DIR: join(root, "bun-cache"),
        TMPDIR: join(root, "tmp"),
    };
}

/**
 * 执行必须成功的隔离命令
 * @param argv 命令及参数
 * @param cwd 工作目录
 * @param env 隔离环境
 * @param label 失败说明
 * @returns 去除首尾空白的标准输出
 */
function command(
    argv: string[],
    cwd: string,
    env: Readonly<Record<string, string>>,
    label: string,
): string {
    const result = Bun.spawnSync(argv, {
        cwd,
        env,
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
    });
    if (result.exitCode !== 0) {
        throw new Error(`${label} failed with exit ${result.exitCode}`);
    }
    return result.stdout.toString().trim();
}

/**
 * 从 npm registry 重装当前不可变版本并运行公共 CLI
 */
function main(): void {
    const expected = manifest(join(import.meta.dir, "..", "package.json"));
    const root = mkdtempSync(join(tmpdir(), "parax-published-install-"));
    const env = isolatedEnvironment(root);
    const installRoot = join(root, "install");
    try {
        for (const path of [
            env.HOME,
            env.npm_config_cache,
            env.npm_config_prefix,
            env.XDG_CACHE_HOME,
            env.XDG_CONFIG_HOME,
            env.BUN_INSTALL_CACHE_DIR,
            env.TMPDIR,
            installRoot,
        ]) {
            mkdirSync(path!, {recursive: true});
        }
        const spec = `${expected.name}@${expected.version}`;
        const remote = JSON.parse(command(
            ["npm", "view", spec, "name", "version", "description", "--json"],
            root,
            env,
            "registry identity check",
        )) as Partial<PackageManifest>;
        if (remote.name !== expected.name
            || remote.version !== expected.version
            || remote.description !== expected.description) {
            throw new Error(`registry identity mismatch for ${spec}`);
        }
        command([
            "npm", "install", "--prefix", installRoot,
            "--no-audit", "--no-fund", "--ignore-scripts", spec,
        ], root, env, "registry install");
        const installed = manifest(join(installRoot, "node_modules", expected.name, "package.json"));
        if (installed.name !== expected.name
            || installed.version !== expected.version
            || installed.description !== expected.description) {
            throw new Error(`installed package identity mismatch for ${spec}`);
        }
        const cli = join(
            installRoot,
            "node_modules",
            ".bin",
            process.platform === "win32" ? "parax.cmd" : "parax",
        );
        if (!existsSync(cli)) {
            throw new Error(`installed CLI is missing for ${spec}`);
        }
        const help = command([cli, "--help"], root, env, "installed CLI smoke test");
        if (!help.includes("Usage: parax")) {
            throw new Error(`installed CLI returned unexpected help for ${spec}`);
        }
        process.stdout.write(`PUBLISHED_PACKAGE_OK ${expected.name} ${expected.version}\n`);
    } finally {
        rmSync(root, {recursive: true, force: true});
    }
}

if (import.meta.main) {
    try {
        main();
    } catch (error) {
        process.stderr.write(`published package verification failed: ${(error as Error).message}\n`);
        process.exitCode = 1;
    }
}
