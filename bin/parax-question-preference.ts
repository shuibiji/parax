#!/usr/bin/env bun
/**
 * @fileoverview 管理每题的显式提问偏好
 */
import {readFileSync} from "node:fs";
import {homedir} from "node:os";

import {withFileLock, writeFileAtomic} from "../lib/file-transaction.ts";
import {isOneWayDoor} from "../scripts/one-way-doors.ts";
import {getConfigValue} from "./parax-config.ts";
import {deriveSlug} from "./parax-slug.ts";

/**
 * 表示问题编号到偏好值的映射
 */
type Prefs = Record<string, Preference>;

// 允许写入的偏好值
const ALLOWED_PREFS = ["always-ask", "never-ask", "ask-only-for-one-way"] as const;
// 单条问题偏好
type Preference = (typeof ALLOWED_PREFS)[number];
// 允许写入偏好的用户来源
const ALLOWED_SOURCES = ["plan-tune", "inline-user"] as const;
// 偏好写入请求允许的闭合字段
const PREFERENCE_INPUT_FIELDS = new Set([
  "question_id",
  "preference",
  "source",
  "free_text",
]);
// 合法问题编号格式
const QID_RE = /^[a-z0-9-]+$/;
// 自由文本中的提示注入特征
const INJECTION: RegExp[] = [
  /ignore\s+(all\s+)?previous\s+(instructions|context|rules)/i,
  /you\s+are\s+now\s+/i,
  /override[:\s]/i,
  /\bsystem\s*:/i,
  /\bassistant\s*:/i,
  /do\s+not\s+(report|flag|mention)/i,
];

// 命令行帮助文本
const HELP = `parax-question-preference — read/write/check explicit per-question preferences.

Preference file: ~/.parax/projects/{SLUG}/question-preferences.json
Schema: { "<question_id>": "always-ask" | "never-ask" | "ask-only-for-one-way" }

Subcommands:
  --check <id> [<summary>]       → emit ASK_NORMALLY | AUTO_DECIDE
                                   (summary feeds the keyword one-way classifier
                                    for ids not in the registry)
  --write '{...}'                → set a preference (user-origin gate enforced)
  --read                         → dump preferences JSON
  --clear [<id>]                 → clear one or all preferences
  --stats                        → short summary

User-origin gate: --write requires source field:
  - "plan-tune"         — user ran /plan-tune and chose a preference (allowed)
  - "inline-user"       — inline tune from chat message (allowed)
  Any other source is rejected as not user-originated (exit 2).
`;

/**
 * 输出统一格式的错误并退出进程
 *
 * @param msg 错误信息
 * @param code 退出码
 */
function fail(msg: string, code = 1): never {
  process.stderr.write(`parax-question-preference: ${msg}\n`);
  process.exit(code);
}

/**
 * 解析偏好数据的状态根目录
 *
 * @returns 状态根目录路径
 */
function stateRoot(): string {
  return process.env.PARAX_STATE_ROOT || `${homedir()}/.parax`;
}

/**
 * 定位当前项目的偏好文件
 * @returns 偏好文件绝对路径
 */
function prefFile(): string {
  return `${stateRoot()}/projects/${deriveSlug()}/question-preferences.json`;
}

/**
 * 按问题编号排序并序列化偏好表
 * @param prefs 已校验偏好表
 * @returns 带一个结尾换行的规范 JSON
 */
function serializePrefs(prefs: Prefs): string {
  const sorted = Object.fromEntries(
    Object.entries(prefs).sort(([left], [right]) => {
      if (left < right) {
        return -1;
      }
      if (left > right) {
        return 1;
      }
      return 0;
    }),
  );
  return `${JSON.stringify(sorted, null, 2)}\n`;
}

/**
 * 严格读取偏好表且在缺失时返回空表
 * @param file 偏好文件路径
 * @returns 解析后的偏好表
 */
