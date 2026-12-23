/**
 * @fileoverview 校验并保存正式计划对应的独立用例
 */

import {findProject, newId, refreshFts, utcNow, withParaxDbReadOnly} from "../db";
import {assertAbsoluteStateRoot, deriveSlug, paraxStateRoot} from "../config/settings.ts";
import {checkCaseShape} from "./case-shape.ts";
import {checkCaseVisualTargets} from "./case-visual-target.ts";
import {extractReviewReport, parsePlanArtifact, planRow, projectPlanRef, readPlanning, writePlanning} from "./plan-artifact.ts";

/**
 * 检查完整用例的结构和批准图关联
 * @param body 完整用例正文
 * @param approvedPaths 当前计划批准的全部图片路径
 */
export function checkPlanCaseBody(body: string, approvedPaths?: readonly string[]): void {
    const problems = [
        ...checkCaseShape(body).map(({block, problem}) => `INVALID_CASE${block ? ` ${block}` : ""}: ${problem}`),
        ...checkCaseVisualTargets(body, approvedPaths).map((problem) => `INVALID_CASE_VISUAL_TARGET: ${problem}`),
    ];
    if (problems.length > 0) {
        throw new Error(problems.join("\n"));
    }
}

/**
 * 校验报告中的用例引用和存储记录一致
 * @param planBody 选中方案正文
 * @param path 用例引用
 * @param body 库内用例正文
 */
function caseReceipt(planBody: string, path: string, body?: string) {
    const rows = (extractReviewReport(planBody) ?? "").split("\n").filter((line) => /^\|\s*Plan Case Review\s*\|/.test(line));
    const links = rows.flatMap((row) => [...row.matchAll(/\[[^\]]+\]\((?:<([^>]+)>|([^\s)]+))\)/g)]
        .map((match) => match[1] ?? match[2]));
    if (links.some((link) => link !== path)) {
        throw new Error("Plan Case Review link does not match the selected Plan CASE path");
    }
    if (body === undefined) {
        if (links.length) {
            throw new Error(`referenced CASE file is missing: ${path}`);
        }
        return null;
    }
    if (body.includes("\0")) {
        throw new Error(`CASE contains NUL: ${path}`);
    }
    return {path, body};
}

/**
 * 读取项目内正式方案唯一的有效用例
 * @param planBasename 方案编号
 * @param planBody 当前方案正文
 * @param slug 项目代号
 * @param root 状态根目录
 */
export function readPlanCase(planBasename: string, planBody: string, slug: string, root?: string) {
    if (root === undefined) {
        assertAbsoluteStateRoot();
        root = paraxStateRoot();
    }
    const body = readPlanning(root, slug, (db, projectId) => db.query<{content: string}, string[]>(`
        SELECT c.content FROM parax_cases c JOIN parax_plans p ON p.id = c.plan_id AND p.project_id = c.project_id
        WHERE p.project_id = ? AND p.plan_key = ?`)
        .get(projectId, planBasename)?.content);
    return caseReceipt(planBody, `parax-case://${slug}/${planBasename}`, body ?? undefined);
}

/**
 * 保存已确认的行为并沿用现有用例主键
 * @param planPath 正式方案引用
 * @param planBody 最新严格方案快照的完整正文
 * @param body 获准保存的完整用例正文
 */
export function savePlanCase(planPath: string, planBody: string, body: string): {path: string; body: string} {
    assertAbsoluteStateRoot();
    const ref = projectPlanRef(planPath, deriveSlug(process.cwd(), false));
    if (!ref) {
        throw new Error("PLAN: INVALID_PLAN_PATH");
    }
    const {slug, planKey} = ref;
    const path = `parax-case://${slug}/${planKey}`;
    checkPlanCaseBody(body, parsePlanArtifact(planBody).approvedMockups.map((mockup) => mockup.path));
    if (body.includes("\0")) {
        throw new Error("CASE contains NUL");
    }
    const root = paraxStateRoot();
    if (!withParaxDbReadOnly(root, db => findProject(db, slug))) {
        throw new Error(`UNREADABLE_PLAN: ${planPath}`);
    }
    return writePlanning(root, slug, (db, projectId, user) => {
        const plan = planRow(db, projectId, planKey);
        const existing = db.query<{id: string; content: string}, [string, string]>(
            "SELECT id, content FROM parax_cases WHERE project_id = ? AND plan_id = ?").get(projectId, plan.id);
        const receipt = caseReceipt(planBody, path, existing?.content);
        if (receipt?.body === body) {
            return receipt;
        }
        const id = existing?.id ?? newId();
        const now = utcNow();
        db.run(`INSERT INTO parax_cases (id, created_by, created_at, updated_by, updated_at, project_id, plan_id, content)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(project_id, plan_id) DO UPDATE SET
            content = excluded.content, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
        [id, user, now, user, now, projectId, plan.id, body]);
        refreshFts(db, {project_id: projectId, source_table: "parax_cases", source_id: id, title: plan.title, content: body, tags: planKey});
        return {path, body};
    });
}
