/**
 * @fileoverview 全局用户偏好 CLI 入口(多命令分发)。
 * 用法: bun config.ts <cmd> ...
 * 核心逻辑在 lib/config-core.ts。
 */
import { resolveGet, validateSet, resolveList } from "../lib/config-core.ts";
import { loadStored, saveStored } from "../lib/config-core.ts";

function dispatch(cmd: string): number {
  switch (cmd) {
    case "get": {
      const key = process.argv[3] ?? "";
      const value = resolveGet(loadStored(), key);
      if (value === null) { process.stderr.write(`config get: unknown key "${key}"\n`); return 1; }
      process.stdout.write(value);
      return 0;
    }
    case "set": {
      const key = process.argv[3] ?? "";
      const value = process.argv[4] ?? "";
      const err = validateSet(key, value);
      if (err) { process.stderr.write(`config set: ${err}\n`); return 1; }
      const stored = loadStored(); stored[key] = value; saveStored(stored);
      return 0;
    }
    case "list": { process.stdout.write(JSON.stringify(resolveList(loadStored()))); return 0; }
    default: { process.stderr.write(`config: unknown subcommand "${cmd}" (get|set|list)\n`); return 1; }
  }
}
function main(): void { process.exit(dispatch(process.argv[2] ?? "")); }
if (import.meta.main) { main(); }
