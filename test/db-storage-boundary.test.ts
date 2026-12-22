/**
 * @fileoverview 用真实命令验证冷读、首次写入和旧文件的存储边界
 */
import {afterEach, beforeEach, expect, test} from "bun:test";
import {execFileSync, spawnSync} from "node:child_process";
import {existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, join} from "node:path";
import {readPlanning} from "../lib/artifacts/plan-artifact.ts";
import {publishCasePlan} from "./helpers/plan-case-fixture";

const ROOT = join(import.meta.dir, "..");
let home: string;
let repo: string;
let state: string;
let project: string;
let env: NodeJS.ProcessEnv;

beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "db-boundary-"));
    repo = join(home, "repo");
    state = join(home, "state");
    project = join(state, "projects", "fixture");
    env = {...process.env, HOME: home, TMPDIR: home, PARAX_STATE_ROOT: state, PARAX_PROJECT_SLUG: "fixture", SLUG: "fixture"};
    mkdirSync(repo);
    execFileSync("git", ["init", "-q", "-b", "main"], {cwd: repo, env});
    execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", "commit", "-qm", "seed", "--allow-empty"], {cwd: repo, env});
});

afterEach(() => rmSync(home, {recursive: true, force: true}));

/**
 * 在隔离项目运行命令并核对退出码
 * @param name 命令名称
 * @param args 命令参数
 * @param input 标准输入的语义对象
 * @param status 预期退出码
 */
function cli(name: string, args: string[], input?: unknown, status = 0): string {
    const result = spawnSync(process.execPath, [join(ROOT, `bin/parax-${name}.ts`), ...args], {
        cwd: repo, env, encoding: "utf8", input: JSON.stringify(input),
    });
    expect(result.status, `${name} ${args.join(" ")}: ${result.stderr}`).toBe(status);
    return result.stdout.trim();
}

/**
 * 核对缺库时的默认配置和空记录
 */
function expectColdRecords() {
    expect(cli("config", ["get", "update_check"])).toBe("true");
    expect(JSON.parse(cli("learning", ["search"]))).toEqual([]);
    expect(JSON.parse(cli("decision", ["read-active"]))).toEqual([]);
    expect(cli("review-log", ["read"]).split("\n---HEAD---\n")[0]).toBe("[]");
}

test("cold CLI reads return empty results without creating state", () => {
    expectColdRecords();
    expect(cli("slug", [])).toBe("fixture");
    expect(cli("plan", ["list"])).toBe("NO_PLAN");
    expect(JSON.parse(cli("context-checkpoint", ["list"]))).toEqual({branch: "main", checkpoints: [], unreadable: []});
    expect(JSON.parse(cli("qa-run", ["list"]))).toEqual({runs: []});
    expect(JSON.parse(cli("evidence", ["check", "--label", "unit"], undefined, 1))).toMatchObject({status: "MISSING", reason: "no run"});
    expect(JSON.parse(cli("design", ["taste", "show"])).sessions).toEqual([]);
    expect(existsSync(state)).toBe(false);
});

