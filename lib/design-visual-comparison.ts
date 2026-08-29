/**
 * @fileoverview 创建、校验并更新设计视觉比较证据
 */

import {randomUUID} from "node:crypto";
import {
    chmodSync,
    copyFileSync,
    existsSync,
    mkdirSync,
    readFileSync,
    realpathSync,
    renameSync,
    rmSync,
} from "node:fs";
import {basename, dirname, extname, isAbsolute, join, relative, resolve, sep} from "node:path";

import {MAX_SCREENSHOT_DIMENSION} from "./browser-commands.ts";
import {withFileLock, writeFileAtomic} from "./file-transaction.ts";
import {readImageMetadata} from "./image-metadata.ts";

// 视觉比较的最终状态
export type VisualComparisonStatus = "PASS" | "FAIL" | "UNVERIFIED";
// 视觉差异的严重程度
export type VisualDifferenceSeverity = "high" | "medium" | "low";

// 单项视觉差异
export interface VisualDifference {
    area: string;
    description: string;
    severity: VisualDifferenceSeverity;
}

// 视觉比较器生成的分析结果
export interface VisualComparisonAnalysis {
    matchScore: number;
    differences: VisualDifference[];
    summary: string;
}

// 视觉比较绑定的计划、设计与代码上下文
export interface VisualComparisonContext {
    plan: string | null;
    caseSha256: string;
    designSha256: string;
    commit: string;
    dirty: boolean;
}

// 单个场景与设计运行的视觉比较要求
export interface VisualComparisonRequirement {
    scenarioId: string;
    runId: string;
    revision: number;
    targetPath: string;
    targetSha256: string;
    width: number;
    height: number;
}

// 单次视觉比较的持久化结果
export interface VisualComparisonResult {
    scenarioId: string;
    runId: string;
    screenshotPath: string;
    screenshotSha256: string;
    width: number;
    height: number;
    status: VisualComparisonStatus;
    matchScore: number | null;
    differences: VisualDifference[];
    summary: string;
    unverifiedReason: string | null;
    comparator: "sha256" | "codex-cli";
    comparedAt: string;
}

// 一个设计评审或 QA 运行的完整视觉比较产物
export interface VisualComparisonArtifact {
    version: 1;
    owner: {type: "design-review" | "qa"; id: string};
    context: VisualComparisonContext;
    status: "open" | "finalized";
    overall: VisualComparisonStatus | null;
    requirements: VisualComparisonRequirement[];
    results: VisualComparisonResult[];
    createdAt: string;
    updatedAt: string;
    finalizedAt: string | null;
}

// 创建视觉比较要求时使用的输入结构
export interface CreateVisualComparisonRequirement {
    scenarioId: string;
    runId: string;
    revision: number;
    sourcePath: string;
    width: number;
    height: number;
}

// 记录单项视觉比较时使用的输入结构
interface RecordVisualComparisonInput {
    scenarioId: string;
    runId: string;
    screenshotPath: string;
    analysis?: VisualComparisonAnalysis;
    unverifiedReason?: string;
    comparedAt?: string;
}

// 产物标识允许的安全字符与长度
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
// SHA-256 摘要的格式
const SHA256 = /^[a-f0-9]{64}$/;
// Git 提交摘要的格式
const COMMIT = /^[a-f0-9]{40}$/;
// 视觉比较产物的固定文件名
const ARTIFACT_NAME = "visual-comparisons.json";
// 规范计划文件名
const PLAN_BASENAME = /^.+-plan-\d{8}-\d{6}\.md$/;
// 持久化对象的固定字段
const ARTIFACT_FIELDS = [
    "version",
    "owner",
    "context",
    "status",
    "overall",
    "requirements",
    "results",
    "createdAt",
    "updatedAt",
    "finalizedAt",
] as const;
const OWNER_FIELDS = ["type", "id"] as const;
const CONTEXT_FIELDS = ["plan", "caseSha256", "designSha256", "commit", "dirty"] as const;
const REQUIREMENT_FIELDS = [
    "scenarioId",
    "runId",
    "revision",
    "targetPath",
    "targetSha256",
    "width",
    "height",
] as const;
const CREATE_REQUIREMENT_FIELDS = [
    "scenarioId",
    "runId",
    "revision",
    "sourcePath",
    "width",
    "height",
] as const;
const RESULT_FIELDS = [
    "scenarioId",
    "runId",
    "screenshotPath",
    "screenshotSha256",
    "width",
    "height",
    "status",
    "matchScore",
    "differences",
    "summary",
    "unverifiedReason",
    "comparator",
    "comparedAt",
] as const;
const ANALYSIS_FIELDS = ["matchScore", "differences", "summary"] as const;
const DIFFERENCE_FIELDS = ["area", "description", "severity"] as const;

/**
 * 判断未知值是否为普通记录对象
 *
 * @param value 待检查的值
 * @returns 值是否为普通记录对象
 */
function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 判断对象是否恰好包含指定字段
 * @param value 待检查对象
 * @param fields 固定字段集合
 * @returns 字段集合是否完全一致
 */
