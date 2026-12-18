/**
 * @fileoverview 用隔离作业验证全自动直启、评审裁剪、PR 披露和停手条件
 */
import {Database} from "bun:sqlite";
import {afterAll, beforeAll, beforeEach, expect, test} from "bun:test";
import {mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {applyJobGuard} from "../lib/orchestrator/circuit-breaker";
import {applyAutopilot, AUTOPILOT_PRUNE_THRESHOLDS, formatAutopilotPrHeader} from "../lib/orchestrator/autopilot-policy";
import {createJobBatch, findJob} from "../lib/orchestrator/job-store";

const root = mkdtempSync(join(tmpdir(), "pilot-"));
const start = {type: "start", mode: "autopilot", rawPrompt: "  Fix empty search results.  "} as const;
const approval = {type: "approve", gate: "autoplan_final_approve", gateVersion: 1, reason: "Within the original scope"} as const;
const verified = {type: "verified_pr", url: "https://example.org/app/pull/42"} as const;
let jobId: string;

beforeAll(() => {
    // 首次读回不存在的作业会初始化正式表结构，随后给测试作业登记项目
    expect(() => applyJobGuard(root, "missing", {type: "resume"})).toThrow("Job not found");
    using db = new Database(join(root, "parax.db"));
    db.run(`INSERT INTO parax_projects (id, created_by, created_at, updated_by, updated_at, slug, name)
        VALUES ('app', 'local', CURRENT_TIMESTAMP, 'local', CURRENT_TIMESTAMP, 'app', 'App')`);
});

beforeEach(() => {
    using db = new Database(join(root, "parax.db"));
    jobId = createJobBatch(db, {
        project_id: "app", workflow_mode: "autopilot",
        jobs: [{skill_name: "plan", execution_mode: "current", agent_code: "claude", assignment: start.rawPrompt}],
    })[0]!.id;
});

afterAll(() => {
    rmSync(root, {recursive: true});
});

/**
 * 向当前作业发送一次全自动模式事件
 * @param event 本步输入
 */
function send(event: Parameters<typeof applyAutopilot>[2]) {
    return applyAutopilot(root, jobId, event);
}

test("implicit mode, a different mode and missing or blank prompts leave the job untouched", () => {
    for (const input of [{mode: undefined}, {mode: "auto"}, {rawPrompt: undefined}, {rawPrompt: ""}, {rawPrompt: " \t"}] as const) {
        expect(() => send({...start, ...input})).toThrow("Explicit autopilot");
    }
    expect(findJob(root, jobId)?.result_summary_json).toBeNull();
});

test("one sentence locks the exact prompt before any approval and takes one lane without a dispatch prompt", () => {
    const locked = send(start);
    expect(locked).toMatchObject({outcome: "locked", lane: "single", promptForDispatch: false, source: "auto_policy", approvals: []});
    const resumed = send({type: "resume"});
    expect(resumed.anchor).toEqual({rawPrompt: start.rawPrompt, goals: [start.rawPrompt], exclusions: [], acceptanceCriteria: [], gateVersion: 1});
    expect(Object.isFrozen(locked.anchor)).toBe(true);
    expect(Object.isFrozen(resumed.anchor.goals)).toBe(true);
    expect(() => send({...start, rawPrompt: "Replace search"})).toThrow("already locked");
    expect(resumed.approvals).toEqual([]);
});

test("only explicit parallel dispatch selects multiple lanes and outside review cannot drop acceptance criteria", () => {
    const acceptanceCriteria = ["Empty queries return all rows"];
    const locked = send({...start, explicitParallelDispatch: true, goals: ["Fix search"], exclusions: ["API changes"], acceptanceCriteria});
    expect(locked).toMatchObject({lane: "parallel", promptForDispatch: false, anchor: {goals: ["Fix search"], exclusions: ["API changes"]}});
    acceptanceCriteria.length = 0;
    expect(locked.anchor.acceptanceCriteria).toEqual(["Empty queries return all rows"]);
    expect(send({type: "outside_review", proposal: {acceptanceCriteria}})).toMatchObject({outcome: "drift_blocked", status: "blocked"});
});

const minimum = ["plan-eng-review", "qa"] as const;
const large = ["plan-review", "plan-case-review", ...minimum] as const;
const boundary = {files: 3, changedLines: 120, ui: false};

test.each([
    ["at both limits", boundary, minimum, ["plan-review", "plan-design-review", "plan-case-review"]],
    ["small UI", {...boundary, ui: true}, ["plan-design-review", ...minimum], ["plan-review", "plan-case-review"]],
    ["over the file limit", {...boundary, files: 4}, large, ["plan-design-review"]],
    ["UI over the line limit", {...boundary, changedLines: 121, ui: true}, ["plan-review", "plan-design-review", "plan-case-review", ...minimum], []],
    ["schema", {...boundary, schema: true}, large, ["plan-design-review"]],
    ["architecture", {...boundary, architecture: true}, large, ["plan-design-review"]],
    ["public API", {...boundary, publicApi: true}, large, ["plan-design-review"]],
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
        expect(item.reason).toContain(item.review === "plan-design-review" ? "No UI" : "Small fix");
    }
});

