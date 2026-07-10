#!/usr/bin/env bun
/**
 * @fileoverview 仓库健康检查(dev 工具,允许在 scripts/)。
 *
 * 做两件需要"先构建"才能判的事,再打一份概览:
 *   1. 构建:按模板重新生成全部 SKILL.md;
 *   2. 新鲜度:构建后 skills/ 若有改动,说明之前提交的是陈旧产物(忘了重建);
 *   3. 概览:技能数、命令数,供人扫一眼。
 *
 * 深层结构不变量(死命令、preamble 接线、注释三禁、生成器接线、适配器契约等)的强制
 * 都在 test/*.test.ts,由 bun test 跑;本脚本只管构建 + 新鲜度这道必须先写盘的门。
 * 触发:手动(提交前)或 `bun run test` 链。非 hook、非后台。
 */
import {readdirSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

/** 跑一条子命令,返回退出码。 */
function exitCode(cmd: string[], loud: boolean): number {
    return Bun.spawnSync(cmd, {
        cwd: ROOT,
        stdout: loud ? "inherit" : "ignore",
        stderr: loud ? "inherit" : "ignore",
    }).exitCode ?? -1;
}

process.stdout.write("\n=== skill:check ===\n");

// 1. 构建(输出直通,构建期的对账/残留占位符检查在 build-skills.ts 内)
const built = exitCode(["bun", "scripts/build-skills.ts"], true) === 0;

// 2. 新鲜度:构建后 skills/ 脏 = 提交过陈旧 SKILL.md
const stale = exitCode(["git", "diff", "--quiet", "--", "skills/"], false) !== 0;

// 3. 概览
const skills = readdirSync(join(ROOT, "skills"), {withFileTypes: true}).filter((d) => d.isDirectory()).length;
const bins = readdirSync(join(ROOT, "bin")).filter((f) => f.endsWith(".ts")).length;

process.stdout.write(`  [${built ? "✓" : "✗"}] build\n`);
process.stdout.write(`  [${stale ? "✗" : "✓"}] SKILL.md in sync with .tmpl${stale ? " — skills/ changed after rebuild; review & commit" : ""}\n`);
process.stdout.write(`  skills: ${skills} | bin commands: ${bins}\n`);

const ok = built && !stale;
process.stdout.write(ok ? "\nHEALTHY\n" : "\nFAILED\n");
process.exit(ok ? 0 : 1);
