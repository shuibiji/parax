/**
 * @fileoverview 全局用户偏好:闭集校验 + 回落 + 读写。
 * get 取一个 key 的值(未设 → 回落默认),set 写一个 key(增量,不丢其他已设 key),
 * list 全量打印,defaults 打印默认值,is-set 查 key 是否被用户显式设过(true/false;get 的
 * 回落让散文层无法区分"未设"和"设为默认值",引导段靠这个判"要不要问")。
 * 已知键的非法存储值(绕过 set 手工改文件才会出现)读取时告警并按未设处理。
 * 用法: bun parax-config.ts [get|set|list|defaults|is-set] [key] [value]
 * 无参数且连接终端时打开交互配置；无终端时要求显式子命令。
 */
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname } from "node:path";
import { DATA_ROOT } from "./parax-slug.ts";
import type {InteractiveConfigSpec} from "../lib/interactive-prompts.ts";

interface KeySpec {
  default: string;
  values: readonly string[] | "freeform";
  label?: string;
}

/** 偏好 key 的单一真相:默认值 + 闭集；有 label 的键出现在交互配置里。 */
const CONFIG_KEYS: Record<string, KeySpec> = {
  explain_level: { default: "default", values: ["default", "terse"], label: "Answer detail" },
  routing_declined: { default: "false", values: ["true", "false"] },
  update_check: { default: "true", values: ["true", "false"], label: "Automatic update checks" },
  auto_upgrade: { default: "false", values: ["true", "false"], label: "Automatic upgrades" },
  codex_reviews: { default: "enabled", values: ["enabled", "disabled"], label: "Codex second-opinion reviews" },
  question_tuning: { default: "false", values: ["true", "false"], label: "Question tuning" },
  // 跨项目经验搜索:开了之后 /learn 的搜索会带上别的项目里**用户亲口说的**条目
  // (bin/parax-learning.ts 的 --cross-project 只放行 user-stated,别的项目的
  // 推断/观察一律不进来)。默认关 —— 让别的项目的东西流进当前项目要用户点头。
  cross_project_learnings: {
    default: "false", values: ["true", "false"], label: "Cross-project learnings",
  },
  // 自由格式路径键:ship 排号器扫兄弟 worktree 的根目录。默认 ~/conductor/workspaces;
  // 字面量 "null" 关闭扫描;空串被拒(见 validateSet)。
  workspace_root: {
    default: `${homedir()}/conductor/workspaces`, values: "freeform", label: "Workspace root",
  },
};

/** 非 CLI 消费方(hooks / codex 适配器)读配置:走与 CLI 同一套回落默认逻辑。 */
export function getConfigValue(key: string): string | null {
  return resolveGet(loadStored(), key);
}

/** 非 CLI 消费方(setup)写配置:与 CLI 的 set 走同一把锁和同一条落盘路径。 */
export function setConfigValue(key: string, value: string): void {
  const error = validateSet(key, value);
  if (error) {
    throw new Error(`config: ${error}`);
  }
  withConfigLock(() => {
    const stored = loadStored();
    stored[key] = value;
    saveStored(stored);
  });
}

/** key 是否被用户显式设过。get 取不到这个区别——它对未设过的 key 回落默认值。 */
export function isConfigValueSet(key: string): boolean {
  return Object.prototype.hasOwnProperty.call(loadStored(), key);
}

/** 展开开头的 ~ 为 $HOME。 */
function expand(p: string): string {
  if (p === "~") {
    return homedir();
  }
  if (p.startsWith("~/")) {
    return `${homedir()}/${p.slice(2)}`;
  }
  return p;
}

/** key 是否已知。is-set 与 resolveGet 共用此谓词;导出供检查 skill 散文里写的 key 用,
 *  免得校验端另抄一份 key 清单。 */
export function isKnownKey(key: string): boolean {
  return Object.prototype.hasOwnProperty.call(CONFIG_KEYS, key);
}

