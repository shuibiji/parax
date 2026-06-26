/**
 * @fileoverview 写入一个全局偏好值(闭集 key + 闭集 value,双重校验)。
 * 用法: bun tenet-config-set.ts <key> <value>
 */
import { validateSet, loadStored, saveStored } from "../lib/config-store.ts";

const key = process.argv[2] ?? "";
const value = process.argv[3] ?? "";

// 闭集校验:key 未知或 value 不在允许范围 → 拒写
const err = validateSet(key, value);
if (err) {
  process.stderr.write(`config-set: ${err}\n`);
  process.exit(1);
}

// 读现有→改目标 key→写回(增量,不丢其他已设 key)
const stored = loadStored();
stored[key] = value;
saveStored(stored);
