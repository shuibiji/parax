/**
 * @fileoverview 验证并行分波、本轮关口预览和整批写入边界
 */
import {Database} from "bun:sqlite";
import {expect, test} from "bun:test";
import {ensureProject, PARAX_DDL} from "../lib/db";
import {buildGuidedDispatchPreview, confirmAndPersistDispatch} from "../lib/orchestrator/dispatch-confirm";
import type {DispatchPreview, WaveTaskInput} from "../lib/orchestrator/parallel-types";
import {createJobBatch} from "../lib/orchestrator/store";
import {planExecutionWaves} from "../lib/orchestrator/wave-planner";

/**
 * 构造指定写路径和前置任务的分工
 * @param taskKey 任务键
 * @param allowedPaths 授权路径
 * @param dependsOn 前置任务键
 */
function task(taskKey: string, allowedPaths = [taskKey], dependsOn: string[] = []): WaveTaskInput {
    return {taskKey, skillName: "implement", assignment: `Implement ${taskKey}`, executionMode: "worker_worktree",
        agentCode: "claude", allowedPaths, dependsOn};
}

/**
 * 按波次列出任务键和预期批内序号
 * @param tasks 工作稿分工
 */
function schedule(tasks: WaveTaskInput[]) {
    return planExecutionWaves(tasks).map(({wave, tasks}) => [wave, tasks.map(t => [t.taskKey, t.jobNo])]);
}

test("disjoint paths share a wave and normalized file collisions wait in input order", () => {
    expect(schedule([task("z", ["lib/a.ts"]), task("b", ["test/b.ts", "./lib//old/../a.ts"]), task("a", ["lib/c.ts"])]))
        .toEqual([[1, [["z", 1], ["a", 2]]], [2, [["b", 3]]]]);
});

test("directory overlap works in both directions without blocking a sibling prefix", () => {
    expect(schedule([task("db", ["lib/db/"]), task("file", ["lib/db/schema.ts"]), task("other", ["lib/db2"]), task("root", ["."])]))
        .toEqual([[1, [["db", 1], ["other", 2]]], [2, [["file", 3]]], [3, [["root", 4]]]]);
    expect(schedule([task("file", ["lib/db/schema.ts"]), task("db", ["lib/db"])]))
        .toEqual([[1, [["file", 1]]], [2, [["db", 2]]]]);
});

test("a diamond with a trailing chain follows dependencies even in reverse input order", () => {
    expect(schedule([task("end", ["e"], ["join"]), task("join", ["d"], ["a", "b"]),
        task("b", ["b"], ["start"]), task("a", ["a"], ["start"]), task("start")]))
        .toEqual([[1, [["start", 1]]], [2, [["b", 2], ["a", 3]]], [3, [["join", 4]]], [4, [["end", 5]]]]);
});

test("current and read-only tasks without writes share a wave but still wait for prerequisites", () => {
    const read = {...task("read", []), executionMode: "worker_readonly"} as const;
    const current = {...task("main", []), executionMode: "current"} as const;
    expect(schedule([task("write", ["."]), read, current, {...read, taskKey: "verify", dependsOn: ["write"]}]))
        .toEqual([[1, [["write", 1], ["read", 2], ["main", 3]]], [2, [["verify", 4]]]]);
});

test("unknown dependencies, duplicate keys and cycles fail explicitly", () => {
    expect(() => planExecutionWaves([task("a", [], ["missing"])])).toThrow("Unknown dependency for a: missing");
    expect(() => planExecutionWaves([task("a"), task("a")])).toThrow("Duplicate task key: a");
    expect(() => planExecutionWaves([task("ready"), task("a", [], ["b"]), task("b", [], ["a"])])).toThrow(/cycle.*a, b/);
});

test("paths outside the repository are rejected", () => {
    for (const path of ["/lib/db", "lib/../../db", ""]) {
        expect(() => planExecutionWaves([task("db", [path])])).toThrow(/repository-relative/);
    }
});

/**
 * 写入本轮已存的业务记录并用正式 Plan 读回核对获批任务
 * @param db 隔离的内存连接
 */
function gate(db: Database) {
    db.run(PARAX_DDL);
    const projectId = ensureProject(db, {slug: "app"}).id;
    const draft = [task("db", ["./lib/db/"]), {...task("check", [], ["db"]), skillName: "review", executionMode: "worker_readonly",
        agentCode: "codex", modelOverride: "review-model", effortOverride: "high"}] as const;
    const preview = buildGuidedDispatchPreview(draft, ["eng.json"], "base-1");
    db.run(`INSERT INTO parax_plans (id, created_by, created_at, updated_by, updated_at, project_id, plan_key, branch, title, implementation_tasks_json)
        VALUES ('plan','u','t','u','t',?,'feature','main','Feature',?)`, [projectId, JSON.stringify(draft.map(t => t.assignment))]);
    db.run("INSERT INTO parax_cases VALUES ('case','u','t','u','t',?,'plan','Scenario')", [projectId]);
    db.run("INSERT INTO parax_test_plans VALUES ('tests','u','t','u','t',?,'eng-review','main','org/app','2026-01-01','Checklist')", [projectId]);
    return {
        projectId, preview, approved: true,
        readBackApproved: (connection: Database, shown: DispatchPreview) => {
            expect(connection).toBe(db);
            expect(connection.inTransaction).toBe(true);
            expect(shown.retainedInputs).toEqual(["eng.json"]);
            const plan = connection.query<{implementation_tasks_json: string}, [string]>(
                "SELECT implementation_tasks_json FROM parax_plans WHERE project_id = ? AND id = 'plan'").get(projectId);
            return plan?.implementation_tasks_json === JSON.stringify(shown.tasks.map(t => t.assignment));
        },
    };
}

