/**
 * @fileoverview 用真实作业回执验证目标关口、修复上限和跨阶段续跑
 */
import {afterEach, beforeEach, expect, test} from "bun:test";
import {mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {ensureLocalIdentity, ensureProject, withParaxDb, withTransaction} from "../lib/db";
import {applyJobGuard} from "../lib/orchestrator/mode-guard";
import {claimJobForRun, completeJobAndEnqueueNext, createJobBatch, findJob, readBatchSnapshot, saveSummary} from "../lib/orchestrator/runtime-store";

const anchor = {
    rawPrompt: "  Fix search without changing the API.  ", goals: ["Fix search"], exclusions: ["API changes"],
    acceptanceCriteria: ["Empty queries return all rows", "Exact matches come first"], gateVersion: 4,
};
const receipt = {wave: 2, baseSha: "base", tests: {passed: 3}};
const step = {skill_name: "qa", execution_mode: "worker_worktree", agent_code: "claude", assignment: "Check search"} as const;
const failure = {
    type: "repair_failed", caseKey: "CASE-7", failureKind: "  Missing   ROWS ", title: "Empty search",
    patch: "first.patch", failureLog: "first.log",
} as const;
let root: string;
let jobId: string;

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "guard-"));
    jobId = withParaxDb(root, db => createJobBatch(db, {
        project_id: ensureProject(db, {slug: "app"}).id, workflow_mode: "auto",
        jobs: [{...step, worktree_path: "/work/search", result_summary_json: JSON.stringify(receipt)}],
    })[0]!.id);
});

afterEach(() => {
    rmSync(root, {recursive: true});
});

/**
 * 每个事件都重新打开当前任务所在的数据库
 * @param event 本轮关口或返工事件
 */
function send(event: Parameters<typeof applyJobGuard>[2]) {
    return applyJobGuard(root, jobId, event);
}

test("resuming an unknown job reports its ID", () => {
    expect(() => applyJobGuard(root, "missing", {type: "resume"})).toThrow("Job not found: missing");
});

test("the first anchor owns frozen copies and survives a fresh read", () => {
    const input = structuredClone(anchor);
    const locked = send({type: "lock", anchor: input}).anchor;
    input.goals.push("Replace search");
    input.exclusions.length = 0;
    input.acceptanceCriteria.reverse();
    for (const snapshot of [locked, send({type: "resume"}).anchor]) {
        expect(snapshot).toEqual(anchor);
        for (const value of [snapshot, snapshot.goals, snapshot.exclusions, snapshot.acceptanceCriteria]) {
            expect(Object.isFrozen(value)).toBe(true);
        }
    }
    expect(() => send({type: "lock", anchor: input})).toThrow("already locked");
    expect(send({type: "outside_review", proposal: {goals: anchor.goals}})).toMatchObject({anchor, status: "queued", approvals: []});
});

test.each([{goals: ["Rewrite search"]}, {exclusions: []}, {acceptanceCriteria: [anchor.acceptanceCriteria[0]!]}])(
    "outside review cannot redirect or weaken the anchor: %j", proposal => {
        send({type: "lock", anchor});
        expect(send({type: "outside_review", proposal})).toMatchObject({outcome: "drift_blocked", anchor});
        expect(findJob(root, jobId)?.status).toBe("blocked");
        expect(send({type: "resume"})).toMatchObject({anchor, approvals: [], outcome: "drift_blocked"});
    },
);

test("revision invalidates old answers and resume leaves the same gate awaiting a decision", () => {
    send({type: "lock", anchor});
    const human = {gate: "plan_accept", gateVersion: 4, source: "human_signed"} as const;
    expect(send({type: "approve", decision: human}).approvals).toEqual([human]);
    send({type: "plan_revision", gateVersion: 4});
    const pending = findJob(root, jobId)!;
    expect(pending.status).toBe("gate_pending");
    expect(send({type: "approve", decision: human}).outcome).toBe("stale_gate_version");
    expect(send({type: "resume"})).toMatchObject({status: "gate_pending", anchor: {...anchor, gateVersion: 5}, approvals: [human]});
    expect(findJob(root, jobId)).toEqual(pending);
    const auto = {gate: "autoplan_final_approve", gateVersion: 5, source: "auto_policy", reason: "Within accepted scope"} as const;
    expect(() => send({type: "approve", decision: {...auto, reason: " "}})).toThrow("reason");
    expect(send({type: "approve", decision: auto}).status).toBe("queued");
    expect(send({type: "resume"}).approvals).toEqual([human, auto]);
});

