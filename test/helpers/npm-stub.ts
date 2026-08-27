/**
 * @fileoverview 提供可记录调用参数的离线 npm 命令桩
 */
import {
    chmodSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

/**
 * npm 命令桩及其控制接口
 */
export interface NpmStub {
    // 添加到 PATH 首位的目录
    binDir: string;
    // 更新标准输出和退出码
    set: (output: string, exitCode?: number) => void;
    // 读取每次调用收到的参数
    calls: () => string[];
    // 构建带有命令桩的子进程环境
    env: (base: NodeJS.ProcessEnv) => NodeJS.ProcessEnv;
    // 删除命令桩目录
    dispose: () => void;
}

/**
 * 创建可控制输出并记录参数的 npm 命令桩
 * @param output 默认标准输出
 * @param exitCode 默认退出码
 * @returns npm 命令桩
 */
export function npmStub(output = "", exitCode = 0): NpmStub {
    const binDir = mkdtempSync(join(tmpdir(), "parax-npm-stub-"));
    const argvLog = join(binDir, "npm.argv");

    /**
     * 写入当前命令桩脚本
     * @param value 标准输出
     * @param code 退出码
     */
    const write = (value: string, code: number): void => {
        const path = join(binDir, "npm");
        writeFileSync(
            path,
            `#!/bin/sh\nprintf '%s\\n' "$*" >> ${JSON.stringify(argvLog)}\n` +
            `printf '%s' ${JSON.stringify(value)}\nexit ${code}\n`,
        );
        chmodSync(path, 0o755);
    };
    write(output, exitCode);
    return {
        binDir,
        /**
         * 更新命令桩的标准输出和退出码
         * @param value 标准输出
         * @param code 退出码
         */
        set: (value: string, code = 0) => {
            write(value, code);
        },
        /**
         * 读取命令桩收到的参数
         * @returns 每次调用的参数
         */
        calls: () => {
            try {
                return readFileSync(argvLog, "utf8").split("\n").filter(Boolean);
            } catch {
                return [];
            }
        },
        /**
         * 构建带有命令桩路径的环境变量
         * @param base 基础环境变量
         * @returns 子进程环境变量
         */
        env: (base) => ({...base, PATH: `${binDir}:${base["PATH"] ?? ""}`}),
        /**
         * 删除命令桩目录
         */
        dispose: () => {
            rmSync(binDir, {recursive: true, force: true});
        },
    };
}

// 身份不匹配和远端版本较高的测试数据
export const FOREIGN_NPM_PACKAGE = {
    description: "A different package",
    version: "9.9.9",
} as const;

/**
 * 创建供临时 HOME 或仓库使用的空目录
 * @param prefix 临时目录前缀
 * @returns 临时目录路径
 */
export function tempDir(prefix: string): string {
    const directory = mkdtempSync(join(tmpdir(), prefix));
    mkdirSync(directory, {recursive: true});
    return directory;
}
