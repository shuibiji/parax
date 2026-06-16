/**
 * @fileoverview 需求状态登记簿入口(多命令分发)。各阶段收尾记状态;list 据此列需求(不回扫每个夹)。
 * 用法: bun manifest.ts <cmd> ...
 *   set <slug> <req> <status> [supersededBy]  → 追加一条状态。非法状态 → exit 1
 *   get <slug> <req>                          → 打印该需求当前状态(无记录 → 空)
 *   list <slug> [query] [--all]               → 列需求 JSON(默认隐藏完结的;query 过滤;--all 含完结)
 *   reindex <slug>                            → 扫所有需求夹按产物重建登记簿(坏了/缺了的兜底)
 * 登记簿是加速缓存,真相是需求夹;reindex/scan 可从夹重算,故随时可重建。
 */
import { writeText } from "../lib/store.ts";
import { manifestPath } from "../lib/paths.ts";
import {
  loadManifest,
  appendManifest,
  buildEntry,
  filterEntries,
  scanRequirements,
  ACTIVE_STATUSES,
  TERMINAL_STATUSES,
  type ReqStatus,
} from "../lib/manifest.ts";

const ALL_STATUSES: readonly string[] = [...ACTIVE_STATUSES, ...TERMINAL_STATUSES];

/** 扫目录重建登记簿,整文件覆盖写。返回写入条数。 */
function reindex(slug: string): number {
  const lines = scanRequirements(slug).map((e) => JSON.stringify(e));
  writeText(manifestPath(slug), lines.length ? lines.join("\n") + "\n" : "");
  return lines.length;
}

/** 跑一个子命令,写结果到 stdout/stderr,返回退出码。process.exit 在 main 统一收口。 */
function dispatch(cmd: string): number {
  switch (cmd) {
    case "set": {
      const slug = process.argv[3] ?? "";
      const req = process.argv[4] ?? "";
      const status = process.argv[5] ?? "";
      if (!slug || !req) {
        process.stderr.write("manifest set: usage: manifest.ts set <slug> <req> <status> [supersededBy]\n");
        return 1;
      }
      if (!ALL_STATUSES.includes(status)) {
        process.stderr.write(`manifest set: illegal status "${status}" (${ALL_STATUSES.join(" | ")})\n`);
        return 1;
      }
      const supersededBy = status === "superseded" ? (process.argv[6] ?? null) : null;
      appendManifest(slug, buildEntry(slug, req, status as ReqStatus, supersededBy));
      return 0;
    }
    case "get": {
      const entry = loadManifest(process.argv[3] ?? "").get(process.argv[4] ?? "");
      process.stdout.write(entry ? entry.status : "");
      return 0;
    }
    case "list": {
      const slug = process.argv[3] ?? "";
      const rest = process.argv.slice(4);
      const includeClosed = rest.includes("--all");
      const query = rest.find((a) => !a.startsWith("--"));
      // 读登记簿;为空但项目里有需求 → 自愈:重建一次再读(老项目/登记簿丢失的兜底)
      let entries = [...loadManifest(slug).values()];
      if (entries.length === 0 && scanRequirements(slug).length > 0) {
        reindex(slug);
        entries = [...loadManifest(slug).values()];
      }
      process.stdout.write(JSON.stringify(filterEntries(entries, query, includeClosed)));
      return 0;
    }
    case "reindex": {
      process.stdout.write(JSON.stringify({ reindexed: reindex(process.argv[3] ?? "") }));
      return 0;
    }
    default: {
      process.stderr.write(`manifest: unknown subcommand "${cmd}" (set | get | list | reindex)\n`);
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
