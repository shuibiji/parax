import {randomUUID} from "node:crypto";
import {
    copyFileSync,
    existsSync,
    mkdirSync,
    readFileSync,
    renameSync,
    rmSync,
    statSync,
} from "node:fs";
import {basename, dirname, join} from "node:path";

import {writeFileAtomic} from "./file-transaction.ts";

export const DESIGN_RUN_STATUSES = [
    "created",
    "generating",
    "board_ready",
    "feedback_pending",
    "approved",
    "review_complete",
    "failed",
] as const;
export type DesignRunStatus = (typeof DESIGN_RUN_STATUSES)[number];
export type VisualInspectionStatus = "pass" | "fail" | "unchecked";

export interface VisualInspection {
    status: VisualInspectionStatus;
    issues: string;
}

export interface DesignVariant {
    label: string;
    path: string;
    mimeType: "image/png" | "image/jpeg" | "image/webp";
    inspection: VisualInspection;
}

export interface DesignSession {
    version: 1;
    runId: string;
    slug: string;
    screen: string;
    branch: string;
    plan: string | null;
    status: DesignRunStatus;
    revision: number;
    variants: DesignVariant[];
    createdAt: string;
    updatedAt: string;
}

export interface DesignFeedback {
    runId: string;
    revision: number;
    action: "submit" | "regenerate" | "remix";
    preferred: string | null;
    ratings: Record<string, number>;
    comments: Record<string, string>;
    overall: string | null;
    remix?: Record<string, string>;
}

export interface DesignApproval {
    runId: string;
    revision: number;
    screen: string;
    imagePath: string;
    direction: string;
    branch: string;
    plan?: string | null;
    approvedAt: string;
}

export interface CreateDesignRunOptions {
    stateRoot: string;
    slug: string;
    screen: string;
    branch: string;
    plan?: string | null;
    runId?: string;
    now?: Date;
}

function safeSegment(value: string, fallback: string): string {
    const cleaned = value
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
    return cleaned || fallback;
}

function planBasename(value: string | null | undefined): string | null {
    const trimmed = value?.trim() ?? "";
    if (trimmed === "") {return null;}
    if (basename(trimmed) !== trimmed) {throw new Error("design plan must be a basename");}
    return trimmed;
}

function timestamp(date: Date): string {
    return date.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
}

