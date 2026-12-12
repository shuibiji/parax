/**
 * @fileoverview 保存和读取绑定正式方案的自动规划恢复点
 */
import {newId, parsePlanRef, utcNow, type PlanRestoreRow} from "./db";
import {checkPlanArtifactShape, parsePlanArtifact, planRow, readPlanning, readPlanRow, storedSnapshot, writePlanning} from "./plan-artifact.ts";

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
    return writePlanning(root, slug, (db, projectId, user, machine) => {
        const plan = planRow(db, projectId, planKey);
        const id = newId();
        const now = utcNow();
        db.run(`INSERT INTO parax_plan_restores
            (id, created_by, created_at, updated_by, updated_at, machine_id, project_id,
             plan_id, branch, commit_sha, captured_at, original_plan) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, user, now, user, now, machine, projectId, plan.id, branch, commit, now, storedSnapshot(slug, plan).body]);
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
        WHERE r.project_id = ? AND r.id = ? AND r.deleted_at IS NULL AND p.deleted_at IS NULL`).get(projectId, id));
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

// 恢复点固定重跑说明
const RERUN_INSTRUCTIONS = [
    "## Re-run Instructions",
    '1. Copy "Original Plan State" below back to your plan file',
    "2. Invoke /autoplan",
].join("\n");
// 秒级 UTC 时间
const CAPTURED_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

/**
 * Autoplan 恢复点内容
 */
export interface PlanRestoreArtifact {
    captured: string;
    branch: string;
    commit: string;
    originalPlan: string;
}

/**
 * 校验单行元数据值
 * @param value 待检查值
 * @param field 字段名
 * @returns 已收窄的字符串
 */
function metadataValue(value: unknown, field: string): string {
    if (
        typeof value !== "string"
        || value.trim() === ""
        || /[\r\n]/.test(value)
    ) {
        throw new Error(`Plan restore ${field} must be a non-empty metadata value`);
    }
    return value;
}

/**
 * 校验恢复点捕获时间
 * @param value 待检查值
 * @returns 规范 UTC 时间
 */
function capturedTimestamp(value: unknown): string {
    if (typeof value !== "string" || !CAPTURED_TIMESTAMP.test(value)) {
        throw new Error("Plan restore captured must use UTC second precision");
    }
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().replace(/\.000Z$/, "Z") !== value) {
        throw new Error("Plan restore captured must be a real UTC timestamp");
    }
    return value;
}

/**
 * 校验恢复点内的原始计划
 * @param body 原始计划正文
 */
function checkOriginalPlan(body: string): void {
    const problems = checkPlanArtifactShape(body);
    if (problems.length > 0) {
        throw new Error(`Plan restore original Plan is invalid: ${problems.join("; ")}`);
    }
}

/**
 * 严格解析 Autoplan 恢复点
 * @param text 完整恢复点 Markdown
 * @returns 捕获元数据和原始计划
 */
export function parsePlanRestoreArtifact(text: string): PlanRestoreArtifact {
    if (
        text.length === 0
        || text.includes("\r")
        || !text.endsWith("\n")
        || text.endsWith("\n\n")
    ) {
        throw new Error("Plan restore must use LF and exactly one final newline");
    }
    const [title, metadataLine] = text.split("\n", 2);
    if (title !== "# /autoplan Restore Point") {
        throw new Error("Plan restore title metadata is invalid");
    }
    const metadata = /^Captured: ([^|]+) \| Branch: (.+) \| Commit: ([a-f0-9]{40}|unknown)$/.exec(metadataLine ?? "");
    if (!metadata) {
        throw new Error("Plan restore metadata line is invalid");
    }
    const offset = title.length + 1 + metadata[0].length;
    const nodes = `\n\n${RERUN_INSTRUCTIONS}\n\n## Original Plan State\n`;
    if (!text.startsWith(nodes, offset)) {
        throw new Error("Plan restore fixed nodes are invalid");
    }
    const originalPlan = text.slice(offset + nodes.length);
    checkOriginalPlan(originalPlan);
    return {
        captured: capturedTimestamp(metadata[1]),
        branch: metadataValue(metadata[2], "branch"),
        commit: metadata[3]!,
        originalPlan,
    };
}
