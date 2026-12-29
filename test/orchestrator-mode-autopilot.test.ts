/**
 * @fileoverview 用隔离作业验证全自动直启、评审顺序、PR 披露和停手条件
 */
import {afterEach, beforeEach, expect, test} from "bun:test";
import {mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {ensureProject, withParaxDb} from "../lib/db";
import {applyJobGuard} from "../lib/orchestrator/mode-guard";
import {applyAutopilot} from "../lib/orchestrator/mode-autopilot";
import {createJobBatch} from "../lib/orchestrator/runtime-store";

let root: string;
const start = {type: "start", rawPrompt: "  Fix empty search results.  "} as const;
const approval = {type: "approve", gate: "autoplan_final_approve", gateVersion: 1, reason: "Within the original scope"} as const;
const verified = {type: "verified_pr", url: "https://example.org/app/pull/42"} as const;
let jobId: string;

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "autopilot-"));
    jobId = withParaxDb(root, db => createJobBatch(db, {
        project_id: ensureProject(db, {slug: "app"}).id, workflow_mode: "autopilot",
        jobs: [{skill_name: "plan", execution_mode: "current", agent_code: "claude", assignment: start.rawPrompt}],
    })[0]!.id);
});

afterEach(() => {
    rmSync(root, {recursive: true, force: true});
});

/**
 * 向当前作业发送一次全自动模式事件
 * @param event 本步输入
 */
function send(event: Parameters<typeof applyAutopilot>[2]) {
    return applyAutopilot(root, jobId, event);
}

test("one sentence locks the exact prompt before any approval", () => {
    const locked = send(start);
    expect(locked).toMatchObject({outcome: "locked", approvals: []});
    const resumed = send({type: "resume"});
    expect(resumed.anchor).toEqual({rawPrompt: start.rawPrompt, goals: [start.rawPrompt], exclusions: [], acceptanceCriteria: [], gateVersion: 1});
    expect(Object.isFrozen(locked.anchor)).toBe(true);
    expect(Object.isFrozen(resumed.anchor.goals)).toBe(true);
    expect(() => send({...start, rawPrompt: "Replace search"})).toThrow("already locked");
    expect(send({type: "resume"})).toMatchObject({anchor: resumed.anchor, approvals: []});
});

test("outside review cannot replace the goal locked at startup", () => {
    send(start);
    expect(send({type: "outside_review", proposal: {goals: ["Replace search"]}}))
        .toMatchObject({outcome: "drift_blocked", status: "blocked"});
});

const noUi = ["plan-review", "plan-case-review", "plan-eng-review", "qa"] as const;
const full = ["plan-review", "plan-design-review", "plan-case-review", "plan-eng-review", "qa"] as const;
const withoutUi = {ui: false};

test.each([
    ["no UI", withoutUi, noUi, ["plan-design-review"]],
    ["UI", {ui: true}, full, []],
    ["unspecified", {}, full, []],
    ["undefined", {ui: undefined}, full, []],
    ["null", {ui: null}, full, []],
] as const)("selects ordered reviews and explains every omission: %s", (_, change, expected, skipped) => {
    send(start);
    const result = send({type: "reviews", change});
    if (!("reviews" in result)) {
        throw new Error(`Missing review selection: ${result.outcome}`);
    }
    expect(result.reviews).toEqual([...expected]);
    expect(result.prunedReviews.map(item => item.review)).toEqual([...skipped]);
    for (const item of result.prunedReviews) {
        expect(item.source).toBe("auto_policy");
        expect(item.reason).toContain("No UI");
    }
});

