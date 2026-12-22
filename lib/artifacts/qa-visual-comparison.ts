/**
 * @fileoverview 校验视觉比较分析并管理 QA 视觉证据
 */

import {findProject, parsePlanRef, projectStateDir, utcNow, withParaxDbReadOnly, type QaRunRow} from "../db";
import {PLAN_FILE_PATTERN, readPlanning, writePlanning} from "./plan-artifact.ts";
import {randomUUID} from "node:crypto";
import {
    chmodSync,
    copyFileSync,
    mkdirSync,
    readFileSync,
    realpathSync,
    renameSync,
    rmSync,
} from "node:fs";
import {basename, dirname, isAbsolute, join, relative, resolve, sep} from "node:path";

import {MAX_SCREENSHOT_DIMENSION} from "../browser/browser-commands.ts";
import {readImageMetadata} from "../image-metadata.ts";

// 视觉比较的最终状态
export type VisualComparisonStatus = "PASS" | "FAIL" | "UNVERIFIED";
// 视觉差异的严重程度
type VisualDifferenceSeverity = "high" | "medium" | "low";

// 单项视觉差异
interface VisualDifference {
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
    plan: string;
    casePath: string;
    commit: string;
    dirty: boolean;
}

// 单个场景与批准图片的视觉比较要求
interface VisualComparisonRequirement {
    scenarioId: string;
    sourcePath: string;
    targetPath: string;
    width: number;
    height: number;
}

// 单次视觉比较的持久化结果
interface VisualComparisonResult {
    scenarioId: string;
    sourcePath: string;
    screenshotPath: string;
    width: number;
    height: number;
    status: VisualComparisonStatus;
    matchScore: number | null;
    differences: VisualDifference[];
    summary: string;
    unverifiedReason: string | null;
    comparator: "bytes" | "codex-cli";
    comparedAt: string;
}