/** 值是否合法:闭集键查白名单;自由格式键收任意非空串(空串拒——空值会静默回落
 *  默认,与"配置失败"无法区分)。validateSet 与 loadStored 的脏值检查共用此谓词。 */
export function isValueValid(spec: KeySpec, value: string): boolean {
  return spec.values === "freeform" ? value.length > 0 : spec.values.includes(value);
}

export function validateSet(key: string, value: string): string | null {
  if (!isKnownKey(key)) {
    return `unknown key "${key}" (known: ${Object.keys(CONFIG_KEYS).join(", ")})`;
  }
  const spec = CONFIG_KEYS[key]!;
  if (!isValueValid(spec, value)) {
    if (spec.values === "freeform") {
      return `illegal value "${value}" for "${key}" (expected a non-empty path, or "null" to disable)`;
    }
    return `illegal value "${value}" for "${key}" (allowed: ${spec.values.join(" | ")})`;
  }
  return null;
}

/** 取 key 的当前值:已存就用存的,否则回落默认。未知 key → null。 */
export function resolveGet(stored: Record<string, string>, key: string): string | null {
  if (!isKnownKey(key)) {
    return null;
  }
  return Object.prototype.hasOwnProperty.call(stored, key)
    ? stored[key]!
    : CONFIG_KEYS[key]!.default;
}

/** 列全部 key 的当前值 + 来源(set=用户改过 | default=走默认)。 */
function resolveList(
  stored: Record<string, string>,
): { key: string; value: string; source: "set" | "default" }[] {
  return Object.keys(CONFIG_KEYS).map((key) => {
    const isSet = Object.prototype.hasOwnProperty.call(stored, key);
    return {
      key,
      value: isSet ? stored[key]! : CONFIG_KEYS[key]!.default,
      source: isSet ? "set" : "default",
    };
  });
}

/** 交互编辑器只展示普通用户设置；没有 label 的运行时状态不会混进菜单。 */
export function resolveInteractiveConfigSpecs(
  stored: Record<string, string>,
): InteractiveConfigSpec[] {
  return Object.entries(CONFIG_KEYS)
    .filter((entry): entry is [string, KeySpec & {label: string}] => entry[1].label !== undefined)
    .map(([key, spec]) => ({
      key,
      label: spec.label,
      current: resolveGet(stored, key)!,
      defaultValue: spec.default,
      values: spec.values,
    }));
}

function resolveDefaults(): {key: string; value: string}[] {
  return Object.entries(CONFIG_KEYS).map(([key, spec]) => ({key, value: spec.default}));
}

function configPath(): string {
  return `${DATA_ROOT}/config.json`;
}

const CONFIG_LOCK_RETRY_MS = 25;
const CONFIG_LOCK_TIMEOUT_MS = 5_000;
const CONFIG_LOCK_OWNER_GRACE_MS = 1_000;

interface ConfigLockOwner {
  pid: number;
  token: string;
  createdAt: number;
}

function readLockOwner(lockDir: string): ConfigLockOwner | null {
  try {
    const value = JSON.parse(readFileSync(`${lockDir}/owner.json`, "utf8")) as unknown;
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return null;
    }
    const owner = value as Partial<ConfigLockOwner>;
    return Number.isInteger(owner.pid) && owner.pid! > 0
      && typeof owner.token === "string" && owner.token.length > 0
      && typeof owner.createdAt === "number" && Number.isFinite(owner.createdAt)
      ? owner as ConfigLockOwner
      : null;
  } catch {
    return null;
  }
}

function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function invalidOwnerIsOld(lockDir: string): boolean {
  try {
    return Date.now() - statSync(lockDir).mtimeMs >= CONFIG_LOCK_OWNER_GRACE_MS;
  } catch {
    return false;
  }
}

