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

export type VisualComparisonStatus = "PASS" | "FAIL" | "UNVERIFIED";
export type VisualDifferenceSeverity = "high" | "medium" | "low";

export interface VisualDifference {
    area: string;
    description: string;
    severity: VisualDifferenceSeverity;
}

export interface VisualComparisonAnalysis {
    matchScore: number;
    differences: VisualDifference[];
    summary: string;
}

export interface VisualComparisonContext {
    plan: string | null;
    caseSha256: string;
    designSha256: string;
    commit: string;
    dirty: boolean;
}

export interface VisualComparisonRequirement {
    scenarioId: string;
    runId: string;
    revision: number;
    targetPath: string;
    targetSha256: string;
    width: number;
    height: number;
}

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

export interface CreateVisualComparisonRequirement {
    scenarioId: string;
    runId: string;
    revision: number;
    sourcePath: string;
    width: number;
    height: number;
}

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const COMMIT = /^[a-f0-9]{40}$/;
const ARTIFACT_NAME = "visual-comparisons.json";

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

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

function inside(parent: string, child: string): boolean {
    const rel = relative(parent, child);
    return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function safeSegment(value: string): string {
    if (!ID.test(value)) {
        throw new Error(`invalid visual comparison ID: ${value}`);
    }
    return value;
}

function validContext(value: unknown): value is VisualComparisonContext {
    return isRecord(value)
        && (value.plan === null || (typeof value.plan === "string" && basename(value.plan) === value.plan))
        && typeof value.caseSha256 === "string" && SHA256.test(value.caseSha256)
        && typeof value.designSha256 === "string" && SHA256.test(value.designSha256)
        && typeof value.commit === "string" && COMMIT.test(value.commit)
        && typeof value.dirty === "boolean";
}

function validDifference(value: unknown): value is VisualDifference {
    return isRecord(value)
        && typeof value.area === "string" && value.area.trim() !== ""
        && typeof value.description === "string" && value.description.trim() !== ""
        && (value.severity === "high" || value.severity === "medium" || value.severity === "low");
}

function normalizeAnalysis(value: VisualComparisonAnalysis): VisualComparisonAnalysis {
    if (!Number.isInteger(value.matchScore) || value.matchScore < 0 || value.matchScore > 100
        || !Array.isArray(value.differences) || !value.differences.every(validDifference)
        || typeof value.summary !== "string" || value.summary.trim() === "") {
        throw new Error("invalid visual comparison analysis");
    }
    return {
        matchScore: value.matchScore,
        differences: value.differences.map((item) => ({...item})),
        summary: value.summary.trim(),
    };
}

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

function writeArtifact(runDir: string, artifact: VisualComparisonArtifact): void {
    mkdirSync(runDir, {recursive: true, mode: 0o700});
    const path = join(runDir, ARTIFACT_NAME);
    writeFileAtomic(path, `${JSON.stringify(artifact, null, 2)}\n`);
    chmodSync(path, 0o600);
}

function resultStatus(analysis: VisualComparisonAnalysis): VisualComparisonStatus {
    return analysis.matchScore >= 70 && !analysis.differences.some((item) => item.severity === "high")
        ? "PASS"
        : "FAIL";
}

function expectedOverall(results: readonly VisualComparisonResult[]): VisualComparisonStatus {
    if (results.some((item) => item.status === "FAIL")) {
        return "FAIL";
    }
    if (results.some((item) => item.status === "UNVERIFIED")) {
        return "UNVERIFIED";
    }
    return "PASS";
}

function validateArtifact(value: unknown, runDir: string): VisualComparisonArtifact | null {
    if (!isRecord(value) || value.version !== 1 || !isRecord(value.owner)
        || !(value.owner.type === "design-review" || value.owner.type === "qa")
        || typeof value.owner.id !== "string" || !ID.test(value.owner.id)
        || !validContext(value.context)
        || !(value.status === "open" || value.status === "finalized")
        || !(value.overall === null || value.overall === "PASS" || value.overall === "FAIL" || value.overall === "UNVERIFIED")
        || !Array.isArray(value.requirements) || !Array.isArray(value.results)
        || !validDate(value.createdAt) || !validDate(value.updatedAt)
        || !(value.finalizedAt === null || validDate(value.finalizedAt))) {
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
        if (!isRecord(item) || typeof item.scenarioId !== "string" || !/^S[1-9]\d*$/.test(item.scenarioId)
            || typeof item.runId !== "string" || !ID.test(item.runId)
            || !Number.isInteger(item.revision) || (item.revision as number) < 0
            || typeof item.targetPath !== "string" || typeof item.targetSha256 !== "string" || !SHA256.test(item.targetSha256)
            || !Number.isInteger(item.width) || (item.width as number) < 1
            || !Number.isInteger(item.height) || (item.height as number) < 1
            || Math.max(item.width as number, item.height as number) > MAX_SCREENSHOT_DIMENSION) {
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
            if (metadata.sha256 !== item.targetSha256
                || metadata.width !== item.width || metadata.height !== item.height) {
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
        if (!isRecord(item) || typeof item.scenarioId !== "string" || typeof item.runId !== "string"
            || !keys.has(`${item.scenarioId}:${item.runId}`) || resultKeys.has(`${item.scenarioId}:${item.runId}`)
            || typeof item.screenshotPath !== "string" || typeof item.screenshotSha256 !== "string"
            || !SHA256.test(item.screenshotSha256)
            || !Number.isInteger(item.width) || (item.width as number) < 1
            || !Number.isInteger(item.height) || (item.height as number) < 1
            || !(item.status === "PASS" || item.status === "FAIL" || item.status === "UNVERIFIED")
            || !(item.matchScore === null || (Number.isInteger(item.matchScore) && (item.matchScore as number) >= 0 && (item.matchScore as number) <= 100))
            || !Array.isArray(item.differences) || !item.differences.every(validDifference)
            || typeof item.summary !== "string"
            || !(item.unverifiedReason === null || typeof item.unverifiedReason === "string")
            || !(item.comparator === "sha256" || item.comparator === "codex-cli")
            || !validDate(item.comparedAt)) {
            return null;
        }
        try {
            if (!inside(root, realpathSync(item.screenshotPath))) {
                return null;
            }
            const metadata = readImageMetadata(item.screenshotPath);
            if (metadata.sha256 !== item.screenshotSha256
                || metadata.width !== item.width || metadata.height !== item.height) {
                return null;
            }
        } catch {
            return null;
        }
        if ((item.status === "UNVERIFIED") !== (typeof item.unverifiedReason === "string" && item.unverifiedReason.trim() !== "")) {
            return null;
        }
        resultKeys.add(`${item.scenarioId}:${item.runId}`);
        results.push(item as unknown as VisualComparisonResult);
    }

    if (value.status === "open") {
        if (value.overall !== null || value.finalizedAt !== null) {
            return null;
        }
    } else if (results.length !== requirements.length || value.finalizedAt === null
        || value.overall !== expectedOverall(results)) {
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

export function createVisualComparisonArtifact(options: {
    runDir: string;
    owner: VisualComparisonArtifact["owner"];
    context: VisualComparisonContext;
    requirements: readonly CreateVisualComparisonRequirement[];
    now?: Date;
}): VisualComparisonArtifact {
    if (!ID.test(options.owner.id) || !(options.owner.type === "design-review" || options.owner.type === "qa")) {
        throw new Error("invalid visual comparison owner");
    }
    if (!validContext(options.context)) {
        throw new Error("invalid visual comparison context");
    }
    if (options.requirements.length === 0) {
        throw new Error("visual comparison requires at least one target");
    }
    if (existsSync(join(options.runDir, ARTIFACT_NAME))) {
        throw new Error("visual comparison artifact already exists");
    }
    mkdirSync(options.runDir, {recursive: true, mode: 0o700});
    const requirements: VisualComparisonRequirement[] = [];
    const keys = new Set<string>();
    for (const input of options.requirements) {
        const scenarioId = input.scenarioId.toUpperCase();
        if (!/^S[1-9]\d*$/.test(scenarioId) || !ID.test(input.runId)
            || !Number.isInteger(input.revision) || input.revision < 0) {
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
            throw new Error(`visual target exceeds the ${MAX_SCREENSHOT_DIMENSION}px Browser screenshot boundary: ${key}`);
        }
        const extension = metadata.mimeType === "image/jpeg" ? ".jpg"
            : metadata.mimeType === "image/webp" ? ".webp" : ".png";
        const targetPath = join(options.runDir, "targets", `${safeSegment(scenarioId)}-${safeSegment(input.runId)}${extension}`);
        copyFileAtomic(input.sourcePath, targetPath);
        requirements.push({
            scenarioId,
            runId: input.runId,
            revision: input.revision,
            targetPath,
            targetSha256: metadata.sha256,
            width: input.width,
            height: input.height,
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

export function recordVisualComparison(runDir: string, input: {
    scenarioId: string;
    runId: string;
    screenshotPath: string;
    analysis?: VisualComparisonAnalysis;
    unverifiedReason?: string;
    comparedAt?: string;
}): VisualComparisonResult {
    const artifact = readVisualComparisonArtifact(runDir);
    if (artifact.status !== "open") {
        throw new Error("finalized visual comparison artifact cannot be changed");
    }
    const scenarioId = input.scenarioId.toUpperCase();
    const requirement = artifact.requirements.find((item) =>
        item.scenarioId === scenarioId && item.runId === input.runId
    );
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
    if (screenshot.width !== requirement.width || screenshot.height !== requirement.height) {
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
    artifact.results = [
        ...artifact.results.filter((item) => !(item.scenarioId === scenarioId && item.runId === input.runId)),
        result,
    ];
    artifact.updatedAt = comparedAt;
    writeArtifact(runDir, artifact);
    return result;
}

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
