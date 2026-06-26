/** 读一个偏好值。stdout=值。未知 key → exit 1。 用法: bun config-get.ts <key> */
import { resolveGet, loadStored } from "../lib/config-store.ts";
const key = process.argv[2] ?? "";
const value = resolveGet(loadStored(), key);
if (value === null) { process.stderr.write(`config-get: unknown key "${key}"\n`); process.exit(1); }
process.stdout.write(value);
