#!/usr/bin/env bun
/**
 * @fileoverview 将运行文件和生产依赖打成一个跨平台发布包
 */
import {execFileSync} from "node:child_process";
import {chmodSync, copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, join, relative, resolve} from "node:path";
import {parseArgs} from "node:util";

// 各宿主随发布包交付的 Hook 包装器
export const HOST_HOOKS: Record<string, string[]> = {
    claude: ["careful", "freeze", "recovery", "auq-error-fallback"],
    codex: ["safety", "recovery", "question-fallback"],
    agy: ["careful", "freeze", "recovery", "question-fallback"],
};

interface ReleaseManifest {
    name: string;
    version: string;
    files: string[];
    scripts: Record<string, string>;
    devDependencies?: Record<string, string>;
}

// 这些命令依赖仓库中的测试助手
const DEVELOPMENT_COMMANDS = {
    status: "completion-status.ts",
    "eval:compare": "eval-compare.ts",
    "eval:list": "eval-list.ts",
    "eval:summary": "eval-summary.ts",
    "test:select": "test-select.ts",
};
const DEVELOPMENT_SCRIPTS = Object.values(DEVELOPMENT_COMMANDS);

/**
 * 复制发布包和宿主运行时共用的资源，排除仓内开发命令
 * @param source 源文件或目录
 * @param target 副本路径
 * @param manifest 用于生成副本的包清单
 */
export function copyRuntimeAsset(source: string, target: string, manifest: ReleaseManifest): void {
    if (basename(source) === "package.json") {
        const scripts = {...manifest.scripts};
        for (const key of Object.keys(DEVELOPMENT_COMMANDS)) {
            delete scripts[key];
        }
        writeFileSync(target, JSON.stringify({...manifest, scripts}, null, 2) + "\n");
        return;
    }
    cpSync(source, target, {
        recursive: true,
        dereference: true,
        filter: basename(source) === "scripts" ? path => !DEVELOPMENT_SCRIPTS.includes(relative(source, path)) : undefined,
    });
}

/**
 * 读取发布清单并核对包名与三段版本号
 * @param root 仓库根目录
 */
export function readReleaseManifest(root: string): ReleaseManifest {
    const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as ReleaseManifest;
    if (manifest.name !== "parax-skills" || typeof manifest.version !== "string" || !/^\d+\.\d+\.\d+$/.test(manifest.version)) {
        throw new Error("Invalid release package identity");
    }
    return manifest;
}

/**
 * 按仓库清单打包并写出发布附件
 * @param outDir 发布附件目录
 * @param root 仓库根目录
 * @param env 生产依赖安装环境
 */
export function packRelease(outDir = "dist", root = join(import.meta.dir, ".."), env = process.env): void {
    const manifest = readReleaseManifest(root);
    const version = `${manifest.version}\n`;
    if (readFileSync(join(root, "VERSION"), "utf8") !== version) {
        throw new Error("VERSION does not match package.json");
    }
    const stage = mkdtempSync(join(env.TMPDIR ?? tmpdir(), "parax-pack-"));
    try {
        for (const file of ["package.json", "bun.lock"]) {
            copyFileSync(join(root, file), join(stage, file));
        }
        execFileSync(process.execPath, ["install", "--production", "--frozen-lockfile"], {cwd: stage, env});

        // 安装时使用完整清单，归档里只留运行时字段
        delete manifest.devDependencies;
        const files = manifest.files;
        for (const file of ["package.json", ...files]) {
            copyRuntimeAsset(join(root, file), join(stage, file), manifest);
        }
        const wrappers = Object.entries(HOST_HOOKS).flatMap(([host, names]) =>
            names.map(name => join(stage, "hooks", host, `${name}-hook`)));
        for (const executable of [join(stage, "bin", "parax.ts"), ...wrappers]) {
            chmodSync(executable, statSync(executable).mode | 0o111);
        }

        mkdirSync(outDir, {recursive: true});
        execFileSync("tar", ["-h", "--exclude=*/fsevents", "--exclude=*.node", "--exclude=*/.bin",
            "-czf", resolve(outDir, `parax-${manifest.version}.tar.gz`), "package.json", ...files, "node_modules"], {cwd: stage, env});
        writeFileSync(join(outDir, "VERSION"), version);
        for (const file of ["install.sh", "install.ps1"]) {
            copyFileSync(join(root, file), join(outDir, file));
        }
    } finally {
        rmSync(stage, {recursive: true, force: true});
    }
}

if (import.meta.main) {
    const {values} = parseArgs({options: {"out-dir": {type: "string"}}});
    packRelease(values["out-dir"]);
}
