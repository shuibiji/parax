/**
 * @fileoverview 提供输出固定内容的离线 npm 模拟命令
 */
import {chmodSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

/**
 * npm 模拟命令的使用接口
 */
export interface NpmStub {
    // 构建把模拟命令放在 PATH 最前面的子进程环境
    env: (base: NodeJS.ProcessEnv) => NodeJS.ProcessEnv;
    // 删除模拟命令目录
    dispose: () => void;
}

/**
 * 创建输出固定内容并以 0 退出的 npm 模拟命令
 * @param output 标准输出
 * @returns npm 模拟命令
 */
export function npmStub(output: string): NpmStub {
    const binDir = mkdtempSync(join(tmpdir(), "parax-npm-stub-"));
    const path = join(binDir, "npm");
    writeFileSync(path, `#!/bin/sh\nprintf '%s' ${JSON.stringify(output)}\nexit 0\n`);
    chmodSync(path, 0o755);
    return {
        /**
         * 构建带有模拟命令路径的环境变量
         * @param base 基础环境变量
         * @returns 子进程环境变量
         */
        env: (base) => ({...base, PATH: `${binDir}:${base["PATH"] ?? ""}`}),
        /**
         * 删除模拟命令目录
         */
        dispose: () => {
            rmSync(binDir, {recursive: true, force: true});
        },
    };
}

// 身份不匹配和远端版本较高的测试数据
export const FOREIGN_NPM_PACKAGE = {
    version: "9.9.9",
} as const;
