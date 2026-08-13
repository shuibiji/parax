/**
 * @fileoverview 可记录调用参数的 npm 桩，用于离线执行散文中的 registry 检查。
 *
 * 测试必须断言实际调用参数；否则查错包名、查错字段或先安装后校验都可能假绿。
 */
import {chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

/** 一个装着 npm 桩的目录。用完调 `dispose()`。 */
export interface NpmStub {
    /** 加到 PATH 最前面的目录。 */
    binDir: string;
    /** 换掉桩的回答。`output` 原样写到 stdout，`exitCode` 是退出码。 */
    set: (output: string, exitCode?: number) => void;
    /** 桩被调用时收到的 argv，每次一行。 */
    calls: () => string[];
    /** 给子进程用的 env：PATH 前置桩目录。 */
    env: (base: NodeJS.ProcessEnv) => NodeJS.ProcessEnv;
    dispose: () => void;
}

/**
 * 造一个 npm 桩。
 *
 * @param output 默认回答。留空表示 npm 什么也不输出。
 * @param exitCode 默认退出码。
 */
export function npmStub(output = "", exitCode = 0): NpmStub {
    const binDir = mkdtempSync(join(tmpdir(), "parax-npm-stub-"));
    const argvLog = join(binDir, "npm.argv");
    const write = (out: string, code: number): void => {
        const p = join(binDir, "npm");
        writeFileSync(p,
            `#!/bin/sh\nprintf '%s\\n' "$*" >> ${JSON.stringify(argvLog)}\n` +
            `printf '%s' ${JSON.stringify(out)}\nexit ${code}\n`);
        chmodSync(p, 0o755);
    };
    write(output, exitCode);
    return {
        binDir,
        set: (out: string, code = 0) => { write(out, code); },
        calls: () => {
            try { return readFileSync(argvLog, "utf8").split("\n").filter(Boolean); }
            catch { return []; }
        },
        env: (base) => ({...base, PATH: `${binDir}:${base["PATH"] ?? ""}`}),
        dispose: () => { rmSync(binDir, {recursive: true, force: true}); },
    };
}

/** 身份不匹配和远端版本较高的测试数据。 */
export const FOREIGN_NPM_PACKAGE = {
    description: "A different package",
    version: "9.9.9",
} as const;

/** 建一个空目录当临时 HOME/仓库用，调用方自己删。 */
export function tempDir(prefix: string): string {
    const d = mkdtempSync(join(tmpdir(), prefix));
    mkdirSync(d, {recursive: true});
    return d;
}
