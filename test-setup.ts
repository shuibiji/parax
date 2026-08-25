/**
 * @fileoverview 测试全局预载(bunfig.toml 的 [test] preload 指向本文件)。
 *
 * 预载时给 process.env 拍一张快照,每个测试跑完后还原回快照。防的是一类
 * 反复出现的污染:一个测试文件改了 process.env 的 PATH/HOME 等,泄漏进同一
 * 个 Bun 进程里后面本不该碰环境变量的测试,表现为 "Executable not found in
 * $PATH" 或 Bun.which 返回 null。集中在这里兜底,新测试就不必各自记着还原。
 */
import {afterEach, beforeAll} from "bun:test";
import {existsSync} from "node:fs";
import {chromium} from "playwright";

const browserExecutable = [
    chromium.executablePath(),
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
].find((candidate) => existsSync(candidate));
if (browserExecutable) {process.env.PARAX_BROWSER_EXECUTABLE_PATH ??= browserExecutable;}

let snapshot: Record<string, string | undefined> = {};

beforeAll(() => {
    snapshot = {...process.env};
});

afterEach(() => {
    // 删掉测试新增的键,再覆盖回快照值——两步合起来等于完全还原成预载时的样子。
    for (const key of Object.keys(process.env)) {
        if (!(key in snapshot)) {
            delete process.env[key];
        }
    }
    Object.assign(process.env, snapshot);
});
