/**
 * @fileoverview 校验半自动档入口和方案准入条件，交接批次上下文并选择下一步
 */
import {isDeepStrictEqual} from "node:util";
import {checkPlanCaseBody, readPlanCase} from "../services/case";
import {withParaxDbReadOnly, type JobRow, type PhaseTaskRow} from "../db";
import {filterByScope, readActive} from "../services/decision-log";
import {mergePublishedTasks} from "../services/phase-tasks";
import {PLAN_REVIEW_PHASES, projectPlanRef, readPlanRow, storedSnapshot} from "../services/plan";
import type {QaRun} from "../services/qa";
import {caseUpdate, latestPhase, planReviews, published} from "./runtime-evidence";
import {ENG_REVIEW_MAX_AGE_MS, type JobSkill} from "./runtime-types";

// 同批各步共用的方案、用例版本和阶段批次
export interface GuidedState {
    planPath?: string;
    planVersion?: string;
    caseVersion?: string | null;
    batches?: Record<string, string>;
    verification?: object;
}

/**
 * 半自动档从实施开始，拒绝其他入口
 * @param skill 命令行指定的技能名
 */
export function guidedSkill(skill = "implement"): JobSkill | undefined {
    return skill === "implement" ? skill : undefined;
}

/**
 * 核对正式方案、Autoplan 发布批次、用例和七天内的工程评审结论
 * @param stateRoot 本机状态根目录
 * @param slug 当前项目标识
 * @param job 首次交棒或恢复的任务
 * @param state 随核对进度写入方案路径、版本和阶段批次的共享状态
 */
export function guidedReady(stateRoot: string, slug: string, job: JobRow, state: GuidedState): boolean {
    const selected = state.planPath ?? filterByScope(readActive(stateRoot, slug), {branch: job.worktree_branch ?? undefined})
        .findLast(item => item.source === "user" && item.session === job.batch_id && item.decision?.startsWith("parax-plan://"))?.decision;
    const key = selected && projectPlanRef(selected, slug)?.planKey;
    if (!key) {
        return false;
    }
    const plan = readPlanRow(stateRoot, slug, key);
    const {body, planPath, approvedMockups, implementationTasks} = storedSnapshot(slug, plan);
    state.planPath = planPath;
    if (!plan.review_report || (state.planVersion && state.planVersion !== plan.updated_at)) {
        return false;
    }
    const records = withParaxDbReadOnly(stateRoot, db => planReviews(db, job.project_id, plan.id))!;
    const engineering = records.find(row => row.kind === "plan-eng-review");
    if (!engineering?.commit_sha || engineering.status !== "clean" || Date.now() - Date.parse(engineering.created_at) > ENG_REVIEW_MAX_AGE_MS) {
        return false;
    }
    // 本轮是否包含设计审看 Autoplan 交账，取消界面后仍可保留设计资料
    const review = records.find(row => row.kind === "plan-review");
    const needsDesign = state.batches?.["plan-design-review"] || records.some(row => row.kind === "plan-design-review"
        && row.via === "autoplan" && row.commit_sha === engineering.commit_sha && row.branch === engineering.branch
        && review && row.created_at >= review.created_at);
    const batches: Record<string, string> = {};
    const runs: PhaseTaskRow[][] = [];
    for (const phase of PLAN_REVIEW_PHASES) {
        if (phase === "plan-design-review" && !needsDesign) {
            continue;
        }
        const record = records.find(item => item.kind === phase);
        if (record?.via !== "autoplan" || record.commit_sha !== engineering.commit_sha) {
            return false;
        }
        const row = withParaxDbReadOnly(stateRoot, db => {
            if (state.batches) {
                return latestPhase(db, job.project_id, plan.id, phase, record.branch);
            }
            const rows = published(db, job.project_id, plan.id, record.branch!, phase);
            runs.push(rows);
            return rows[0];
        });
        if (!row?.commit_sha.startsWith(engineering.commit_sha) || (state.batches && state.batches[phase] !== row.run_id)) {
            return false;
        }
        batches[phase] = row.run_id;
    }
    if (!state.batches && !isDeepStrictEqual(mergePublishedTasks(runs), implementationTasks?.tasks.map(({id: _id, ...task}) => task))) {
        return false;
    }
    const version = withParaxDbReadOnly(stateRoot, db => caseUpdate(db, job.project_id, plan.id)?.updated_at ?? null);
    if (state.planVersion && state.caseVersion !== version) {
        return false;
    }
    state.caseVersion = version;
    const cases = readPlanCase(key, body, slug, stateRoot);
    if (cases) {
        checkPlanCaseBody(cases.body, approvedMockups.map(item => item.path));
    }
    state.batches = batches;
    state.planVersion = plan.updated_at;
    return true;
}

/**
 * 交接本批锁定的正式方案和阶段批次
 * @param state 当前任务回执
 */
export function planContext(state: GuidedState & {evidence?: object}): string {
    return JSON.stringify({
        planPath: state.planPath, planVersion: state.planVersion, caseVersion: state.caseVersion, batches: state.batches,
        verification: state.evidence && "testId" in state.evidence ? state.evidence : undefined,
    });
}

/**
 * 选择验收通过后的下一步，QA 期间有改动时回到评审
 * @param skill 已验收的技能
 * @param run QA 步骤的验收记录
 * @param qaBase 开始 QA 时的基线提交
 */
export function guidedNext(skill: JobSkill, run?: QaRun, qaBase?: string): JobSkill | undefined {
    if (skill === "implement") {
        return "review";
    }
    if (skill === "review") {
        return "qa";
    }
    if (skill === "qa" && run) {
        return run.commits.length || run.source.commit !== qaBase ? "review" : "ship";
    }
}