function writeJsonAtomic(path: string, value: unknown): void {
    writeFileAtomic(path, `${JSON.stringify(value, null, 2)}\n`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSession(value: unknown): value is DesignSession {
    if (!isRecord(value)) {return false;}
    return value.version === 1
        && typeof value.runId === "string"
        && typeof value.slug === "string"
        && typeof value.screen === "string"
        && typeof value.branch === "string"
        && (value.plan === undefined || value.plan === null || typeof value.plan === "string")
        && (DESIGN_RUN_STATUSES as readonly unknown[]).includes(value.status)
        && Number.isInteger(value.revision) && (value.revision as number) >= 0
        && Array.isArray(value.variants)
        && typeof value.createdAt === "string"
        && typeof value.updatedAt === "string";
}

export function createDesignRun(options: CreateDesignRunOptions): {
    runDir: string;
    session: DesignSession;
} {
    const now = options.now ?? new Date();
    const runId = safeSegment(options.runId ?? randomUUID(), "run");
    const screenKey = safeSegment(options.screen, "screen");
    const runDir = join(
        options.stateRoot,
        "projects",
        safeSegment(options.slug, "unknown"),
        "designs",
        `${screenKey}-${timestamp(now)}-${runId}`,
    );
    if (existsSync(runDir)) {
        throw new Error(`design run already exists: ${runDir}`);
    }
    mkdirSync(runDir, {recursive: true});
    const session: DesignSession = {
        version: 1,
        runId,
        slug: safeSegment(options.slug, "unknown"),
        screen: options.screen,
        branch: options.branch,
        plan: planBasename(options.plan),
        status: "created",
        revision: 0,
        variants: [],
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
    };
    writeJsonAtomic(join(runDir, "session.json"), session);
    return {runDir, session};
}

export function readDesignSession(runDir: string): DesignSession {
    let parsed: unknown;
    try {
        parsed = JSON.parse(readFileSync(join(runDir, "session.json"), "utf8"));
    } catch (error) {
        throw new Error(`cannot read design session in ${runDir}: ${(error as Error).message}`);
    }
    if (!isSession(parsed)) {
        throw new Error(`invalid design session in ${runDir}`);
    }
    if (parsed.plan === undefined) {parsed.plan = null;}
    return parsed;
}

export function transitionDesignRun(
    runDir: string,
    status: DesignRunStatus,
    patch: {revision?: number} = {},
): DesignSession {
    const session = readDesignSession(runDir);
    session.status = status;
    if (patch.revision !== undefined) {
        if (!Number.isInteger(patch.revision) || patch.revision < 0) {
            throw new Error("design revision must be a non-negative integer");
        }
        session.revision = patch.revision;
    }
    session.updatedAt = new Date().toISOString();
    writeJsonAtomic(join(runDir, "session.json"), session);
    return session;
}

function detectMedia(bytes: Buffer): {mimeType: DesignVariant["mimeType"]; extension: string} {
    if (bytes.length >= 8 && bytes.subarray(0, 8).equals(
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    )) {
        return {mimeType: "image/png", extension: "png"};
    }
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
        return {mimeType: "image/jpeg", extension: "jpg"};
    }
    if (bytes.length >= 12
        && bytes.subarray(0, 4).toString("ascii") === "RIFF"
        && bytes.subarray(8, 12).toString("ascii") === "WEBP") {
        return {mimeType: "image/webp", extension: "webp"};
    }
    throw new Error("unsupported or invalid image media bytes");
}

function copyFileAtomic(source: string, target: string): void {
    const temp = `${target}.${process.pid}.${randomUUID()}.tmp`;
    try {
        mkdirSync(dirname(target), {recursive: true});
        copyFileSync(source, temp);
        renameSync(temp, target);
    } catch (error) {
        rmSync(temp, {force: true});
        throw error;
    }
}

export function importGeneratedImage(options: {
    runDir: string;
    label: string;
    savedPath: string;
    inspection: VisualInspection;
}): DesignVariant {
    const source = options.savedPath;
    if (!existsSync(source) || !statSync(source).isFile()) {
        throw new Error(`generated image does not exist: ${source}`);
    }
    const media = detectMedia(readFileSync(source));
    const label = options.label.trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9_-]*$/.test(label)) {
        throw new Error(`invalid variant label: ${options.label}`);
    }
    if (!(["pass", "fail", "unchecked"] as const).includes(options.inspection.status)) {
        throw new Error(`invalid visual inspection status: ${options.inspection.status}`);
    }
    const target = join(options.runDir, `variant-${label}.${media.extension}`);
    copyFileAtomic(source, target);
    const variant: DesignVariant = {
        label,
        path: target,
        mimeType: media.mimeType,
        inspection: {...options.inspection},
    };
    const session = readDesignSession(options.runDir);
    session.variants = [...session.variants.filter((item) => item.label !== label), variant];
    session.status = "generating";
    session.updatedAt = new Date().toISOString();
    writeJsonAtomic(join(options.runDir, "session.json"), session);
    return variant;
}

export function writeDesignFeedbackPending(runDir: string, feedback: DesignFeedback): void {
    writeJsonAtomic(join(runDir, "feedback-pending.json"), feedback);
    if (existsSync(join(runDir, "session.json"))) {
        transitionDesignRun(runDir, "feedback_pending", {revision: feedback.revision});
    }
}

export function writeDesignFeedback(runDir: string, feedback: DesignFeedback): void {
    writeJsonAtomic(join(runDir, "feedback.json"), feedback);
    if (existsSync(join(runDir, "session.json"))) {
        transitionDesignRun(runDir, "board_ready", {revision: feedback.revision});
    }
}

export function writeDesignApproval(runDir: string, approval: DesignApproval): void {
    if (basename(approval.imagePath).length === 0) {
        throw new Error("approved image path is required");
    }
    const approvalPlan = planBasename(approval.plan);
    let session: DesignSession | null = null;
    if (existsSync(join(runDir, "session.json"))) {
        session = readDesignSession(runDir);
        if (session.plan !== null && approvalPlan !== null && session.plan !== approvalPlan) {
            throw new Error("approved design plan does not match the run session");
        }
        if (session.plan === null && approvalPlan !== null) {
            session.plan = approvalPlan;
            session.updatedAt = new Date().toISOString();
            writeJsonAtomic(join(runDir, "session.json"), session);
        }
    }
    writeJsonAtomic(join(runDir, "approved.json"), {
        ...approval,
        plan: approvalPlan ?? session?.plan ?? null,
    });
    if (session !== null) {
        transitionDesignRun(runDir, "approved", {revision: approval.revision});
    }
}
