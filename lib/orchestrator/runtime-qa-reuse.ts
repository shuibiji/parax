/**
 * @fileoverview 核对同轮 Ship 封存结果与当前检出、计划输入和目标版本
 */
import {join} from "node:path";
import {checkPlanCaseBody, readPlanCase} from "../artifacts/case-artifact";
import {projectStateDir} from "../db";
import {mockupPaths, projectPlanRef, readPlanning, readPlanRow, storedSnapshot} from "../artifacts/plan-artifact";
import {checkQaRunSnapshot, qaSourceCommit, qaSourceDirty, readQaRun, type QaRun} from "../artifacts/qa-artifact";
import {caseUpdate} from "./runtime-evidence";

export type ShipQaDecision = {action: "exempt_no_run"} | {action: "stop_error"; error: string}
    | {
        action: "reuse" | "start_readonly_run" | "backfill_only";
        runId: string;
        rawCurrent: boolean;
        reasons: string[];
        overall: QaRun["overall"];
    };

/**
 * 判断本轮封存结果能否复用，保留原运行的当前性和结论
 * @param input 本轮交付选定的计划、运行和当前验证要求
 */
export function decideShipQaReuse(input: {
    stateRoot: string; slug: string; repoRoot: string; planPath: string | null;
    sameRoundRunId: string | null; targetRevision: string | null; needsCurrent: boolean;
}): ShipQaDecision {
    const {stateRoot, slug, repoRoot, planPath, sameRoundRunId, targetRevision, needsCurrent} = input;
    if (planPath === null) {
        return {action: "exempt_no_run"};
    }
    try {
        const ref = projectPlanRef(planPath, slug);
        if (!ref) {
            return {action: "stop_error", error: `Invalid Plan reference: ${planPath}`};
        }
        const plan = readPlanRow(stateRoot, slug, ref.planKey);
        const {body, approvedMockups} = storedSnapshot(slug, plan);
        const found = readPlanCase(ref.planKey, body, slug, stateRoot);
        if (!found) {
            return {action: "exempt_no_run"};
        }
        const paths = approvedMockups.map(item => item.path);
        checkPlanCaseBody(found.body, paths);
        if (sameRoundRunId === null) {
            return {action: "stop_error", error: "Missing same-round Ship QA receipt"};
        }
        const run = readQaRun(join(projectStateDir(stateRoot, slug), "qa-runs", sameRoundRunId));
        if (run.owner !== "ship" || run.state !== "finalized") {
            return {action: "stop_error", error: `Expected a finalized Ship QA run: ${sameRoundRunId}`};
        }
        const row = readPlanning(stateRoot, slug, (db, project) => caseUpdate(db, project, plan.id));
        if (!row || new Date(plan.updated_at).toISOString() !== plan.updated_at
            || new Date(row.updated_at).toISOString() !== row.updated_at) {
            return {action: "stop_error", error: "Invalid Plan or CASE update time"};
        }
        const snapshot = checkQaRunSnapshot(run, {
            repoRoot, casePath: found.path, designPaths: [...new Set(mockupPaths(stateRoot, slug, paths))],
            commit: qaSourceCommit(repoRoot), dirty: qaSourceDirty(repoRoot), targetRevision,
        });
        // 封存时未保存计划正文，只有这一项可由同轮输入的更新时间判定
        const fresh = run.plan?.path === planPath && plan.updated_at <= run.createdAt && row.updated_at <= run.createdAt
            && snapshot.reasons.every(reason => reason === "Plan-bound input contents at execution are unavailable for comparison");
        let action: ShipQaDecision["action"] = "reuse";
        if (!fresh) {
            action = needsCurrent ? "start_readonly_run" : "backfill_only";
        }
        return {action, runId: run.runId, rawCurrent: snapshot.current, reasons: snapshot.reasons, overall: snapshot.overall};
    } catch (error) {
        return {action: "stop_error", error: (error as Error).message};
    }
}
