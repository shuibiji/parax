#!/usr/bin/env bun
/**
 * @fileoverview 从 git diff 析出这次改动碰了哪些技术栈与域。
 * 各 skill(以 review 为主)按 scope 信号决策审查维度,不靠 LLM 猜。
 * 用法: bun diff-scope.ts [base] [root]   (base 默认 origin/main, root 默认当前目录)
 * stdout: DiffScope JSON
 */
import { execSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { analyzeDiff } from "../lib/diff-scope.ts";

/** 取 git diff 文件名清单。 */
function diffFileNames(base: string): string[] {
  try {
    return execSync(`git diff ${base}...HEAD --name-only`, { encoding: "utf8" })
      .trim()
      .split("\n")
      .filter(Boolean);
  } catch {
    return [];
  }
}

/** 某目录根的文件名(用于 stack 检测)。 */
function rootFileNames(root: string): string[] {
  try {
    return readdirSync(root, { withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => e.name);
  } catch {
    return [];
  }
}

function main(): void {
  const base = process.argv[2] ?? "origin/main";
  const root = process.argv[3] ?? process.cwd();
  const diffPaths = diffFileNames(base);
  const rootFiles = rootFileNames(root);
  process.stdout.write(JSON.stringify(analyzeDiff(diffPaths, rootFiles)));
}

if (import.meta.main) {
  main();
}
