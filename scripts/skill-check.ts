#!/usr/bin/env bun
/**
 * @fileoverview 仓库健康检查(dev 工具,允许在 scripts/)。
 *
 * 做两件需要"先构建"才能判的事,再打一份概览:
 *   1. 新鲜度:让构建器**干跑**(--dry-run)一遍,渲染结果只留在内存,与盘上的
 *      产物逐字节比;有差异说明盘上那份不是当前模板生成的(忘了重建)。
 *   2. 概览:技能数、命令数,供人扫一眼。
 *
 * **本脚本不写任何文件。** 旧版是"记下产物 → 真构建 → 再比",于是每跑一次
 * `bun run test`(链头就是它)就把 19 份 SKILL.md 重写一遍 —— 想查"产物是不是旧的",
 * 一查就把它更新了。不会假报绿,但会弄脏工作树,并发会话下尤其危险。
 * 改法照参考实现:它的同名脚本调 `gen-skill-docs.ts --dry-run`
 * (参考实现 scripts/skill-check.ts:139),干跑的退出码就是新鲜度结论。
 *
 * 深层结构不变量(死命令、preamble 接线、注释三禁、生成器接线、适配器契约等)的强制
 * 都在 test/*.test.ts,由 bun test 跑;本脚本只管新鲜度这一道。
 * 触发:手动(提交前)或 `bun run test` 链。非 hook、非后台。
 */
import {readdirSync} from "node:fs";
import {join} from "node:path";
import {ALL_HOST_NAMES} from "../hosts/index.ts";

const ROOT = join(import.meta.dir, "..");

/** 跑一条子命令,返回退出码。env 只覆盖点名字段,其余沿用当前进程。 */
function exitCode(
    cmd: string[],
    loud: boolean,
    env: Record<string, string> = {},
): number {
    return Bun.spawnSync(cmd, {
        cwd: ROOT,
        env: {...process.env, ...env},
        stdout: loud ? "inherit" : "ignore",
        stderr: loud ? "inherit" : "ignore",
    }).exitCode ?? -1;
}

process.stdout.write("\n=== skill:check ===\n");

// 1+2. 新鲜度:让构建器自己干跑一遍,拿内存里的渲染结果对盘上的产物。
//
// 这里**不写盘**。旧做法是"记下产物 → 真构建 → 再比",于是每跑一次
// `bun run test`(链头就是本脚本)就把 19 份 SKILL.md 重写一遍 —— 想查"产物是不是
// 旧的",一查就把它更新了。它不会假报绿,但会弄脏工作树,并发会话下尤其危险。
//
// 改法照参考实现:它的 skill-check 调
// `bun run scripts/gen-skill-docs.ts --dry-run`(参考实现 scripts/skill-check.ts:139),
// 构建器文件头写明该开关的行为是 "generate to memory, exit 1 if different from
// committed file"。干跑退出码就是新鲜度结论,不必再自己比对一遍。
//
// 残留占位符检查仍在 gen-skill-docs.ts 内,干跑同样走那条路。
// 宿主名单从生产登记表派生：新增 hosts/<name>.ts 并登记后,不用再手改健康检查。
const freshExits = ALL_HOST_NAMES.map((host) => ({
    host,
    exit: exitCode(
        ["bun", "scripts/gen-skill-docs.ts", "--dry-run"],
        true,
        {PARAX_HOST: host},
    ),
}));
// 0 = 一致;1 = 有产物过期(它已把清单打到 stderr);其他 = 构建本身炸了
const built = freshExits.every(({exit}) => exit === 0 || exit === 1);
const stale = freshExits.some(({exit}) => exit !== 0);

// 3. 概览
const skills = readdirSync(join(ROOT, "skills"), {withFileTypes: true}).filter((d) => d.isDirectory()).length;
const bins = readdirSync(join(ROOT, "bin")).filter((f) => f.endsWith(".ts")).length;

process.stdout.write(`  [${built ? "✓" : "✗"}] build\n`);
process.stdout.write(
    `  [${stale ? "✗" : "✓"}] generated docs and llms.txt in sync with .tmpl` +
    `${stale ? " — 过期清单与对应 PARAX_HOST 构建命令见上方 dry-run 输出" : ""}\n`,
);
process.stdout.write(`  skills: ${skills} | bin commands: ${bins}\n`);

const ok = built && !stale;
process.stdout.write(ok ? "\nHEALTHY\n" : "\nFAILED\n");
process.exit(ok ? 0 : 1);
