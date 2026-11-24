/**
 * @fileoverview 保存正式计划对应的独立用例并读回核对
 */

import {basename, dirname} from "node:path";
import {validateExistingPlanPath} from "../bin/parax-plan.ts";
import {planCasePath, readPlanCase} from "../bin/parax-review-log.ts";
import {checkCaseShape} from "./bdd-case-shape.ts";
import {checkCaseVisualTargets} from "./case-visual-target.ts";
import {withFileLock, writeFileAtomic} from "./file-transaction.ts";
import {extractApprovedMockups} from "./plan-artifact.ts";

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
 * 在同一用例文件中保存已确认的行为并核对实际正文
 * @param planPath 经严格读取的正式计划路径
 * @param planBody 最新严格计划快照的完整正文
 * @param body 获准保存的完整用例正文
 */
export function savePlanCase(planPath: string, planBody: string, body: string): {path: string; body: string} {
    const formalPath = validateExistingPlanPath(planPath);
    const name = basename(formalPath);
    const slug = basename(dirname(formalPath));
    const path = planCasePath(name, slug);
    const approvedPaths = extractApprovedMockups(planBody).map((mockup) => mockup.path);
    return withFileLock(path, "CASE", () => {
        const existing = readPlanCase(name, planBody, slug);
        checkPlanCaseBody(body, approvedPaths);
        if (body.includes("\r") || body.includes("\0")) {
            throw new Error("CASE must use LF text without NUL");
        }
        if (existing?.body === body) {
            return existing;
        }
        writeFileAtomic(path, body, 0o600);
        try {
            const saved = readPlanCase(name, planBody, slug);
            if (saved?.body !== body) {
                throw new Error("CASE readback differs from the authorized input");
            }
            checkPlanCaseBody(saved.body, approvedPaths);
            return saved;
        } catch (error) {
            throw new Error(`CASE saved at ${path}; readback pending: ${(error as Error).message}`);
        }
    });
}
