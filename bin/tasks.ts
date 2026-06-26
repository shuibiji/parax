/**
 * @fileoverview 实现任务清单:评审 emit → autoplan aggregate → scenarios/implement 消费。
 * 实现任务清单 schema(TaskPhase/TaskPriority/dedupKey)。
 * 每条任务一行 JSONL,存 plan-dir 内的 tasks-{phase}-{时间}.jsonl;零任务不写文件,
 * 没有 tasks-*.jsonl 时 aggregate 输出 "_No tasks emitted from any review phase._"。
 * aggregate 渲染 plan 正文的 ## Implementation Tasks 段。
 * 用法: bun tasks.ts <cmd> ...
 *   emit <plan-dir> <phase> <json>   → 追加一行任务 JSONL(phase/plan_id/ts 由 emit 自动注入)
 *   aggregate <plan-dir>              → stdout 聚合后的 markdown 任务段
 */
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { appendJsonl, expandTilde, readJsonl } from "../lib/file-io.ts";
import { getTimestamp } from "../lib/plan-timestamp.ts";
import { planIdFromDir, assertAbsolutePlanDir } from "../lib/project-paths.ts";

/** 评审阶段:一条任务来自哪一道评审。 */
const VALID_PHASES = new Set(["plan-review", "eng-review"] as const);
type TaskPhase = "plan-review" | "eng-review";

/** 优先级:最高拦版 · 中同分支 · 最低后续待办。 */
const VALID_PRIORITIES = new Set(["P1", "P2", "P3"] as const);
type TaskPriority = "P1" | "P2" | "P3";

/** 一条实现任务的结构。 */
interface ImplementationTask {
  phase: TaskPhase;
  run_id: string;          // 本轮评审的唯一标识(时间戳 + pid)
  branch: string;          // 评审时的 git 分支
  commit: string;          // 评审时的 HEAD
  id: string;              // T1, T2, ...(同一 run_id 内唯一)
  priority: TaskPriority;
  component: string;       // 模块名(如 "server/router")
  files: string[];         // 涉及文件
  effort_human: string;    // 人工工时估计(如 "2h")
  effort_cc: string;       // AI 工时估计(如 "15min")
  title: string;           // 祈使标题(如 "Add DELETE /cache/:key route")
  source_finding: string;  // 来源发现(评审维度 + 原文引用)
  verify: string;          // 验证命令/手动检查(→ scenarios Happy Path / Invalid Input)
}

/** 排序权重:优先级从高到低、阶段 plan-review 在前。 */
const PRIORITY_ORDER: Record<TaskPriority, number> = { P1: 0, P2: 1, P3: 2 };
const PHASE_ORDER: Record<TaskPhase, number> = { "plan-review": 0, "eng-review": 1 };

/** tasks 文件路径:plan-dir 内,与 journal.jsonl 同级。 */
function taskFilePath(planDirPath: string, phase: string): string {
  const trimmed = planDirPath.replace(/\/+$/, "");
  return `${trimmed}/tasks-${phase}-${getTimestamp()}.jsonl`;
}

/** 校验并追加一条任务 JSONL。非法字段 → throw,调用方包 try。 */
function emitTask(planDirPath: string, phase: string, raw: Record<string, unknown>): void {
  assertAbsolutePlanDir(planDirPath);
  if (!VALID_PHASES.has(phase as TaskPhase)) {
    throw new Error(`illegal phase "${phase}" (allowed: ${[...VALID_PHASES].join("|")})`);
  }
  if (typeof raw.id !== "string" || !raw.id) {throw new Error("task.id required (string, e.g. T1)");}
  if (typeof raw.priority !== "string" || !VALID_PRIORITIES.has(raw.priority as TaskPriority)) {
    throw new Error(`task.priority must be P1|P2|P3, got "${String(raw.priority)}"`);
  }
  if (typeof raw.component !== "string" || !raw.component) {throw new Error("task.component required");}
  if (!Array.isArray(raw.files)) {throw new Error("task.files must be an array");}
  if (typeof raw.title !== "string" || !raw.title) {throw new Error("task.title required");}
  if (typeof raw.source_finding !== "string" || !raw.source_finding) {throw new Error("task.source_finding required");}
  if (typeof raw.verify !== "string" || !raw.verify) {throw new Error("task.verify required");}

  const expandedDir = expandTilde(planDirPath);
  mkdirSync(expandedDir, { recursive: true });
  const path = taskFilePath(planDirPath, phase);
  const planId = planIdFromDir(planDirPath);
  appendJsonl(path, { ...raw, phase, plan_id: planId, ts: new Date().toISOString() });
}

/** 去重键:component + 排序后的 files + title 三者相同即同一任务。 */
function dedupKey(t: ImplementationTask): string {
  return JSON.stringify({
    component: t.component,
    files: [...t.files].sort(),
    title: t.title,
  });
}