test("guided preview uses only this draft, retained inputs and baseline despite a prior batch", () => {
    using db = new Database(":memory:");
    const {projectId} = gate(db);
    createJobBatch(db, {project_id: projectId, workflow_mode: "guided", jobs: [
        {skill_name: "ship", assignment: "Old task", execution_mode: "current", agent_code: "agy"},
    ]});
    const current = {...task("now", []), executionMode: "current", agentCode: "agy", effortOverride: ""} as const;
    expect(buildGuidedDispatchPreview([current], ["current.json"], "base-2")).toEqual({
        workflowMode: "guided", baseSha: "base-2", retainedInputs: ["current.json"],
        tasks: [{...current, wave: 1, jobNo: 1, modelOverride: null, effortOverride: null, modelLabel: "Follow", effortLabel: "Follow"}],
    });
    const empty = buildGuidedDispatchPreview([], ["empty.json"], "base-2");
    expect(empty.tasks).toEqual([]);
    expect(confirmAndPersistDispatch(db, {projectId, preview: empty, approved: true, readBackApproved: () => true})).toBeNull();
    expect(db.query("SELECT assignment FROM parax_jobs").values()).toEqual([["Old task"]]);
});

test("approval and matching read-back persist the displayed order, overrides and wave metadata together", () => {
    using db = new Database(":memory:");
    const input = gate(db);
    expect(input.preview.tasks[1]).toMatchObject({jobNo: 2, wave: 2, modelLabel: "review-model", effortLabel: "high"});
    const batch = confirmAndPersistDispatch(db, input)!;
    expect(batch.baseSha).toBe("base-1");
    expect(batch.jobs.map(j => [j.taskKey, j.jobNo, j.status])).toEqual([["db", 1, "queued"], ["check", 2, "queued"]]);
    const common = {project_id: input.projectId, batch_id: batch.batchId, workflow_mode: "guided", status: "queued"};
    expect(db.query(`SELECT id, project_id, batch_id, job_no, workflow_mode, skill_name, assignment, execution_mode, agent_code,
        model_override, effort_override, allowed_paths_json, result_summary_json, status FROM parax_jobs ORDER BY job_no`).all()).toEqual([
        {
            ...common, id: batch.jobs[0]!.jobId, job_no: 1, skill_name: "implement", assignment: "Implement db",
            execution_mode: "worker_worktree", agent_code: "claude", model_override: null, effort_override: null,
            allowed_paths_json: '["lib/db"]', result_summary_json: '{"taskKey":"db","wave":1,"dependsOn":[],"baseSha":"base-1"}',
        },
        {
            ...common, id: batch.jobs[1]!.jobId, job_no: 2, skill_name: "review", assignment: "Implement check",
            execution_mode: "worker_readonly", agent_code: "codex", model_override: "review-model", effort_override: "high",
            allowed_paths_json: "[]", result_summary_json: '{"taskKey":"check","wave":2,"dependsOn":["db"],"baseSha":"base-1"}',
        },
    ]);
});

test.each(["cancel", "mismatch"])("%s keeps all saved business rows and writes no jobs", reason => {
    using db = new Database(":memory:");
    const input = gate(db);
    if (reason === "mismatch") {
        db.run("UPDATE parax_plans SET implementation_tasks_json = '[]'");
    }
    const business = ["parax_plans", "parax_cases", "parax_test_plans"].map(table => db.query(`SELECT * FROM ${table}`));
    const before = business.map(query => query.all());
    expect(confirmAndPersistDispatch(db, {...input, approved: reason !== "cancel"})).toBeNull();
    expect(db.query("SELECT * FROM parax_jobs").all()).toEqual([]);
    expect(business.map(query => query.all())).toEqual(before);
});

test("a failed second insert rolls back the first job", () => {
    using db = new Database(":memory:");
    const input = gate(db);
    db.run(`CREATE TEMP TRIGGER reject_second BEFORE INSERT ON parax_jobs WHEN NEW.job_no = 2
        BEGIN SELECT RAISE(ABORT, 'second job failed'); END`);
    expect(() => confirmAndPersistDispatch(db, input)).toThrow("second job failed");
    expect(db.query("SELECT * FROM parax_jobs").all()).toEqual([]);
});
