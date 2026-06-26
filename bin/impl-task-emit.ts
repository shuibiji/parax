/**
 * @fileoverview 发一条实现任务 JSONL。 用法: bun impl-task-emit.ts <plan-dir> <phase> <json>
 */
import { emitTask } from "../lib/task-store.ts";

const planDirPath = process.argv[2] ?? "";
const phase = process.argv[3] ?? "";
const raw = process.argv[4] ?? "";
let record: unknown;
try { record = JSON.parse(raw); } catch { process.stderr.write("impl-task-emit: invalid JSON\n"); process.exit(1); }
if (record === null || typeof record !== "object") { process.stderr.write("impl-task-emit: record must be a JSON object\n"); process.exit(1); }
try { emitTask(planDirPath, phase, record as Record<string, unknown>); } catch (e) { process.stderr.write(`impl-task-emit: ${(e as Error).message}\n`); process.exit(1); }