function exactFields(value: Record<string, unknown>, fields: readonly string[]): boolean {
    const actual = Object.keys(value).sort();
    const expected = [...fields].sort();
    return actual.length === expected.length
        && expected.every((field, index) => actual[index] === field);
}

/**
 * 返回受支持图像类型的固定扩展名
 * @param mimeType 图像 MIME 类型
 * @returns 固定扩展名或空值
 */
function imageExtension(mimeType: string): ".png" | ".jpg" | ".webp" | null {
    if (mimeType === "image/png") {
        return ".png";
    }
    if (mimeType === "image/jpeg") {
        return ".jpg";
    }
    if (mimeType === "image/webp") {
        return ".webp";
    }
    return null;
}

/**
 * 判断未知值是否为规范的 ISO 时间字符串
 *
 * @param value 待检查的值
 * @returns 值是否为规范的 ISO 时间字符串
 */
function validDate(value: unknown): value is string {
    if (typeof value !== "string") {
        return false;
    }
    try {
        return new Date(value).toISOString() === value;
    } catch {
        return false;
    }
}

/**
 * 判断子路径是否位于指定父目录内
 *
 * @param parent 父目录的绝对路径
 * @param child 待检查的子路径
 * @returns 子路径是否未越出父目录
 */
function inside(parent: string, child: string): boolean {
    const relativePath = relative(parent, child);
    return relativePath === ""
        || (
            relativePath !== ".."
            && !relativePath.startsWith(`..${sep}`)
            && !isAbsolute(relativePath)
        );
}

/**
 * 校验视觉比较产物中的标识片段
 *
 * @param value 待校验的标识
 * @returns 通过校验的原始标识
 */
function safeSegment(value: string): string {
    if (!ID.test(value)) {
        throw new Error(`invalid visual comparison ID: ${value}`);
    }
    return value;
}

/**
 * 校验视觉比较目录与所有者类型和标识一致
 * @param runDir 视觉比较运行目录
 * @param owner 产物所有者
 */
function validateRunDirectory(
    runDir: string,
    owner: VisualComparisonArtifact["owner"],
): void {
    const directory = resolve(runDir);
    if (owner.type === "design-review") {
        const auditRoot = dirname(directory);
        const slugDir = dirname(auditRoot);
        if (
            basename(directory) !== owner.id
            || basename(auditRoot) !== "design-audits"
            || basename(dirname(slugDir)) !== "projects"
            || !ID.test(basename(slugDir))
        ) {
            throw new Error("design-review visual comparison directory is invalid");
        }
        return;
    }
    const evidenceDir = dirname(directory);
    const qaRunDir = dirname(evidenceDir);
    const qaRunsRoot = dirname(qaRunDir);
    const slugDir = dirname(qaRunsRoot);
    if (
        basename(directory) !== "visual"
        || basename(evidenceDir) !== "evidence"
        || basename(qaRunDir) !== owner.id
        || basename(qaRunsRoot) !== "qa-runs"
        || basename(dirname(slugDir)) !== "projects"
        || !ID.test(basename(slugDir))
    ) {
        throw new Error("QA visual comparison directory is invalid");
    }
}

/**
 * 判断未知值是否为有效的视觉比较上下文
 *
 * @param value 待检查的值
 * @returns 值是否符合上下文结构
 */
function validContext(value: unknown): value is VisualComparisonContext {
    return isRecord(value)
        && exactFields(value, CONTEXT_FIELDS)
        && (
            value.plan === null
            || (
                typeof value.plan === "string"
                && basename(value.plan) === value.plan
                && PLAN_BASENAME.test(value.plan)
            )
        )
        && typeof value.caseSha256 === "string"
        && SHA256.test(value.caseSha256)
        && typeof value.designSha256 === "string"
        && SHA256.test(value.designSha256)
        && typeof value.commit === "string"
        && COMMIT.test(value.commit)
        && typeof value.dirty === "boolean";
}

/**
 * 判断未知值是否为有效的视觉差异
 *
 * @param value 待检查的值
 * @returns 值是否符合视觉差异结构
 */
function validDifference(value: unknown): value is VisualDifference {
    return isRecord(value)
        && exactFields(value, DIFFERENCE_FIELDS)
        && typeof value.area === "string"
        && value.area.trim() === value.area
        && value.area !== ""
        && typeof value.description === "string"
        && value.description.trim() === value.description
        && value.description !== ""
        && (
            value.severity === "high"
            || value.severity === "medium"
            || value.severity === "low"
        );
}

/**
 * 校验视觉比较分析并复制可变字段
 *
 * @param value 待规范化的比较分析
 * @returns 可安全写入产物的比较分析
 */
function normalizeAnalysis(value: VisualComparisonAnalysis): VisualComparisonAnalysis {
    if (
        !isRecord(value)
        || !exactFields(value, ANALYSIS_FIELDS)
        || typeof value.matchScore !== "number"
        || !Number.isInteger(value.matchScore)
        || value.matchScore < 0
        || value.matchScore > 100
        || !Array.isArray(value.differences)
        || !value.differences.every(validDifference)
        || typeof value.summary !== "string"
        || value.summary.trim() === ""
    ) {
        throw new Error("invalid visual comparison analysis");
    }
    return {
        matchScore: value.matchScore,
        differences: value.differences.map((item) => ({
            area: item.area,
            description: item.description,
            severity: item.severity,
        })),
        summary: value.summary.trim(),
    };
}

