/**
 * @fileoverview 统一保存并恢复测试进程的环境变量
 */

import {afterEach, beforeAll} from "bun:test";
import {existsSync} from "node:fs";
import {chromium} from "playwright";

// 选择测试环境可用的浏览器程序
const browserExecutable = [
    chromium.executablePath(),
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
].find((candidate) => existsSync(candidate));
if (browserExecutable) {
    process.env.PARAX_BROWSER_EXECUTABLE_PATH ??= browserExecutable;
}

// 保存测试进程初始环境变量
let snapshot: Record<string, string | undefined> = {};

/**
 * 保存测试预载完成后的环境变量
 */
beforeAll(() => {
    snapshot = {...process.env};
});

/**
 * 在每个测试结束后恢复环境变量
 */
afterEach(() => {
    for (const key of Object.keys(process.env)) {
        if (!(key in snapshot)) {
            delete process.env[key];
        }
    }
    Object.assign(process.env, snapshot);
});
