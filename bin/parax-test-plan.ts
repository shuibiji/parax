#!/usr/bin/env bun
/**
 * @fileoverview 写入并读回工程评审和 Ship 的四节测试清单
 */
import {execFileSync} from "node:child_process";
import {existsSync, readFileSync} from "node:fs";
import {userInfo} from "node:os";
import {dirname, join, resolve} from "node:path";
import {withFileLock, writeFileAtomic} from "../lib/file-transaction.ts";
import {paraxStateRoot, safeSlug} from "../lib/project-settings.ts";
import {parseTestPlan, parseTestPlanInput, renderTestPlan, type TestPlanSource} from "../lib/test-plan.ts";
import {deriveSlug, sanitizeBranch, slugify} from "./parax-slug.ts";

/**
 * 从远端地址取不含主机和认证信息的仓库路径
 */
function repositoryLabel(): string {
    const origin = Bun.spawnSync(["git", "remote", "get-url", "origin"], {stdout: "pipe", stderr: "pipe"});
    const remote = origin.stdout.toString().trim();
    let path: string;
    if (remote.includes("://")) {
        try {
            path = new URL(remote).pathname;
        } catch {
            return "N/A";
        }
    } else {
        path = /^(?:[^/@:]+@)?[^/:]+:(.+)$/.exec(remote)?.[1] ?? "";
    }
    const name = path.replace(/^\/+|\/+$/g, "").replace(/\.git$/, "");
    return name.includes("/") ? name : "N/A";
}

/**
 * 按清单文件名选定来源并读回四节内容
 * @param directory 当前项目的产物目录
 * @param file 指定的清单路径
 */
function readTestPlan(directory: string, file: string) {
    const path = resolve(file);
    if (dirname(path) !== directory) {
        throw new Error(`Invalid test plan path: ${path}`);
    }
    const body = readFileSync(path, "utf8");
    return parseTestPlan(path, body);
}

/**
 * 在当前项目目录写入新清单并返回实际读回的快照
 * @param directory 当前项目的产物目录
 * @param source 清单来源
 * @param input 四节清单的语义输入
 */
function writeTestPlan(directory: string, source: TestPlanSource, input: unknown) {
    const branch = execFileSync("git", ["branch", "--show-current"], {encoding: "utf8"}).trim() || "HEAD";
    const now = new Date();
    const [date, time] = now.toLocaleString("sv-SE", {hour12: false}).split(" ");
    const stamp = `${date!.replaceAll("-", "")}-${time!.replaceAll(":", "")}`;
    const path = join(directory, `${slugify(userInfo().username)}-${sanitizeBranch(branch)}-${source}-test-plan-${stamp}.md`);
    const body = renderTestPlan(source, date!, branch, repositoryLabel(), parseTestPlanInput(input));
    return withFileLock(path, "test plan", () => {
        if (existsSync(path)) {
            throw new Error(`Test plan already exists: ${path}`);
        }
        writeFileAtomic(path, body);
        const snapshot = readTestPlan(directory, path);
        if (snapshot.body !== body) {
            throw new Error(`Test plan readback differs from the written content: ${path}`);
        }
        return snapshot;
    });
}

/**
 * 执行清单的读取或写入命令
 * @param args 命令行参数
 */
function main(args: string[]): void {
    const directory = join(paraxStateRoot(), "projects", safeSlug(deriveSlug()));
    let snapshot;
    if (args.length === 2 && args[0] === "read" && args[1]) {
        snapshot = readTestPlan(directory, args[1]);
    } else if (args.length === 3 && args[0] === "write" && args[1] === "--source" && (args[2] === "eng-review" || args[2] === "ship")) {
        snapshot = writeTestPlan(directory, args[2], JSON.parse(readFileSync(0, "utf8")));
    } else {
        throw new Error("usage: parax-test-plan.ts write --source eng-review|ship | read <file.md>");
    }
    process.stdout.write(`${JSON.stringify(snapshot)}\n`);
}

if (import.meta.main) {
    try {
        main(process.argv.slice(2));
    } catch (error) {
        process.stderr.write(`${(error as Error).message}\n`);
        process.exitCode = 1;
    }
}