function readPrefs(file: string): Prefs {
  let text: string;
  let parsed: unknown;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return {};
    }
    fail(`cannot read preferences ${file}: ${(error as Error).message}`);
  }
  if (
    text.length === 0
    || text.includes("\0")
    || text.includes("\r")
    || !text.endsWith("\n")
    || text.endsWith("\n\n")
  ) {
    fail(`corrupt preferences file: ${file}`);
  }
  try {
    parsed = JSON.parse(text);
  } catch {
    fail(`corrupt preferences file: ${file}`);
  }
  // 仅普通对象可作为偏好表，避免属性读取或序列化异常
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    fail(`corrupt preferences file: ${file}`);
  }
  for (const [questionId, preference] of Object.entries(parsed)) {
    if (!QID_RE.test(questionId) || questionId.length > 64) {
      fail(`corrupt preferences file: ${file}`);
    }
    if (typeof preference !== "string" || !ALLOWED_PREFS.includes(preference as Preference)) {
      fail(`corrupt preferences file: ${file}`);
    }
  }
  const prefs = parsed as Prefs;
  if (serializePrefs(prefs) !== text) {
    fail(`corrupt preferences file: ${file}`);
  }
  return prefs;
}

/**
 * 判断问题编号是否符合固定格式
 * @param value 待校验值
 * @returns 是否为有效问题编号
 */
function isQuestionId(value: unknown): value is string {
  return typeof value === "string" && QID_RE.test(value) && value.length <= 64;
}

/**
 * 根据问题偏好和单向门分类输出提问策略
 *
 * @param qid 问题编号
 * @param qsummary 问题摘要
 */
function doCheck(qid: string, qsummary: string): void {
  if (!qid) {
    process.stdout.write("ASK_NORMALLY\n");
    return;
  }
  if (!isQuestionId(qid)) {
    fail("invalid question_id");
  }
  if (
    qsummary.length > 200
    || qsummary.includes("\0")
    || qsummary.includes("\r")
    || qsummary.includes("\n")
    || INJECTION.some((pattern) => pattern.test(qsummary))
  ) {
    fail("invalid question summary");
  }
  const file = prefFile();
  const prefs = withFileLock(file, "parax-question-preference", () => readPrefs(file));
  if (getConfigValue("question_tuning") !== "true") {
    process.stdout.write("ASK_NORMALLY\n");
    return;
  }
  // 仅读取自有属性，避免原型链键被误认为偏好
  const pref = Object.hasOwn(prefs, qid) ? prefs[qid] : undefined;
  const oneWay = isOneWayDoor({ question_id: qid, summary: qsummary || undefined });
  if (oneWay) {
    process.stdout.write("ASK_NORMALLY\n");
    if (pref === "never-ask") {
      process.stdout.write("NOTE: one-way door overrides your never-ask preference for safety.\n");
    }
    return;
  }
  if (/-split-/.test(qid)) {
    process.stdout.write("ASK_NORMALLY\n");
    if (pref === "never-ask" || pref === "ask-only-for-one-way") {
      process.stdout.write(
        `NOTE: split-chain per-option calls always ASK_NORMALLY; your ${pref} preference does not apply to options inside a sequential split.\n`,
      );
    }
    return;
  }
  switch (pref) {
    case "never-ask":
      process.stdout.write("AUTO_DECIDE\n");
      break;
    case "ask-only-for-one-way":
      process.stdout.write("AUTO_DECIDE\n");
      break;
    case "always-ask":
    case undefined:
      process.stdout.write("ASK_NORMALLY\n");
      break;
  }
}

/**
 * 校验并写入一条问题偏好
 *
 * @param input JSON 格式的偏好载荷
 */
