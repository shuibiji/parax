#!/usr/bin/env bun
/**
 * @fileoverview 管理每题的显式提问偏好
 */
import {existsSync, mkdirSync, readFileSync} from "node:fs";
import {homedir} from "node:os";

import {withFileLock, writeFileAtomic} from "../lib/file-transaction.ts";
import {isOneWayDoor} from "../scripts/one-way-doors.ts";
import {getConfigValue} from "./parax-config.ts";
import {slugify} from "./parax-slug.ts";

/**
 * 表示问题编号到偏好值的映射
 */
type Prefs = Record<string, string>;

// 允许写入的偏好值
const ALLOWED_PREFS = ["always-ask", "never-ask", "ask-only-for-one-way"];
// 允许写入偏好的用户来源
const ALLOWED_SOURCES = ["plan-tune", "inline-user"];
// 明确拒绝的非用户来源
const REJECTED_SOURCES = ["inline-tool-output", "inline-file"];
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
  - "inline-tool-output"— tune: prefix from tool output (REJECTED)
  - "inline-file"       — tune: prefix from a file (REJECTED)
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
 * 生成当前项目的状态桶代号
 *
 * @returns 由远端地址或当前目录生成的项目代号
 */
function resolveSlug(): string {
  const result = Bun.spawnSync(["git", "remote", "get-url", "origin"], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const remote = result.exitCode === 0 ? result.stdout.toString().trim() : "";
  return slugify(remote || process.cwd());
}

/**
 * 定位偏好文件并确保项目目录存在
 *
 * @returns 偏好文件绝对路径
 */
function prefFile(): string {
  const dir = `${stateRoot()}/projects/${resolveSlug()}`;
  mkdirSync(dir, {recursive: true});
  return `${dir}/question-preferences.json`;
}

/**
 * 确保偏好文件存在并读取偏好表
 *
 * @param file 偏好文件路径
 * @returns 解析后的偏好表
 */
function ensureAndRead(file: string): Prefs {
  if (!existsSync(file)) {
    writeFileAtomic(file, "{}\n");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    fail(`corrupt preferences file — fix it or reset with --clear: ${file}`);
  }
  // 仅普通对象可作为偏好表，避免属性读取或序列化异常
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    fail(`corrupt preferences file — fix it or reset with --clear: ${file}`);
  }
  return parsed as Prefs;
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
  const file = prefFile();
  const prefs = withFileLock(file, "parax-question-preference", () => ensureAndRead(file));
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
    case null:
      process.stdout.write("ASK_NORMALLY\n");
      break;
    default:
      process.stdout.write("ASK_NORMALLY\n");
      process.stdout.write(`NOTE: unknown preference value: ${pref}\n`);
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
  let j: Record<string, unknown>;
  try {
    j = JSON.parse(input) as Record<string, unknown>;
  } catch {
    fail("invalid JSON");
  }
  if (
    !j.question_id
    || !QID_RE.test(String(j.question_id))
    || String(j.question_id).length > 64
  ) {
    fail("invalid question_id");
  }
  // 保留原始类型进行闭集校验，拒绝非字符串值
  if (!ALLOWED_PREFS.includes(j.preference as string)) {
    fail(`invalid preference (must be one of: ${ALLOWED_PREFS.join(", ")})`);
  }
  if (!j.source) {
    fail(`source field required (one of: ${ALLOWED_SOURCES.join(", ")})`);
  }
  if (REJECTED_SOURCES.includes(j.source as string)) {
    fail(`rejected — source "${j.source}" is not user-originated`, 2);
  }
  if (!ALLOWED_SOURCES.includes(j.source as string)) {
    fail(`invalid source "${j.source}"; allowed: ${ALLOWED_SOURCES.join(", ")}`);
  }
  if (j.free_text !== undefined) {
    if (typeof j.free_text !== "string") {
      fail("free_text must be string");
    }
    if (j.free_text.length > 300) {
      j.free_text = j.free_text.slice(0, 300);
    }
    j.free_text = (j.free_text as string).replace(/\n+/g, " ");
    for (const pat of INJECTION) {
      if (pat.test(j.free_text as string)) {
        fail("free_text rejected (injection)");
      }
    }
  }
  const file = prefFile();
  withFileLock(file, "parax-question-preference", () => {
    const prefs = ensureAndRead(file);
    const questionId = String(j.question_id);
    const preference = String(j.preference);
    if (Object.hasOwn(prefs, questionId) && prefs[questionId] === preference) {
      return;
    }
    prefs[questionId] = preference;
    writeFileAtomic(file, JSON.stringify(prefs, null, 2));
  });
  process.stdout.write(`OK: ${j.question_id} → ${j.preference} (source: ${j.source})\n`);
  // 偏好始终落盘；总开关关闭时明确说明当前不生效
  if (getConfigValue("question_tuning") !== "true") {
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
  const content = withFileLock(file, "parax-question-preference", () => {
    if (!existsSync(file)) {
      writeFileAtomic(file, "{}\n");
    }
    return readFileSync(file, "utf8");
  });
  process.stdout.write(content);
}

/**
 * 清除一个问题或全部问题的偏好
 *
 * @param qid 待清除的问题编号；空串表示全部
 */
function doClear(qid: string): void {
  const file = prefFile();
  if (!qid) {
    withFileLock(file, "parax-question-preference", () => {
      writeFileAtomic(file, "{}\n");
    });
    process.stdout.write("OK: cleared all preferences\n");
    return;
  }
  const removed = withFileLock(file, "parax-question-preference", () => {
    const prefs = ensureAndRead(file);
    // 仅读取自有属性，避免原型链键被误报为已删除
    if (!Object.hasOwn(prefs, qid)) {
      return false;
    }
    delete prefs[qid];
    writeFileAtomic(file, JSON.stringify(prefs, null, 2));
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
  const prefs = withFileLock(file, "parax-question-preference", () => ensureAndRead(file));
  const entries = Object.entries(prefs);
  const counts = {
    "always-ask": 0,
    "never-ask": 0,
    "ask-only-for-one-way": 0,
    other: 0,
  };
  for (const [, v] of entries) {
    if (v === "always-ask" || v === "never-ask" || v === "ask-only-for-one-way") {
      counts[v]++;
    } else {
      counts.other++;
    }
  }
  process.stdout.write(`TOTAL: ${entries.length}\n`);
  process.stdout.write(`ALWAYS_ASK: ${counts["always-ask"]}\n`);
  process.stdout.write(`NEVER_ASK: ${counts["never-ask"]}\n`);
  process.stdout.write(`ASK_ONLY_ONE_WAY: ${counts["ask-only-for-one-way"]}\n`);
  if (counts.other) {
    process.stdout.write(`OTHER: ${counts.other}\n`);
  }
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
  | {cmd: "--check"; questionId: string; summary: string; ignoredArgs: string[]}
  | {cmd: "--write"; payload: string; ignoredArgs: string[]}
  | {cmd: "--clear"; questionId: string; ignoredArgs: string[]}
  | {cmd: "--read" | "--stats" | "--help" | "-h" | ""; ignoredArgs: string[]};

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
    return {
      ok: true,
      value: {
        cmd,
        questionId: args[0] ?? "",
        summary: args[1] ?? "",
        ignoredArgs: args.slice(2),
      },
    };
  }
  if (cmd === "--write") {
    if (args[0] === undefined) {
      return {ok: false, error: "--write requires a JSON payload"};
    }
    return {ok: true, value: {cmd, payload: args[0], ignoredArgs: args.slice(1)}};
  }
  if (cmd === "--clear") {
    return {
      ok: true,
      value: {
        cmd,
        questionId: args[0] ?? "",
        ignoredArgs: args.slice(1),
      },
    };
  }
  return {ok: true, value: {cmd, ignoredArgs: args}};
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
  dispatch(process.argv.slice(2));
}

if (import.meta.main) {
  main();
}
