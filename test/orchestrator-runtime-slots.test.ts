/**
 * @fileoverview 验证受管调用的跨项目限流、死亡回收和单槽交接
 */
import type {Database} from "bun:sqlite";
import {afterEach, beforeEach, expect, test} from "bun:test";
import {mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {setMaxConcurrency} from "../lib/config/settings";
import {ensureProject, withParaxDb, withTransaction} from "../lib/db";
import {claimSlot, releaseSlotForNextStage} from "../lib/orchestrator/runtime-slots";
import {
    claimJobForRun, createJobBatch, findJob, finishJobRun, listActiveJobRuns, listJobRuns, markJobRunRunning, readBatchSnapshot, transitionJobStatus,
} from "../lib/orchestrator/runtime-store";
import type {ExecutionMode, ProcessLivenessProbe} from "../lib/orchestrator/runtime-types";

let root: string;

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "pool-"));
});

afterEach(() => {
    rmSync(root, {recursive: true});
});

/**
 * 建立排队任务并准备主步认领参数
 * @param db 写连接
 * @param slug 项目代号
 * @param executionMode 任务执行方式
 */
function queue(db: Database, slug: string, executionMode: ExecutionMode = "worker_worktree") {
    const project_id = ensureProject(db, {slug}).id;
    const job = createJobBatch(db, {project_id, workflow_mode: "guided", jobs: [
        {skill_name: "implement", assignment: "Fix search", execution_mode: executionMode, agent_code: "claude"},
    ]})[0]!;
    return {jobId: job.id, executionMode, kind: "step", agent: job.agent_code} as const;
}

/**
 * 取得成功认领的槽位
 * @param request 受管调用参数
 * @param probe 进程探针
 */
function claim(request: Parameters<typeof claimSlot>[1], probe?: ProcessLivenessProbe) {
    const result = claimSlot(root, request, probe);
    if (result.status !== "claimed") {
        throw new Error(`Unexpected claim result: ${result.status}`);
    }
    return result;
}

test("current bypasses the pool before probing, but a managed CLI still needs a slot", () => {
    withParaxDb(root, db => {
        withTransaction(db, setMaxConcurrency(1));
        const other = claim(queue(db, "b")).run;
        markJobRunRunning(db, other, '{"pid":101}');
        const current = queue(db, "a", "current");
        const before = listActiveJobRuns(root);
        expect(claimSlot(root, current, () => false)).toEqual({status: "bypass_current"});
        expect(listActiveJobRuns(root)).toEqual(before);
        expect(claimJobForRun(db, current.jobId, "queued", "step", current.agent).status).toBe("full");
        expect(listJobRuns(root, current.jobId)).toEqual([]);
        expect(findJob(root, current.jobId)?.status).toBe("queued");
    });
});

test("starting and unregistered running calls count against the same cross-project limit", () => {
    withParaxDb(root, db => {
        withTransaction(db, setMaxConcurrency(1));
        const first = claim(queue(db, "a")).run;
        const next = queue(db, "b");
        expect(claimSlot(root, next, () => false).status).toBe("full");
        expect(listActiveJobRuns(root)).toEqual([first]);
        markJobRunRunning(db, first, "{}");
        expect(claimSlot(root, next, () => false).status).toBe("full");
        expect(findJob(root, next.jobId)?.status).toBe("queued");
        expect(listJobRuns(root, next.jobId)).toEqual([]);
        finishJobRun(db, first, {status: "ok", exit_code: 0});
        const second = claim(next).run;
        expect(listActiveJobRuns(root)).toEqual([second]);
    });
});

test("only a confirmed dead process releases capacity across projects", () => {
    withParaxDb(root, db => {
        withTransaction(db, setMaxConcurrency(2));
        const dead = claim(queue(db, "a")).run;
        const live = claim(queue(db, "b")).run;
        markJobRunRunning(db, dead, '{"pid":101,"processGroupId":100}');
        markJobRunRunning(db, live, '{"pid":202,"processGroupId":200}');
        const seen: number[][] = [];
        const {run} = claim(queue(db, "c"), (pid, processGroupId) => {
            seen.push([pid, processGroupId!]);
            return processGroupId === 200;
        });
        expect(seen).toEqual([[101, 100], [202, 200]]);
        expect(listJobRuns(root, dead.job_id)).toMatchObject([{job_id: dead.job_id, run_no: dead.run_no,
            status: "interrupted", exit_code: null, finished_at: expect.any(String)}]);
        expect(releaseSlotForNextStage(root, dead, {exit_code: 0})).toBe(false);
        expect(listActiveJobRuns(root).map(row => [row.id, row.status])).toEqual([[live.id, "running"], [run.id, "starting"]]);
    });
});