test.each(["infeasible", "missing_permission", "unknown_dirty_tree", "goal_conflict", "accept_risk", "weaken_assertions"] as const)(
    "hard stop %s prevents automatic approval", reason => {
        send({type: "lock", anchor});
        expect(send({type: "hard_stop", reason})).toMatchObject({outcome: "hard_stop", stop: {type: "hard_stop", reason}});
        expect(findJob(root, jobId)?.status).toBe("blocked");
        const decision = {gate: "plan_accept", gateVersion: 4, source: "auto_policy", reason: "Default"} as const;
        expect(send({type: "approve", decision})).toMatchObject({outcome: "hard_stop", approvals: []});
    },
);

test("renaming a defect still trips on its second failed repair and retains both attempts", () => {
    send({type: "lock", anchor});
    expect(send(failure).tripped).toBeUndefined();
    send({type: "cross_stage_rework"});
    for (const reason of ["rate_limited", "5xx", "network_error"] as const) {
        send({type: "technical_retry", reason});
    }
    const resumed = send({type: "resume"});
    expect(resumed).toMatchObject({anchor, technicalRetries: 3, crossStageReworks: 1, status: "queued"});
    expect(resumed.failures["CASE-7::missing_rows"]).toHaveLength(1);
    const second = send({...failure, title: "Results lost", failureKind: "missing_rows", patch: "second.patch", failureLog: "second.log"});
    expect(second.tripped).toBe("same_defect_limit");
    const job = findJob(root, jobId)!;
    expect(job).toMatchObject({status: "blocked", worktree_path: "/work/search"});
    expect(JSON.parse(job.result_summary_json!)).toMatchObject({...receipt, guard: {
        tripped: "same_defect_limit", crossStageReworks: 1, technicalRetries: 3,
        failures: {"CASE-7::missing_rows": [{patch: "first.patch", failureLog: "first.log"}, {patch: "second.patch", failureLog: "second.log"}]},
    }});
    expect(send({type: "cross_stage_rework"})).toMatchObject({tripped: "same_defect_limit", crossStageReworks: 1});
});

test("three planning revisions stop the job even with repair budget left", () => {
    send({type: "lock", anchor});
    send(failure);
    for (const gateVersion of [4, 5]) {
        expect(send({type: "plan_revision", gateVersion}).tripped).toBeUndefined();
    }
    expect(send({type: "plan_revision", gateVersion: 6})).toMatchObject({
        planRevisions: 3, anchor: {...anchor, gateVersion: 7}, tripped: "plan_revision_limit", status: "blocked",
    });
    expect(send({type: "resume"}).tripped).toBe("plan_revision_limit");
    const stopped = findJob(root, jobId);
    const decision = {gate: "plan_accept", gateVersion: 6, source: "human_signed"} as const;
    expect(send({type: "approve", decision})).toMatchObject({
        outcome: "stale_gate_version", status: "blocked", tripped: "plan_revision_limit", planRevisions: 3, approvals: [],
    });
    expect(findJob(root, jobId)).toEqual(stopped);
});

test("QA to Review and Review to Implement use both reworks even when the defect changes", () => {
    send({type: "lock", anchor});
    send(failure);
    for (const skill_name of ["review", "implement"] as const) {
        const result = send({type: "cross_stage_rework"});
        expect(result.tripped).toBeUndefined();
        const {batch_id, result_summary_json} = findJob(root, jobId)!;
        withParaxDb(root, db => {
            const claim = claimJobForRun(db, jobId, "queued", "step", "claude");
            if (claim.status !== "claimed") {
                throw new Error(`Unexpected claim: ${claim.status}`);
            }
            expect(completeJobAndEnqueueNext(db, claim.run, {exit_code: 0}, {...step, skill_name, result_summary_json})).toBe(true);
        });
        jobId = readBatchSnapshot(root, batch_id)!.jobs.at(-1)!.id;
        if (skill_name === "review") {
            send({...failure, caseKey: "CASE-8", title: "New defect"});
        }
    }
    send({type: "technical_retry", reason: "network_error"});
    const resumed = send({type: "resume"});
    expect(resumed).toMatchObject({crossStageReworks: 2, technicalRetries: 1, status: "queued"});
    expect(Object.keys(resumed.failures)).toEqual(["CASE-7::missing_rows", "CASE-8::missing_rows"]);
    expect(send({type: "cross_stage_rework"})).toMatchObject({tripped: "cross_stage_rework_limit", crossStageReworks: 2});
    expect(findJob(root, jobId)?.status).toBe("blocked");
});

test("a zero-row guard summary write rolls back the entire transaction", () => {
    send({type: "lock", anchor});
    const before = findJob(root, jobId);
    withParaxDb(root, db => {
        const {userId} = ensureLocalIdentity(db);
        expect(() => withTransaction(db, () => {
            saveSummary(db, jobId, "{}", userId);
            expect(findJob(db, jobId)?.result_summary_json).toBe("{}");
            saveSummary(db, "missing-job", "{}", userId);
        })).toThrow("Job or run state changed");
    });
    expect(findJob(root, jobId)).toEqual(before);
});