test("PR header puts every assumption, decision, gate reason and skipped review before the unchanged body", () => {
    send(start);
    const plan = send({type: "reviews", change: withoutUi});
    if (!("reviews" in plan)) {
        throw new Error("Expected review selection");
    }
    send(approval);
    const assumptions = ["Empty means no filter", "Keep the existing sort"];
    const autoDecisions = ["Use the search index", "Keep the existing page size"];
    const prBody = "## Changes\n\nRestore results.\n";
    const result = send({type: "prepare_pr", lane: "single", reviews: plan.reviews, prunedReviews: plan.prunedReviews,
        assumptions, autoDecisions, prBody});
    if (!("prBody" in result)) {
        throw new Error(`Missing PR body: ${result.outcome}`);
    }
    expect(result.approvals).toEqual([{gate: approval.gate, gateVersion: 1, source: "auto_policy", reason: approval.reason}]);
    for (const item of [...result.assumptions, ...result.autoDecisions]) {
        expect(item.source).toBe("auto_policy");
    }
    expect(result.prBody.endsWith(`\n\n${prBody}`)).toBe(true);
    const header = result.prBody.slice(0, result.prBody.indexOf("## Changes"));
    expect(header.startsWith("## Autopilot (auto_policy, no human sign-off)")).toBe(true);
    for (const text of [...assumptions, ...autoDecisions, "Execution lane: single", "Selected reviews: plan-review, plan-case-review, plan-eng-review, qa",
        `autoplan_final_approve (v1): ${approval.reason}`, ...plan.prunedReviews.map(item => `${item.review}: ${item.reason}`)]) {
        expect(header).toContain(`- ${text}`);
    }
    expect(() => send({...verified, url: " "})).toThrow("verified PR URL");
    expect(send(verified)).toMatchObject({action: "stop", verifiedPrUrl: verified.url});
});

test("a revised Plan needs its own final approval before a verified PR can close", () => {
    send(start);
    send(approval);
    send({type: "plan_revision", gateVersion: 1});
    applyJobGuard(root, jobId, {type: "approve", decision: {gate: "plan_accept", gateVersion: 2, source: "human_signed"}});
    expect(send(verified)).not.toHaveProperty("verifiedPrUrl");
    send({...approval, gateVersion: 2});
    expect(send(verified)).toMatchObject({verifiedPrUrl: verified.url});
});

test("PR disclosure distinguishes a signed revision from automatic approval", () => {
    send(start);
    send({...approval, gate: "plan_accept", reason: "Within the request"});
    send({type: "plan_revision", gateVersion: 1});
    applyJobGuard(root, jobId, {type: "approve", decision: {gate: "plan_accept", gateVersion: 2, source: "human_signed"}});
    send({...approval, gateVersion: 2});
    const result = send({type: "prepare_pr", lane: "single", reviews: noUi, prunedReviews: [],
        assumptions: [], autoDecisions: [], prBody: "## Summary"});
    if (!("prBody" in result)) {
        throw new Error(`Missing PR body: ${result.outcome}`);
    }
    expect(result.prBody).toStartWith("## Autopilot (auto_policy, human_signed: plan_accept v2)\n");
    expect(result.prBody).toContain("- plan_accept (v1): Within the request");
    expect(result.prBody).toContain(`autoplan_final_approve (v2): ${approval.reason}`);
    expect(result.prBody).toEndWith("\n\n## Summary");
});

test.each(["goal_conflict", "missing_permission", "unknown_dirty_tree", "accept_risk", "infeasible", "weaken_assertions"] as const)(
    "hard stop %s blocks automatic approval and delivery", reason => {
        send(start);
        const {approvals} = send(approval);
        expect(send(verified)).toMatchObject({action: "stop", verifiedPrUrl: verified.url});
        expect(send({type: "hard_stop", reason})).toMatchObject({status: "blocked", stop: {type: "hard_stop", reason}});
        expect(send(approval)).toMatchObject({outcome: "hard_stop", approvals});
        expect(send(verified)).not.toHaveProperty("verifiedPrUrl");
    },
);

test("the second failed repair of the same defect stops the job across a technical retry", () => {
    send(start);
    const failure = {type: "repair_failed", caseKey: "C1", failureKind: "missing_rows", title: "Empty search",
        patch: "first.patch", failureLog: "first.log"} as const;
    expect(send(failure).tripped).toBeUndefined();
    send({type: "technical_retry", reason: "network_error"});
    const stopped = send({...failure, title: "Missing results", patch: "second.patch", failureLog: "second.log"});
    expect(stopped).toMatchObject({status: "blocked", tripped: "same_defect_limit", technicalRetries: 1});
    expect(send(approval).approvals).toEqual([]);
});

test("two cross-stage reworks survive resume and the next request stops before another review", () => {
    send(start);
    for (const count of [1, 2]) {
        expect(send({type: "cross_stage_rework"})).toMatchObject({status: "queued", crossStageReworks: count});
    }
    expect(send({type: "resume"}).crossStageReworks).toBe(2);
    expect(send({type: "cross_stage_rework"})).toMatchObject({status: "blocked", tripped: "cross_stage_rework_limit", crossStageReworks: 2});
    expect(send({type: "reviews", change: withoutUi})).not.toHaveProperty("reviews");
});
