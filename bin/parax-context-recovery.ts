/**
 * @fileoverview 恢复当前项目的检查点、方向文档、分支评审行数、有效决定和经验
 */
import {spawnSync} from "node:child_process";
import {listContextCheckpoints} from "../lib/artifacts/context-checkpoint";
import {projectStateDir} from "../lib/db";
import {searchLearnings} from "./parax-learning";
import {filterByScope, readActive} from "../lib/decision-log";
import {paraxStateRoot} from "../lib/config/settings.ts";
import {countBranchReviews} from "./parax-review-log.ts";
import {listRecentPlanDirections} from "./parax-plan-direction.ts";
import {datamarkRows} from "./parax-decision.ts";
import {assertAbsoluteStateRoot, deriveSlug} from "./parax-slug.ts";

/**
 * 输出最近三份方向的编号
 * @param slug 项目代号
 */
function directions(slug: string): number {
    try {
        console.log(`Direction files: ${JSON.stringify(listRecentPlanDirections(slug))}`);
        return 0;
    } catch (error) {
        console.error((error as Error).message);
        return 1;
    }
}

/**
 * 按顺序读取恢复资料，保留各项独立的结果和错误
 */
function main(): number {
    const args = process.argv.slice(2);
    let supplied: string | undefined;
    let skip = false;
    for (let i = 0; i < args.length; i++) {
        if (args[i] === "--skip-checkpoint" && !skip) {
            skip = true;
        } else if (args[i] === "--slug" && supplied === undefined && args[i + 1]) {
            supplied = args[++i];
        } else {
            throw new Error("Usage: parax-context-recovery.ts [--slug <slug>] [--skip-checkpoint]");
        }
    }
    assertAbsoluteStateRoot();
    const slug = supplied ?? deriveSlug();
    if (!/^[A-Za-z0-9._-]+$/.test(slug) || /^\.+$/.test(slug)) {
        throw new Error(`invalid project slug: ${slug}`);
    }
    if (supplied === undefined) {
        console.log(`SLUG: ${slug}`);
    }
    let code = 0;
    if (!skip) {
        try {
            const {latest, unreadable} = listContextCheckpoints(projectStateDir(paraxStateRoot(), slug), true);
            for (const item of unreadable) {
                console.error(item.reason);
            }
            if (latest) {
                console.log(`Checkpoint: ${JSON.stringify(latest)}`);
            }
        } catch (error) {
            console.error((error as Error).message);
            code = 1;
        }
    }
    code = directions(slug) || code;
    const git = spawnSync("git", ["branch", "--show-current"], {encoding: "utf8", env: {...process.env, LANGUAGE: "C"}});
    let branch: string | undefined;
    let gitCode = 0;
    if (git.status === 0 || (git.status === 128 && /^fatal: not a git repository \(/m.test(git.stderr))) {
        const named = git.status === 0 ? git.stdout.trim() : "";
        branch = git.status === 0 ? named || "HEAD" : undefined;
        try {
            console.log(`Review file lines: ${countBranchReviews(slug, named)}`);
        } catch (error) {
            console.error((error as Error).message);
            code = 1;
        }
    } else {
        console.error(git.error?.message ?? git.stderr.trimEnd());
        gitCode = git.status ?? 1;
    }
    try {
        const rows = filterByScope(readActive(paraxStateRoot(), slug), {branch})
            .sort((left, right) => right.date.localeCompare(left.date)).slice(0, 5);
        console.log(`Active decisions: ${JSON.stringify(datamarkRows(rows))}`);
    } catch (error) {
        console.error((error as Error).message);
        code = 1;
    }
    try {
        console.log(`Learnings: ${JSON.stringify(searchLearnings(slug, {limit: 5}))}`);
    } catch (error) {
        console.error((error as Error).message);
        code = 1;
    }
    return gitCode || code;
}

if (import.meta.main) {
    try {
        process.exitCode = main();
    } catch (error) {
        console.error((error as Error).message);
        process.exitCode = 1;
    }
}