/**
 * 校验记录单项视觉比较时的输入字段
 * @param value 待校验的记录输入
 */
function validateRecordInput(value: unknown): asserts value is RecordVisualComparisonInput {
    if (!isRecord(value)) {
        throw new Error("visual comparison record input must be an object");
    }
    const allowed = new Set([
        "scenarioId",
        "runId",
        "screenshotPath",
        "analysis",
        "unverifiedReason",
        "comparedAt",
    ]);
    if (
        Object.keys(value).some((field) => !allowed.has(field))
        || typeof value.scenarioId !== "string"
        || typeof value.runId !== "string"
        || typeof value.screenshotPath !== "string"
        || (value.analysis !== undefined && !isRecord(value.analysis))
        || (value.unverifiedReason !== undefined && typeof value.unverifiedReason !== "string")
        || (value.comparedAt !== undefined && typeof value.comparedAt !== "string")
        || (value.analysis !== undefined && value.unverifiedReason !== undefined)
    ) {
        throw new Error("visual comparison record fields do not match the fixed schema");
    }
}

/**
 * 通过临时文件原子复制视觉证据
 *
 * @param source 源图像路径
 * @param target 目标图像路径
 */
function copyFileAtomic(source: string, target: string): void {
    const temp = `${target}.${process.pid}.${randomUUID()}.tmp`;
    try {
        mkdirSync(dirname(target), {recursive: true, mode: 0o700});
        copyFileSync(source, temp);
        renameSync(temp, target);
        chmodSync(target, 0o600);
    } catch (error) {
        rmSync(temp, {force: true});
        throw error;
    }
}

/**
 * 返回视觉比较产物的固定路径
 * @param runDir 视觉比较运行目录
 * @returns 固定 JSON 产物路径
 */
function artifactPath(runDir: string): string {
    return join(runDir, ARTIFACT_NAME);
}

/**
 * 返回供证据引用使用的视觉比较产物路径
 * @param runDir 视觉比较运行目录
 * @returns 固定 JSON 产物路径
 */
export function visualComparisonArtifactPath(runDir: string): string {
    return artifactPath(runDir);
}

/**
 * 返回视觉比较事务锁的同级目标路径
 * @param runDir 视觉比较运行目录
 * @returns 不会创建缺失运行目录的锁目标
 */
function artifactLockPath(runDir: string): string {
    return join(dirname(runDir), `.${basename(runDir)}-visual-comparisons`);
}

/**
 * 序列化规范的视觉比较 JSON 字节
 * @param artifact 待序列化的视觉比较产物
 * @returns 使用 LF 且仅含一个结尾换行的 JSON
 */
function serializeArtifact(artifact: VisualComparisonArtifact): string {
    return `${JSON.stringify(artifact, null, 2)}\n`;
}

/**
 * 在已持有事务锁时读取并严格校验视觉比较产物
 * @param runDir 视觉比较运行目录
 * @returns 校验通过的视觉比较产物
 */
function readVisualComparisonArtifactUnlocked(runDir: string): VisualComparisonArtifact {
    const path = artifactPath(runDir);
    if (!existsSync(path)) {
        throw new Error(`cannot read visual comparison artifact: ${path} is missing`);
    }
    const content = readFileSync(path, "utf8");
    if (
        content.includes("\0")
        || content.includes("\r")
        || !content.endsWith("\n")
        || content.endsWith("\n\n")
    ) {
        throw new Error(`invalid visual comparison canonical bytes in ${path}`);
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(content) as unknown;
    } catch (error) {
        throw new Error(`cannot parse visual comparison artifact: ${(error as Error).message}`);
    }
    const artifact = validateArtifact(parsed, runDir);
    if (!artifact) {
        throw new Error(`invalid visual comparison evidence in ${runDir}`);
    }
    if (content !== serializeArtifact(artifact)) {
        throw new Error(`invalid visual comparison canonical structure in ${path}`);
    }
    return artifact;
}

/**
 * 将视觉比较产物写入运行目录
 *
 * @param runDir 视觉比较运行目录
 * @param artifact 待写入的完整产物
 */
function writeArtifact(runDir: string, artifact: VisualComparisonArtifact): void {
    mkdirSync(runDir, {recursive: true, mode: 0o700});
    const path = artifactPath(runDir);
    writeFileAtomic(path, serializeArtifact(artifact));
    chmodSync(path, 0o600);
}

/**
 * 根据分数和高严重度差异确定单项结果状态
 *
 * @param analysis 已校验的视觉比较分析
 * @returns 单项比较的通过或失败状态
 */
function resultStatus(analysis: VisualComparisonAnalysis): VisualComparisonStatus {
    const hasBlockingDifference = analysis.differences.some(
        (item) => item.severity === "high",
    );
    if (analysis.matchScore >= 70 && !hasBlockingDifference) {
        return "PASS";
    }
    return "FAIL";
}

/**
 * 汇总所有单项结果的整体状态
 *
 * @param results 已记录的视觉比较结果
 * @returns 按失败和未验证优先级汇总的状态
 */
