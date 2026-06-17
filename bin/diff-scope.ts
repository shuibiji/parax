#!/usr/bin/env bun
/**
 * @fileoverview 从 git diff + 本地项目目录析出 stack/scope/diffLines/testFw。
 * 各 skill(以 review 为主)按结果决策审查维度,不靠 LLM 猜。
 * 用法: bun diff-scope.ts [base] [root]   (base 默认 origin/main, root 默认当前目录)
 * stdout: DiffScope JSON
 */
import { execSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { analyzeDiff } from "../lib/diff-scope.ts";

// ══ 递归扫项目目录(project-type 原有能力:4 层深,剔除忽略目录) ═══════════════
const IGNORE_DIRS = new Set([
  "node_modules", ".git", "dist", "build", "vendor", "coverage",
  ".next", ".turbo", "target", "__pycache__",
]);
const MAX_SCAN_DEPTH = 4;

function scanFiles(root: string, depth = 0): string[] {
  if (depth > MAX_SCAN_DEPTH) { return []; }
  let out: string[] = [];
  let entries: import("node:fs").Dirent[];
  try { entries = readdirSync(root, { withFileTypes: true }); }
  catch { return []; }
  for (const e of entries) {
    if (e.isDirectory()) {
      if (!IGNORE_DIRS.has(e.name) && !e.name.startsWith(".")) {
        out = out.concat(scanFiles(`${root}/${e.name}`, depth + 1));
      }
    } else { out.push(e.name); }
  }
  return out;
}

// ══ git 层 ════════════════════════════════════════════════════════════════════

function diffFileNames(base: string): string[] {
  try {
    return execSync(`git diff ${base}...HEAD --name-only`, { encoding: "utf8" })
      .trim().split("\n").filter(Boolean);
  } catch { return []; }
}

function diffLines(base: string): number {
  try {
    const stat = execSync(`git diff ${base}...HEAD --stat`, { encoding: "utf8" })
      .trim().split("\n").pop() ?? "";
    const ins  = parseInt(stat.match(/(\d+) insertion/)?.at(1) ?? "0", 10);
    const del  = parseInt(stat.match(/(\d+) deletion/)?.at(1) ?? "0", 10);
    return ins + del;
  } catch { return 0; }
}

// ══ 本地层 ════════════════════════════════════════════════════════════════════

function rootFileNames(root: string): string[] {
  try {
    return readdirSync(root, { withFileTypes: true })
      .filter((e) => e.isFile()).map((e) => e.name);
  } catch { return []; }
}

// ══ main ══════════════════════════════════════════════════════════════════════

function main(): void {
  const base = process.argv[2] ?? "origin/main";
  const root = process.argv[3] ?? process.cwd();
  const r = analyzeDiff(
    diffFileNames(base),
    rootFileNames(root),
    scanFiles(root),
    diffLines(base),
  );
  process.stdout.write(JSON.stringify(r));
}

if (import.meta.main) { main(); }
