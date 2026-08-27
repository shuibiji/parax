/**
 * @fileoverview 复现忽略终止信号的子进程超时行为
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
