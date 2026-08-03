/**
 * @fileoverview 把 `npm` 换成 PATH 上的一个受控桩，让跑散文 bash 的测试不碰网络。
 *
 * ## 为什么要有这个
 *
 * 好几段散文 bash 里有 `npm view parax …`（开场白的升级检查、`/parax-upgrade`
 * 的身份闸）。把那些 bash 抽出来真跑是对的 —— 只比字符串查不出语法正确但逻辑错的
 * 写法。但**真去连 registry** 有两个代价：
 *
 * 1. 慢且不稳。实测 `npm view parax description` 顺利时要 2.6 秒，而这些用例的
 *    超时是 5 秒；网一慢就整片红，跟改了什么无关。2026-08-03 就因为这个把
 *    pre-push 钩子堵死，四个提交推不上去。
 * 2. 判据挂在别人的包上。npm 上那个 `parax` 是无关的第三方包，它哪天改了描述、
 *    改了版本号，这边就无缘无故变色。
 *
 * 桩把这两条都消掉：行为判据照样是「那段 bash 真跑」，只是 npm 的回答由用例指定。
 *
 * ## 桩会把收到的 argv 记下来
 *
 * 这一条是必须的。桩若对任何参数都吐同一个值，判据就证明不了那段 bash 真的执行了
 * `npm view parax description` —— 换成查别的包、别的字段、甚至先 install 再校验，
 * 行为判据照样全绿。`npmCalls()` 让用例能断言它到底问了什么。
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

/**
 * npm 上那个叫 `parax` 的包**不是本项目** —— 它是无关的第三方包。
 *
 * 这两个值是 2026-08-03 从真 registry 上抄下来的实际回答。本项目从没发布到 npm，
 * 靠 `.claude-plugin/marketplace.json` 装；所以「同名包存在且版本更高」这件事
 * 恰恰是**不能**当成有新版可升的。用例拿这两个值当桩的回答，就是在复现那个陷阱。
 */
export const REAL_NPM_PARAX = {
    description: "> parallel exec",
    version: "1.6.0",
} as const;

/** 建一个空目录当临时 HOME/仓库用，调用方自己删。 */
export function tempDir(prefix: string): string {
    const d = mkdtempSync(join(tmpdir(), prefix));
    mkdirSync(d, {recursive: true});
    return d;
}
