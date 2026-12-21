#!/usr/bin/env bun
/**
 * @fileoverview 检查独立监视器的参数和交互终端
 */
import {runMonitor} from "../lib/orchestrator/monitor";

const args = process.argv.slice(2);
const batchId = args[1];
if (args.length && (args.length !== 2 || args[0] !== "--batch" || !batchId?.trim() || batchId.startsWith("-"))) {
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
