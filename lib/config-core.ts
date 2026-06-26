/**
 * @fileoverview 全局用户偏好核心:闭集校验 + 回落 + 读写。
 * 被 config-get/config-set/config-list 三个命令共享。
 */
import { existsSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { expandTilde } from "./files.ts";
import { DATA_ROOT } from "./project-paths.ts";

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
  return Object.prototype.hasOwnProperty.call(stored, key)
    ? stored[key]!
    : CONFIG_KEYS[key]!.default;
}

/** 列全部 key 的当前值 + 来源(set = 用户改过 / default = 走默认)。 */
export function resolveList(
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

/** 全局偏好文件路径(一份,所有项目通用)。 */
function configPath(): string {
  return `${DATA_ROOT}/config.json`;
}

/** 读已落盘的偏好(缺文件/坏 JSON → 空,全走默认)。 */
export function loadStored(): Record<string, string> {
  const real = expandTilde(configPath());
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
    return typeof obj === "object" && obj !== null ? (obj as Record<string, string>) : {};
  } catch {
    process.stderr.write(`[warn] config: ${real} is not valid JSON — falling back to defaults\n`);
    return {};
  }
}

/** 写回偏好(自动 mkdir -p)。 */
export function saveStored(stored: Record<string, string>): void {
  const real = expandTilde(configPath());
  mkdirSync(dirname(real), { recursive: true });
  writeFileSync(real, JSON.stringify(stored, null, 2) + "\n", "utf8");
}