/** 只允许一个竞争者回收旧锁;其余竞争者等待下一轮,不能误删刚接管的新锁。 */
function reclaimStaleLock(lockDir: string): boolean {
  const observed = readLockOwner(lockDir);
  if (observed ? processIsAlive(observed.pid) : !invalidOwnerIsOld(lockDir)) {
    return false;
  }

  const reclaimDir = `${lockDir}/reclaim`;
  try {
    mkdirSync(reclaimDir);
  } catch {
    return false;
  }

  const current = readLockOwner(lockDir);
  if (current && processIsAlive(current.pid)) {
    rmSync(reclaimDir, {recursive: true, force: true});
    return false;
  }
  rmSync(lockDir, {recursive: true, force: true});
  return true;
}

function withConfigLock(action: () => void): void {
  const real = expand(configPath());
  const lockDir = `${real}.lock`;
  const token = `${process.pid}-${randomUUID()}`;
  const deadline = Date.now() + CONFIG_LOCK_TIMEOUT_MS;
  mkdirSync(dirname(real), {recursive: true});

  while (true) {
    try {
      mkdirSync(lockDir);
      const owner: ConfigLockOwner = {pid: process.pid, token, createdAt: Date.now()};
      try {
        writeFileSync(`${lockDir}/owner.json`, `${JSON.stringify(owner)}\n`, "utf8");
      } catch (error) {
        rmSync(lockDir, {recursive: true, force: true});
        throw error;
      }
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
        throw error;
      }
      reclaimStaleLock(lockDir);
      if (Date.now() >= deadline) {
        throw new Error(`config: timed out waiting for config lock ${lockDir}`);
      }
      Bun.sleepSync(CONFIG_LOCK_RETRY_MS);
    }
  }

  try {
    action();
  } finally {
    if (readLockOwner(lockDir)?.token === token) {
      rmSync(lockDir, {recursive: true, force: true});
    }
  }
}

function loadStored(): Record<string, string> {
  const real = expand(configPath());
  if (!existsSync(real)) {
    return {};
  }
  let raw: string;
  try {
    raw = readFileSync(real, "utf8");
  } catch {
    process.stderr.write(`[warn] config: cannot read ${real} — falling back to defaults\n`);
    return {};
  }
  try {
    const obj = JSON.parse(raw) as unknown;
    if (typeof obj !== "object" || obj === null || Array.isArray(obj)) {
      return {};
    }
    const stored: Record<string, string> = {};
    for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
      if (typeof value !== "string") {
        continue;
      }
      // 已知键读到闭集外的值(只会来自绕过 set 的手工编辑):告警并按未设处理,
      // 读取端回落默认——开关消费方都是精确匹配,放行脏值会让开关静默失效。
      if (isKnownKey(key) && !isValueValid(CONFIG_KEYS[key]!, value)) {
        // JSON.stringify 转义控制字符:手改的值藏换行也伪造不出第二行告警
        process.stderr.write(
          `[warn] config: illegal value ${JSON.stringify(value)} for "${key}" — using default "${CONFIG_KEYS[key]!.default}"\n`,
        );
        continue;
      }
      stored[key] = value;
    }
    return stored;
  } catch {
    process.stderr.write(`[warn] config: ${real} is not valid JSON — falling back to defaults\n`);
    return {};
  }
}

function saveStored(stored: Record<string, string>): void {
  const real = expand(configPath());
  const temp = `${real}.${process.pid}.${randomUUID()}.tmp`;
  try {
    mkdirSync(dirname(real), { recursive: true });
    writeFileSync(temp, JSON.stringify(stored, null, 2) + "\n", "utf8");
    renameSync(temp, real);
  } catch (e) {
    rmSync(temp, {force: true});
    process.stderr.write(`[warn] config: cannot write ${real} — ${(e as Error).message}\n`);
    throw e;
  }
}

/* ---- dispatch ---- */

/** CLI 接受的子命令。进门先按它挡一道,所以这张表就是运行时契约本身:表里删一项,
 *  那个子命令当场不能用;加一项却没写 case,或写了 case 却不在表里,都编译不过。
 *  校验 skill 散文写的调用时直接 import 它,不另抄清单——抄一份就有两个事实源。 */
