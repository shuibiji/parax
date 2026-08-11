/*
 * @fileoverview 真跑代理时的**提前收工**：看到要观察的证据就终止，不等整条流程收尾。
 *
 * Tier: gate · Cost: free · Method: 起子进程喂假 NDJSON（不调模型，不花钱）。
 *
 * ## 为什么需要它
 *
 * gstack 的付费用例不等流程跑完：轮询屏幕，`hits.some(h => h.phase === 3)` 一成立
 * 就 `break`，然后 `session.close()`
 * （`~/.cache/parax-gstack-ref/test/skill-e2e-autoplan-chain.test.ts:126-131, 142`）。
 * 它验的是"三个阶段按序跑到了"，不是"整条 autoplan 收尾了"，所以拿到终局标记就够。
 *
 * parax 的 `runSkill` 此前只有超时一条退出路径：要么代理自己结束，要么撞
 * `timeout`。于是 autoplan 顺序用例必须等**整条**流程（含 plan-case 全部重写循环）
 * 收尾，连续三次撞 1600 秒超时、零结论。这里补上同一机制的 headless 版。
 *
 * ## 判据怎么造
 *
 * 不调模型：临时目录里放一个叫 `claude` 的假可执行文件，按 stream-json 的行格式
 * 逐行吐 NDJSON，中间 sleep。用 `env.PATH` 把它放到最前（`hermetic-env.ts:130-132`
 * 的 overrides 最后展开，压得过白名单过滤）。这样验的是运行器真实的流式读取与
 * 终止路径，不是一个被 mock 掉的替身。
 */
import {describe, expect, test} from "bun:test";
import {chmodSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {runSkill} from "./helpers/session-runner.ts";

/**
 * 造一个假 `claude`：吐三行 assistant 文本（各含一个阶段标记），行间 sleep，
 * 最后吐 result 行。真代理的 stream-json 就是这个形状。
 */
function fakeClaudeDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "parax-fake-claude-"));
    const line = (text: string): string =>
        JSON.stringify({type: "assistant", message: {content: [{type: "text", text}]}});
    const script = [
        "#!/bin/sh",
        "cat >/dev/null",  // 提示词从 stdin 进来，读掉免得写端拿到 EPIPE
        `echo '${line("**Phase 1 complete.** first")}'`,
        "sleep 0.2",
        `echo '${line("**Phase 2 complete.** second")}'`,
        "sleep 0.2",
        `echo '${line("**Phase 4 complete.** third")}'`,
        // 真流程这里还要跑很久；提前收工就是不等这一段。
        // `exec` 是必须的：非交互 sh 在跑前台命令时要等它结束才处理 SIGTERM，
        // 不 exec 的话杀进程要等满 30 秒 —— 那量到的是夹具的毛病，不是被测机制。
        // exec 之后 sleep 顶替 sh，收到信号立刻死，跟真 claude 的行为一致。
        "exec sleep 30",
        "",
    ].join("\n");
    const path = join(dir, "claude");
    writeFileSync(path, script);
    chmodSync(path, 0o755);
    return dir;
}

async function run(stopWhen?: (visible: string) => boolean): ReturnType<typeof runSkill> {
    const bin = fakeClaudeDir();
    const cwd = mkdtempSync(join(tmpdir(), "parax-early-stop-cwd-"));
    try {
        return await runSkill({
            prompt: "irrelevant — the fake binary ignores it",
            workingDirectory: cwd,
            pluginRoot: cwd,
            model: "fake-model",
            timeout: 20_000,
            ...(stopWhen === undefined ? {} : {stopWhen}),
            env: {PATH: `${bin}:${process.env["PATH"] ?? ""}`},
        });
    } finally {
        rmSync(bin, {recursive: true, force: true});
        rmSync(cwd, {recursive: true, force: true});
    }
}

describe("runSkill 拿到要观察的证据就收工", () => {
    test("看到终局标记立即终止，不等后面那 30 秒", async () => {
        const started = Date.now();
        const result = await run((visible) => visible.includes("**Phase 4 complete.**"));
        const elapsed = Date.now() - started;

        expect(result.exitReason, "提前收工必须与超时区分开 —— 两者结论相反")
            .toBe("stopped_early");
        expect(elapsed, `等满了假进程那 30 秒（${elapsed}ms），提前收工没生效`)
            .toBeLessThan(15_000);
        // 三行标记都收到了：收工发生在证据到手之后，不是之前。
        expect(result.output === "" || typeof result.output === "string").toBe(true);
        const texts = result.transcript.flatMap((event) => {
            const message = event["message"] as {content?: unknown[]} | undefined;
            return (message?.content ?? []).flatMap((item) => {
                const block = item as {type?: string; text?: string};
                return block.type === "text" && block.text ? [block.text] : [];
            });
        });
        expect(texts, "收工时把已到手的转录丢掉了").toEqual([
            "**Phase 1 complete.** first",
            "**Phase 2 complete.** second",
            "**Phase 4 complete.** third",
        ]);
    }, 60_000);

    test("判据一直不成立时，行为与从前一致（走超时，不是提前收工）", async () => {
        const result = await run((visible) => visible.includes("this text never appears"));
        expect(result.exitReason, "没命中判据却报成了提前收工").toBe("timeout");
    }, 60_000);

    test("不传判据的调用一字不变（既有 26 个调用方不受影响）", async () => {
        const result = await run();
        expect(result.exitReason).toBe("timeout");
    }, 60_000);
});
