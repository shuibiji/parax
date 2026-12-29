/**
 * @fileoverview 验证单库运行表和监控开关、跨项目认领和回执推进
 */
import type {Database} from "bun:sqlite";
import {afterEach, beforeEach, expect, test} from "bun:test";
import {mkdtempSync, readdirSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {getConfigValue, setMaxConcurrency} from "../lib/config/settings";
import {ensureLocalIdentity, ensureProject, withParaxDb, withTransaction} from "../lib/db";
import {
    claimJobForRun, completeJobAndEnqueueNext, countActiveJobRuns, createJobBatch, enqueueManagedStage, findJob, finishJobRun,
    listActiveJobRuns, listJobRuns, listProjectJobs, markJobRunRunning, readBatchSnapshot, transitionJobStatus,
} from "../lib/orchestrator/runtime-store";

let root: string;

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "runtime-store-"));
});

afterEach(() => {
    rmSync(root, {recursive: true});
});

test("cold writes install the runtime tables and four indexes", () => {
    expect(readBatchSnapshot(root, "missing")).toBeNull();
    expect(readdirSync(root)).toEqual([]);
    withParaxDb(root, db => {
        expect(db.query("PRAGMA user_version").get()).toEqual({user_version: 1});
        expect(db.query(`SELECT name, "unique", partial FROM pragma_index_list('parax_jobs') WHERE origin = 'c'
            UNION ALL SELECT name, "unique", partial FROM pragma_index_list('parax_job_runs') WHERE origin = 'c' ORDER BY name`)
            .values()).toEqual([["idx_job_runs_active", 0, 1], ["idx_job_runs_job_run_no", 1, 0],
            ["idx_jobs_batch_job_no", 1, 0], ["idx_jobs_project", 0, 0]]);
    });
});

test("empty runtime reads leave the database alone without sidecars", () => {
    withParaxDb(root, db => withTransaction(db, setMaxConcurrency(7)));
    expect(getConfigValue("monitor_enabled", {PARAX_STATE_ROOT: root})).toBe("false");
    expect(readBatchSnapshot(root, "batch")).toBeNull();
    expect(findJob(root, "job")).toBeNull();
    expect(listProjectJobs(root, "project")).toEqual([]);
    expect(listJobRuns(root, "job")).toEqual([]);
    expect(listActiveJobRuns(root)).toEqual([]);
    expect(countActiveJobRuns(root)).toBe(0);
    expect(readdirSync(root)).toEqual(["parax.db"]);
});

test("a v2 database rejects runtime reads and writes", () => {
    withParaxDb(root, db => db.run("PRAGMA user_version = 2"));
    expect(() => listActiveJobRuns(root)).toThrow("version 2 exceeds supported version 1");
    expect(() => withParaxDb(root, db => db.run("PRAGMA user_version = 1"))).toThrow("version 2 exceeds supported version 1");
});

const step = {skill_name: "implement", execution_mode: "worker_worktree", agent_code: "claude", assignment: "Fix search"} as const;
const next = {...step, skill_name: "review", execution_mode: "worker_readonly"} as const;
const receipt = {exit_code: 0, reported_model: "actual", reported_effort: "high", result_summary_json: '{"tests":3}'};

/**
 * 在指定项目建立一个排队任务
 * @param db 写连接
 * @param slug 项目代号
 */
function queue(db: Database, slug = "app") {
    const project_id = ensureProject(db, {slug}).id;
    return createJobBatch(db, {project_id, workflow_mode: "guided", jobs: [step]})[0]!;
}

/**
 * 认领排队任务并返回占位记录
 * @param db 写连接
 * @param jobId 待执行任务
 */
function claim(db: Database, jobId: string) {
    const result = claimJobForRun(db, jobId, "queued", "step", "claude");
    if (result.status !== "claimed") {
        throw new Error(`Unexpected claim result: ${result.status}`);
    }
    return result.run;
}

test("reopening the database and enabling the monitor preserve live jobs and receipts", () => {
    const batch = withParaxDb(root, db => {
        withTransaction(db, setMaxConcurrency(7));
        const job = queue(db);
        markJobRunRunning(db, claim(db, job.id), receipt.result_summary_json);
        return job.batch_id;
    });
    expect(getConfigValue("monitor_enabled", {PARAX_STATE_ROOT: root})).toBe("false");
    const before = readBatchSnapshot(root, batch);
    expect(before?.jobs[0]).toMatchObject({status: "running", result_summary_json: receipt.result_summary_json});
    expect(before?.runs[0]).toMatchObject({status: "running", cli_session_id: null});
    withParaxDb(root, db => {
        expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
        db.run("UPDATE parax_user_configs SET monitor_enabled = 1, explicit_keys_json = '[\"monitor_enabled\"]'");
    });
    expect(readBatchSnapshot(root, batch)).toEqual(before);
    expect(getConfigValue("monitor_enabled", {PARAX_STATE_ROOT: root})).toBe("true");
});

