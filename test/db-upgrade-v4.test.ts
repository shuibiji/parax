/**
 * @fileoverview 验证单库运行表升级、跨项目认领和回执推进
 */
import {Database} from "bun:sqlite";
import {afterEach, beforeEach, expect, test} from "bun:test";
import {mkdtempSync, readdirSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {setMaxConcurrency} from "../lib/agent-config";
import {ensureProject, PARAX_DDL, PARAX_V3_DDL, PARAX_V4_DDL, paraxDbPath, withParaxDb, withParaxDbReadOnly} from "../lib/db";
import {
    claimJobForRun, completeJobAndEnqueueNext, countActiveJobRuns, createJobBatch, findJob, finishJobRun,
    listActiveJobRuns, listJobRuns, listProjectJobs, markJobRunRunning, readBatchSnapshot, transitionJobStatus,
} from "../lib/orchestrator/job-store";

let root: string;

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "v4-"));
});

afterEach(() => {
    rmSync(root, {recursive: true});
});

const counts = `SELECT count(*), sum((SELECT count(*) FROM pragma_table_info(t.name))),
    sum((SELECT count(*) FROM pragma_foreign_key_list(t.name) WHERE seq = 0))
    FROM pragma_table_list t WHERE t.schema = 'main' AND type IN ('table', 'virtual') AND name NOT LIKE 'sqlite_%'`;

test("cold writes install the v4 runtime tables and four indexes", () => {
    expect(readBatchSnapshot(root, "missing")).toBeNull();
    expect(readdirSync(root)).toEqual([]);
    withParaxDb(root, db => {
        expect(db.query("PRAGMA user_version").get()).toEqual({user_version: 4});
        expect(db.query(counts).values()).toEqual([[27, 355, 26]]);
        expect(db.query(`SELECT name, "unique", partial FROM pragma_index_list('parax_jobs') WHERE origin = 'c'
            UNION ALL SELECT name, "unique", partial FROM pragma_index_list('parax_job_runs') WHERE origin = 'c' ORDER BY name`)
            .values()).toEqual([["idx_job_runs_active", 0, 1], ["idx_job_runs_job_run_no", 1, 0],
            ["idx_jobs_batch_job_no", 1, 0], ["idx_jobs_project", 0, 0]]);
    });
});

test.each([2, 3])("v%i returns empty runtime views without sidecars and upgrades only missing stages", version => {
    {
        using db = new Database(paraxDbPath(root));
        db.run("PRAGMA journal_mode = WAL");
        const v3 = PARAX_DDL.replace(PARAX_V4_DDL, "");
        db.run(version === 2 ? v3.replace(PARAX_V3_DDL, "") : v3);
        db.run(`PRAGMA user_version = ${version}; DROP INDEX ${version === 2 ? "idx_projects_git_remote" : "idx_model_code"}`);
    }
    expect(readBatchSnapshot(root, "batch")).toBeNull();
    expect(findJob(root, "job")).toBeNull();
    expect(listProjectJobs(root, "project")).toEqual([]);
    expect(listJobRuns(root, "job")).toEqual([]);
    expect(listActiveJobRuns(root)).toEqual([]);
    expect(countActiveJobRuns(root)).toBe(0);
    expect(readdirSync(root)).toEqual(["parax.db"]);
    expect(withParaxDbReadOnly(root, (db, v) => [v, ...db.query(counts).values()[0]!], "snapshot"))
        .toEqual(version === 2 ? [2, 22, 292, 20] : [3, 25, 320, 24]);
    withParaxDb(root, db => {
        expect(db.query("PRAGMA user_version").get()).toEqual({user_version: 4});
        expect(db.query(counts).values()).toEqual([[27, 355, 26]]);
        expect(db.query("SELECT name FROM sqlite_schema WHERE name IN ('idx_projects_git_remote','idx_model_code')").values())
            .toEqual([[version === 2 ? "idx_model_code" : "idx_projects_git_remote"]]);
    });
});

test("a v5 database rejects runtime reads and writes", () => {
    withParaxDb(root, db => db.run("PRAGMA user_version = 5"));
    expect(() => listActiveJobRuns(root)).toThrow("version 5 exceeds supported version 4");
    expect(() => withParaxDb(root, db => db.run("PRAGMA user_version = 4"))).toThrow("version 5 exceeds supported version 4");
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
        const batch = {batch_id: "one", project_id, workflow_mode: "standard"} as const;
        expect(() => createJobBatch(db, {...batch, jobs: [step, {...next, allowed_paths_json: "{}"}]})).toThrow(/CHECK/);
        expect(listProjectJobs(root, project_id)).toEqual([]);
        const jobs = createJobBatch(db, {...batch, jobs: [step, {...next, status: "gate_pending"}]});
        expect(jobs.map(job => [job.job_no, job.status])).toEqual([[1, "queued"], [2, "gate_pending"]]);
        expect(() => createJobBatch(db, {...batch, jobs: [step]})).toThrow(/UNIQUE/);
        expect(readBatchSnapshot(root, "one")).toEqual({jobs, runs: []});
    });
});

test.each(["same job", "last slot"])("two processes race for the %s", async scenario => {
    const ids = withParaxDb(root, db => {
        const id = queue(db).id;
        setMaxConcurrency(db, scenario === "same job" ? 2 : 1);
        return [id, scenario === "same job" ? id : queue(db, "second").id];
    });
    const code = `
        import {withParaxDb} from "./lib/db";
        import {claimJobForRun} from "./lib/orchestrator/job-store";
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
    expect(results.sort()).toEqual(["claimed", scenario === "same job" ? "conflict" : "full"]);
    expect(countActiveJobRuns(root)).toBe(1);
    if (scenario === "last slot") {
        expect(ids.map(id => findJob(root, id)!.status).sort()).toEqual(["queued", "running"]);
    }
});

test("one slot passes from step to review to resumed step and is reclaimed on interruption", () => {
    withParaxDb(root, db => {
        setMaxConcurrency(db, 1);
        const job = queue(db);
        const first = claim(db, job.id);
        expect(listActiveJobRuns(root)).toEqual([first]);
        markJobRunRunning(db, first, "session", '{"pid":123}');
        expect(findJob(root, job.id)?.result_summary_json).toBe('{"pid":123}');
        expect(listActiveJobRuns(root)[0]).toMatchObject({status: "running", cli_session_id: "session", finished_at: null});
        expect(finishJobRun(db, first, {...receipt, status: "ok"})).toBe(true);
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
        markJobRunRunning(db, run);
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
        markJobRunRunning(db, current, "new", '{"round":2}');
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
