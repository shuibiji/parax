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
import {writeFileAtomic} from "./file-transaction.ts";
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

// 产物标识允许的安全字符与长度
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
// SHA-256 摘要的格式
const SHA256 = /^[a-f0-9]{64}$/;
// Git 提交摘要的格式
const COMMIT = /^[a-f0-9]{40}$/;
// 视觉比较产物的固定文件名
const ARTIFACT_NAME = "visual-comparisons.json";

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
 * 判断未知值是否为有效的视觉比较上下文
 *
 * @param value 待检查的值
 * @returns 值是否符合上下文结构
 */
function validContext(value: unknown): value is VisualComparisonContext {
    return isRecord(value)
        && (
            value.plan === null
            || (
                typeof value.plan === "string"
                && basename(value.plan) === value.plan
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
        && typeof value.area === "string"
        && value.area.trim() !== ""
        && typeof value.description === "string"
        && value.description.trim() !== ""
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
        !Number.isInteger(value.matchScore)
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
        differences: value.differences.map((item) => ({...item})),
        summary: value.summary.trim(),
    };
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
 * 将视觉比较产物写入运行目录
 *
 * @param runDir 视觉比较运行目录
 * @param artifact 待写入的完整产物
 */
function writeArtifact(runDir: string, artifact: VisualComparisonArtifact): void {
    mkdirSync(runDir, {recursive: true, mode: 0o700});
    const path = join(runDir, ARTIFACT_NAME);
    writeFileAtomic(path, `${JSON.stringify(artifact, null, 2)}\n`);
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
        || value.version !== 1
        || !isRecord(value.owner)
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
        || !Array.isArray(value.results)
        || !validDate(value.createdAt)
        || !validDate(value.updatedAt)
        || !(value.finalizedAt === null || validDate(value.finalizedAt))
    ) {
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
            || typeof item.scenarioId !== "string"
            || !/^S[1-9]\d*$/.test(item.scenarioId)
            || typeof item.runId !== "string"
            || !ID.test(item.runId)
            || !Number.isInteger(item.revision)
            || (item.revision as number) < 0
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
            if (!inside(root, realpathSync(item.targetPath))) {
                return null;
            }
            const metadata = readImageMetadata(item.targetPath);
            if (
                metadata.sha256 !== item.targetSha256
                || metadata.width !== item.width
                || metadata.height !== item.height
            ) {
                return null;
            }
        } catch {
            return null;
        }
        requirements.push(item as unknown as VisualComparisonRequirement);
    }

    const results: VisualComparisonResult[] = [];
    const resultKeys = new Set<string>();
    for (const item of value.results) {
        const resultKey = isRecord(item)
            && typeof item.scenarioId === "string"
            && typeof item.runId === "string"
            ? `${item.scenarioId}:${item.runId}`
            : "";
        if (
            !isRecord(item)
            || typeof item.scenarioId !== "string"
            || typeof item.runId !== "string"
            || !keys.has(resultKey)
            || resultKeys.has(resultKey)
            || typeof item.screenshotPath !== "string"
            || typeof item.screenshotSha256 !== "string"
            || !SHA256.test(item.screenshotSha256)
            || !Number.isInteger(item.width)
            || (item.width as number) < 1
            || !Number.isInteger(item.height)
            || (item.height as number) < 1
            || !(
                item.status === "PASS"
                || item.status === "FAIL"
                || item.status === "UNVERIFIED"
            )
            || !(
                item.matchScore === null
                || (
                    Number.isInteger(item.matchScore)
                    && (item.matchScore as number) >= 0
                    && (item.matchScore as number) <= 100
                )
            )
            || !Array.isArray(item.differences)
            || !item.differences.every(validDifference)
            || typeof item.summary !== "string"
            || !(
                item.unverifiedReason === null
                || typeof item.unverifiedReason === "string"
            )
            || !(item.comparator === "sha256" || item.comparator === "codex-cli")
            || !validDate(item.comparedAt)
        ) {
            return null;
        }
        try {
            if (!inside(root, realpathSync(item.screenshotPath))) {
                return null;
            }
            const metadata = readImageMetadata(item.screenshotPath);
            if (
                metadata.sha256 !== item.screenshotSha256
                || metadata.width !== item.width
                || metadata.height !== item.height
            ) {
                return null;
            }
        } catch {
            return null;
        }
        const hasUnverifiedReason = typeof item.unverifiedReason === "string"
            && item.unverifiedReason.trim() !== "";
        if ((item.status === "UNVERIFIED") !== hasUnverifiedReason) {
            return null;
        }
        resultKeys.add(resultKey);
        results.push(item as unknown as VisualComparisonResult);
    }

    if (value.status === "open") {
        if (value.overall !== null || value.finalizedAt !== null) {
            return null;
        }
    } else if (
        results.length !== requirements.length
        || value.finalizedAt === null
        || value.overall !== expectedOverall(results)
    ) {
        return null;
    }
    return {
        version: 1,
        owner: value.owner as VisualComparisonArtifact["owner"],
        context: value.context,
        status: value.status,
        overall: value.overall,
        requirements,
        results,
        createdAt: value.createdAt,
        updatedAt: value.updatedAt,
        finalizedAt: value.finalizedAt,
    } as VisualComparisonArtifact;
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
    if (
        !ID.test(options.owner.id)
        || !(options.owner.type === "design-review" || options.owner.type === "qa")
    ) {
        throw new Error("invalid visual comparison owner");
    }
    if (!validContext(options.context)) {
        throw new Error("invalid visual comparison context");
    }
    if (options.requirements.length === 0) {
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
        const scenarioId = input.scenarioId.toUpperCase();
        if (
            !/^S[1-9]\d*$/.test(scenarioId)
            || !ID.test(input.runId)
            || !Number.isInteger(input.revision)
            || input.revision < 0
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
        let extension = ".png";
        if (metadata.mimeType === "image/jpeg") {
            extension = ".jpg";
        } else if (metadata.mimeType === "image/webp") {
            extension = ".webp";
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
        owner: {...options.owner},
        context: {...options.context},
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
    let parsed: unknown;
    try {
        parsed = JSON.parse(readFileSync(join(runDir, ARTIFACT_NAME), "utf8"));
    } catch (error) {
        throw new Error(`cannot read visual comparison artifact: ${(error as Error).message}`);
    }
    const artifact = validateArtifact(parsed, runDir);
    if (!artifact) {
        throw new Error(`invalid visual comparison evidence in ${runDir}`);
    }
    return artifact;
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
    input: {
        scenarioId: string;
        runId: string;
        screenshotPath: string;
        analysis?: VisualComparisonAnalysis;
        unverifiedReason?: string;
        comparedAt?: string;
    },
): VisualComparisonResult {
    const artifact = readVisualComparisonArtifact(runDir);
    const scenarioId = input.scenarioId.toUpperCase();
    const requirement = artifact.requirements.find((item) => (
        item.scenarioId === scenarioId && item.runId === input.runId
    ));
    if (!requirement) {
        throw new Error(`unknown visual comparison requirement: ${scenarioId}:${input.runId}`);
    }
    let root: string;
    try {
        root = realpathSync(runDir);
    } catch {
        throw new Error("visual comparison run directory is missing");
    }
    try {
        if (!inside(root, realpathSync(input.screenshotPath))) {
            throw new Error("visual comparison screenshot must be inside the run directory");
        }
    } catch (error) {
        throw new Error(`visual comparison screenshot is invalid: ${(error as Error).message}`);
    }
    const screenshot = readImageMetadata(input.screenshotPath);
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
            screenshotPath: resolve(input.screenshotPath),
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
            screenshotPath: resolve(input.screenshotPath),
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
            screenshotPath: resolve(input.screenshotPath),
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
            screenshotPath: resolve(input.screenshotPath),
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
    artifact.results = [
        ...artifact.results.filter((item) => !(item.scenarioId === scenarioId && item.runId === input.runId)),
        result,
    ];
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
    const artifact = readVisualComparisonArtifact(runDir);
    if (artifact.status === "finalized") {
        return artifact;
    }
    if (!validDate(finalizedAt)) {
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