function expectedOverall(results: readonly VisualComparisonResult[]): VisualComparisonStatus {
    if (results.some((item) => item.status === "FAIL")) {
        return "FAIL";
    }
    if (results.some((item) => item.status === "UNVERIFIED")) {
        return "UNVERIFIED";
    }
    return "PASS";
}

/**
 * 校验视觉比较产物及其引用的图像证据
 *
 * @param value 从存储中读取的未知值
 * @param runDir 视觉比较运行目录
 * @returns 有效产物，校验失败时返回空值
 */
function validateArtifact(value: unknown, runDir: string): VisualComparisonArtifact | null {
    if (
        !isRecord(value)
        || !exactFields(value, ARTIFACT_FIELDS)
        || value.version !== 1
        || !isRecord(value.owner)
        || !exactFields(value.owner, OWNER_FIELDS)
        || !(value.owner.type === "design-review" || value.owner.type === "qa")
        || typeof value.owner.id !== "string"
        || !ID.test(value.owner.id)
        || !validContext(value.context)
        || !(value.status === "open" || value.status === "finalized")
        || !(
            value.overall === null
            || value.overall === "PASS"
            || value.overall === "FAIL"
            || value.overall === "UNVERIFIED"
        )
        || !Array.isArray(value.requirements)
        || value.requirements.length === 0
        || !Array.isArray(value.results)
        || !validDate(value.createdAt)
        || !validDate(value.updatedAt)
        || value.updatedAt < value.createdAt
        || !(value.finalizedAt === null || validDate(value.finalizedAt))
    ) {
        return null;
    }
    try {
        validateRunDirectory(runDir, {
            type: value.owner.type,
            id: value.owner.id,
        });
    } catch {
        return null;
    }

    let root: string;
    try {
        root = realpathSync(runDir);
    } catch {
        return null;
    }
    const requirements: VisualComparisonRequirement[] = [];
    const keys = new Set<string>();
    for (const item of value.requirements) {
        if (
            !isRecord(item)
            || !exactFields(item, REQUIREMENT_FIELDS)
            || typeof item.scenarioId !== "string"
            || !/^S[1-9]\d*$/.test(item.scenarioId)
            || typeof item.runId !== "string"
            || !ID.test(item.runId)
            || !Number.isInteger(item.revision)
            || (item.revision as number) < 1
            || typeof item.targetPath !== "string"
            || typeof item.targetSha256 !== "string"
            || !SHA256.test(item.targetSha256)
            || !Number.isInteger(item.width)
            || (item.width as number) < 1
            || !Number.isInteger(item.height)
            || (item.height as number) < 1
            || Math.max(
                item.width as number,
                item.height as number,
            ) > MAX_SCREENSHOT_DIMENSION
        ) {
            return null;
        }
        const key = `${item.scenarioId}:${item.runId}`;
        if (keys.has(key)) {
            return null;
        }
        keys.add(key);
        try {
            const metadata = readImageMetadata(item.targetPath);
            const extension = imageExtension(metadata.mimeType);
            const expectedPath = extension === null
                ? null
                : join(runDir, "targets", `${item.scenarioId}-${item.runId}${extension}`);
            if (
                expectedPath === null
                || resolve(item.targetPath) !== resolve(expectedPath)
                || !inside(root, realpathSync(item.targetPath))
                || metadata.sha256 !== item.targetSha256
                || metadata.width !== item.width
                || metadata.height !== item.height
            ) {
                return null;
            }
        } catch {
            return null;
        }
        requirements.push({
            scenarioId: item.scenarioId,
            runId: item.runId,
            revision: item.revision as number,
            targetPath: item.targetPath,
            targetSha256: item.targetSha256,
            width: item.width as number,
            height: item.height as number,
        });
    }

    const requirementByKey = new Map<
        string,
        {item: VisualComparisonRequirement; index: number}
    >(requirements.map((item, index) => [
        `${item.scenarioId}:${item.runId}`,
        {item, index},
    ]));
    const results: VisualComparisonResult[] = [];
    const resultKeys = new Set<string>();
    let lastRequirementIndex = -1;
    let latestComparedAt = value.createdAt;
    for (const item of value.results) {
        const resultKey = isRecord(item)
            && typeof item.scenarioId === "string"
            && typeof item.runId === "string"
            ? `${item.scenarioId}:${item.runId}`
            : "";
        const requirementMatch = requirementByKey.get(resultKey);
        if (
            !isRecord(item)
            || !exactFields(item, RESULT_FIELDS)
            || typeof item.scenarioId !== "string"
            || typeof item.runId !== "string"
            || requirementMatch === undefined
            || requirementMatch.index <= lastRequirementIndex
            || resultKeys.has(resultKey)
            || typeof item.screenshotPath !== "string"
            || typeof item.screenshotSha256 !== "string"
            || !SHA256.test(item.screenshotSha256)
            || !Number.isInteger(item.width)
            || (item.width as number) < 1
            || !Number.isInteger(item.height)
            || (item.height as number) < 1
            || Math.max(item.width as number, item.height as number) > MAX_SCREENSHOT_DIMENSION
            || !(
                item.status === "PASS"
                || item.status === "FAIL"
                || item.status === "UNVERIFIED"
            )
            || !(
                item.matchScore === null
                || (
                    typeof item.matchScore === "number"
                    && Number.isInteger(item.matchScore)
                    && item.matchScore >= 0
                    && item.matchScore <= 100
                )
            )
            || !Array.isArray(item.differences)
            || !item.differences.every(validDifference)
            || typeof item.summary !== "string"
            || item.summary.trim() !== item.summary
            || item.summary === ""
            || !(
                item.unverifiedReason === null
                || (
                    typeof item.unverifiedReason === "string"
                    && item.unverifiedReason.trim() === item.unverifiedReason
                    && item.unverifiedReason !== ""
                )
            )
            || !(item.comparator === "sha256" || item.comparator === "codex-cli")
            || !validDate(item.comparedAt)
            || item.comparedAt < value.createdAt
        ) {
            return null;
        }
        const requirement = requirementMatch.item;
        try {
            const metadata = readImageMetadata(item.screenshotPath);
            const expectedPath = join(
                runDir,
                "screenshots",
                `${item.scenarioId}-${item.runId}.png`,
            );
            if (
                resolve(item.screenshotPath) !== resolve(expectedPath)
                || metadata.mimeType !== "image/png"
                || !inside(root, realpathSync(item.screenshotPath))
                || metadata.sha256 !== item.screenshotSha256
                || metadata.width !== item.width
                || metadata.height !== item.height
            ) {
                return null;
            }
        } catch {
            return null;
        }
        const sameViewport = item.width === requirement.width
            && item.height === requirement.height;
        const sameBytes = item.screenshotSha256 === requirement.targetSha256;
        let consistent = false;
        if (item.comparator === "sha256") {
            consistent = (
                sameViewport
                && sameBytes
                && item.status === "PASS"
                && item.matchScore === 100
                && item.differences.length === 0
                && item.summary === "Target and implementation images are byte-identical"
                && item.unverifiedReason === null
            ) || (
                !sameViewport
                && item.status === "UNVERIFIED"
                && item.matchScore === null
                && item.differences.length === 0
                && item.summary === "Viewport does not match the approved target"
                && item.unverifiedReason === "viewport_mismatch"
            );
        } else if (!sameBytes && sameViewport) {
            if (item.status === "UNVERIFIED") {
                consistent = item.matchScore === null
                    && item.differences.length === 0
                    && item.summary === "Visual comparison was unavailable"
                    && typeof item.unverifiedReason === "string";
            } else if (
                typeof item.matchScore === "number"
                && item.unverifiedReason === null
            ) {
                consistent = item.status === resultStatus({
                    matchScore: item.matchScore,
                    differences: item.differences as VisualDifference[],
                    summary: item.summary,
                });
            }
        }
        if (!consistent) {
            return null;
        }
        resultKeys.add(resultKey);
        lastRequirementIndex = requirementMatch.index;
        latestComparedAt = item.comparedAt > latestComparedAt
            ? item.comparedAt
            : latestComparedAt;
        results.push({
            scenarioId: item.scenarioId,
            runId: item.runId,
            screenshotPath: item.screenshotPath,
            screenshotSha256: item.screenshotSha256,
            width: item.width as number,
            height: item.height as number,
            status: item.status,
            matchScore: item.matchScore as number | null,
            differences: (item.differences as VisualDifference[]).map((difference) => ({
                area: difference.area,
                description: difference.description,
                severity: difference.severity,
            })),
            summary: item.summary,
            unverifiedReason: item.unverifiedReason as string | null,
            comparator: item.comparator,
            comparedAt: item.comparedAt,
        });
    }

    if (value.status === "open") {
        if (
            value.overall !== null
            || value.finalizedAt !== null
            || value.updatedAt !== latestComparedAt
        ) {
            return null;
        }
    } else if (
        results.length !== requirements.length
        || value.finalizedAt === null
        || value.finalizedAt !== value.updatedAt
        || value.finalizedAt < latestComparedAt
        || value.overall !== expectedOverall(results)
    ) {
        return null;
    }
    return {
        version: 1,
        owner: {
            type: value.owner.type,
            id: value.owner.id,
        },
        context: {
            plan: value.context.plan,
            caseSha256: value.context.caseSha256,
            designSha256: value.context.designSha256,
            commit: value.context.commit,
            dirty: value.context.dirty,
        },
        status: value.status,
        overall: value.overall,
        requirements,
        results,
        createdAt: value.createdAt,
        updatedAt: value.updatedAt,
        finalizedAt: value.finalizedAt,
    };
}