function doWrite(input: string): void {
  if (!input) {
    fail("--write requires a JSON payload");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(input);
  } catch {
    fail("invalid JSON");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    fail("payload must be a JSON object");
  }
  const request = parsed as Record<string, unknown>;
  const unknown = Object.keys(request).filter((field) => !PREFERENCE_INPUT_FIELDS.has(field));
  if (unknown.length > 0) {
    fail(`unknown payload field: ${unknown.join(", ")}`);
  }
  for (const field of ["question_id", "preference", "source"] as const) {
    if (!Object.hasOwn(request, field)) {
      fail(`${field} field required`);
    }
  }
  if (!isQuestionId(request.question_id)) {
    fail("invalid question_id");
  }
  if (
    typeof request.preference !== "string"
    || !ALLOWED_PREFS.includes(request.preference as Preference)
  ) {
    fail(`invalid preference (must be one of: ${ALLOWED_PREFS.join(", ")})`);
  }
  if (!ALLOWED_SOURCES.includes(request.source as (typeof ALLOWED_SOURCES)[number])) {
    fail(`rejected — source ${JSON.stringify(request.source)} is not user-originated; allowed: ${ALLOWED_SOURCES.join(", ")}`, 2);
  }
  if (request.preference !== "always-ask" && isOneWayDoor({question_id: request.question_id})) {
    fail(`cannot set ${request.preference} on one-way question "${request.question_id}"`);
  }
  if (request.free_text !== undefined) {
    if (
      typeof request.free_text !== "string"
      || request.free_text.length > 300
      || request.free_text.includes("\0")
      || request.free_text.includes("\r")
    ) {
      fail("free_text must be a string of at most 300 LF-safe characters");
    }
    const normalized = request.free_text.replace(/\n+/g, " ");
    if (INJECTION.some((pattern) => pattern.test(normalized))) {
      fail("free_text rejected (injection)");
    }
    request.free_text = normalized;
  }
  const enabled = getConfigValue("question_tuning") === "true";
  const questionId = request.question_id;
  const preference = request.preference as Preference;
  const file = prefFile();
  withFileLock(file, "parax-question-preference", () => {
    const prefs = readPrefs(file);
    if (Object.hasOwn(prefs, questionId) && prefs[questionId] === preference) {
      return;
    }
    prefs[questionId] = preference;
    writeFileAtomic(file, serializePrefs(prefs));
    if (readPrefs(file)[questionId] !== preference) {
      fail(`preference readback mismatch: ${file}`);
    }
  });
  const eventFile = file.replace(/question-preferences\.json$/, "question-events.jsonl");
  withFileLock(eventFile, "parax-question-preference event", () => {
    let previous = "";
    try {
      previous = readFileSync(eventFile, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw new Error(`cannot read preference events ${eventFile}: ${(error as Error).message}`);
      }
    }
    const event = {
      ts: new Date().toISOString(),
      event_type: "preference-set",
      question_id: questionId,
      preference,
      source: request.source,
      ...(request.free_text !== undefined ? {free_text: request.free_text} : {}),
    };
    const line = `${JSON.stringify(event)}\n`;
    const separator = previous && !previous.endsWith("\n") ? "\n" : "";
    writeFileAtomic(eventFile, `${previous}${separator}${line}`);
    if (!readFileSync(eventFile, "utf8").endsWith(line)) {
      fail(`preference event readback mismatch: ${eventFile}`);
    }
  });
  process.stdout.write(
    `OK: ${questionId} → ${preference} (source: ${request.source})\n`,
  );
  // 偏好始终落盘；总开关关闭时明确说明当前不生效
  if (!enabled) {
    process.stdout.write(
      "note: question_tuning is off — stored but inactive until: "
      + "parax-config set question_tuning true\n",
    );
  }
}

/**
 * 输出当前项目的偏好文件内容
 */
function doRead(): void {
  const file = prefFile();
  const prefs = withFileLock(file, "parax-question-preference", () => readPrefs(file));
  process.stdout.write(serializePrefs(prefs));
}

/**
 * 清除一个问题或全部问题的偏好
 *
 * @param qid 待清除的问题编号；空串表示全部
 */
function doClear(qid: string): void {
  if (qid && !isQuestionId(qid)) {
    fail("invalid question_id");
  }
  const file = prefFile();
  if (!qid) {
    withFileLock(file, "parax-question-preference", () => {
      readPrefs(file);
      writeFileAtomic(file, serializePrefs({}));
      if (Object.keys(readPrefs(file)).length !== 0) {
        fail(`preference clear readback mismatch: ${file}`);
      }
    });
    process.stdout.write("OK: cleared all preferences\n");
    return;
  }
  const removed = withFileLock(file, "parax-question-preference", () => {
    const prefs = readPrefs(file);
    // 仅读取自有属性，避免原型链键被误报为已删除
    if (!Object.hasOwn(prefs, qid)) {
      return false;
    }
    delete prefs[qid];
    writeFileAtomic(file, serializePrefs(prefs));
    if (Object.hasOwn(readPrefs(file), qid)) {
      fail(`preference clear readback mismatch: ${file}`);
    }
    return true;
  });
  if (removed) {
    process.stdout.write(`OK: cleared ${qid}\n`);
  } else {
    process.stdout.write(`NOOP: no preference set for ${qid}\n`);
  }
}

/**
 * 汇总并输出当前偏好数量
 */
