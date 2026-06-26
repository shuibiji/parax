/** 写一个偏好值(闭集校验)。非法 → exit 1。 用法: bun config-set.ts <key> <value> */
import { validateSet, loadStored, saveStored } from "../lib/config-store.ts";
const key = process.argv[2] ?? ""; const value = process.argv[3] ?? "";
const err = validateSet(key, value);
if (err) { process.stderr.write(`config-set: ${err}\n`); process.exit(1); }
const stored = loadStored(); stored[key] = value; saveStored(stored);
