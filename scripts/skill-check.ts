#!/usr/bin/env bun
/**
 * @fileoverview 仓库健康检查(dev 工具,允许在 scripts/)。
 *
 * 做两件需要"先构建"才能判的事,再打一份概览:
 *   1. 构建:按模板重新生成全部 SKILL.md;
 *   2. 新鲜度:构建前后产物有差异,说明盘上那份不是当前模板生成的(忘了重建);
 *   3. 概览:技能数、命令数,供人扫一眼。
 *
 * 深层结构不变量(死命令、preamble 接线、注释三禁、生成器接线、适配器契约等)的强制
 * 都在 test/*.test.ts,由 bun test 跑;本脚本只管构建 + 新鲜度这道必须先写盘的门。
 * 触发:手动(提交前)或 `bun run test` 链。非 hook、非后台。
 */
import {readFileSync, readdirSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

/** 全部生成产物的当前内容。键是仓根相对路径。 */
function generatedArtifacts(): Map<string, string> {
    const out = new Map<string, string>();
    for (const rel of new Bun.Glob("skills/**/*.md.tmpl").scanSync({cwd: ROOT})) {
        const target = rel.slice(0, -".tmpl".length);
        try {
            out.set(target, readFileSync(join(ROOT, target), "utf8"));
        } catch {
            out.set(target, "<missing>");
        }
    }
    return out;
}

/** 跑一条子命令,返回退出码。 */
function exitCode(cmd: string[], loud: boolean): number {
    return Bun.spawnSync(cmd, {
        cwd: ROOT,
        stdout: loud ? "inherit" : "ignore",
        stderr: loud ? "inherit" : "ignore",
    }).exitCode ?? -1;
}

process.stdout.write("\n=== skill:check ===\n");

// 1. 构建前先记下产物,构建后逐字节对比(输出直通,残留占位符检查在 build-skills.ts 内)
const before = generatedArtifacts();
const built = exitCode(["bun", "scripts/build-skills.ts"], true) === 0;

// 2. 新鲜度:构建改变了产物 = 盘上那份不是当前模板生成的。
//    判据必须是"构建前后是否一致",不能是"和已提交版本是否一致"——后者会把本来就
//    要改产物的正常改动当成陈旧,提交前永远过不去。
const after = generatedArtifacts();
const drifted = [...after].filter(([file, content]) => before.get(file) !== content).map(([file]) => file);
const stale = drifted.length > 0;

// 3. 概览
const skills = readdirSync(join(ROOT, "skills"), {withFileTypes: true}).filter((d) => d.isDirectory()).length;
const bins = readdirSync(join(ROOT, "bin")).filter((f) => f.endsWith(".ts")).length;

process.stdout.write(`  [${built ? "✓" : "✗"}] build\n`);
process.stdout.write(
    `  [${stale ? "✗" : "✓"}] SKILL.md in sync with .tmpl` +
    `${stale ? ` — rebuild changed ${drifted.length} artifact(s), e.g. ${drifted.slice(0, 3).join(", ")}` : ""}\n`,
);
process.stdout.write(`  skills: ${skills} | bin commands: ${bins}\n`);

const ok = built && !stale;
process.stdout.write(ok ? "\nHEALTHY\n" : "\nFAILED\n");
process.exit(ok ? 0 : 1);