/**
 * 创建视觉比较产物并把批准目标复制到运行目录
 *
 * @param options 运行目录、所有者、上下文、比较要求与可选时间
 * @returns 写入后重新校验的视觉比较产物
 */
export function createVisualComparisonArtifact(options: {
    runDir: string;
    owner: VisualComparisonArtifact["owner"];
    context: VisualComparisonContext;
    requirements: readonly CreateVisualComparisonRequirement[];
    now?: Date;
}): VisualComparisonArtifact {
    return withFileLock(
        artifactLockPath(options.runDir),
        "visual comparison create",
        () => createVisualComparisonArtifactUnlocked(options),
    );
}

/**
 * 在已持有事务锁时创建视觉比较产物
 * @param options 运行目录、所有者、上下文、比较要求与可选时间
 * @returns 写入后重新校验的视觉比较产物
 */
function createVisualComparisonArtifactUnlocked(options: {
    runDir: string;
    owner: VisualComparisonArtifact["owner"];
    context: VisualComparisonContext;
    requirements: readonly CreateVisualComparisonRequirement[];
    now?: Date;
}): VisualComparisonArtifact {
    if (
        !isRecord(options.owner)
        || !exactFields(options.owner, OWNER_FIELDS)
        || typeof options.owner.id !== "string"
        || !ID.test(options.owner.id)
        || !(options.owner.type === "design-review" || options.owner.type === "qa")
    ) {
        throw new Error("invalid visual comparison owner");
    }
    validateRunDirectory(options.runDir, options.owner);
    if (!validContext(options.context)) {
        throw new Error("invalid visual comparison context");
    }
    if (!Array.isArray(options.requirements) || options.requirements.length === 0) {
        throw new Error("visual comparison requires at least one target");
    }
    const prepared: Array<{
        input: CreateVisualComparisonRequirement;
        scenarioId: string;
        targetPath: string;
        targetSha256: string;
    }> = [];
    const keys = new Set<string>();
    for (const input of options.requirements) {
        const rawInput: unknown = input;
        if (!isRecord(rawInput) || !exactFields(rawInput, CREATE_REQUIREMENT_FIELDS)) {
            throw new Error("visual comparison requirement fields do not match the fixed schema");
        }
        const scenarioId = input.scenarioId.toUpperCase();
        if (
            !/^S[1-9]\d*$/.test(scenarioId)
            || !ID.test(input.runId)
            || typeof input.revision !== "number"
            || !Number.isInteger(input.revision)
            || input.revision < 1
            || typeof input.sourcePath !== "string"
            || typeof input.width !== "number"
            || !Number.isInteger(input.width)
            || input.width < 1
            || typeof input.height !== "number"
            || !Number.isInteger(input.height)
            || input.height < 1
        ) {
            throw new Error("invalid visual comparison requirement");
        }
        const key = `${scenarioId}:${input.runId}`;
        if (keys.has(key)) {
            throw new Error(`duplicate visual comparison requirement: ${key}`);
        }
        keys.add(key);
        const metadata = readImageMetadata(input.sourcePath);
        if (metadata.width !== input.width || metadata.height !== input.height) {
            throw new Error(`visual target viewport does not match image dimensions: ${key}`);
        }
        if (Math.max(metadata.width, metadata.height) > MAX_SCREENSHOT_DIMENSION) {
            throw new Error([
                "visual target exceeds the",
                `${MAX_SCREENSHOT_DIMENSION}px Browser screenshot boundary:`,
                key,
            ].join(" "));
        }
        const extension = imageExtension(metadata.mimeType);
        if (extension === null) {
            throw new Error(`unsupported visual target image type: ${key}`);
        }
        const targetName = `${safeSegment(scenarioId)}-${safeSegment(input.runId)}${extension}`;
        prepared.push({
            input,
            scenarioId,
            targetPath: join(options.runDir, "targets", targetName),
            targetSha256: metadata.sha256,
        });
    }
    if (existsSync(join(options.runDir, ARTIFACT_NAME))) {
        const existing = readVisualComparisonArtifact(options.runDir);
        const same = JSON.stringify(existing.owner) === JSON.stringify(options.owner)
            && JSON.stringify(existing.context) === JSON.stringify(options.context)
            && existing.requirements.length === prepared.length
            && existing.requirements.every((item, index) => {
                const next = prepared[index]!;
                return item.scenarioId === next.scenarioId
                    && item.runId === next.input.runId
                    && item.revision === next.input.revision
                    && item.targetSha256 === next.targetSha256
                    && item.width === next.input.width
                    && item.height === next.input.height;
            });
        if (same) {
            return existing;
        }
        throw new Error("visual comparison artifact identity conflict");
    }
    rmSync(join(options.runDir, "targets"), {recursive: true, force: true});
    mkdirSync(options.runDir, {recursive: true, mode: 0o700});
    const requirements: VisualComparisonRequirement[] = [];
    for (const item of prepared) {
        copyFileAtomic(item.input.sourcePath, item.targetPath);
        requirements.push({
            scenarioId: item.scenarioId,
            runId: item.input.runId,
            revision: item.input.revision,
            targetPath: item.targetPath,
            targetSha256: item.targetSha256,
            width: item.input.width,
            height: item.input.height,
        });
    }
    const now = options.now ?? new Date();
    const artifact: VisualComparisonArtifact = {
        version: 1,
        owner: {
            type: options.owner.type,
            id: options.owner.id,
        },
        context: {
            plan: options.context.plan,
            caseSha256: options.context.caseSha256,
            designSha256: options.context.designSha256,
            commit: options.context.commit,
            dirty: options.context.dirty,
        },
        status: "open",
        overall: null,
        requirements,
        results: [],
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
        finalizedAt: null,
    };
    writeArtifact(options.runDir, artifact);
    return readVisualComparisonArtifact(options.runDir);
}

