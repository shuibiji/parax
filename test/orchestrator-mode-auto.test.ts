/**
 * @fileoverview 用隔离作业验证自动档的交棒、分工、决策审计和停手条件
 */
import {Database} from "bun:sqlite";
import {afterEach, beforeEach, expect, spyOn, test} from "bun:test";
import {mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {applyJobGuard} from "../lib/orchestrator/mode-guard";
import {runAuto} from "../lib/orchestrator/mode-auto";
import {createJobBatch, findJob} from "../lib/orchestrator/runtime-store";

const anchor = {
    rawPrompt: "Fix search without changing the API", goals: ["Fix search"], exclusions: ["API changes"],
    acceptanceCriteria: ["Return exact matches first"], gateVersion: 1,
};
const accepted = {gate: "plan_accept", source: "human_signed", gateVersion: 1} as const;
const assignments = [
    {agent_code: "claude", assignment: "Fix search"}, {agent_code: "codex", assignment: "Cover exact matches"},
] as const;
const decision = {type: "decision", stage: "implement", reason: "Keep the public API"} as const;
const delivery = {type: "delivery", verified: true, prUrl: "https://example.org/app/pull/7"} as const;
const failure = {
    type: "repair_failed", caseKey: "CASE-1", failureKind: "wrong order", title: "Exact matches last",
    patch: "first.patch", failureLog: "first.log",
} as const;
let root: string;
let jobId: string;

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "auto-"));
    // 由熔断器建好空库，再用运行表登记首个作业
    expect(() => applyJobGuard(root, "empty", {type: "resume"})).toThrow("Job not found: empty");
    using db = new Database(join(root, "parax.db"));
    db.run(`INSERT INTO parax_projects (id, created_by, created_at, updated_by, updated_at, slug, name)
        VALUES ('app', 'local', 'now', 'local', 'now', 'app', 'App')`);
    jobId = createJobBatch(db, {
        project_id: "app", workflow_mode: "auto",
        jobs: [{skill_name: "implement", execution_mode: "current", ...assignments[0]}],
    })[0]!.id;
});

afterEach(() => {
    rmSync(root, {recursive: true});
});

/**
 * 通过已有目标关口写入测试作业的用户接受记录
 */
function acceptPlan() {
    applyJobGuard(root, jobId, {type: "lock", anchor});
    applyJobGuard(root, jobId, {type: "approve", decision: accepted});
}

test("only a human Plan Accept on the current anchor starts auto", () => {
    const pending = {status: "gate_pending"} as const;
    expect(runAuto(root, jobId)).toEqual(pending);
    applyJobGuard(root, jobId, {type: "lock", anchor});
    expect(runAuto(root, jobId, {events: [decision, delivery]})).toEqual(pending);
    applyJobGuard(root, jobId, {type: "approve", decision: {...accepted, gate: "autoplan_final_approve"}});
    applyJobGuard(root, jobId, {type: "approve", decision: {...accepted, source: "auto_policy", reason: "Default"}});
    expect(runAuto(root, jobId, {explicitParallelDispatch: true, assignments})).toEqual(pending);
});

test("an Autoplan approval on a revised plan leaves the old Accept behind", () => {
    acceptPlan();
    applyJobGuard(root, jobId, {type: "plan_revision", gateVersion: 1});
    const approval = {...accepted, gate: "autoplan_final_approve", gateVersion: 2} as const;
    expect(applyJobGuard(root, jobId, {type: "approve", decision: approval}).status).toBe("queued");
    expect(runAuto(root, jobId, {events: [delivery]})).toEqual({status: "gate_pending"});
});

test("single lane reaches the verified PR with no dispatch prompt or follow-up action", () => {
    acceptPlan();
    expect(runAuto(root, jobId, {events: [delivery]}).status).toBe("gate_pending");
    applyJobGuard(root, jobId, {type: "approve", decision: {...accepted, gate: "autoplan_final_approve"}});
    using prompt = spyOn(globalThis, "prompt").mockReturnValue(null);
    const result = runAuto(root, jobId, {events: [decision, delivery, failure]});
    expect(prompt).toHaveBeenCalledTimes(0);
    expect(result).toEqual({status: "completed", lane: "single", prUrl: delivery.prUrl, audit: [expect.anything()]});
    expect(applyJobGuard(root, jobId, {type: "resume"}).failures).toEqual({});
});

test("only an explicit launch with assignments selects parallel dispatch", () => {
    acceptPlan();
    for (const input of [{}, {assignments}, {explicitParallelDispatch: true}, {explicitParallelDispatch: true, assignments: []}]) {
        expect(runAuto(root, jobId, input)).toEqual({status: "running", lane: "single", audit: []});
    }
    expect(runAuto(root, jobId, {explicitParallelDispatch: true, assignments})).toEqual({status: "running", lane: "parallel", audit: []});
});

