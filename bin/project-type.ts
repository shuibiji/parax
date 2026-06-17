#!/usr/bin/env bun
/**
 * @fileoverview 判项目类型的通用命令:扫目标项目目录 → JSON {type,subtype,evidence}。
 * 现算不落盘。判定纯逻辑住 lib/project-type.ts,扫目录(IO)在此。
 * 用法: bun project-type.ts [projectRoot]   (默认当前目录)
 * 多个下游 skill 共用,故独立成命令,不再借道 plan.ts。
 */
import { readdirSync } from "node:fs";
import { classifyFiles, type ProjectType } from "../lib/project-type.ts";

// 靠"构建文件 + 源码/文档后缀占比",与语言无关(中文项目也准);不靠关键词。
const IGNORE_DIRS = new Set([
  "node_modules", ".git", "dist", "build", "vendor", "coverage", ".next", ".turbo", "target", "__pycache__",
]);
const MAX_SCAN_DEPTH = 4; // 深层下钻上限,够找到信号又不扫爆大仓

/** 递归扫项目目录,收集(剔除忽略目录后的)所有文件名,深度有上限。 */
function scanFiles(root: string, depth = 0): string[] {
  if (depth > MAX_SCAN_DEPTH) {
    return [];
  }
  let out: string[] = [];
  let entries: import("node:fs").Dirent[];
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const e of entries) {
    if (e.isDirectory()) {
      if (!IGNORE_DIRS.has(e.name) && !e.name.startsWith(".")) {
        out = out.concat(scanFiles(`${root}/${e.name}`, depth + 1));
      }
    } else {
      out.push(e.name);
    }
  }
  return out;
}

/** 扫项目根 → 判类型(software/document/mixed + subtype + evidence)。现算,不落盘。 */
function classifyProject(root: string): ProjectType {
  const allFiles = scanFiles(root);
  let baseNames: string[] = [];
  try {
    baseNames = readdirSync(root, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name);
  } catch {
    // 根读不了 → 空,classifyFiles 会按空仓兜底 software
  }
  return classifyFiles(allFiles, baseNames);
}

function main(): void {
  // 入参是目标项目根(默认当前目录)。现算,不落盘。
  const root = process.argv[2] ?? process.cwd();
  process.stdout.write(JSON.stringify(classifyProject(root)));
}

if (import.meta.main) {
  main();
}