/**
 * 从运行目录读取并校验视觉比较产物
 *
 * @param runDir 视觉比较运行目录
 * @returns 校验通过的视觉比较产物
 */
export function readVisualComparisonArtifact(runDir: string): VisualComparisonArtifact {
    return withFileLock(
        artifactLockPath(runDir),
        "visual comparison read",
        () => readVisualComparisonArtifactUnlocked(runDir),
    );
}

/**
 * 读取可选的视觉比较产物
 * @param runDir 视觉比较运行目录
 * @returns 已校验产物；文件不存在时返回 null
 */
export function readOptionalVisualComparisonArtifact(
    runDir: string,
): VisualComparisonArtifact | null {
    return withFileLock(
        artifactLockPath(runDir),
        "optional visual comparison read",
        () => existsSync(artifactPath(runDir))
            ? readVisualComparisonArtifactUnlocked(runDir)
            : null,
    );
}

/**
 * 记录一个场景与设计运行的截图比较结果
 *
 * @param runDir 视觉比较运行目录
 * @param input 场景、设计运行、截图及比较结论
 * @returns 写入产物的单项视觉比较结果
 */
export function recordVisualComparison(
    runDir: string,
    input: RecordVisualComparisonInput,
): VisualComparisonResult {
    validateRecordInput(input);
    return withFileLock(
        artifactLockPath(runDir),
        "visual comparison record",
        () => recordVisualComparisonUnlocked(runDir, input),
    );
}

