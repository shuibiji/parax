/**
 * @fileoverview 全局用户偏好入口(多命令分发)。所有 skill 经此读写偏好,不直接碰文件。
 * 用法: bun config.ts <cmd> ...
 *   get <key>          → 当前值(未设则默认)。未知 key → exit 1
 *   set <key> <value>  → 闭集校验:合法写,非法拒绝 exit 1(打错不静默翻开关)
 *   list               → 全部 key 的值 + 来源(set/default)
 * 文件:~/.strictest-father/config.json,只记用户改过的 key;其余读时回落 DEFAULTS。
 */
import { existsSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { expandTilde } from "../lib/fs.ts";
import { DATA_ROOT } from "../lib/paths.ts";

// ── 全局偏好纯逻辑:默认表 + 闭集校验 + get/set 解析。单消费者,内联至此。 ──

/** 全局偏好文件(一份,所有项目通用)。 */
function configPath(): string {
  return `${DATA_ROOT}/config.json`;
}

/** 一个偏好 key 的元数据:默认值 + 合法值闭集。 */
interface KeySpec {
  default: string;
  values: readonly string[];
}

/** 偏好 key 的单一真相:默认值 + 闭集。新增偏好只往这里加一行。 */
export const CONFIG_KEYS: Record<string, KeySpec> = {
  explain_level: { default: "default", values: ["default", "terse"] },
  auto_commit: { default: "off", values: ["on", "off"] },
  auto_push: { default: "off", values: ["on", "off"] },
};

/** key 是否已知(未知 key 一律拒绝读写)。 */
export function isKnownKey(key: string): boolean {
  return Object.prototype.hasOwnProperty.call(CONFIG_KEYS, key);
}

/** 校验 set 的值:key 未知 / 值不在闭集 → 报错串(拒绝);合法 → null。 */
export function validateSet(key: string, value: string): string | null {
  if (!isKnownKey(key)) {
    return `unknown key "${key}" (known: ${Object.keys(CONFIG_KEYS).join(", ")})`;
  }
  const spec = CONFIG_KEYS[key]!;
  if (!spec.values.includes(value)) {
    return `illegal value "${value}" for "${key}" (allowed: ${spec.values.join(" | ")})`;
  }
  return null;
}

/**
 * 取 key 的当前值:已存就用存的,否则回落默认。
 * @param stored 已落盘的偏好(只含用户改过的 key)
 * @returns 值;未知 key → null
 */
export function resolveGet(stored: Record<string, string>, key: string): string | null {
  if (!isKnownKey(key)) {
    return null;
  }
  return Object.prototype.hasOwnProperty.call(stored, key) ? stored[key]! : CONFIG_KEYS[key]!.default;
}

/** 列全部 key 的当前值 + 来源(set = 用户改过 / default = 走默认)。 */
export function resolveList(stored: Record<string, string>): { key: string; value: string; source: "set" | "default" }[] {
  return Object.keys(CONFIG_KEYS).map((key) => {
    const isSet = Object.prototype.hasOwnProperty.call(stored, key);
    return { key, value: isSet ? stored[key]! : CONFIG_KEYS[key]!.default, source: isSet ? "set" : "default" };
  });
}

/** 读已落盘的偏好(缺文件/坏 JSON → 空,全走默认)。 */
function loadStored(): Record<string, string> {
  const real = expandTilde(configPath());
  if (!existsSync(real)) {
    return {};
  }
  try {
    const obj = JSON.parse(readFileSync(real, "utf8")) as unknown;
    return typeof obj === "object" && obj !== null ? (obj as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/** 写回偏好(自动 mkdir -p)。 */
function saveStored(stored: Record<string, string>): void {
  const real = expandTilde(configPath());
  mkdirSync(dirname(real), { recursive: true });
  writeFileSync(real, JSON.stringify(stored, null, 2) + "\n", "utf8");
}

/** 跑一个子命令,写结果到 stdout/stderr,返回退出码。process.exit 在 main 统一收口。 */
function dispatch(cmd: string): number {
  switch (cmd) {
    case "get": {
      const key = process.argv[3] ?? "";
      const value = resolveGet(loadStored(), key);
      if (value === null) {
        process.stderr.write(`config get: unknown key "${key}"\n`);
        return 1;
      }
      process.stdout.write(value);
      return 0;
    }
    case "set": {
      const key = process.argv[3] ?? "";
      const value = process.argv[4] ?? "";
      const err = validateSet(key, value);
      if (err) {
        process.stderr.write(`config set: ${err}\n`);
        return 1;
      }
      const stored = loadStored();
      stored[key] = value;
      saveStored(stored);
      return 0;
    }
    case "list": {
      const rows = resolveList(loadStored());
      process.stdout.write(JSON.stringify(rows));
      return 0;
    }
    default: {
      process.stderr.write(`config: unknown subcommand "${cmd}" (get|set|list)\n`);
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
