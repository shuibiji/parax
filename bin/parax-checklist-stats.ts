#!/usr/bin/env bun
/**
 * @fileoverview 统计项目评审清单的派发次数和发现数量
 */

import {existsSync, readdirSync} from "node:fs";
import {resolve} from "node:path";
import {readJsonl} from "../lib/jsonl-store.ts";
import {collaborationPaths,resolveArtifactScope} from "../lib/project-settings.ts";
import {slugify} from "./parax-slug.ts";

// 永不自动淘汰的低概率高代价清单
const NEVER_GATE = new Set(["security", "data-migration"]);

// 零发现清单进入淘汰候选前的最少派发次数
const GATE_MIN_DISPATCHES = 10;

/**
 * 单份清单的累计统计
 */
interface ChecklistTally {
    dispatched: number;
    findings: number;
}

/**
 * 评审台账中的单份清单记录
 */
interface ChecklistEntry {
    dispatched?: boolean;
    findings?: number;
}

/**
 * 从参数或当前仓库推导项目代号
 *
 * 外部传入的代号始终经过清理避免逃出项目目录
 * @param argv 进程参数
 * @returns 当前项目代号
 */
function resolveSlug(argv: string[]): string {
    const passed = argv[2];
    if (passed) {
        return slugify(passed);
    }
    const remote = Bun.spawnSync(["git", "remote", "get-url", "origin"], {
        stdout: "pipe",
        stderr: "pipe",
    });
    const url = remote.stdout?.toString().trim() || "";
    return slugify(url || process.cwd());
}

/**
 * 返回当前仓库根目录
 * @returns 仓库根目录或当前目录
 */
function repositoryRoot(): string {
    const result = Bun.spawnSync(["git","rev-parse","--show-toplevel"],{
        stdout: "pipe",
        stderr: "pipe",
    });
    return result.exitCode === 0
        ? resolve(result.stdout.toString().trim())
        : resolve(process.cwd());
}

/**
 * 汇总项目所有分支的评审清单数据
 * @param dir 项目状态目录
 * @returns 清单累计数据和有效评审数量
 */
function tallyChecklists(dir: string): [Map<string, ChecklistTally>, number] {
    const tally = new Map<string, ChecklistTally>();
    let reviewsAnalyzed = 0;

    if (!existsSync(dir)) {
        return [tally, 0];
    }

    const ledgers = readdirSync(dir).filter((file) => file.endsWith("-reviews.jsonl"));
    for (const file of ledgers) {
        for (const raw of readJsonl(`${dir}/${file}`)) {
            // 跳过格式损坏的历史台账行避免中断尽力统计
            if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
                continue;
            }
            const checklists = (raw as {checklists?: unknown}).checklists;
            if (typeof checklists !== "object" || checklists === null || Array.isArray(checklists)) {
                continue;
            }
            reviewsAnalyzed++;
            for (const [name, rawInfo] of Object.entries(checklists)) {
                if (typeof rawInfo !== "object" || rawInfo === null || Array.isArray(rawInfo)) {
                    continue;
                }
                const info = rawInfo as ChecklistEntry;
                // 只把严格的布尔真计为一次派发
                if (info.dispatched !== true) {
                    continue;
                }
                const current = tally.get(name) ?? {dispatched: 0, findings: 0};
                current.dispatched++;
                // 非有限值和非正数发现数按零处理
                const found = info.findings;
                const safe = typeof found === "number" && Number.isFinite(found) && found > 0 ? found : 0;
                current.findings += safe;
                tally.set(name, current);
            }
        }
    }
    return [tally, reviewsAnalyzed];
}

/**
 * 输出当前项目的清单派发统计
 */
function main(): void {
    const slug = resolveSlug(process.argv);
    const root = repositoryRoot();
    const scope = resolveArtifactScope(root,slug);
    const dir = collaborationPaths(root,slug,scope).reviewDir;
    const [tally, reviewsAnalyzed] = tallyChecklists(dir);

    process.stdout.write(`CHECKLIST_STATS: ${reviewsAnalyzed} reviews analyzed\n`);

    for (const name of [...tally.keys()].sort()) {
        const stats = tally.get(name)!;
        const percentage = stats.dispatched > 0
            ? Math.round((100 * stats.findings) / stats.dispatched)
            : 0;
        let tag = "";
        if (NEVER_GATE.has(name)) {
            tag = " [NEVER_GATE]";
        } else if (stats.dispatched >= GATE_MIN_DISPATCHES && stats.findings === 0) {
            tag = " [GATE_CANDIDATE]";
        }
        process.stdout.write(
            `${name}: ${stats.dispatched}/${reviewsAnalyzed} dispatched, ${stats.findings} findings (${percentage}%)${tag}\n`,
        );
    }
}

if (import.meta.main) {
    main();
}
