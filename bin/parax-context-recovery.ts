/**
 * @fileoverview 恢复当前项目的检查点、方向文档、分支评审行数和有效决定
 */
import {spawnSync} from "node:child_process";
import {readdirSync} from "node:fs";
import {join} from "node:path";
import {contextCheckpointDirectory, readContextCheckpoint} from "../lib/context-checkpoint.ts";
import {decisionPaths, filterByScope, readActive} from "../lib/decision-log.ts";
import {paraxStateRoot} from "../lib/project-settings.ts";
import {countBranchReviews} from "./parax-review-log.ts";
import {listRecentPlanDirections} from "./parax-plan-direction.ts";
import {datamarkRows} from "./parax-decision.ts";
import {assertAbsoluteStateRoot, deriveSlug} from "./parax-slug.ts";

/**
 * 列出直属项，目录缺席时按空目录处理
 * @param directory 资料目录
 */
function entries(directory: string) {
    try {
        return readdirSync(directory, {withFileTypes: true});
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            return [];
        }
        throw error;
    }
}

/**
 * 读取第一份有效检查点，保留坏档诊断
 * @param slug 项目标识
 */
function checkpoint(slug: string): number {
    const dir = contextCheckpointDirectory(slug);
    const names = entries(dir).filter((entry) => !entry.isDirectory() && entry.name.endsWith(".md"))
        .map((entry) => entry.name).sort().reverse();
    let code = 0;
    for (const name of names) {
        const path = join(dir, name);
        try {
            console.log(`Checkpoint: ${JSON.stringify({path, checkpoint: readContextCheckpoint(path, dir)})}`);
            break;
        } catch (error) {
            console.error((error as Error).message);
            if ((error as NodeJS.ErrnoException).code) {
                code = 1;
            }
        }
    }
    return code;
}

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
    if (!/^[A-Za-z0-9._-]+$/.test(slug) || slug === "." || slug === "..") {
        throw new Error(`invalid project slug: ${slug}`);
    }
    if (supplied === undefined) {
        console.log(`SLUG: ${slug}`);
    }
    let code = 0;
    if (!skip) {
        try {
            code = checkpoint(slug);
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
        const rows = filterByScope(readActive(decisionPaths(paraxStateRoot(), slug)), {branch})
            .sort((left, right) => right.date.localeCompare(left.date)).slice(0, 5);
        console.log(`Active decisions: ${JSON.stringify(datamarkRows(rows))}`);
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
