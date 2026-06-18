/**
 * @fileoverview 全局用户偏好的纯逻辑:默认表 + 闭集校验 + get/set 解析。
 * 配置是全局一份(~/.strictest-father/config.json),所有项目通用,无项目级覆盖。
 * 安全纪律:闭集 key 的非法值一律拒绝(打错绝不静默翻开关,尤其 codex 这种付费调用)。
 * 文件只记"用户改过的" key;没记的 key 读时回落到 DEFAULTS。
 */

import { DATA_ROOT } from "./paths.ts";

/** 全局偏好文件(一份,所有项目通用)。 */
export function configPath(): string {
  return `${DATA_ROOT}/config.json`;
}

/** 一个偏好 key 的元数据:默认值 + 合法值闭集。 */
interface KeySpec {
  default: string;
  values: readonly string[];
}

/** 偏好 key 的单一真相:默认值 + 闭集。新增偏好只往这里加一行。 */
export const CONFIG_KEYS: Record<string, KeySpec> = {
  // 输出详细度:default = 正常带解释;terse = 精简无铺垫。
  explain_level: { default: "default", values: ["default", "terse"] },
  // implement 每个单元完成后是否自动提交。off = 提交前先问(默认关,稳妥)。
  auto_commit: { default: "off", values: ["on", "off"] },
  // 评审通过/合并后是否自动 push。off = 留本地,由用户自己推(默认关,不误触 CI)。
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