/**
 * 在已持有事务锁时记录截图比较结果
 * @param runDir 视觉比较运行目录
 * @param input 场景、设计运行、截图及比较结论
 * @returns 写入产物的单项视觉比较结果
 */
function recordVisualComparisonUnlocked(
    runDir: string,
    input: RecordVisualComparisonInput,
): VisualComparisonResult {
    const artifact = readVisualComparisonArtifact(runDir);
    const scenarioId = input.scenarioId.toUpperCase();
    const requirement = artifact.requirements.find((item) => (
        item.scenarioId === scenarioId && item.runId === input.runId
    ));
    if (!requirement) {
        throw new Error(`unknown visual comparison requirement: ${scenarioId}:${input.runId}`);
    }
    const expectedScreenshotPath = join(
        runDir,
        "screenshots",
        `${scenarioId}-${input.runId}.png`,
    );
    if (resolve(input.screenshotPath) !== resolve(expectedScreenshotPath)) {
        throw new Error("visual comparison screenshot path does not match its scenario and run");
    }
    let root: string;
    try {
        root = realpathSync(runDir);
    } catch {
        throw new Error("visual comparison run directory is missing");
    }
    try {
        if (!inside(root, realpathSync(expectedScreenshotPath))) {
            throw new Error("visual comparison screenshot must be inside the run directory");
        }
    } catch (error) {
        throw new Error(`visual comparison screenshot is invalid: ${(error as Error).message}`);
    }
    const screenshot = readImageMetadata(expectedScreenshotPath);
    if (
        screenshot.mimeType !== "image/png"
        || Math.max(screenshot.width, screenshot.height) > MAX_SCREENSHOT_DIMENSION
    ) {
        throw new Error("visual comparison screenshot must be a bounded PNG");
    }
    const comparedAt = input.comparedAt ?? new Date().toISOString();
    if (!validDate(comparedAt)) {
        throw new Error("invalid visual comparison timestamp");
    }

    let result: VisualComparisonResult;
    if (
        screenshot.width !== requirement.width
        || screenshot.height !== requirement.height
    ) {
        result = {
            scenarioId,
            runId: input.runId,
            screenshotPath: expectedScreenshotPath,
            screenshotSha256: screenshot.sha256,
            width: screenshot.width,
            height: screenshot.height,
            status: "UNVERIFIED",
            matchScore: null,
            differences: [],
            summary: "Viewport does not match the approved target",
            unverifiedReason: "viewport_mismatch",
            comparator: "sha256",
            comparedAt,
        };
    } else if (screenshot.sha256 === requirement.targetSha256) {
        result = {
            scenarioId,
            runId: input.runId,
            screenshotPath: expectedScreenshotPath,
            screenshotSha256: screenshot.sha256,
            width: screenshot.width,
            height: screenshot.height,
            status: "PASS",
            matchScore: 100,
            differences: [],
            summary: "Target and implementation images are byte-identical",
            unverifiedReason: null,
            comparator: "sha256",
            comparedAt,
        };
    } else if (input.unverifiedReason !== undefined) {
        const reason = input.unverifiedReason.trim();
        if (!reason) {
            throw new Error("unverified visual comparison requires a reason");
        }
        result = {
            scenarioId,
            runId: input.runId,
            screenshotPath: expectedScreenshotPath,
            screenshotSha256: screenshot.sha256,
            width: screenshot.width,
            height: screenshot.height,
            status: "UNVERIFIED",
            matchScore: null,
            differences: [],
            summary: "Visual comparison was unavailable",
            unverifiedReason: reason,
            comparator: "codex-cli",
            comparedAt,
        };
    } else {
        if (input.analysis === undefined) {
            throw new Error("visual comparison analysis or unverified reason is required");
        }
        const analysis = normalizeAnalysis(input.analysis);
        result = {
            scenarioId,
            runId: input.runId,
            screenshotPath: expectedScreenshotPath,
            screenshotSha256: screenshot.sha256,
            width: screenshot.width,
            height: screenshot.height,
            status: resultStatus(analysis),
            matchScore: analysis.matchScore,
            differences: analysis.differences,
            summary: analysis.summary,
            unverifiedReason: null,
            comparator: "codex-cli",
            comparedAt,
        };
    }
    const existing = artifact.results.find((item) => (
        item.scenarioId === scenarioId && item.runId === input.runId
    ));
    const same = existing !== undefined
        && existing.screenshotPath === result.screenshotPath
        && existing.screenshotSha256 === result.screenshotSha256
        && existing.width === result.width
        && existing.height === result.height
        && existing.status === result.status
        && existing.matchScore === result.matchScore
        && JSON.stringify(existing.differences) === JSON.stringify(result.differences)
        && existing.summary === result.summary
        && existing.unverifiedReason === result.unverifiedReason
        && existing.comparator === result.comparator
        && (input.comparedAt === undefined || existing.comparedAt === result.comparedAt);
    if (same) {
        return existing;
    }
    if (artifact.status !== "open") {
        throw new Error("finalized visual comparison artifact cannot be changed");
    }
    if (comparedAt < artifact.updatedAt) {
        throw new Error("visual comparison timestamp cannot move backward");
    }
    const order = new Map(artifact.requirements.map((item, index) => [
        `${item.scenarioId}:${item.runId}`,
        index,
    ] as const));
    artifact.results = [
        ...artifact.results.filter((item) => !(item.scenarioId === scenarioId && item.runId === input.runId)),
        result,
    ].sort((left, right) => (
        order.get(`${left.scenarioId}:${left.runId}`)!
        - order.get(`${right.scenarioId}:${right.runId}`)!
    ));
    artifact.updatedAt = comparedAt;
    writeArtifact(runDir, artifact);
    return result;
}