export const CONFIG_SUBCOMMANDS = ["get", "set", "list", "defaults", "is-set"] as const;
type ConfigSubcommand = (typeof CONFIG_SUBCOMMANDS)[number];

type ConfigArgs =
  | { cmd: "get" | "is-set"; key: string; ignoredArgs: string[] }
  | { cmd: "set"; key: string; value: string; ignoredArgs: string[] }
  | { cmd: "list" | "defaults"; ignoredArgs: string[] };

export type ArgvParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

function isSubcommand(cmd: string): cmd is ConfigSubcommand {
  return (CONFIG_SUBCOMMANDS as readonly string[]).includes(cmd);
}

function isPlaceholder(value: string): boolean {
  return /^[<{$]/.test(value) || value.includes("{{");
}

/** 解析 CLI 完整 argv。尾随参数历史上会被忽略,故作为兼容契约显式保留。 */
export function parseConfigArgv(
  argv: readonly string[],
  options: { allowPlaceholders?: boolean } = {},
): ArgvParseResult<ConfigArgs> {
  const [rawCmd = "", ...args] = argv;
  if (!isSubcommand(rawCmd)) {
    return { ok: false, error: `unknown subcommand (${CONFIG_SUBCOMMANDS.join(" | ")})` };
  }
  if (rawCmd === "list" || rawCmd === "defaults") {
    return { ok: true, value: { cmd: rawCmd, ignoredArgs: args } };
  }
  const key = args[0] ?? "";
  if (!(options.allowPlaceholders && isPlaceholder(key)) && !isKnownKey(key)) {
    return { ok: false, error: `unknown key "${key}"` };
  }
  if (rawCmd === "get" || rawCmd === "is-set") {
    return { ok: true, value: { cmd: rawCmd, key, ignoredArgs: args.slice(1) } };
  }
  const value = args[1] ?? "";
  if (!(options.allowPlaceholders && (isPlaceholder(key) || isPlaceholder(value)))) {
    const err = validateSet(key, value);
    if (err) {
      return { ok: false, error: err };
    }
  }
  return { ok: true, value: { cmd: rawCmd, key, value, ignoredArgs: args.slice(2) } };
}

function dispatch(argv: readonly string[]): number {
  const parsed = parseConfigArgv(argv);
  if (!parsed.ok) {
    process.stderr.write(`config: ${parsed.error}\n`);
    return 1;
  }
  const args = parsed.value;
  switch (args.cmd) {
    case "get": {
      process.stdout.write(resolveGet(loadStored(), args.key)!);
      return 0;
    }
    case "set": {
      withConfigLock(() => {
        const stored = loadStored();
        stored[args.key] = args.value;
        saveStored(stored);
      });
      return 0;
    }
    case "list": {
      process.stdout.write(JSON.stringify(resolveList(loadStored())));
      return 0;
    }
    case "defaults": {
      process.stdout.write(JSON.stringify(resolveDefaults()));
      return 0;
    }
    case "is-set": {
      process.stdout.write(
        Object.prototype.hasOwnProperty.call(loadStored(), args.key) ? "true" : "false",
      );
      return 0;
    }
  }
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv.length > 0) {
    process.exitCode = dispatch(argv);
    return;
  }

  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    process.stderr.write(
      "parax config: no interactive terminal; use parax config list|get|set|defaults\n",
    );
    process.exitCode = 1;
    return;
  }

  const {promptForConfigChange} = await import("../lib/interactive-prompts.ts");
  const change = await promptForConfigChange(resolveInteractiveConfigSpecs(loadStored()));
  if (change === null) {
    return;
  }
  const result = dispatch(["set", change.key, change.value]);
  process.exitCode = result;
  if (result === 0) {
    process.stdout.write(`Saved ${change.key}=${change.value}\n`);
  }
}

if (import.meta.main) {
  await main();
}