test("routine decisions append dated policy entries without adding human approvals", () => {
    acceptPlan();
    const events = [{...decision, stage: "autoplan", reason: "Preserve exact matches", proposal: {goals: anchor.goals}}, decision] as const;
    const result = runAuto(root, jobId, {events});
    expect(result).toEqual({status: "running", lane: "single", audit: events.map(({stage, reason}) => ({
        source: "auto_policy", stage, reason, timestamp: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
    }))});
    expect(applyJobGuard(root, jobId, {type: "resume"}).approvals).toEqual([accepted]);
    expect(() => runAuto(root, jobId, {events: [{...decision, reason: "  "}]})).toThrow("reason");
});

test.each(["infeasible", "goal_conflict", "missing_permission", "unknown_dirty_tree", "accept_risk", "weaken_assertions"] as const)(
    "hard stop %s prevents further decisions and delivery", reason => {
        acceptPlan();
        const stop = {type: "hard_stop", reason} as const;
        expect(runAuto(root, jobId, {events: [stop, decision, delivery]})).toMatchObject({status: "blocked", audit: []});
        expect(applyJobGuard(root, jobId, {type: "resume"})).toMatchObject({status: "blocked", stop, approvals: [accepted]});
        expect(runAuto(root, jobId)).toEqual({status: "blocked"});
    },
);

test.each([{goals: ["Replace search"]}, {exclusions: []}, {acceptanceCriteria: []}])(
    "a proposal that changes the accepted scope stops before approval: %j", proposal => {
        acceptPlan();
        const event = "goals" in proposal ? {type: "outside_review" as const, proposal} : {...decision, proposal};
        expect(runAuto(root, jobId, {events: [decision, event, delivery]})).toMatchObject({
            status: "blocked", audit: [expect.objectContaining({reason: decision.reason})],
        });
        expect(applyJobGuard(root, jobId, {type: "resume"})).toMatchObject({outcome: "drift_blocked", anchor, approvals: [accepted]});
    },
);

test("two failed repairs stop auto and technical retries spend neither business budget", () => {
    acceptPlan();
    const events = [failure, {type: "technical_retry", reason: "network_error"}, {type: "technical_retry", reason: "5xx"}] as const;
    expect(runAuto(root, jobId, {events}).status).toBe("running");
    const second = {...failure, title: "Bad ranking", patch: "second.patch", failureLog: "second.log"};
    expect(runAuto(root, jobId, {events: [second, delivery]}).status).toBe("blocked");
    expect(applyJobGuard(root, jobId, {type: "resume"})).toMatchObject({
        tripped: "same_defect_limit", technicalRetries: 2, crossStageReworks: 0,
        failures: {"CASE-1::wrong_order": [{patch: "first.patch", failureLog: "first.log"}, {patch: "second.patch", failureLog: "second.log"}]},
    });
});

test("the third cross-stage request stops after two reworks across restarts", () => {
    acceptPlan();
    const rework = {type: "cross_stage_rework"} as const;
    expect(runAuto(root, jobId, {events: [rework, {type: "technical_retry", reason: "rate_limited"}, rework]}).status).toBe("running");
    expect(runAuto(root, jobId, {events: [rework, delivery]}).status).toBe("blocked");
    expect(applyJobGuard(root, jobId, {type: "resume"})).toMatchObject({
        tripped: "cross_stage_rework_limit", crossStageReworks: 2, technicalRetries: 1,
    });
    expect(findJob(root, jobId)?.status).toBe("blocked");
});

test("a new revision needs fresh acceptance and the third revision trips the guard", () => {
    acceptPlan();
    for (const gateVersion of [1, 2, 3]) {
        const result = runAuto(root, jobId, {events: [{type: "plan_revision", gateVersion}, decision, delivery]});
        if (gateVersion === 3) {
            expect(result.status).toBe("blocked");
        } else {
            expect(result).toMatchObject({status: "gate_pending", audit: []});
            expect(runAuto(root, jobId)).toEqual({status: "gate_pending"});
            applyJobGuard(root, jobId, {type: "approve", decision: {...accepted, gateVersion: gateVersion + 1}});
        }
    }
    expect(applyJobGuard(root, jobId, {type: "resume"}).tripped).toBe("plan_revision_limit");
});

test("delivery waits for a verified PR URL", () => {
    acceptPlan();
    applyJobGuard(root, jobId, {type: "approve", decision: {...accepted, gate: "autoplan_final_approve"}});
    for (const event of [{...delivery, verified: false}, {...delivery, prUrl: ""}]) {
        expect(runAuto(root, jobId, {events: [event]})).toEqual({status: "gate_pending", lane: "single", audit: []});
    }
});
