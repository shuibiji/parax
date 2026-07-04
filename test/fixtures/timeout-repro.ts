/**
 * @fileoverview 超时必杀的手工验证:装死(忽略 SIGTERM)的子进程 vs Bun.spawnSync。
 * 用法: bun fixtures/timeout-repro.ts            → killSignal=SIGKILL,约 2000ms 终止
 *       bun fixtures/timeout-repro.ts default    → 缺陷复现:SIGTERM 被忽略,进程挂住
 */
const label = process.argv[2] ?? "sigkill";

// 子进程 trap 掉 SIGTERM 后睡 60 秒;timeout 设 2 秒。
const opts: Parameters<typeof Bun.spawnSync>[1] = {stdout: "pipe", stderr: "pipe", timeout: 2000};
if (label === "sigkill") {
    opts.killSignal = "SIGKILL";
}

const t0 = Date.now();
const proc = Bun.spawnSync(["bash", "-c", "trap '' TERM; sleep 60"], opts);
console.log(JSON.stringify({
    label,
    ms: Date.now() - t0,
    exitCode: proc.exitCode,
    signalCode: proc.signalCode ?? null,
}));