test("only a live single-lane supervisor keeps the slot after its child exits", () => {
    withParaxDb(root, db => {
        withTransaction(db, setMaxConcurrency(3));
        /**
         * 单路执行器直接认领当前会话的受管调用
         * @param slug 项目代号
         */
        function single(slug: string) {
            const task = queue(db, slug, "current");
            const claim = claimJobForRun(db, task.jobId, "queued", task.kind, task.agent);
            if (claim.status !== "claimed") {
                throw new Error(claim.status);
            }
            return claim.run;
        }
        const settling = single("a");
        const abandoned = single("b");
        const worker = claim(queue(db, "c")).run;
        markJobRunRunning(db, settling, '{"pid":101,"supervisorPid":201}');
        markJobRunRunning(db, abandoned, '{"pid":102,"supervisorPid":202}');
        markJobRunRunning(db, worker, '{"pid":103,"supervisorPid":203,"wave":1}');
        const {run} = claim(queue(db, "d"), pid => pid === 201 || pid === 203);
        for (const dead of [abandoned, worker]) {
            expect(listJobRuns(root, dead.job_id)).toMatchObject([{job_id: dead.job_id, run_no: 1, status: "interrupted", exit_code: null}]);
        }
        expect(listActiveJobRuns(root).map(row => [row.id, row.status])).toEqual([[settling.id, "running"], [run.id, "starting"]]);
    });
});

test("one slot is released and contested again before both review and continuation", () => {
    withParaxDb(root, db => {
        withTransaction(db, setMaxConcurrency(1));
        const step = queue(db, "a");
        const review = {...step, kind: "review", agent: "codex"} as const;
        let run = claim(step).run;
        expect(listActiveJobRuns(root)).toEqual([run]);
        for (const next of [review, step]) {
            markJobRunRunning(db, run, '{"pid":101,"artifact":"plan"}');
            expect(releaseSlotForNextStage(root, run, {exit_code: 0, cli_session_id: `session-${run.run_no}`})).toBe(true);
            expect(listActiveJobRuns(root)).toEqual([]);
            expect(findJob(root, step.jobId)?.status).toBe("queued");
            const other = claim(queue(db, "b")).run;
            markJobRunRunning(db, other, '{"pid":202}');
            expect(claimSlot(root, next, () => true).status).toBe("full");
            expect(listActiveJobRuns(root).map(row => row.id)).toEqual([other.id]);
            expect(listJobRuns(root, step.jobId)).toHaveLength(run.run_no);
            expect(findJob(root, step.jobId)?.status).toBe("queued");
            const retry = claim(next, pid => pid !== 202);
            expect(listJobRuns(root, other.job_id)).toMatchObject([{job_id: other.job_id, run_no: 1, status: "interrupted", exit_code: null}]);
            expect(retry.run).toMatchObject({run_kind: next.kind, agent_code: next.agent, run_no: run.run_no + 1, status: "starting"});
            expect(listActiveJobRuns(root)).toEqual([retry.run]);
            expect(findJob(root, step.jobId)?.status).toBe(next.kind === "review" ? "reviewing" : "running");
            run = retry.run;
        }
        markJobRunRunning(db, run, findJob(db, step.jobId)!.result_summary_json!);
        expect(claimSlot(root, queue(db, "b"), () => false).status).toBe("full");
        expect(findJob(root, step.jobId)?.result_summary_json).toBe('{"artifact":"plan"}');
        finishJobRun(db, run, {status: "ok", exit_code: 0});
        expect(listActiveJobRuns(root)).toEqual([]);
        expect(listJobRuns(root, step.jobId).map(row => [row.run_kind, row.status, row.cli_session_id])).toEqual([
            ["step", "ok", "session-1"], ["review", "ok", "session-2"], ["step", "ok", null],
        ]);
    });
});

test.each(["pool", "store"])("a job requeued after %s interruption never inherits the previous pid", source => {
    withParaxDb(root, db => {
        withTransaction(db, setMaxConcurrency(1));
        const task = queue(db, "a");
        const first = claim(task).run;
        markJobRunRunning(db, first, '{"pid":101,"processGroupId":100,"artifact":"plan"}');
        if (source === "pool") {
            const other = claim(queue(db, "b"), () => false).run;
            finishJobRun(db, other, {status: "ok", exit_code: 0});
        } else {
            finishJobRun(db, first, {status: "interrupted", exit_code: null});
        }
        transitionJobStatus(db, task.jobId, "running", "blocked");
        transitionJobStatus(db, task.jobId, "blocked", "queued");
        const retry = claim(task).run;
        markJobRunRunning(db, retry, findJob(db, task.jobId)!.result_summary_json!);
        expect(claimSlot(root, queue(db, "b"), () => false).status).toBe("full");
        expect(listActiveJobRuns(root).map(row => row.id)).toEqual([retry.id]);
        expect(findJob(root, task.jobId)?.result_summary_json).toBe('{"artifact":"plan"}');
    });
});

test("transaction reads see uncommitted ownership while path snapshots see the previous run", () => {
    withParaxDb(root, db => {
        const task = queue(db, "app");
        const {run} = claim(task);
        const before = findJob(root, task.jobId)!;
        const owner = '{"pid":101,"processGroupId":100}';
        withTransaction(db, () => {
            markJobRunRunning(db, run, owner);
            expect(findJob(db, task.jobId)?.result_summary_json).toBe(owner);
            expect(listActiveJobRuns(db)).toMatchObject([{id: run.id, status: "running"}]);
            expect(readBatchSnapshot(db, before.batch_id)).toMatchObject({
                jobs: [{id: task.jobId, result_summary_json: owner}], runs: [{id: run.id, status: "running", cli_session_id: null}],
            });
            expect(findJob(root, task.jobId)).toEqual(before);
            expect(listActiveJobRuns(root)).toEqual([run]);
            expect(readBatchSnapshot(root, before.batch_id)).toEqual({jobs: [before], runs: [run]});
        });
        expect(findJob(root, task.jobId)?.result_summary_json).toBe(owner);
    });
});
