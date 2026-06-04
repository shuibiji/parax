// config.ts — 全局配置(I1,SC-5)。JSON 存于 ~/.strictest-father/config.json。
import { readText, writeText } from "./store.ts";
import { configPath } from "./paths.ts";

function load(path: string): Record<string, unknown> {
  const t = readText(path);
  if (t.length === 0) return {};
  try {
    return JSON.parse(t) as Record<string, unknown>;
  } catch {
    return {}; // 损坏 → 当空,不崩(与 F1 同精神)
  }
}

/** 读全局配置项;缺 → undefined。path 默认全局 config.json。 */
export function configGet(key: string, path: string = configPath()): unknown {
  return load(path)[key];
}

/** 写全局配置项(读-改-写整份 JSON)。 */
export function configSet(key: string, value: unknown, path: string = configPath()): void {
  const cfg = load(path);
  cfg[key] = value;
  writeText(path, `${JSON.stringify(cfg, null, 2)}\n`);
}