test("PR header puts every assumption, decision, gate reason and skipped review before the unchanged body", () => {
    expect(AUTOPILOT_PRUNE_THRESHOLDS).toEqual({maxFiles: 3, maxChangedLines: 120});
    const locked = send(start);
    const plan = send({type: "reviews", change: boundary});
    if (!("lane" in locked) || !("reviews" in plan)) {
        throw new Error("Expected a dispatch lane and review selection");
    }
    send(approval);
    const assumptions = ["Empty means no filter", "Keep the existing sort"];
    const autoDecisions = ["Use the search index", "Keep the existing page size"];
    const prBody = "## Changes\n\nRestore results.\n";
    const result = send({type: "prepare_pr", lane: locked.lane, reviews: plan.reviews, prunedReviews: plan.prunedReviews,
        assumptions, autoDecisions, prBody});
    if (!("prBody" in result)) {
        throw new Error(`Missing PR body: ${result.outcome}`);
    }
    expect(result.approvals).toEqual([{gate: approval.gate, gateVersion: 1, source: "auto_policy", reason: approval.reason}]);
    for (const item of [...result.assumptions, ...result.autoDecisions]) {
        expect(item.source).toBe("auto_policy");
    }
    const formatted = formatAutopilotPrHeader(result.assumptions, result.autoDecisions, plan.prunedReviews, prBody);
    expect(result.prBody).toBe(formatted);
    expect(formatted.endsWith(`\n\n${prBody}`)).toBe(true);
    const header = formatted.slice(0, formatted.indexOf("## Changes"));
    expect(header.startsWith("## Autopilot (auto_policy, no human sign-off)")).toBe(true);
    for (const text of [...assumptions, ...autoDecisions, "Execution lane: single", "Selected reviews: plan-eng-review, qa",
        `autoplan_final_approve (v1): ${approval.reason}`, ...plan.prunedReviews.map(item => `${item.review}: ${item.reason}`)]) {
        expect(header).toContain(`- ${text}`);
    }
    expect(() => send({...verified, url: " "})).toThrow("verified PR URL");
    expect(send(verified)).toMatchObject({action: "stop", verifiedPrUrl: verified.url});
});

test("PR disclosure distinguishes a signed revision from automatic approval", () => {
    send(start);
    applyJobGuard(root, jobId, {type: "approve", decision: {gate: "plan_accept", gateVersion: 1, source: "human_signed"}});
    send(approval);
    const result = send({type: "prepare_pr", lane: "single", reviews: minimum, prunedReviews: [],
        assumptions: [], autoDecisions: [], prBody: "## Summary"});
    if (!("prBody" in result)) {
        throw new Error(`Missing PR body: ${result.outcome}`);
    }
    expect(result.prBody).toStartWith("## Autopilot (auto_policy, human_signed: plan_accept v1)\n");
    expect(result.prBody).toContain(`autoplan_final_approve (v1): ${approval.reason}`);
    expect(result.prBody).toEndWith("\n\n## Summary");
});

test.each(["goal_conflict", "missing_permission", "unknown_dirty_tree", "accept_risk", "infeasible", "weaken_assertions"] as const)(
    "hard stop %s blocks automatic approval and delivery", reason => {
        send(start);
        expect(send({type: "hard_stop", reason})).toMatchObject({status: "blocked", stop: {type: "hard_stop", reason}});
        expect(send(approval)).toMatchObject({outcome: "hard_stop", approvals: []});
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
    expect(send({type: "reviews", change: boundary})).not.toHaveProperty("reviews");
});
