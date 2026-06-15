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
import { configPath } from "../lib/paths.ts";
import { expandTilde } from "../lib/store.ts";
import { validateSet, resolveGet, resolveList } from "../lib/config.ts";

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
