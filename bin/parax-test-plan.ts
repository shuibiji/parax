#!/usr/bin/env bun
/**
 * @fileoverview 写入并读回工程评审和 Ship 的四节测试清单
 */
import {readFileSync} from "node:fs";
import {newId, refreshFts, utcNow, withProjectRead, withProjectWrite, type TestPlanRow} from "../lib/db";
import {assertAbsoluteStateRoot, deriveProjectIdentity, paraxStateRoot} from "../lib/config/settings.ts";
import {gitOutput, gitResult} from "../lib/git-repo.ts";
import {parseTestPlan, parseTestPlanInput, renderTestPlan, TEST_PLAN_REPO, type TestPlanSource} from "../lib/services/test-plan.ts";

/**
 * 从远端地址取不含主机和认证信息的仓库路径
 */
function repositoryLabel(): string {
    const remote = gitOutput(["remote", "get-url", "origin"]);
    if (!remote) {
        return "N/A";
    }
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
    return TEST_PLAN_REPO.test(name) ? name : "N/A";
}

/**
 * 按主键读取并核对清单正文和来源信息
 * @param slug 项目代号
 * @param id 清单主键
 */
function readTestPlan(slug: string, id: string) {
    const row = withProjectRead(paraxStateRoot(), slug, (db, project) => db.query<TestPlanRow, [string, string]>(
        "SELECT * FROM parax_test_plans WHERE project_id = ? AND id = ?",
    ).get(project, id));
    if (!row) {
        throw new Error(`Test plan not found: ${id}`);
    }
    const value = parseTestPlan(id, row.content);
    if (row.source !== (value.generatedBy === "/ship" ? "ship" : "eng-review") || value.branch !== row.branch
        || value.generatedOn !== row.generated_on || value.repo !== row.repo) {
        throw new Error("Test Plan metadata does not match its record");
    }
    return value;
}

/**
 * 校验清单后写入当前项目并返回快照
 * @param slug 项目代号
 * @param source 清单来源
 * @param input 四节清单的语义输入
 * @param gitRemote 首次登记项目时使用的远端地址
 */
function writeTestPlan(slug: string, source: TestPlanSource, input: unknown, gitRemote?: string) {
    const result = gitResult(["branch", "--show-current"], process.cwd());
    if (result.exitCode !== 0) {
        throw new Error(result.stderr.trim() || "Could not read the current Git branch");
    }
    const branch = result.stdout || "HEAD";
    const date = new Date().toLocaleDateString("sv-SE");
    const repo = repositoryLabel();
    const id = newId();
    const body = renderTestPlan(source, date, branch, repo, parseTestPlanInput(input));
    const snapshot = parseTestPlan(id, body);
    return withProjectWrite(paraxStateRoot(), slug, (db, project, user) => {
        db.run(`INSERT INTO parax_test_plans (id, created_by, created_at, updated_by, updated_at,
            project_id, source, branch, repo, generated_on, content) VALUES (?1, ?2, ?3, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`,
        [id, user, utcNow(), project, source, branch, repo, date, body]);
        refreshFts(db, {project_id: project, source_table: "parax_test_plans", source_id: id, title: `Test Plan: ${branch}`, content: body, tags: source});
        return snapshot;
    }, gitRemote);
}

/**
 * 执行清单的读取或写入命令
 * @param args 命令行参数
 */
function main(args: string[]): void {
    assertAbsoluteStateRoot();
    const {slug, gitRemote} = deriveProjectIdentity();
    let snapshot;
    if (args.length === 2 && args[0] === "read" && args[1]) {
        snapshot = readTestPlan(slug, args[1]);
    } else if (args.length === 1 && args[0] === "list") {
        snapshot = withProjectRead(paraxStateRoot(), slug, (db, project) => db.query(`SELECT id AS path, source, branch, repo,
            generated_on AS generatedOn FROM parax_test_plans WHERE project_id = ? ORDER BY rowid DESC`).all(project)) ?? [];
    } else if (args.length === 3 && args[0] === "write" && args[1] === "--source" && (args[2] === "eng-review" || args[2] === "ship")) {
        snapshot = writeTestPlan(slug, args[2], JSON.parse(readFileSync(0, "utf8")), gitRemote);
    } else {
        throw new Error("usage: parax-test-plan.ts write --source eng-review|ship | read <id> | list");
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
