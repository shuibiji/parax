/**
 * @fileoverview 在调用方提供的连接上读取计划、阶段、评审和验证证据
 */
import type {Database} from "bun:sqlite";
import type {JobRow, PhaseTaskRow, ReviewRow, TestEvidenceRow} from "../db";

/**
 * 按评审时间倒序列出方案的全部记录
 * @param db 当前连接
 * @param projectId 项目标识
 * @param planId 方案标识
 */
export function planReviews(db: Database, projectId: string, planId: string) {
    return db.query<ReviewRow, string[]>(`SELECT * FROM parax_reviews
        WHERE project_id = ? AND plan_id = ? ORDER BY created_at DESC, rowid DESC`).all(projectId, planId);
}

/**
 * 读取指定分支从本轮交接起的方案评审
 * @param db 当前连接
 * @param job 批首任务
 * @param planId 方案标识
 * @param since 评审起始时间
 */
export function branchReviews(db: Database, job: JobRow, planId: string, since: string) {
    return db.query<Pick<ReviewRow, "kind" | "status" | "created_at" | "commit_sha">, (string | null)[]>(
        `SELECT kind,status,created_at,commit_sha FROM parax_reviews WHERE project_id=? AND plan_id=? AND branch=?
         AND created_at>=? ORDER BY created_at DESC,rowid DESC`).all(job.project_id, planId, job.worktree_branch, since);
}

/**
 * 在本轮指定方案和交付运行内取分支最新记录
 * @param db 当前连接
 * @param job 当前步骤
 * @param plan 已选方案名，独立评审未选案时为空
 * @param runId 交付选定的 QA 运行编号
 */
export function latestJobReview(db: Database, job: JobRow, plan: string | null, runId: string | null) {
    return db.query<ReviewRow, (string | null)[]>(`SELECT * FROM parax_reviews
        WHERE project_id = ? AND branch = ? AND kind = ? AND created_at >= ?
        AND (?5 IS NULL OR details_json->>'plan' = ?5) AND (?6 IS NULL OR details_json->>'qa_run_id' = ?6)
        ORDER BY rowid DESC LIMIT 1`).get(job.project_id, job.worktree_branch, job.skill_name, job.created_at, plan, runId);
}

/**
 * 读取指定阶段最后一行的批次和提交
 * @param db 当前连接
 * @param projectId 项目标识
 * @param planId 方案标识
 * @param phase 评审阶段
 * @param branch 评审分支
 */
export function latestPhase(db: Database, projectId: string, planId: string, phase: string, branch: string | null) {
    return db.query<Pick<PhaseTaskRow, "run_id" | "commit_sha">, (string | null)[]>(`SELECT run_id, commit_sha
        FROM parax_phase_tasks WHERE project_id = ? AND plan_id = ? AND phase = ? AND branch = ? ORDER BY rowid DESC LIMIT 1`)
        .get(projectId, planId, phase, branch);
}

/**
 * 按任务顺序读取指定分支上该阶段最后发布的整批任务
 * @param db 当前连接
 * @param projectId 项目标识
 * @param planId 正式方案标识
 * @param branch 开发分支
 * @param phase 评审阶段
 */
export function published(db: Database, projectId: string, planId: string, branch: string, phase: string) {
    return db.query<PhaseTaskRow, string[]>(`SELECT * FROM parax_phase_tasks WHERE project_id=?1 AND plan_id=?2 AND branch=?3
        AND phase=?4 AND run_id=(SELECT run_id FROM parax_phase_tasks WHERE project_id=?1 AND plan_id=?2 AND branch=?3
        AND phase=?4 ORDER BY rowid DESC LIMIT 1) ORDER BY task_order`).all(projectId, planId, branch, phase);
}

/**
 * 按原批次取发布提交，区分方案缺失与阶段尚未发布
 * @param db 当前连接
 * @param projectId 项目标识
 * @param planId 方案标识
 * @param phase 评审阶段
 * @param runId 批次标识
 */
export function planPhaseRun(db: Database, projectId: string, planId: string, phase: string, runId: string) {
    return db.query<{commit_sha: string | null}, string[]>(`
        SELECT t.commit_sha FROM parax_plans p LEFT JOIN parax_phase_tasks t ON t.project_id = p.project_id
            AND t.plan_id = p.id AND t.phase = ? AND t.run_id = ? WHERE p.project_id = ? AND p.id = ?`)
        .get(phase, runId, projectId, planId);
}

/**
 * 读取方案关联的 CASE 更新时间
 * @param db 当前连接
 * @param projectId 项目标识
 * @param planId 方案标识
 */
export function caseUpdate(db: Database, projectId: string, planId: string) {
    return db.query<{updated_at: string}, string[]>(
        "SELECT updated_at FROM parax_cases WHERE project_id = ? AND plan_id = ?").get(projectId, planId);
}

/**
 * 统计本轮交付验证中必需且终态为未核实的执行项
 * @param db 当前连接
 * @param job 交付任务
 * @param runId 验证运行标识
 */
export function shipQaStats(db: Database, job: JobRow, runId: string) {
    return db.query<{unverified: number}, string[]>(`SELECT
        (SELECT count(*) FROM json_each(details_json, '$.executions') WHERE value->>'required' AND value->>'terminal'
            AND value->>'status' = 'UNVERIFIED') AS unverified FROM parax_qa_runs
        WHERE project_id = ? AND id = ? AND created_at >= ?`).get(job.project_id, runId, job.created_at);
}

/**
 * 查本分支的普通 QA 运行是否已入账
 * @param db 当前连接
 * @param job 验证任务
 * @param runId 验证运行标识
 */
export function hasQaReview(db: Database, job: JobRow, runId: string) {
    return !!db.query(`SELECT 1 FROM parax_reviews WHERE project_id = ?
        AND branch = ? AND kind = 'qa' AND details_json->>'run_id' = ?`).get(job.project_id, job.worktree_branch, runId);
}

/**
 * 按写入顺序取同一分支和目录下指定标签的最新测试凭证
 * @param db 当前连接
 * @param projectId 项目标识
 * @param branch 工作分支
 * @param cwd 测试入口相对仓根的目录
 * @param label 测试标签
 */
export function latestTest(db: Database, projectId: string, branch: string, cwd: string, label: string) {
    return db.query<TestEvidenceRow, string[]>(`SELECT * FROM parax_test_evidence
        WHERE project_id = ? AND branch = ? AND cwd = ? AND label = ? ORDER BY rowid DESC LIMIT 1`)
        .get(projectId, branch, cwd, label);
}

/**
 * 查找原项目的 QA 目录代号
 * @param db 当前连接
 * @param projectId 项目标识
 */
export function qaProject(db: Database, projectId: string) {
    return db.query<{slug: string}, string[]>("SELECT slug FROM parax_projects WHERE id = ?").get(projectId);
}
