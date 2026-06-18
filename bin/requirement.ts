#!/usr/bin/env bun
/**
 * @fileoverview 定位"当前需求":扫项目夹,取 datetime 最新的需求夹。
 * 无状态——需求走到哪一步由各 skill 看产物(plan.md/scenarios.md/review-*.md)+ git 自判,
 * 这里只回答"哪个是最新的需求"。需求堆积已废弃:永远只认最新那个。
 * 用法: bun requirement.ts latest <slug>   → stdout=最新需求号(无 → 空串)
 */
import { readdirSync } from "node:fs";
import { projectDir } from "../lib/paths.ts";
import { getLatestRequirementId } from "../lib/requirement.ts";
import { expandTilde } from "../lib/fs.ts";

/** 项目夹下所有子目录名(项目夹不存在 → 空)。 */
function dirNames(slug: string): string[] {
  try {
    return readdirSync(expandTilde(projectDir(slug)), { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name);
  } catch {
    return [];
  }
}

function main(): void {
  const cmd = process.argv[2];
  const slug = process.argv[3];
  if (cmd !== "latest" || !slug) {
    process.stderr.write("requirement: usage: requirement.ts latest <slug>\n");
    process.exit(1);
  }
  process.stdout.write(getLatestRequirementId(dirNames(slug)) ?? "");
}

if (import.meta.main) {
  main();
}