// 一个 QA 运行的完整视觉比较产物
interface VisualComparisonArtifact {
    version: 1;
    owner: {type: "qa"; id: string};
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
interface CreateVisualComparisonRequirement {
    scenarioId: string;
    sourcePath: string;
    width: number;
    height: number;
}

// 记录单项视觉比较时使用的输入结构
interface RecordVisualComparisonInput {
    scenarioId: string;
    sourcePath: string;
    screenshotPath: string;
    analysis?: VisualComparisonAnalysis;
    unverifiedReason?: string;
    comparedAt?: string;
}

// 产物标识允许的安全字符与长度
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
// Git 提交摘要的格式
const COMMIT = /^[a-f0-9]{40}$/;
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
const CONTEXT_FIELDS = ["plan", "casePath", "commit", "dirty"] as const;
const REQUIREMENT_FIELDS = [
    "scenarioId",
    "sourcePath",
    "targetPath",
    "width",
    "height",
] as const;
const CREATE_REQUIREMENT_FIELDS = [
    "scenarioId",
    "sourcePath",
    "width",
    "height",
] as const;
const RESULT_FIELDS = [
    "scenarioId",
    "sourcePath",
    "screenshotPath",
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
 * 从视觉证据目录定位项目并核对所属运行
 * @param runDir 视觉比较运行目录
 * @param ownerId 产物中声明的运行标识
 */
function location(runDir: string, ownerId?: string) {
    const directory = resolve(runDir);
    const qaDir = dirname(dirname(directory));
    const project = dirname(dirname(qaDir));
    const root = dirname(dirname(project));
    const slug = basename(project);
    const id = basename(qaDir);
    if (!ID.test(slug) || (ownerId !== undefined && id !== ownerId)
        || directory !== join(projectStateDir(root, slug), "qa-runs", id, "evidence", "visual")) {
        throw new Error("QA visual comparison directory is invalid");
    }
    return {root, slug, id, directory};
}

/**
 * 判断未知值是否为有效的视觉比较上下文
 *
 * @param value 待检查的值
 * @returns 值是否符合上下文结构
 */
function validContext(value: unknown): value is VisualComparisonContext {
    if (!isRecord(value) || typeof value.plan !== "string") {
        return false;
    }
    try {
        const {planKey} = parsePlanRef(value.plan);
        return exactFields(value, CONTEXT_FIELDS)
            && PLAN_FILE_PATTERN.test(planKey)
            && typeof value.casePath === "string"
            && value.casePath === value.plan.replace("parax-plan:", "parax-case:")
            && typeof value.commit === "string"
            && COMMIT.test(value.commit)
            && typeof value.dirty === "boolean";
    } catch {
        return false;
    }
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
export function normalizeAnalysis(value: VisualComparisonAnalysis): VisualComparisonAnalysis {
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
        "sourcePath",
        "screenshotPath",
        "analysis",
        "unverifiedReason",
        "comparedAt",
    ]);
    if (
        Object.keys(value).some((field) => !allowed.has(field))
        || typeof value.scenarioId !== "string"
        || typeof value.sourcePath !== "string"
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
 * 生成 QA 执行记录使用的视觉比较引用
 * @param id QA 运行主键
 */
export function visualReference(id: string): string {
    return `parax-qa://${id}/visual`;
}

/**
 * 解析同一行中的视觉比较结果并检查引用的图片
 * @param runDir 视觉比较运行目录
 * @param content 视觉比较正文
 */
export function parseVisualComparison(runDir: string, content: string | null): VisualComparisonArtifact {
    if (content === null) {
        throw new Error(`cannot read visual comparison artifact: ${runDir} is missing`);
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
    return artifact;
}

// 视觉比较只读取所属运行的证据列
const VISUAL_SQL = "SELECT state, visual_comparison_json FROM parax_qa_runs WHERE project_id = ? AND id = ?";
type VisualRow = Pick<QaRunRow, "state" | "visual_comparison_json">;

/**
 * 在所属运行的写事务内合并比较结果
 * @param scope 已核对的项目和运行位置
 * @param update 根据最新正文生成新结果
 */
function updateVisual(
    scope: ReturnType<typeof location>,
    update: (content: string | null) => VisualComparisonArtifact,
): VisualComparisonArtifact {
    const {root, slug, id} = scope;
    if (!withParaxDbReadOnly(root, db => findProject(db, slug))) {
        throw new Error(`missing QA run: ${id}`);
    }
    return writePlanning(root, slug, (db, project, user) => {
        const row = db.query<VisualRow, [string, string]>(VISUAL_SQL).get(project, id);
        if (!row) {
            throw new Error(`missing QA run: ${id}`);
        }
        if (row.state !== "open") {
            throw new Error("finalized QA run cannot accept visual changes");
        }
        const artifact = update(row.visual_comparison_json);
        const content = JSON.stringify(artifact);
        if (content !== row.visual_comparison_json) {
            db.run("UPDATE parax_qa_runs SET visual_comparison_json = ?, updated_by = ?, updated_at = ? WHERE project_id = ? AND id = ?",
                [content, user, utcNow(), project, id]);
        }
        return artifact;
    });
}

/**
 * 根据分数和高严重度差异确定单项结果状态
 *
 * @param analysis 已校验的视觉比较分析
 * @returns 单项比较的通过或失败状态
 */
export function resultStatus(analysis: VisualComparisonAnalysis): VisualComparisonStatus {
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
 * 按场景解析比较要求并核对目标图片
 * @param items 产物中的比较要求
 * @param runDir 视觉比较运行目录
 * @param root 运行目录的真实路径
 */
function parseRequirements(
    items: readonly unknown[],
    runDir: string,
    root: string,
): VisualComparisonRequirement[] | null {
    const requirements: VisualComparisonRequirement[] = [];
    const keys = new Set<string>();
    for (const item of items) {
        if (
            !isRecord(item)
            || !exactFields(item, REQUIREMENT_FIELDS)
            || typeof item.scenarioId !== "string"
            || !/^S[1-9]\d*$/.test(item.scenarioId)
            || typeof item.sourcePath !== "string"
            || !isAbsolute(item.sourcePath)
            || typeof item.targetPath !== "string"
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
        const key = item.scenarioId;
        if (keys.has(key)) {
            return null;
        }
        keys.add(key);
        try {
            const metadata = readImageMetadata(item.targetPath);
            const extension = imageExtension(metadata.mimeType);
            const expectedPath = extension === null
                ? null
                : join(runDir, "targets", `${item.scenarioId}${extension}`);
            if (
                expectedPath === null
                || realpathSync(item.targetPath) !== realpathSync(expectedPath)
                || !inside(root, realpathSync(item.targetPath))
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
            sourcePath: item.sourcePath,
            targetPath: item.targetPath,
            width: item.width as number,
            height: item.height as number,
        });
    }
    return requirements;
}

/**
 * 按要求顺序核对截图和比较结果，记录最新比较时间
 * @param items 产物中的比较结果
 * @param requirements 已核对的比较要求
 * @param createdAt 产物创建时间
 * @param runDir 视觉比较运行目录
 * @param root 运行目录的真实路径
 */
function parseResults(
    items: readonly unknown[],
    requirements: readonly VisualComparisonRequirement[],
    createdAt: string,
    runDir: string,
    root: string,
): {results: VisualComparisonResult[]; latestComparedAt: string} | null {
    const requirementByKey = new Map<
        string,
        {item: VisualComparisonRequirement; index: number}
    >(requirements.map((item, index) => [
        `${item.scenarioId}:${item.sourcePath}`,
        {item, index},
    ]));
    const results: VisualComparisonResult[] = [];
    const resultKeys = new Set<string>();
    let lastRequirementIndex = -1;
    let latestComparedAt = createdAt;
    for (const item of items) {
        const resultKey = isRecord(item)
            && typeof item.scenarioId === "string"
            && typeof item.sourcePath === "string"
            ? `${item.scenarioId}:${item.sourcePath}`
            : "";
        const requirementMatch = requirementByKey.get(resultKey);
        if (
            !isRecord(item)
            || !exactFields(item, RESULT_FIELDS)
            || typeof item.scenarioId !== "string"
            || typeof item.sourcePath !== "string"
            || requirementMatch === undefined
            || requirementMatch.index <= lastRequirementIndex
            || resultKeys.has(resultKey)
            || typeof item.screenshotPath !== "string"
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
            || !(item.comparator === "bytes" || item.comparator === "codex-cli")
            || !validDate(item.comparedAt)
            || item.comparedAt < createdAt
        ) {
            return null;
        }
        const requirement = requirementMatch.item;
        try {
            const metadata = readImageMetadata(item.screenshotPath);
            const expectedPath = join(
                runDir,
                "screenshots",
                `${item.scenarioId}.png`,
            );
            if (
                realpathSync(item.screenshotPath) !== realpathSync(expectedPath)
                || metadata.mimeType !== "image/png"
                || !inside(root, realpathSync(item.screenshotPath))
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
        let consistent = false;
        if (item.comparator === "bytes") {
            consistent = (
                sameViewport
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
        } else if (sameViewport) {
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
            sourcePath: item.sourcePath,
            screenshotPath: item.screenshotPath,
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
    return {results, latestComparedAt};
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
        || value.owner.type !== "qa"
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
        location(runDir, value.owner.id);
    } catch {
        return null;
    }

    let root: string;
    try {
        root = realpathSync(runDir);
    } catch {
        return null;
    }
    const requirements = parseRequirements(value.requirements, runDir, root);
    if (!requirements) {
        return null;
    }
    const parsed = parseResults(value.results, requirements, value.createdAt, runDir, root);
    if (!parsed) {
        return null;
    }
    const {results, latestComparedAt} = parsed;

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
            casePath: value.context.casePath,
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
 * @returns 已写入的视觉比较产物
 */
export function createVisualComparisonArtifact(options: {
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
        || options.owner.type !== "qa"
    ) {
        throw new Error("invalid visual comparison owner");
    }
    const scope = location(options.runDir, options.owner.id);
    const {directory} = scope;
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
            || typeof input.sourcePath !== "string"
            || !isAbsolute(input.sourcePath)
            || typeof input.width !== "number"
            || !Number.isInteger(input.width)
            || input.width < 1
            || typeof input.height !== "number"
            || !Number.isInteger(input.height)
            || input.height < 1
        ) {
            throw new Error("invalid visual comparison requirement");
        }
        const key = scenarioId;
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
        const targetName = `${safeSegment(scenarioId)}${extension}`;
        prepared.push({
            input,
            scenarioId,
            targetPath: join(directory, "targets", targetName),
        });
    }
    return updateVisual(scope, (content) => {
        if (content !== null) {
            const existing = parseVisualComparison(directory, content);
            const same = JSON.stringify(existing.owner) === JSON.stringify(options.owner)
                && JSON.stringify(existing.context) === JSON.stringify(options.context)
                && existing.requirements.length === prepared.length
                && existing.requirements.every((item, index) => {
                    const next = prepared[index]!;
                    return item.scenarioId === next.scenarioId
                        && item.sourcePath === next.input.sourcePath
                        && readFileSync(item.targetPath).equals(readFileSync(next.input.sourcePath))
                        && item.width === next.input.width
                        && item.height === next.input.height;
                });
            if (same) {
                return existing;
            }
            throw new Error("visual comparison artifact identity conflict");
        }
        rmSync(join(directory, "targets"), {recursive: true, force: true});
        mkdirSync(directory, {recursive: true, mode: 0o700});
        const requirements: VisualComparisonRequirement[] = [];
        for (const item of prepared) {
            copyFileAtomic(item.input.sourcePath, item.targetPath);
            requirements.push({
                scenarioId: item.scenarioId,
                sourcePath: item.input.sourcePath,
                targetPath: item.targetPath,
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
                casePath: options.context.casePath,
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
        return artifact;
    });
}

/**
 * 从运行目录读取并校验视觉比较产物
 *
 * @param runDir 视觉比较运行目录
 * @returns 校验通过的视觉比较产物
 */
export function readVisualComparisonArtifact(runDir: string): VisualComparisonArtifact {
    return parseVisualComparison(runDir, readVisualContent(runDir));
}

/**
 * 只读查询视觉比较正文
 * @param runDir 视觉比较运行目录
 */
function readVisualContent(runDir: string): string | null {
    const {root, slug, id} = location(runDir);
    return readPlanning(root, slug, (db, project) =>
        db.query<VisualRow, [string, string]>(VISUAL_SQL).get(project, id)?.visual_comparison_json ?? null,
    );
}

/**
 * 读取可选的视觉比较结果
 * @param runDir 视觉比较运行目录
 */
export function readOptionalVisualComparisonArtifact(runDir: string): VisualComparisonArtifact | null {
    const content = readVisualContent(runDir);
    return content === null ? null : parseVisualComparison(runDir, content);
}

/**
 * 在比较前核对截图归属、格式、尺寸和目标图
 * @param runDir 视觉比较运行目录
 * @param artifact 已读取的运行产物
 * @param input 场景、批准图片路径和待比较截图
 */
function inspectVisualComparisonScreenshot(runDir: string, artifact: VisualComparisonArtifact, input: RecordVisualComparisonInput) {
    const scenarioId = input.scenarioId.toUpperCase();
    const requirement = artifact.requirements.find((item) => (
        item.scenarioId === scenarioId && item.sourcePath === input.sourcePath
    ));
    if (!requirement) {
        throw new Error(`unknown visual comparison requirement: ${scenarioId}:${input.sourcePath}`);
    }
    const expectedScreenshotPath = join(
        runDir,
        "screenshots",
        `${requirement.scenarioId}.png`,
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
    const invalid = "visual comparison screenshot is invalid: ";
    let validPath: boolean;
    try {
        const actualPath = realpathSync(input.screenshotPath);
        validPath = inside(join(root, "screenshots"), actualPath) && actualPath === realpathSync(expectedScreenshotPath);
    } catch (error) {
        throw new Error(`${invalid}${(error as Error).message}`);
    }
    if (!validPath) {
        throw new Error(`${invalid}visual comparison screenshot must be inside the run screenshots directory`);
    }
    const screenshot = readImageMetadata(expectedScreenshotPath);
    if (
        screenshot.mimeType !== "image/png"
        || Math.max(screenshot.width, screenshot.height) > MAX_SCREENSHOT_DIMENSION
    ) {
        throw new Error("visual comparison screenshot must be a bounded PNG");
    }
    const sameViewport = screenshot.width === requirement.width && screenshot.height === requirement.height;
    return {
        path: expectedScreenshotPath,
        targetPath: requirement.targetPath,
        width: screenshot.width,
        height: screenshot.height,
        sameViewport,
        identical: sameViewport && readFileSync(expectedScreenshotPath).equals(readFileSync(requirement.targetPath)),
    };
}

/**
 * 记录一个场景与批准图片的截图比较结果
 *
 * @param runDir 视觉比较运行目录
 * @param input 场景、批准图片路径、截图及比较结论
 * @param analyze 同视口且内容不同时使用的图像比较器
 * @returns 写入产物的单项视觉比较结果
 */
export function recordVisualComparison(
    runDir: string,
    input: RecordVisualComparisonInput,
    analyze?: (target: string, screenshot: string) => {analysis?: VisualComparisonAnalysis; reason?: string},
): VisualComparisonResult {
    return recordVisualComparisons(runDir, [input], analyze)[0]!;
}

/**
 * 在事务外完成图像分析，再把全部结果合并到同一行
 * @param runDir 视觉比较运行目录
 * @param inputs 本批待比较的场景
 * @param analyze 同视口且内容不同时使用的图像比较器
 */
export function recordVisualComparisons(
    runDir: string,
    inputs: RecordVisualComparisonInput[],
    analyze?: (target: string, screenshot: string) => {analysis?: VisualComparisonAnalysis; reason?: string},
): VisualComparisonResult[] {
    if (!Array.isArray(inputs) || inputs.length === 0) {
        throw new Error("visual comparison requires at least one input");
    }
    inputs.forEach(validateRecordInput);
    const snapshot = readVisualComparisonArtifact(runDir);
    const prepared = inputs.map((input) => {
        const screenshot = inspectVisualComparisonScreenshot(runDir, snapshot, input);
        if (analyze && screenshot.sameViewport && !screenshot.identical) {
            const compared = analyze(screenshot.targetPath, screenshot.path);
            input = compared.analysis ? {...input, analysis: compared.analysis}
                : {...input, unverifiedReason: compared.reason ?? "comparator_unavailable"};
        }
        return {input, screenshot};
    });
    const results: VisualComparisonResult[] = [];
    updateVisual(location(runDir), (content) => {
        const artifact = parseVisualComparison(runDir, content);
        for (const {input, screenshot} of prepared) {
            results.push(mergeComparison(artifact, input, screenshot));
        }
        return artifact;
    });
    return results;
}

/**
 * 按原始场景顺序合并一项截图比较结果
 * @param artifact 视觉比较状态
 * @param input 场景和比较结论
 * @param screenshot 截图检查结果
 */
function mergeComparison(
    artifact: VisualComparisonArtifact,
    input: RecordVisualComparisonInput,
    screenshot: ReturnType<typeof inspectVisualComparisonScreenshot>,
): VisualComparisonResult {
    const scenarioId = input.scenarioId.toUpperCase();
    const comparedAt = input.comparedAt ?? new Date().toISOString();
    if (!validDate(comparedAt)) {
        throw new Error("invalid visual comparison timestamp");
    }

    let result: VisualComparisonResult;
    if (!screenshot.sameViewport) {
        result = {
            scenarioId,
            sourcePath: input.sourcePath,
            screenshotPath: screenshot.path,
            width: screenshot.width,
            height: screenshot.height,
            status: "UNVERIFIED",
            matchScore: null,
            differences: [],
            summary: "Viewport does not match the approved target",
            unverifiedReason: "viewport_mismatch",
            comparator: "bytes",
            comparedAt,
        };
    } else if (screenshot.identical) {
        result = {
            scenarioId,
            sourcePath: input.sourcePath,
            screenshotPath: screenshot.path,
            width: screenshot.width,
            height: screenshot.height,
            status: "PASS",
            matchScore: 100,
            differences: [],
            summary: "Target and implementation images are byte-identical",
            unverifiedReason: null,
            comparator: "bytes",
            comparedAt,
        };
    } else if (input.unverifiedReason !== undefined) {
        const reason = input.unverifiedReason.trim();
        if (!reason) {
            throw new Error("unverified visual comparison requires a reason");
        }
        result = {
            scenarioId,
            sourcePath: input.sourcePath,
            screenshotPath: screenshot.path,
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
            sourcePath: input.sourcePath,
            screenshotPath: screenshot.path,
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
        item.scenarioId === scenarioId && item.sourcePath === input.sourcePath
    ));
    const same = existing !== undefined
        && existing.screenshotPath === result.screenshotPath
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
        `${item.scenarioId}:${item.sourcePath}`,
        index,
    ] as const));
    artifact.results = [
        ...artifact.results.filter((item) => !(item.scenarioId === scenarioId && item.sourcePath === input.sourcePath)),
        result,
    ].sort((left, right) => (
        order.get(`${left.scenarioId}:${left.sourcePath}`)!
        - order.get(`${right.scenarioId}:${right.sourcePath}`)!
    ));
    artifact.updatedAt = comparedAt;
    return result;
}

/**
 * 在所有比较完成后封存视觉比较产物
 *
 * @param runDir 视觉比较运行目录
 * @param finalizedAt 封存时间
 * @returns 已封存的视觉比较产物
 */
export function finalizeVisualComparisonArtifact(
    runDir: string,
    finalizedAt = new Date().toISOString(),
): VisualComparisonArtifact {
    return updateVisual(location(runDir), (content) => {
        const artifact = parseVisualComparison(runDir, content);
        if (artifact.status === "finalized") {
            return artifact;
        }
        if (!validDate(finalizedAt) || finalizedAt < artifact.updatedAt) {
            throw new Error("invalid visual comparison finalization timestamp");
        }
        const completed = new Set(artifact.results.map((item) => `${item.scenarioId}:${item.sourcePath}`));
        const missing = artifact.requirements
            .map((item) => `${item.scenarioId}:${item.sourcePath}`)
            .filter((key) => !completed.has(key));
        if (missing.length > 0) {
            throw new Error(`missing visual comparisons: ${missing.join(", ")}`);
        }
        artifact.status = "finalized";
        artifact.overall = expectedOverall(artifact.results);
        artifact.updatedAt = finalizedAt;
        artifact.finalizedAt = finalizedAt;
        return artifact;
    });
}
