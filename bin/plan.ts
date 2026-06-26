/**
 * @fileoverview plan 阶段命令入口(多命令分发,兼容旧调用路径)。
 * 核心逻辑在 lib/plan-core.ts;各子命令有独立入口(plan-init/plan-questions 等),
 * 此文件保留向后兼容,逐步迁移调用方到独立命令后退役。
 * 用法: bun plan.ts <cmd> ...
 */
import { readFileSync } from "node:fs";
import { createPlan, getLatestPlanId, latestPlanForBranch, readPlanDirNames, planSubstanceHash, PLAN_SECTIONS } from "../lib/plan-core.ts";
import { isPlanId, sanitizeBranch, planBranch } from "../lib/project-paths.ts";
import { getTimestamp } from "../lib/plan-timestamp.ts";
import { readFileOrExit } from "../lib/file-io.ts";

export { PlanIdParts, buildPlanId, PLAN_SECTIONS, getLatestPlanId, latestPlanForBranch, planSubstanceHash, createPlan } from "../lib/plan-core.ts";

/** 诊断问题池子:挑跟这次活儿相关的角度问,不沾边的跳过。 */
const DIAGNOSTIC_QUESTIONS = `## Diagnostic Questions

A pool of angles — ask the ones that matter for THIS work, drop the rest. One question at a
time, in a sensible order; never recite as a checklist. Each angle's bracket tag is its
trigger: if it doesn't apply to this work, skip it.

Q — Should this be done at all? What is the concrete pain? [always]
  🟢 Pass: points to a concrete source — issue / user feedback / log line / data / a real code smell; can name the cost of NOT doing it (for a bug, quantify the harm happening now: scope / frequency / severity)
  🔴 Red flag: "feels like we should" / "the code is messy" / "someone mentioned it" / "happens occasionally, probably fine"

Q — What exactly, and what is explicitly OUT? [always]
  🟢 Pass: concrete behaviour/scope PLUS an explicit non-goal (what this round will NOT touch)
  🔴 Red flag: "build an X system" (vague) / states scope but draws no boundary

Q — Is the bug real, and can you reproduce it? [fixing a bug — web search for known issues]
  🟢 Pass: has repro steps / logs / a stack trace; checked whether it is a known or already-fixed issue
  🔴 Red flag: "a user said it's broken" with no reproduction

Q — Where is the root cause? [fixing a bug]
  🟢 Pass: located to file:line with the trigger chain (ask "why" until the root, not the symptom)
  🔴 Red flag: "let me just add a null check and see"

Q — Has anyone solved this already? [opening a new capability — web search]
  🟢 Pass: searched; lists existing libraries / patterns / prior art, each with a source
  🔴 Red flag: jumps to "I'll write my own" without looking

Q — Adopt an existing solution, or build your own? [when a real alternative exists]
  🟢 Pass: picks one explicitly, with a reason
  🔴 Red flag: defaults to building without comparing

Q — If building your own, why is it better? [choosing to build — web verify]
  🟢 Pass: names the specific shortcoming of the mature option AND how yours fixes it
  🔴 Red flag: "simpler" / "fits us better" with no evidence

Q — Is there test coverage protecting what you will touch? [changing existing code]
  🟢 Pass: tests cover this area, runnable and green — a real safety net exists
  🔴 Red flag: wants to change battle-tested code with no tests (solid tests are the precondition for safe change)

Q — Target structure + steps, and how do you keep it behaviour-preserving? [restructuring]
  🟢 Pass: a clear target shape AND an incremental step plan AND leans on tests, adding no new functionality mid-way
  🔴 Red flag: "I'll restructure as I go" / sneaks in logic changes along the way

Q — Blast radius + red lines. [always]
  🟢 Pass: lists callers/modules affected (codegraph) AND names what must NOT change
  🔴 Red flag: "just this one spot, nothing else" / "internal only"`;

function dispatch(cmd: string): number {
  switch (cmd) {
    case "questions": {
      process.stdout.write(`${DIAGNOSTIC_QUESTIONS}\n`);
      return 0;
    }
    case "init": {
      const r = createPlan(process.argv[3] ?? "", process.argv[4] ?? "", process.argv[5] ?? process.env["USER"] ?? "", process.argv[6]);
      if ("error" in r) { process.stderr.write(`plan init: ${r.error}\n`); return 1; }
      process.stdout.write(r.id);
      return 0;
    }
    case "substance-hash": {
      process.stdout.write(planSubstanceHash(readFileOrExit(process.argv[3] ?? "", "plan substance-hash")));
      return 0;
    }
    case "current": {
      const slug = process.argv[3] ?? "";
      const rawBranch = (process.argv[4] ?? "").trim();
      if (!slug) { process.stderr.write("plan current: usage: plan.ts current <slug> [branch]\n"); return 1; }
      if (!rawBranch) { process.stdout.write(""); return 0; }
      process.stdout.write(latestPlanForBranch(readPlanDirNames(slug), sanitizeBranch(rawBranch)) ?? "");
      return 0;
    }
    case "list": {
      const slug = process.argv[3] ?? "";
      const rawBranch = (process.argv[4] ?? "").trim();
      if (!slug) { process.stderr.write("plan list: usage: plan.ts list <slug> [branch]\n"); return 1; }
      if (!rawBranch) { process.stdout.write(""); return 0; }
      const branch = sanitizeBranch(rawBranch);
      process.stdout.write(readPlanDirNames(slug).filter(isPlanId).filter((n) => planBranch(n) === branch).sort((a, b) => b.slice(-15).localeCompare(a.slice(-15))).join("\n"));
      return 0;
    }
    default: {
      process.stderr.write(`plan: unknown subcommand "${cmd}" (questions|init|substance-hash|current|list)\n`);
      return 1;
    }
  }
}

function main(): void { process.exit(dispatch(process.argv[2] ?? "")); }
if (import.meta.main) { main(); }
