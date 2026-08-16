#!/usr/bin/env bun
/**
 * @fileoverview 把一次 AskUserQuestion 事件校验后追加进项目提问日志(question-log.jsonl)。
 * 全字段校验 + 注入过滤。有 question_event_id 时跨来源扫描完整日志去重；
 * 没有时按 source+tool_use_id 扫最近 100 行。仅追加，不改写。
 * 校验失败一律 stderr 报错 + exit 1;去重命中打印提示 + exit 0(不重复落盘)。
 * 用法: bun parax-question-log.ts '<JSON payload>'
 */
import { existsSync, readFileSync, mkdirSync, appendFileSync } from "node:fs";
import { homedir } from "node:os";
import { hasInjection } from "../lib/jsonl-store.ts";
import { withFileLock } from "../lib/file-transaction.ts";
import { slugify } from "./parax-slug.ts";

/** 落盘记录:原样透传的用户字段 + 本脚本补齐的 source/followed_recommendation/ts。 */
type LogRecord = Record<string, unknown>;

const ALLOWED_SOURCES = [
    "agent",
    "hook",
    "auq-other",
    "auto-decided",
    "codex-import-marker",
    "codex-import-pattern",
];
const ALLOWED_CATEGORIES = ["approval", "clarification", "routing", "cherry-pick", "feedback-loop"];
const ALLOWED_DOORS = ["one-way", "two-way"];
const KEBAB = /^[a-z0-9-]+$/;
const QUESTION_EVENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** 校验失败:统一前缀 stderr,退出码 1。返回类型 never 让 TS 知道其后代码不可达。 */
function fail(msg: string): never {
  process.stderr.write(`parax-question-log: ${msg}\n`);
  process.exit(1);
}

/** 数据总目录:测试可用 PARAX_STATE_ROOT 覆盖,否则回落 ~/.parax。 */
function stateRoot(): string {
  return process.env.PARAX_STATE_ROOT || `${homedir()}/.parax`;
}

/** 项目桶代号:git 远端地址优先,取不到用当前目录,再过 slugify。与偏好 CLI / hook 同源。 */
function resolveSlug(): string {
  const r = Bun.spawnSync(["git", "remote", "get-url", "origin"], { stdout: "pipe", stderr: "pipe" });
  const remote = r.exitCode === 0 ? r.stdout.toString().trim() : "";
  return slugify(remote || process.cwd());
}

/** 剥掉选项标签尾部的 (recommended) 再比较:用户点的是带尾巴的原文,recommended 存的是净名。 */
function stripRec(s: unknown): string {
  return String(s).replace(/\(recommended\)\s*$/i, "").trim();
}

/**
 * 有 question_event_id 时跨来源扫描完整日志;否则沿用最近 100 行的
 * source + tool_use_id 去重。完整扫描保证补录隔很久运行也能认出同一次提问。
 */
function isDuplicate(
  logFile: string,
  source: string,
  toolUseId: unknown,
  questionEventId: unknown,
): boolean {
  if (!questionEventId && !toolUseId) {
    return false;
  }
  if (!existsSync(logFile)) {
    return false;
  }
  let lines: string[];
  try {
    lines = readFileSync(logFile, "utf8").trim().split("\n");
    if (!questionEventId) {
      lines = lines.slice(-100);
    }
  } catch {
    return false;
  }
  const wantTool = toolUseId ? `${source}:${toolUseId}` : "";
  for (const ln of lines) {
    try {
      const p = JSON.parse(ln) as Record<string, unknown>;
      if (questionEventId && p.question_event_id === questionEventId) {
        return true;
      }
      if (wantTool && p.source && p.tool_use_id && `${p.source}:${p.tool_use_id}` === wantTool) {
        return true;
      }
    } catch {
      // 坏行跳过,不影响去重判定
    }
  }
  return false;
}

