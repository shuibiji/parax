#!/usr/bin/env bun
/**
 * @fileoverview 启动只读监视器或追踪受管任务的双流日志
 */
import {runMonitor} from "../lib/orchestrator/monitor-view";

/**
 * 从两个文件的起点分别跟读新增字节
 * @param stdout 标准输出日志
 * @param stderr 标准错误日志
 * @param label 当前任务标识
 */
async function viewLogs(stdout: string, stderr: string, label: string) {
    for (const signal of ["SIGINT", "SIGHUP", "SIGTERM"] as const) {
        process.on(signal, () => process.exit(0));
    }
    console.log(label);
    const streams = Object.entries({stdout, stderr}).map(([name, path]) => ({
        name, path, offset: 0, decoder: new TextDecoder(), pending: "",
    }));
    while (true) {
        for (const stream of streams) {
            const file = Bun.file(stream.path);
            const end = file.size;
            if (end > stream.offset) {
                const bytes = await file.slice(stream.offset, end).bytes();
                const text = stream.pending + stream.decoder.decode(bytes, {stream: true});
                // 保留块尾尚未读到结束字符的控制序列
                stream.pending = text.match(/\x1b(?:\[[0-?]*[ -/]*)?$/)?.[0] ?? "";
                const plain = Bun.stripANSI(text.slice(0, text.length - stream.pending.length));
                if (plain) {
                    process.stdout.write(`[${stream.name}] ${plain}`);
                }
                stream.offset = end;
            }
        }
        await Bun.sleep(200);
    }
}

if (import.meta.main) {
    const args = process.argv.slice(2);
    const batchId = args[1];
    if (args[0] === "--viewer") {
        const [, stdout, stderr, label] = args;
        if (args.length !== 4 || !stdout || !stderr || !label) {
            console.error("Usage: parax-monitor --viewer <stdoutPath> <stderrPath> <label>");
            process.exitCode = 2;
        } else {
            await viewLogs(stdout, stderr, label);
        }
    } else if (args.length && (args.length !== 2 || args[0] !== "--batch" || !batchId?.trim() || batchId.startsWith("-"))) {
        console.error("Usage: parax-monitor [--batch <id>]");
        process.exitCode = 2;
    } else if (!process.stdin.isTTY || !process.stdout.isTTY) {
        console.error("Monitor requires an interactive terminal. Use parax status --json instead.");
        process.exitCode = 1;
    } else {
        try {
            await runMonitor(batchId);
        } catch (error) {
            console.error(`parax-monitor: ${(error as Error).message}`);
            process.exitCode = 1;
        }
    }
}
