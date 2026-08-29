/**
 * @fileoverview 定义 Autoplan 恢复点 Markdown 的固定结构和严格解析
 */

import {checkPlanArtifactShape} from "./plan-artifact.ts";

// Autoplan 恢复点固定文件名
export const PLAN_RESTORE_FILE_PATTERN = /^(.+)-autoplan-restore-(\d{8})-(\d{6})\.md$/;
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
 * 严格解析恢复点文件名
 * @param filename 文件名
 * @returns 安全分支和时间片段或空值
 */
export function parsePlanRestoreFilename(
    filename: string,
): {branch: string; date: string; time: string} | null {
    const match = PLAN_RESTORE_FILE_PATTERN.exec(filename);
    if (!match) {
        return null;
    }
    const date = match[2]!;
    const time = match[3]!;
    const parsed = new Date(
        Number(date.slice(0, 4)),
        Number(date.slice(4, 6)) - 1,
        Number(date.slice(6, 8)),
        Number(time.slice(0, 2)),
        Number(time.slice(2, 4)),
        Number(time.slice(4, 6)),
    );
    const canonical = [
        String(parsed.getFullYear()).padStart(4, "0"),
        String(parsed.getMonth() + 1).padStart(2, "0"),
        String(parsed.getDate()).padStart(2, "0"),
        "-",
        String(parsed.getHours()).padStart(2, "0"),
        String(parsed.getMinutes()).padStart(2, "0"),
        String(parsed.getSeconds()).padStart(2, "0"),
    ].join("");
    return canonical === `${date}-${time}`
        ? {branch: match[1]!, date, time}
        : null;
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
        || /[\r\n|]/.test(value)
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
 * 渲染规范 Autoplan 恢复点
 * @param artifact 恢复点语义和原始计划
 * @returns LF 结尾的固定 Markdown
 */
export function renderPlanRestoreArtifact(artifact: PlanRestoreArtifact): string {
    const captured = capturedTimestamp(artifact.captured);
    const branch = metadataValue(artifact.branch, "branch");
    const commit = metadataValue(artifact.commit, "commit");
    if (commit !== "unknown" && !/^[a-f0-9]{40}$/.test(commit)) {
        throw new Error("Plan restore commit must be a full commit or unknown");
    }
    const problems = checkPlanArtifactShape(artifact.originalPlan);
    if (problems.length > 0) {
        throw new Error(`Plan restore original Plan is invalid: ${problems.join("; ")}`);
    }
    return [
        "# /autoplan Restore Point",
        `Captured: ${captured} | Branch: ${branch} | Commit: ${commit}`,
        "",
        RERUN_INSTRUCTIONS,
        "",
        "## Original Plan State",
        artifact.originalPlan,
    ].join("\n");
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
    const marker = `\n\n${RERUN_INSTRUCTIONS}\n\n## Original Plan State\n`;
    const markerIndex = text.indexOf(marker);
    if (markerIndex < 0 || text.indexOf(marker, markerIndex + 1) >= 0) {
        throw new Error("Plan restore fixed nodes are missing or duplicated");
    }
    const prefix = text.slice(0, markerIndex).split("\n");
    if (prefix.length !== 2 || prefix[0] !== "# /autoplan Restore Point") {
        throw new Error("Plan restore title metadata is invalid");
    }
    const metadata = /^Captured: (.+) \| Branch: (.+) \| Commit: (.+)$/.exec(prefix[1]!);
    if (!metadata) {
        throw new Error("Plan restore metadata line is invalid");
    }
    const artifact: PlanRestoreArtifact = {
        captured: capturedTimestamp(metadata[1]),
        branch: metadataValue(metadata[2], "branch"),
        commit: metadataValue(metadata[3], "commit"),
        originalPlan: text.slice(markerIndex + marker.length),
    };
    const canonical = renderPlanRestoreArtifact(artifact);
    if (canonical !== text) {
        throw new Error("Plan restore bytes are not canonical");
    }
    return artifact;
}
