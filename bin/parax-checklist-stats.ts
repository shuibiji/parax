#!/usr/bin/env bun
/**
 * @fileoverview 统计项目评审清单的派发次数和发现数量
 */

import {readAllProjectReviewRecords} from "./parax-review-log.ts";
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
 * 汇总严格评审记录中的清单数据
 * @param records 已校验评审记录
 * @returns 清单累计数据和有效评审数量
 */
function tallyChecklists(
    records: readonly Record<string, unknown>[],
): [Map<string, ChecklistTally>, number] {
    const tally = new Map<string, ChecklistTally>();
    let reviewsAnalyzed = 0;

    for (const record of records) {
        const checklists = record["checklists"];
        if (typeof checklists !== "object" || checklists === null || Array.isArray(checklists)) {
            continue;
        }
        reviewsAnalyzed++;
        for (const [name, rawInfo] of Object.entries(checklists)) {
            const info = rawInfo as ChecklistEntry;
            if (info.dispatched !== true) {
                continue;
            }
            const current = tally.get(name) ?? {dispatched: 0, findings: 0};
            current.dispatched++;
            current.findings += info.findings ?? 0;
            tally.set(name, current);
        }
    }
    return [tally, reviewsAnalyzed];
}

/**
 * 输出当前项目的清单派发统计
 */
function main(): void {
    const slug = resolveSlug(process.argv);
    let records: Record<string, unknown>[];
    try {
        records = readAllProjectReviewRecords(slug);
    } catch (error) {
        process.stderr.write(`parax-checklist-stats: ${(error as Error).message}\n`);
        process.exitCode = 1;
        return;
    }
    const [tally, reviewsAnalyzed] = tallyChecklists(records);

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