/** 从不可信 JSONL 记录取字符串字段:不是字符串就给默认值。 */
function asString(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : fallback;
}

/** 取字符串数组字段:非数组 → 空;数组里只留字符串元素。 */
function asStringArray(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

/** 读 plan-dir 下所有 tasks-*.jsonl → 去重 → 按优先级+phase 排序 → 渲染 markdown。
 *  不区分 run——调用方(eng-review/autoplan)在重跑前负责 \`rm -f tasks-*.jsonl\` 清旧文件,
 *  否则旧任务的记录会复活进新的 ## Implementation Tasks。 */
function aggregateTasks(planDirPath: string): string {
  const expandedDir = expandTilde(planDirPath);
  if (!existsSync(expandedDir)) {
    return "_No plan directory found._";
  }

  const files = readdirSync(expandedDir).filter(
    (f: string) => f.startsWith("tasks-") && f.endsWith(".jsonl"),
  );
  if (files.length === 0) {
    return "_No tasks emitted from any review phase._";
  }

  const tasks: ImplementationTask[] = [];
  for (const f of files) {
    const raw = readJsonl(`${expandedDir}/${f}`);
    for (const r of raw) {
      if (r && typeof r === "object") {
        const t = r as Record<string, unknown>;
        if (typeof t.phase === "string" && VALID_PHASES.has(t.phase as TaskPhase)
          && typeof t.id === "string" && typeof t.title === "string") {
          tasks.push({
            phase: t.phase as TaskPhase,
            run_id: asString(t.run_id),
            branch: asString(t.branch),
            commit: asString(t.commit),
            id: asString(t.id),
            priority: (typeof t.priority === "string" && VALID_PRIORITIES.has(t.priority as TaskPriority))
              ? t.priority as TaskPriority : "P2",
            component: asString(t.component),
            files: asStringArray(t.files),
            effort_human: asString(t.effort_human, "?"),
            effort_cc: asString(t.effort_cc, "?"),
            title: asString(t.title),
            source_finding: asString(t.source_finding),
            verify: asString(t.verify),
          });
        }
      }
    }
  }
  if (tasks.length === 0) {
    return "_No tasks emitted from any review phase._";
  }

  // 去重:component + sorted(files) + title 完全相同即视为重复,只留首条
  const seen = new Set<string>();
  const deduped: ImplementationTask[] = [];
  for (const t of tasks) {
    const key = dedupKey(t);
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(t);
    }
  }

  // 排序:优先级 → phase
  deduped.sort((a, b) => {
    const pa = PRIORITY_ORDER[a.priority] ?? 9;
    const pb = PRIORITY_ORDER[b.priority] ?? 9;
    if (pa !== pb) {return pa - pb;}
    return (PHASE_ORDER[a.phase] ?? 9) - (PHASE_ORDER[b.phase] ?? 9);
  });

  const lines = [
    "## Implementation Tasks",
    "",
    "Synthesized from review findings. Each task derives from a specific finding.",
    "Run with Claude Code or Codex; checkbox as you ship.",
    "",
  ];
  for (const t of deduped) {
    lines.push(
      `- [ ] **${t.id} (${t.priority}, human: ~${t.effort_human} / CC: ~${t.effort_cc})** — ${t.component} — ${t.title}`,
    );
    lines.push(`  - Surfaced by: ${t.phase} — ${t.source_finding}`);
    lines.push(`  - Files: ${t.files.join(", ")}`);
    lines.push(`  - Verify: ${t.verify}`);
  }
  lines.push("");
  return lines.join("\n");
}

/** 跑一个子命令,写结果到 stdout/stderr,返回退出码。 */
function dispatch(cmd: string): number {
  switch (cmd) {
    case "emit": {
      const planDirPath = process.argv[3] ?? "";
      const phase = process.argv[4] ?? "";
      const raw = process.argv[5] ?? "";
      let record: unknown;
      try {
        record = JSON.parse(raw);
      } catch {
        process.stderr.write("tasks emit: invalid JSON\n");
        return 1;
      }
      if (record === null || typeof record !== "object") {
        process.stderr.write("tasks emit: record must be a JSON object\n");
        return 1;
      }
      try {
        emitTask(planDirPath, phase, record as Record<string, unknown>);
      } catch (e) {
        process.stderr.write(`tasks emit: ${(e as Error).message}\n`);
        return 1;
      }
      return 0;
    }
    case "aggregate": {
      const planDirPath = process.argv[3] ?? "";
      process.stdout.write(aggregateTasks(planDirPath));
      return 0;
    }
    default: {
      process.stderr.write(`tasks: unknown subcommand "${cmd}" (emit|aggregate)\n`);
      return 1;
    }
  }
}

function main(): void {
  process.exit(dispatch(process.argv[2] ?? ""));
}

if (import.meta.main) {
  main();
}