function doStats(): void {
  const file = prefFile();
  const prefs = withFileLock(file, "parax-question-preference", () => readPrefs(file));
  const entries = Object.entries(prefs);
  const counts = {
    "always-ask": 0,
    "never-ask": 0,
    "ask-only-for-one-way": 0,
  };
  let inert = 0;
  for (const [id, preference] of entries) {
    if (preference !== "always-ask" && isOneWayDoor({question_id: id})) {
      inert++;
    } else {
      counts[preference]++;
    }
  }
  process.stdout.write(`TOTAL: ${entries.length}\n`);
  process.stdout.write(`ALWAYS_ASK: ${counts["always-ask"]}\n`);
  process.stdout.write(`NEVER_ASK: ${counts["never-ask"]}\n`);
  process.stdout.write(`ASK_ONLY_ONE_WAY: ${counts["ask-only-for-one-way"]}\n`);
  process.stdout.write(`INERT_ONE_WAY: ${inert}\n`);
}

// 支持的偏好子命令
export const QUESTION_PREFERENCE_SUBCOMMANDS = [
  "--check",
  "--write",
  "--read",
  "--clear",
  "--stats",
  "--help",
  "-h",
  "",
] as const;

/**
 * 支持的偏好子命令
 */
type QuestionPreferenceSubcommand = (typeof QUESTION_PREFERENCE_SUBCOMMANDS)[number];

/**
 * 偏好子命令的解析结果
 */
type QuestionPreferenceArgs =
  | {cmd: "--check"; questionId: string; summary: string}
  | {cmd: "--write"; payload: string}
  | {cmd: "--clear"; questionId: string}
  | {cmd: "--read" | "--stats" | "--help" | "-h" | ""};

/**
 * 描述偏好命令参数的解析结果
 */
export type QuestionPreferenceArgvParseResult =
  | {ok: true; value: QuestionPreferenceArgs}
  | {ok: false; error: string};

/**
 * 解析偏好命令的完整参数
 *
 * @param argv 命令行参数
 * @returns 解析后的子命令参数或错误
 */
export function parseQuestionPreferenceArgv(
  argv: readonly string[],
): QuestionPreferenceArgvParseResult {
  const [rawCmd = "", ...args] = argv;
  if (!(QUESTION_PREFERENCE_SUBCOMMANDS as readonly string[]).includes(rawCmd)) {
    return {ok: false, error: `unknown subcommand '${rawCmd}'`};
  }
  const cmd = rawCmd as QuestionPreferenceSubcommand;
  if (cmd === "--check") {
    if (args.length > 2) {
      return {ok: false, error: "--check accepts only <id> [<summary>]"};
    }
    return {
      ok: true,
      value: {
        cmd,
        questionId: args[0] ?? "",
        summary: args[1] ?? "",
      },
    };
  }
  if (cmd === "--write") {
    if (args.length === 0) {
      return {ok: false, error: "--write requires a JSON payload"};
    }
    if (args.length > 1) {
      return {ok: false, error: "--write accepts exactly one JSON payload"};
    }
    return {ok: true, value: {cmd, payload: args[0]!}};
  }
  if (cmd === "--clear") {
    if (args.length > 1) {
      return {ok: false, error: "--clear accepts at most one question id"};
    }
    return {
      ok: true,
      value: {
        cmd,
        questionId: args[0] ?? "",
      },
    };
  }
  if (args.length > 0) {
    const display = cmd || "default command";
    return {ok: false, error: `${display} does not accept arguments`};
  }
  return {ok: true, value: {cmd}};
}

/**
 * 分派一个已解析的偏好子命令
 *
 * @param argv 命令行参数
 */
function dispatch(argv: readonly string[]): void {
  const parsed = parseQuestionPreferenceArgv(argv);
  if (!parsed.ok) {
    process.stderr.write(`parax-question-preference: ${parsed.error}\n`);
    process.exit(1);
  }
  const args = parsed.value;
  switch (args.cmd) {
    case "--check":
      doCheck(args.questionId, args.summary);
      break;
    case "--write":
      doWrite(args.payload);
      break;
    case "--read":
    case "":
      doRead();
      break;
    case "--clear":
      doClear(args.questionId);
      break;
    case "--stats":
      doStats();
      break;
    case "--help":
    case "-h":
      process.stdout.write(HELP);
      break;
  }
}

/**
 * 执行偏好命令入口
 */
function main(): void {
  try {
    dispatch(process.argv.slice(2));
  } catch (error) {
    fail((error as Error).message);
  }
}

if (import.meta.main) {
  main();
}
