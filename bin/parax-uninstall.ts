#!/usr/bin/env bun
/**
 * @fileoverview parax 卸载器:移除各宿主里装的技能,可选清全局状态。
 *
 * 用法:
 *   bun bin/parax-uninstall.ts               预览会删什么,然后要求确认
 *   bun bin/parax-uninstall.ts --force       不问直接删
 *   bun bin/parax-uninstall.ts --keep-state  删技能但保留 ~/.parax/ 数据
 *
 * 删什么(按宿主配置驱动):
 *   ~/.claude/skills/parax-*   claude 宿主的每技能目录(setup.ts 建的)
 *   ~/.codex/skills/parax*     codex 宿主的技能链接 + 运行时根
 *   ~/.parax/                  全局状态(计划/账本/经验/配置)——--keep-state 保留
 *
 * 只认 parax- 前缀的条目:前缀是 setup 的构造约定,别人的技能不碰。
 * 卸载绝不中途崩(单条删除失败记下继续),与参照实现同姿势。
 */
import {existsSync, readdirSync, rmSync} from "node:fs";
import {join} from "node:path";
import {homedir} from "node:os";
import {ALL_HOST_CONFIGS} from "../hosts/index.ts";
import {validateAllConfigs} from "../scripts/host-config.ts";

/** 接受的参数闭集。这条命令会删东西,未知参数必须挡下,不能默默当没看见。 */
const UNINSTALL_FLAGS = ["--force", "--keep-state", "--help", "-h"] as const;

const ARGS = process.argv.slice(2);
const UNKNOWN = ARGS.filter((a) => !(UNINSTALL_FLAGS as readonly string[]).includes(a));
if (UNKNOWN.length > 0) {
    process.stderr.write(
        `parax-uninstall: unknown argument "${UNKNOWN[0]}" (accepts ${UNINSTALL_FLAGS.join(" | ")})\n`,
    );
    process.exit(2);
}
if (ARGS.includes("--help") || ARGS.includes("-h")) {
    process.stdout.write(
        "Usage: parax-uninstall [--force] [--keep-state]\n\n" +
        "  --force       delete without the confirmation preview\n" +
        "  --keep-state  leave the parax state directory in place\n",
    );
    process.exit(0);
}

const FORCE = ARGS.includes("--force");
const KEEP_STATE = ARGS.includes("--keep-state");
const STATE_DIR = process.env["PARAX_STATE_ROOT"] ?? join(homedir(), ".parax");

/** 收集将要删除的路径(宿主技能目录里 parax- 前缀的条目 + 运行时根)。 */
function collectTargets(): string[] {
    const targets: string[] = [];
    for (const host of ALL_HOST_CONFIGS) {
        // claude 形态:<globalRoot>/parax-* 每技能目录;codex 形态:globalRoot 本身是
        // 运行时根(~/.codex/skills/parax),同级还有 parax-* 技能链接。两种统一按
        // "globalRoot 的父目录下所有 parax* 条目"收——覆盖两种安装形态。
        const skillsParent = host.name === "claude"
            ? join(homedir(), host.globalRoot)
            : join(homedir(), host.globalRoot, "..");
        if (!existsSync(skillsParent)) {
            continue;
        }
        for (const entry of readdirSync(skillsParent)) {
            if (entry === "parax" || entry.startsWith("parax-")) {
                targets.push(join(skillsParent, entry));
            }
        }
    }
    if (!KEEP_STATE && existsSync(STATE_DIR)) {
        targets.push(STATE_DIR);
    }
    return targets;
}

function main(): void {
    // 配置的路径字段会拼进 rmSync 目标——先过校验,挡住 ./../ 遍历,不然坏配置能删到仓库外。
    const cfgErrors = validateAllConfigs(ALL_HOST_CONFIGS);
    if (cfgErrors.length > 0) {
        for (const e of cfgErrors) {
            console.error(`host-config: ${e}`);
        }
        process.exit(1);
    }
    const targets = collectTargets();
    if (targets.length === 0) {
        console.log("Nothing to remove — parax is not installed.");
        return;
    }

    console.log("This will remove parax from your system:");
    for (const t of targets) {
        console.log(`  ${t}`);
    }

    if (!FORCE) {
        const reply = prompt("Continue? [y/N]") ?? "";
        if (!/^y(es)?$/i.test(reply.trim())) {
            console.log("Aborted.");
            return;
        }
    }

    const removed: string[] = [];
    for (const t of targets) {
        try {
            rmSync(t, {recursive: true, force: true});
            removed.push(t);
        } catch (e) {
            console.error(`  warning: could not remove ${t}: ${(e as Error).message}`);
        }
    }

    console.log(`Removed: ${removed.length} entries. parax uninstalled.`);
}

if (import.meta.main) {
    main();
}