/**
 * 在所有比较完成后封存视觉比较产物
 *
 * @param runDir 视觉比较运行目录
 * @param finalizedAt 封存时间
 * @returns 封存后重新校验的视觉比较产物
 */
export function finalizeVisualComparisonArtifact(
    runDir: string,
    finalizedAt = new Date().toISOString(),
): VisualComparisonArtifact {
    return withFileLock(
        artifactLockPath(runDir),
        "visual comparison finalize",
        () => finalizeVisualComparisonArtifactUnlocked(runDir, finalizedAt),
    );
}

/**
 * 在已持有事务锁时封存视觉比较产物
 * @param runDir 视觉比较运行目录
 * @param finalizedAt 封存时间
 * @returns 封存后重新校验的视觉比较产物
 */
function finalizeVisualComparisonArtifactUnlocked(
    runDir: string,
    finalizedAt: string,
): VisualComparisonArtifact {
    const artifact = readVisualComparisonArtifact(runDir);
    if (artifact.status === "finalized") {
        return artifact;
    }
    if (!validDate(finalizedAt) || finalizedAt < artifact.updatedAt) {
        throw new Error("invalid visual comparison finalization timestamp");
    }
    const completed = new Set(artifact.results.map((item) => `${item.scenarioId}:${item.runId}`));
    const missing = artifact.requirements
        .map((item) => `${item.scenarioId}:${item.runId}`)
        .filter((key) => !completed.has(key));
    if (missing.length > 0) {
        throw new Error(`missing visual comparisons: ${missing.join(", ")}`);
    }
    artifact.status = "finalized";
    artifact.overall = expectedOverall(artifact.results);
    artifact.updatedAt = finalizedAt;
    artifact.finalizedAt = finalizedAt;
    writeArtifact(runDir, artifact);
    return readVisualComparisonArtifact(runDir);
}

/**
 * 检查已封存的视觉比较证据是否仍匹配当前上下文
 *
 * @param artifact 待检查的视觉比较产物
 * @param current 当前计划、设计与代码上下文
 * @returns 阻止复用该证据的问题列表
 */
export function checkVisualComparisonCurrent(
    artifact: VisualComparisonArtifact,
    current: VisualComparisonContext,
): string[] {
    const problems: string[] = [];
    if (artifact.status !== "finalized") {
        problems.push("visual comparison artifact is not finalized");
    }
    if (artifact.overall !== "PASS") {
        problems.push(`visual comparison status is ${artifact.overall ?? "open"}`);
    }
    if (artifact.context.plan !== current.plan) {
        problems.push("visual comparison Plan identity is stale");
    }
    if (artifact.context.caseSha256 !== current.caseSha256) {
        problems.push("visual comparison CASE identity is stale");
    }
    if (artifact.context.designSha256 !== current.designSha256) {
        problems.push("visual comparison Design identity is stale");
    }
    if (artifact.context.commit !== current.commit) {
        problems.push("visual comparison commit is stale");
    }
    if (artifact.context.dirty || current.dirty) {
        problems.push("visual comparison requires a clean working tree");
    }
    return problems;
}
