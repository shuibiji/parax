/**
 * @fileoverview 保存和读取绑定正式方案的自动规划恢复点
 */
import {newId, parsePlanRef, utcNow, type PlanRestoreRow} from "../db";
import {parsePlanArtifact, planRow, readPlanning, readPlanRow, storedSnapshot, writePlanning} from "./plan-artifact.ts";

/**
 * 在同一事务内捕获当前正式正文
 * @param root 状态根目录
 * @param ref 正式方案引用
 * @param branch 当前分支
 * @param commit 完整提交号或未知标志
 */
export function captureRestore(root: string, ref: string, branch: string, commit: string): string {
    const {slug, planKey} = parsePlanRef(ref);
    readPlanRow(root, slug, planKey);
    return writePlanning(root, slug, (db, projectId, user) => {
        const plan = planRow(db, projectId, planKey);
        const id = newId();
        const now = utcNow();
        db.run(`INSERT INTO parax_plan_restores
            (id, created_by, created_at, updated_by, updated_at, project_id,
             plan_id, branch, commit_sha, captured_at, original_plan) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, user, now, user, now, projectId, plan.id, branch, commit, now, storedSnapshot(slug, plan).body]);
        return id;
    });
}

/**
 * 按恢复点主键读回原文并核对所属方案
 * @param root 状态根目录
 * @param slug 项目代号
 * @param id 恢复点主键
 * @param key 暂存方案的编号
 */
export function readRestore(root: string, slug: string, id: string, key?: string) {
    const row = readPlanning(root, slug, (db, projectId) => db.query<PlanRestoreRow & {plan_key: string}, [string, string]>(`
        SELECT r.*, p.plan_key FROM parax_plan_restores r JOIN parax_plans p ON p.id = r.plan_id AND p.project_id = r.project_id
        WHERE r.project_id = ? AND r.id = ?`).get(projectId, id));
    if (!row) {
        throw new Error("PLAN: INVALID_RESTORE_POINT_PATH");
    }
    if (key && key !== row.plan_key) {
        throw new Error("PLAN: RESTORE_POINT_MISMATCH");
    }
    parsePlanArtifact(row.original_plan);
    return {restorePath: id, captured: row.captured_at.replace(/\.\d{3}Z$/, "Z"), branch: row.branch,
        commit: row.commit_sha, originalPlan: row.original_plan};
}