/** 逐字段校验并就地规整(截断/去换行),字段落盘顺序沿用原 payload 的键序。 */
function validate(j: LogRecord): LogRecord {
  if (!j.skill || !KEBAB.test(String(j.skill))) {
    fail("invalid skill, must be kebab-case");
  }
  if (!j.question_id || !KEBAB.test(String(j.question_id)) || String(j.question_id).length > 64) {
    fail("invalid question_id, must be kebab-case <=64 chars");
  }
  // 闭集校验用身份比较,不做 String() 归一:数组/对象等非字符串必须拒,不能被 coerce 混过
  if (j.source !== undefined) {
    if (!ALLOWED_SOURCES.includes(j.source as string)) {
      fail("invalid source");
    }
  } else {
    j.source = "agent";
  }
  if (j.tool_use_id !== undefined) {
    if (typeof j.tool_use_id !== "string" || j.tool_use_id.length > 128) {
      fail("tool_use_id must be string <=128 chars");
    }
  }
  if (j.question_event_id !== undefined) {
    if (typeof j.question_event_id !== "string" || !QUESTION_EVENT_ID.test(j.question_event_id)) {
      fail("question_event_id must be a UUID v4");
    }
    j.question_event_id = j.question_event_id.toLowerCase();
  }
  if (j.free_text !== undefined) {
    if (typeof j.free_text !== "string") {
      fail("free_text must be string");
    }
    if (j.free_text.length > 300) {
      j.free_text = j.free_text.slice(0, 300);
    }
    j.free_text = (j.free_text as string).replace(/\n+/g, " ");
  }
  if (typeof j.question_summary !== "string" || !j.question_summary.length) {
    fail("question_summary required");
  }
  if ((j.question_summary as string).length > 200) {
    j.question_summary = (j.question_summary as string).slice(0, 200);
  }
  if ((j.question_summary as string).includes("\n")) {
    j.question_summary = (j.question_summary as string).replace(/\n+/g, " ");
  }
  if (hasInjection(j.question_summary as string)) {
    fail("question_summary contains suspicious content, rejected");
  }
  if (j.category !== undefined && !ALLOWED_CATEGORIES.includes(j.category as string)) {
    fail("invalid category");
  }
  if (j.door_type !== undefined && !ALLOWED_DOORS.includes(j.door_type as string)) {
    fail("invalid door_type");
  }
  if (j.options_count !== undefined) {
    const n = Number(j.options_count);
    if (!Number.isInteger(n) || n < 1 || n > 26) {
      fail("options_count must be integer in [1, 26]");
    }
    j.options_count = n;
  }
  if (typeof j.user_choice !== "string" || !j.user_choice.length) {
    fail("user_choice required");
  }
  if ((j.user_choice as string).length > 64) {
    j.user_choice = (j.user_choice as string).slice(0, 64);
  }
  j.user_choice = (j.user_choice as string).replace(/\n+/g, " ");
  if (j.recommended !== undefined) {
    if (typeof j.recommended !== "string") {
      fail("recommended must be string");
    }
    if (j.recommended.length > 64) {
      j.recommended = j.recommended.slice(0, 64);
    }
  }
  if (j.recommended !== undefined && j.user_choice !== undefined) {
    j.followed_recommendation = stripRec(j.user_choice) === stripRec(j.recommended);
  }
  if (j.session_id !== undefined) {
    if (typeof j.session_id !== "string") {
      fail("session_id must be string");
    }
    if (j.session_id.length > 64) {
      j.session_id = j.session_id.slice(0, 64);
    }
  }
  if (!j.ts) {
    j.ts = new Date().toISOString();
  }
  return j;
}

function main(): void {
  const input = process.argv[2] ?? "";
  let j: LogRecord;
  try {
    j = JSON.parse(input) as LogRecord;
  } catch {
    fail("invalid JSON");
  }
  // JSON.parse 对 null / 数组 / 字符串 / 数字都成功,类型断言挡不住:直接进 validate
  // 会在读第一个字段时抛未捕获异常,而不是走这里统一的报错格式。
  if (typeof j !== "object" || j === null || Array.isArray(j)) {
    fail("record must be a JSON object");
  }

  const validated = validate(j);

  const slug = resolveSlug();
  const dir = `${stateRoot()}/projects/${slug}`;
  mkdirSync(dir, { recursive: true });
  const logFile = `${dir}/question-log.jsonl`;

  const duplicate = withFileLock(logFile, "parax-question-log", () => {
    if (isDuplicate(
      logFile,
      String(validated.source),
      validated.tool_use_id,
      validated.question_event_id,
    )) {
      return true;
    }
    appendFileSync(logFile, `${JSON.stringify(validated)}\n`);
    return false;
  });
  if (duplicate) {
    process.stdout.write("DEDUP: skipped (duplicate question event)\n");
  }
}

if (import.meta.main) {
  main();
}
