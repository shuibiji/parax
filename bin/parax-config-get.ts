/**
 * @fileoverview 读取一个全局偏好值(key 取自 CONFIG_KEYS 闭集)。
 * 用法: bun parax-config-get.ts <key>
 */
import { resolveGet, loadStored } from "../lib/config-store.ts";

const key = process.argv[2] ?? "";
const value = resolveGet(loadStored(), key);

// 未知 key → exit 1(让调用方区分"值为空"与"key 不存在")
if (value === null) {
  process.stderr.write(`config-get: unknown key "${key}"\n`);
  process.exit(1);
}

process.stdout.write(value);