test("first writes persist in one database with only test logs and QA evidence directories", () => {
    cli("config", ["set", "update_check", "false"]);
    expect(cli("config", ["get", "update_check"])).toBe("false");
    const plan = publishCasePlan(ROOT, repo, env, "Keep project records together.", "Read the stored records.");
    cli("learning", ["log"], {type: "pattern", key: "storage", insight: "Use one database.", confidence: 8});
    cli("decision", ["write"], {decision: "Use one database."});
    cli("review-log", ["write"], {type: "review", plan: basename(plan), status: "clean", issues_found: 0, critical: 0, informational: 0, quality_score: 10});
    const input = join(home, "checkpoint.json");
    writeFileSync(input, JSON.stringify({title: "Storage", branch: "main", files_modified: [], summary: "Saved records.",
        decisions_made: "Use SQLite.", remaining_work: "Verify storage.", notes: "None."}));
    cli("context-checkpoint", ["save", input]);
    cli("test-plan", ["write", "--source", "eng-review"], {affectedPagesRoutes: ["Settings"], keyInteractionsToVerify: ["Save"],
        edgeCases: ["Empty project"], criticalPaths: ["Read the saved value"]});
    const qa = JSON.parse(cli("qa-run", ["init"], {owner: "qa", requestedTarget: "Settings", scopeLabels: ["settings"],
        planPath: null, targetRevision: null, baselineRunId: null}));
    cli("evidence", ["run", "--label", "unit", "--", "echo", "passed"]);
    cli("design", ["taste", "approved", join(home, "variant-A.png")]);

    expect(readdirSync(state).sort()).toEqual(["parax.db", "projects"]);
    expect(readPlanning(state, "fixture", (db, projectId, userId) => db.query(`SELECT
        (SELECT count(*) FROM parax_plans WHERE project_id = ?1),
        (SELECT count(*) FROM parax_learnings WHERE project_id = ?1),
        (SELECT count(*) FROM parax_decisions WHERE project_id = ?1),
        (SELECT count(*) FROM parax_reviews WHERE project_id = ?1),
        (SELECT count(*) FROM parax_context_checkpoints WHERE project_id = ?1 AND user_id = ?2),
        (SELECT count(*) FROM parax_test_plans WHERE project_id = ?1),
        (SELECT count(*) FROM parax_qa_runs WHERE project_id = ?1),
        (SELECT count(*) FROM parax_test_evidence WHERE project_id = ?1 AND exit_code = 0),
        (SELECT count(*) FROM parax_designs WHERE project_id = ?1 AND kind = 'taste')`)
        .values(projectId, userId))).toEqual([[1, 1, 1, 1, 1, 1, 1, 1, 1]]);
    expect(readdirSync(join(state, "projects"))).toEqual(["fixture"]);
    expect(readdirSync(project).sort()).toEqual(["logs", "qa-runs"]);
    expect(readdirSync(join(project, "logs"))).toEqual([expect.stringMatching(/^test-.+\.log$/)]);
    expect(readdirSync(join(project, "qa-runs"))).toEqual([qa.run.runId]);
    expect(readdirSync(qa.runDir)).toEqual(["evidence"]);
    expect(readdirSync(join(qa.runDir, "evidence"))).toEqual([]);
});

test("cold reads and first writes ignore and preserve existing text records", () => {
    mkdirSync(project, {recursive: true});
    const ts = new Date().toISOString();
    const decision = {id: crypto.randomUUID(), kind: "decide", decision: "Old choice", scope: "repo", date: ts, source: "user"};
    const review = {type: "review", ts, status: "clean", commit: "abc1234", plan: "none",
        issues_found: 0, critical: 0, informational: 0, quality_score: 10};
    const learning = {type: "pattern", key: "old", insight: "Old entry", confidence: 8, trusted: false, ts};
    const legacy = new Map([
        [join(state, "config.json"), '{"update_check":"false"}\n'],
        [join(state, "projects", "old.json"), "{}\n"],
        [join(project, "config.json"), '{"version":1,"base_branch":"legacy"}\n'],
        [join(project, "main-reviews.jsonl"), `${JSON.stringify(review)}\n`],
        [join(project, "decisions.active.json"), `${JSON.stringify([decision])}\n`],
        [join(project, "decisions.jsonl"), `${JSON.stringify(decision)}\n`],
        [join(project, "learnings.jsonl"), `${JSON.stringify(learning)}\n`],
    ]);
    for (const [path, text] of legacy) {
        writeFileSync(path, text);
    }
    /**
     * 核对每份旧文件仍在原处且内容未变
     */
    function expectUnchanged() {
        for (const [path, text] of legacy) {
            expect(readFileSync(path, "utf8")).toBe(text);
        }
    }
    expectColdRecords();
    expect(JSON.parse(cli("branch-policy", ["status"])).base).toBe("main");
    expect(readdirSync(state).sort()).toEqual(["config.json", "projects"]);
    expect(readdirSync(project).sort()).toEqual(["config.json", "decisions.active.json", "decisions.jsonl", "learnings.jsonl", "main-reviews.jsonl"]);
    expectUnchanged();

    cli("config", ["set", "branch_naming_default", "smart"]);
    cli("decision", ["write"], {decision: "New choice"});
    expect(cli("config", ["get", "branch_naming_default"])).toBe("smart");
    expect(cli("config", ["get", "update_check"])).toBe("true");
    expect(JSON.parse(cli("branch-policy", ["status"]))).toMatchObject({base: "main", naming: {mode: "smart"}});
    expect(JSON.parse(cli("decision", ["read-active"]))).toEqual([expect.objectContaining({decision: "New choice"})]);
    expect(JSON.parse(cli("learning", ["search"]))).toEqual([]);
    expect(cli("review-log", ["read"]).split("\n---HEAD---\n")[0]).toBe("[]");
    expectUnchanged();
});