test("job and run checks reject invalid numbers, enums, JSON shapes and finish times", () => {
    withParaxDb(root, db => {
        const job = queue(db);
        claim(db, job.id);
        for (const change of ["job_no = 0", "job_no = 1.5", "skill_name = 'autoplan'", "workflow_mode = 'fast'",
            "execution_mode = 'remote'", "agent_code = 'other'", "status = 'ok'", "allowed_paths_json = '{}'",
            "result_summary_json = '[]'", "allowed_paths_json = 'bad'", "result_summary_json = 'bad'"]) {
            expect(() => db.run(`UPDATE parax_jobs SET ${change}`)).toThrow(/CHECK/);
        }
        for (const change of ["run_no = 0", "run_no = 1.5", "run_kind = 'other'", "agent_code = 'other'",
            "status = 'queued', finished_at = 't'", "finished_at = 't'", "status = 'running', finished_at = 't'", "status = 'ok'"]) {
            expect(() => db.run(`UPDATE parax_job_runs SET ${change}`)).toThrow(/CHECK/);
        }
    });
});

test("batch inserts share one project and mode, reserve job numbers and roll back together", () => {
    withParaxDb(root, db => {
        const project_id = ensureProject(db, {slug: "app"}).id;
        const batch = {project_id, workflow_mode: "standard"} as const;
        expect(() => createJobBatch(db, {...batch, jobs: [step, {...next, allowed_paths_json: "{}"}]})).toThrow(/CHECK/);
        expect(listProjectJobs(root, project_id)).toEqual([]);
        const jobs = createJobBatch(db, {...batch, jobs: [step, {...next, status: "gate_pending"}]});
        expect(jobs.map(job => [job.project_id, job.workflow_mode, job.job_no, job.status])).toEqual([
            [project_id, "standard", 1, "queued"], [project_id, "standard", 2, "gate_pending"],
        ]);
        expect(() => db.run("UPDATE parax_jobs SET job_no = 1 WHERE id = ?", [jobs[1]!.id])).toThrow(/UNIQUE/);
        expect(readBatchSnapshot(root, jobs[0]!.batch_id)).toEqual({jobs, runs: []});
    });
});

test("a managed stage records the local user who resumed the batch", () => {
    withParaxDb(root, db => {
        const project_id = ensureProject(db, {slug: "app"}).id;
        const [parent] = createJobBatch(db, {project_id, workflow_mode: "auto", jobs: [step]});
        db.run("DELETE FROM parax_local_state WHERE state_key IN ('current_user_id', 'current_machine_id')");
        const {userId} = ensureLocalIdentity(db);
        expect(userId).not.toBe(parent!.created_by);
        enqueueManagedStage(db, parent!, "stage", "review", "Review search", "{}");
        expect(findJob(root, "stage")).toMatchObject({created_by: userId, updated_by: userId});
    });
});

test.each(["same job", "last slot"])("two processes race for the %s", async scenario => {
    const ids = withParaxDb(root, db => {
        const id = queue(db).id;
        withTransaction(db, setMaxConcurrency(scenario === "same job" ? 2 : 1));
        return [id, scenario === "same job" ? id : queue(db, "second").id];
    });
    const code = `
        import {withParaxDb} from "./lib/db";
        import {claimJobForRun} from "./lib/orchestrator/runtime-store";
        console.log("ready");
        await Bun.stdin.text();
        console.log(withParaxDb(process.env.DB_ROOT, db => claimJobForRun(db, process.env.JOB_ID, "queued", "step", "claude").status));
    `;
    const children = ids.map(id => Bun.spawn([process.execPath, "-e", code], {
        cwd: join(import.meta.dir, ".."), env: {...process.env, DB_ROOT: root, JOB_ID: id},
        stdin: "pipe", stdout: "pipe", stderr: "inherit",
    }));
    const readers = children.map(child => child.stdout.getReader());
    await Promise.all(readers.map(reader => reader.read()));
    for (const child of children) {
        child.stdin.end();
    }
    const results = await Promise.all(readers.map(async reader => new TextDecoder().decode((await reader.read()).value).trim()));
    expect(await Promise.all(children.map(child => child.exited))).toEqual([0, 0]);
    expect([...results].sort()).toEqual(["claimed", scenario === "same job" ? "conflict" : "full"]);
    expect(countActiveJobRuns(root)).toBe(1);
    if (scenario === "last slot") {
        expect(ids.map((id, index) => [results[index], findJob(root, id)!.status]).sort())
            .toEqual([["claimed", "running"], ["full", "queued"]]);
    }
});

