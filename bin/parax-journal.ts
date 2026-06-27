#!/usr/bin/env bun
/**
 * @fileoverview 台账读写薄壳。
 * write: 从 stdin 读 JSON,验 JSON.parse 后追加到 {branch}-reviews.jsonl。
 * read:  cat 台账 + 当前 HEAD + 配置(下游散文自己判,此处不计算字段)。
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { appendJsonl, readJsonl } from "../lib/jsonl-store.ts";
import { DATA_ROOT, projectDir, sanitizeBranch } from "./parax-slug.ts";

/** 分支消毒:获取当前分支并过 sanitize,失败回退 unknown。 */
function safeBranch(): string {
  const raw = Bun.spawnSync(["git", "branch", "--show-current"], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const name = raw.stdout?.toString().trim() || "";
  return name ? sanitizeBranch(name) : "unknown";
}

/** 台账文件路径。 */
function journalPath(slug: string): string {
  const dir = projectDir(slug);
  const branch = safeBranch();
  return `${dir}/${branch}-reviews.jsonl`;
}

function dispatch(cmd: string): number {
  const slug = process.argv[3] ?? "";
  if (!slug) {
    process.stderr.write("journal: slug required\n");
    return 1;
  }

  if (cmd === "write") {
    // stdin 读 JSON,验合法性后追加。先验后落,不裸 echo。
    let text = "";
    try {
      text = readFileSync("/dev/stdin", "utf8").trim();
    } catch {
      process.stderr.write("journal write: cannot read stdin\n");
      return 1;
    }
    if (!text) {
      process.stderr.write("journal write: empty input, skipping\n");
      return 1;
    }
    try {
      const record = JSON.parse(text);
      appendJsonl(journalPath(slug), record);
      return 0;
    } catch (e) {
      process.stderr.write(`journal write: invalid JSON — ${(e as Error).message}\n`);
      return 1;
    }
  }

  if (cmd === "read") {
    // cat 台账 + HEAD + config。不算派生字段,原始数据 + 环境。
    const records = readJsonl(journalPath(slug));
    process.stdout.write(JSON.stringify(records));
    process.stdout.write("\n---HEAD---\n");
    const head = Bun.spawnSync(["git", "rev-parse", "--short", "HEAD"], {
      stdout: "pipe",
      stderr: "pipe",
    });
    process.stdout.write(head.stdout?.toString().trim() || "unknown");
    process.stdout.write("\n---CONFIG---\n");
    const configPath = `${DATA_ROOT}/config.json`;
    try {
      const configText = readFileSync(
        configPath.replace(/^~/, homedir()),
        "utf8",
      );
      process.stdout.write(configText.trim());
    } catch {
      process.stdout.write("{}");
    }
    process.stdout.write("\n");
    return 0;
  }

  process.stderr.write("journal: unknown subcommand (write | read)\n");
  return 1;
}

if (import.meta.main) {
  process.exit(dispatch(process.argv[2] ?? ""));
}
