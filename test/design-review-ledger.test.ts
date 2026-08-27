/**
 * @fileoverview 验证完整和轻量设计评审的台账写入命令
 */
import {afterEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {genDesignReviewLite} from "../scripts/resolvers/gen-design-review-lite.ts";
import {genDesignReviewPolicy} from "../scripts/resolvers/gen-design-review-policy.ts";

const ROOT = join(import.meta.dir, "..");
const dirs: string[] = [];

/**
 * 提取指定记录类型的台账命令
 * @param text 生成正文
 * @param type 台账记录类型
 * @returns 台账写入命令
 */
function ledgerCommands(text: string, type: string): string[] {
    return text.split("\n")
        .map((line) => line.trim())
        .filter((line) => line.includes(`\"type\":\"${type}\"`) && line.includes("parax-review-log.ts write"));
}

/**
 * 创建隔离的台账仓库
 * @returns 仓库、家目录和提交编号
 */
function fixture(): {repo: string; home: string; head: string} {
    const root = mkdtempSync(join(tmpdir(), "parax-design-review-ledger-"));
    dirs.push(root);
    const repo = join(root, "repo");
    const home = join(root, "home");
    mkdirSync(repo);
    mkdirSync(home);
    /**
     * 在夹具仓库中执行命令
     * @param args 命令及其参数
     * @returns 子进程结果
     */
    const run = (args: string[]) => Bun.spawnSync(args, {
        cwd: repo,
        env: {...process.env, HOME: home},
        stdout: "pipe",
        stderr: "pipe",
    });
    for (const args of [
        ["git", "init", "-q", "-b", "main"],
        ["git", "config", "user.name", "parax test"],
        ["git", "config", "user.email", "test@parax.invalid"],
    ]) {
        const result = run(args);
        expect(result.exitCode, result.stderr.toString()).toBe(0);
    }
    writeFileSync(join(repo, "README.md"), "fixture\n");
    for (const args of [["git", "add", "README.md"], ["git", "commit", "-qm", "fixture"]]) {
        const result = run(args);
        expect(result.exitCode, result.stderr.toString()).toBe(0);
    }
    const head = run(["git", "rev-parse", "--short", "HEAD"]);
    expect(head.exitCode, head.stderr.toString()).toBe(0);
    return {repo, home, head: head.stdout.toString().trim()};
}

afterEach(() => {
    for (const directory of dirs.splice(0)) {
        rmSync(directory, {recursive: true, force: true});
    }
});

describe("Design review ledger producers", () => {
    test("full review emits separate Plan-bound and standalone records with audit identity", () => {
        const commands = ledgerCommands(genDesignReviewPolicy(), "design-review");
        expect(commands).toHaveLength(2);
        expect(commands.filter((command) => command.includes('"plan":"<basename>"'))).toHaveLength(1);
        expect(commands.filter((command) => !command.includes('"plan":'))).toHaveLength(1);
        for (const command of commands) {
            for (const field of ["audit_id", "report_path", "mode", "issues_found", "issues_fixed", "unresolved", "commit", "ts"]) {
                expect(command).toContain(`"${field}":`);
            }
        }
    });

    test("lite review emits one branch-only static record", () => {
        const commands = ledgerCommands(genDesignReviewLite(), "design-review-lite");
        expect(commands).toHaveLength(1);
        const command = commands[0]!;
        expect(command).not.toContain('"plan":');
        for (const field of ["frontend_files", "mechanical_issues", "unresolved_visual_recommendations", "commit", "ts"]) {
            expect(command).toContain(`"${field}":`);
        }
        expect(command).not.toContain("audit_id");
        expect(command).not.toContain("report_path");
    });

    test("generated commands write distinct records through the production CLI", () => {
        const fx = fixture();
        const commands = [
            ...ledgerCommands(genDesignReviewPolicy(), "design-review"),
            ...ledgerCommands(genDesignReviewLite(), "design-review-lite"),
        ];
        expect(commands).toHaveLength(3);
        for (const [index, source] of commands.entries()) {
            const command = source
                .replace("<basename>", "fixture-plan.md")
                .replace("<ISO-8601>", `2026-08-24T10:0${index}:00Z`)
                .replace("<clean|issues_found>", "clean")
                .replace("<PASS|FAIL|UNVERIFIED|not_applicable>", "not_applicable")
                .replace("<full|quick|deep|diff-aware|regression>", "full")
                .replace("<stable-audit-id>", `audit-${index}`)
                .replace("<exact-report-path>", `/audit/report-${index}.md`)
                .replace("<short-sha>", fx.head)
                .replace(/:N\b/g, ":0");
            expect(command).not.toMatch(/<[^>]+>|:N\b/);
            const result = Bun.spawnSync(["bash", "-c", command], {
                cwd: fx.repo,
                env: {...process.env, HOME: fx.home, PARAX_ROOT: ROOT},
                stdout: "pipe",
                stderr: "pipe",
            });
            expect(result.exitCode, `${source}\n${result.stderr.toString()}`).toBe(0);
        }

        const read = Bun.spawnSync(["bun", join(ROOT, "bin/parax-review-log.ts"), "read"], {
            cwd: fx.repo,
            env: {...process.env, HOME: fx.home},
            stdout: "pipe",
            stderr: "pipe",
        });
        expect(read.exitCode, read.stderr.toString()).toBe(0);
        const records = JSON.parse(read.stdout.toString().split("\n---HEAD---\n")[0]!) as Array<Record<string, unknown>>;
        expect(records.map((record) => record.type)).toEqual([
            "design-review",
            "design-review",
            "design-review-lite",
        ]);
        expect(records[0]).toMatchObject({plan: "fixture-plan.md", audit_id: "audit-0"});
        expect(records[1]).not.toHaveProperty("plan");
        expect(records[2]).not.toHaveProperty("plan");
    });
});