test("one slot passes from step to review to resumed step and is reclaimed on interruption", () => {
    withParaxDb(root, db => {
        withTransaction(db, setMaxConcurrency(1));
        const job = queue(db);
        const first = claim(db, job.id);
        expect(listActiveJobRuns(root)).toEqual([first]);
        markJobRunRunning(db, first, '{"pid":123}');
        expect(findJob(root, job.id)?.result_summary_json).toBe('{"pid":123}');
        expect(listActiveJobRuns(root)[0]).toMatchObject({status: "running", cli_session_id: null, finished_at: null});
        expect(finishJobRun(db, first, {...receipt, status: "ok", cli_session_id: "session"})).toBe(true);
        expect(listJobRuns(root, job.id)[0]?.cli_session_id).toBe("session");
        expect(countActiveJobRuns(root)).toBe(0);
        expect(claimJobForRun(db, job.id, "queued", "step", "claude")).toEqual({status: "conflict"});
        const review = claimJobForRun(db, job.id, "running", "review", "codex");
        expect(review).toMatchObject({status: "claimed", run: {run_no: 2, agent_code: "codex", run_kind: "review"}});
        expect(findJob(root, job.id)?.status).toBe("reviewing");
        finishJobRun(db, listActiveJobRuns(root)[0]!, {status: "ok", exit_code: 0});
        const resumed = claimJobForRun(db, job.id, "reviewing", "step", "claude");
        expect(resumed).toMatchObject({status: "claimed", run: {run_no: 3, status: "starting"}});
        finishJobRun(db, listActiveJobRuns(root)[0]!, {status: "interrupted", exit_code: null});
        expect(listActiveJobRuns(root)).toEqual([]);
        expect(listJobRuns(root, job.id).map(run => run.status)).toEqual(["ok", "ok", "interrupted"]);
        expect(findJob(root, job.id)?.result_summary_json).toBe(receipt.result_summary_json);
    });
});

test("a failed enqueue rolls back the run and job before a successful atomic handoff", () => {
    withParaxDb(root, db => {
        const job = queue(db);
        const run = claim(db, job.id);
        markJobRunRunning(db, run, "{}");
        expect(() => completeJobAndEnqueueNext(db, run, receipt, {...next, allowed_paths_json: "{}"})).toThrow(/CHECK/);
        expect(listActiveJobRuns(root)[0]?.status).toBe("running");
        expect(findJob(root, job.id)?.status).toBe("running");
        expect(completeJobAndEnqueueNext(db, run, receipt, next)).toBe(true);
        const batch = readBatchSnapshot(root, job.batch_id)!;
        expect(batch.jobs.map(j => [j.job_no, j.skill_name, j.status])).toEqual([[1, "implement", "completed"], [2, "review", "queued"]]);
        expect(batch.jobs[0]?.result_summary_json).toBe(receipt.result_summary_json);
        expect(batch.jobs[1]).toMatchObject({project_id: job.project_id, workflow_mode: "guided", result_summary_json: null});
        expect(batch.runs).toEqual([expect.objectContaining({status: "ok", finished_at: expect.any(String), exit_code: 0,
            reported_model: "actual", reported_effort: "high"})]);
        expect(countActiveJobRuns(root)).toBe(0);
    });
});

test("an old receipt records its own evidence without changing the resumed job, run or queue", () => {
    withParaxDb(root, db => {
        const job = queue(db);
        const old = claim(db, job.id);
        finishJobRun(db, old, {status: "interrupted", exit_code: null});
        transitionJobStatus(db, job.id, "running", "blocked");
        transitionJobStatus(db, job.id, "blocked", "queued");
        const current = claim(db, job.id);
        markJobRunRunning(db, current, '{"round":2}');
        const before = findJob(root, job.id);
        const active = listActiveJobRuns(root);
        expect(completeJobAndEnqueueNext(db, old, receipt, next)).toBe(false);
        expect(listProjectJobs(root, job.project_id)).toEqual([before!]);
        expect(listActiveJobRuns(root)).toEqual(active);
        expect(listJobRuns(root, job.id)[0]).toMatchObject({run_no: 1, status: "ok", reported_model: "actual", exit_code: 0});
        expect(completeJobAndEnqueueNext(db, current, receipt)).toBe(true);
        expect(listProjectJobs(root, job.project_id).map(j => j.status)).toEqual(["completed"]);
    });
});

test.each(["completed", "failed", "cancelled"] as const)("CAS rejects a stale state and never reopens %s", terminal => {
    withParaxDb(root, db => {
        const job = queue(db);
        transitionJobStatus(db, job.id, "queued", "running");
        expect(() => transitionJobStatus(db, job.id, "queued", "cancelled")).toThrow(/changed/);
        transitionJobStatus(db, job.id, "running", terminal, '{"rework":2}');
        expect(() => transitionJobStatus(db, job.id, terminal, "queued")).toThrow(/transition/);
        expect(findJob(root, job.id)).toMatchObject({status: terminal, result_summary_json: '{"rework":2}'});
    });
});
