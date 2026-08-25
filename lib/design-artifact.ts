import {randomUUID} from "node:crypto";
import {
    copyFileSync,
    existsSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    renameSync,
    rmSync,
    statSync,
} from "node:fs";
import {basename, dirname, join} from "node:path";

import {writeFileAtomic} from "./file-transaction.ts";
import {readImageMetadata} from "./image-metadata.ts";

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

export const DESIGN_RUN_KINDS = ["plan-review", "consultation", "shotgun", "html"] as const;
export type DesignRunKind = (typeof DESIGN_RUN_KINDS)[number];
export const DESIGN_INPUT_TYPES = ["plan", "approved-run", "image", "prototype", "description"] as const;
export type DesignInputType = (typeof DESIGN_INPUT_TYPES)[number];

export interface DesignInputDescriptor {
    type: DesignInputType;
    value: string;
}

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
    version: 2;
    runId: string;
    slug: string;
    screen: string;
    branch: string;
    plan: string | null;
    kind: DesignRunKind;
    input: DesignInputDescriptor;
    status: DesignRunStatus;
    revision: number;
    variants: DesignVariant[];
    createdAt: string;
    updatedAt: string;
}

interface LegacyDesignSession extends Omit<DesignSession, "version" | "kind" | "input"> {
    version: 1;
    kind?: never;
    input?: never;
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
    version?: 2 | 3;
    runId: string;
    revision: number;
    screen: string;
    imagePath: string;
    direction: string;
    branch: string;
    plan?: string | null;
    kind?: DesignRunKind;
    input?: DesignInputDescriptor;
    approvedAt: string;
}

type StoredDesignApprovalBase = Omit<DesignApproval, "version" | "kind" | "input"> & {
    kind: DesignRunKind;
    input: DesignInputDescriptor;
};

export type LegacyStoredDesignApproval = StoredDesignApprovalBase & {
    version: 2;
};

export type VerifiableDesignApproval = StoredDesignApprovalBase & {
    version: 3;
    imageSha256: string;
    viewport: {width: number; height: number};
};

export type StoredDesignApproval = LegacyStoredDesignApproval | VerifiableDesignApproval;

export interface CreateDesignRunOptions {
    stateRoot: string;
    slug: string;
    screen: string;
    branch: string;
    plan?: string | null;
    kind?: DesignRunKind;
    input?: DesignInputDescriptor;
    runId?: string;
    now?: Date;
}

export interface ListedDesignRun {
    runDir: string;
    session: DesignSession;
}

export interface ListedDesignApproval extends ListedDesignRun {
    approval: StoredDesignApproval;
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

function validDate(value: unknown): value is string {
    if (typeof value !== "string") {return false;}
    try {
        return new Date(value).toISOString() === value;
    } catch {
        return false;
    }
}

function normalizeInput(input: DesignInputDescriptor): DesignInputDescriptor {
    if (!DESIGN_INPUT_TYPES.includes(input.type) || typeof input.value !== "string") {
        throw new Error("invalid design input descriptor");
    }
    const value = input.value.trim();
    if (!value || value.includes("\0") || Buffer.byteLength(value) > 32_768) {
        throw new Error("design input value is invalid");
    }
    if (input.type === "plan") {
        const plan = planBasename(value);
        if (!plan) {throw new Error("design plan input is required");}
        return {type: input.type, value: plan};
    }
    if ((input.type === "approved-run" || input.type === "prototype")
        && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value)) {
        throw new Error(`invalid ${input.type} design input`);
    }
    return {type: input.type, value};
}

function normalizeKindAndInput(options: CreateDesignRunOptions): {
    kind: DesignRunKind;
    input: DesignInputDescriptor;
    plan: string | null;
} {
    const suppliedPlan = planBasename(options.plan);
    const kind = options.kind ?? (suppliedPlan ? "plan-review" : "consultation");
    if (!DESIGN_RUN_KINDS.includes(kind)) {throw new Error("invalid design run kind");}
    const input = normalizeInput(options.input ?? (suppliedPlan
        ? {type: "plan", value: suppliedPlan}
        : {type: "description", value: options.screen}));
    if (kind === "plan-review" && input.type !== "plan") {
        throw new Error("plan-review requires a plan input");
    }
    const plan = input.type === "plan" ? input.value : suppliedPlan;
    if (suppliedPlan && input.type === "plan" && suppliedPlan !== input.value) {
        throw new Error("design plan does not match the input descriptor");
    }
    return {kind, input, plan};
}

function validVariant(value: unknown): value is DesignVariant {
    if (!isRecord(value)) {return false;}
    const inspection = isRecord(value.inspection) ? value.inspection : null;
    return typeof value.label === "string"
        && typeof value.path === "string"
        && ["image/png", "image/jpeg", "image/webp"].includes(value.mimeType as string)
        && inspection !== null
        && ["pass", "fail", "unchecked"].includes(inspection.status as string)
        && typeof inspection.issues === "string";
}

function commonSession(value: Record<string, unknown>): boolean {
    return typeof value.runId === "string"
        && typeof value.slug === "string"
        && typeof value.screen === "string"
        && typeof value.branch === "string"
        && (value.plan === undefined || value.plan === null || typeof value.plan === "string")
        && DESIGN_RUN_STATUSES.includes(value.status as DesignRunStatus)
        && Number.isInteger(value.revision)
        && (value.revision as number) >= 0
        && Array.isArray(value.variants)
        && value.variants.every(validVariant)
        && validDate(value.createdAt)
        && validDate(value.updatedAt);
}

function parseSession(value: unknown): DesignSession | null {
    if (!isRecord(value) || !commonSession(value)) {return null;}
    const plan = planBasename(value.plan as string | null | undefined);
    if (value.version === 1) {
        return {
            ...(value as unknown as LegacyDesignSession),
            version: 2,
            plan,
            kind: plan ? "plan-review" : "consultation",
            input: plan
                ? {type: "plan", value: plan}
                : {type: "description", value: value.screen as string},
        };
    }
    if (value.version !== 2 || !DESIGN_RUN_KINDS.includes(value.kind as DesignRunKind)
        || !isRecord(value.input)) {
        return null;
    }
    let input: DesignInputDescriptor;
    try {
        input = normalizeInput(value.input as unknown as DesignInputDescriptor);
    } catch {
        return null;
    }
    if (value.kind === "plan-review" && input.type !== "plan") {return null;}
    if (input.type === "plan" && plan !== input.value) {return null;}
    return {...value as unknown as DesignSession, plan, input};
}

export function createDesignRun(options: CreateDesignRunOptions): {
    runDir: string;
    session: DesignSession;
} {
    const now = options.now ?? new Date();
    const runId = safeSegment(options.runId ?? randomUUID(), "run");
    const screenKey = safeSegment(options.screen, "screen");
    const normalized = normalizeKindAndInput(options);
    const runDir = join(
        options.stateRoot,
        "projects",
        safeSegment(options.slug, "unknown"),
        "designs",
        `${screenKey}-${timestamp(now)}-${runId}`,
    );
    if (existsSync(runDir)) {throw new Error(`design run already exists: ${runDir}`);}
    mkdirSync(runDir, {recursive: true});
    const session: DesignSession = {
        version: 2,
        runId,
        slug: safeSegment(options.slug, "unknown"),
        screen: options.screen,
        branch: options.branch,
        plan: normalized.plan,
        kind: normalized.kind,
        input: normalized.input,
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
    const session = parseSession(parsed);
    if (!session) {throw new Error(`invalid design session in ${runDir}`);}
    return session;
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
    if (!/^[A-Z][A-Z0-9_-]*$/.test(label)) {throw new Error(`invalid variant label: ${options.label}`);}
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

function parseApproval(value: unknown, session: DesignSession): StoredDesignApproval | null {
    if (!isRecord(value)) {return null;}
    const version = value.version === undefined ? 2 : value.version;
    const kind = value.kind === undefined ? session.kind : value.kind;
    const inputValue = value.input === undefined ? session.input : value.input;
    if ((version !== 2 && version !== 3)
        || !DESIGN_RUN_KINDS.includes(kind as DesignRunKind) || !isRecord(inputValue)) {return null;}
    let input: DesignInputDescriptor;
    try {
        input = normalizeInput(inputValue as unknown as DesignInputDescriptor);
    } catch {
        return null;
    }
    const plan = planBasename(value.plan as string | null | undefined);
    if (value.runId !== session.runId || kind !== session.kind
        || JSON.stringify(input) !== JSON.stringify(session.input)
        || typeof value.revision !== "number" || !Number.isInteger(value.revision) || value.revision < 0
        || typeof value.screen !== "string" || typeof value.imagePath !== "string" || !value.imagePath
        || typeof value.direction !== "string" || !value.direction.trim()
        || typeof value.branch !== "string" || !validDate(value.approvedAt)
        || (session.plan !== null && plan !== session.plan)) {
        return null;
    }
    const common: StoredDesignApprovalBase = {
        runId: value.runId,
        revision: value.revision,
        screen: value.screen,
        imagePath: value.imagePath,
        direction: value.direction,
        branch: value.branch,
        plan: plan ?? session.plan,
        kind: kind as DesignRunKind,
        input,
        approvedAt: value.approvedAt,
    };
    if (version === 2) {return {...common, version: 2};}
    if (typeof value.imageSha256 !== "string" || !/^[a-f0-9]{64}$/.test(value.imageSha256)
        || !isRecord(value.viewport)
        || !Number.isInteger(value.viewport.width) || (value.viewport.width as number) < 1
        || !Number.isInteger(value.viewport.height) || (value.viewport.height as number) < 1) {
        return null;
    }
    try {
        const metadata = readImageMetadata(value.imagePath);
        if (metadata.sha256 !== value.imageSha256
            || metadata.width !== value.viewport.width || metadata.height !== value.viewport.height) {
            return null;
        }
    } catch {
        return null;
    }
    return {
        ...common,
        version: 3,
        imageSha256: value.imageSha256,
        viewport: {width: value.viewport.width as number, height: value.viewport.height as number},
    };
}

export function isVerifiableDesignApproval(
    approval: StoredDesignApproval,
): approval is VerifiableDesignApproval {
    return approval.version === 3;
}

export function writeDesignApproval(runDir: string, approval: DesignApproval): void {
    if (basename(approval.imagePath).length === 0) {throw new Error("approved image path is required");}
    const session = readDesignSession(runDir);
    if (approval.runId !== session.runId) {throw new Error("approved design run does not match the session");}
    const approvedVariant = session.variants.find((variant) => variant.path === approval.imagePath);
    if (!approvedVariant || approvedVariant.inspection.status !== "pass"
        || !existsSync(approvedVariant.path) || !statSync(approvedVariant.path).isFile()) {
        throw new Error("approved image must be a passing imported variant from the design run");
    }
    const approvalPlan = planBasename(approval.plan);
    if (session.plan !== null && approvalPlan !== null && session.plan !== approvalPlan) {
        throw new Error("approved design plan does not match the run session");
    }
    if (session.plan === null && approvalPlan !== null) {
        session.plan = approvalPlan;
        session.updatedAt = new Date().toISOString();
        writeJsonAtomic(join(runDir, "session.json"), session);
    }
    const metadata = readImageMetadata(approvedVariant.path);
    const stored: VerifiableDesignApproval = {
        ...approval,
        version: 3,
        plan: approvalPlan ?? session.plan,
        kind: session.kind,
        input: session.input,
        imageSha256: metadata.sha256,
        viewport: {width: metadata.width, height: metadata.height},
    };
    if (!parseApproval(stored, session)) {throw new Error("invalid design approval");}
    writeJsonAtomic(join(runDir, "approved.json"), stored);
    transitionDesignRun(runDir, "approved", {revision: approval.revision});
}

export function readDesignApproval(runDir: string): StoredDesignApproval {
    const session = readDesignSession(runDir);
    let parsed: unknown;
    try {
        parsed = JSON.parse(readFileSync(join(runDir, "approved.json"), "utf8"));
    } catch (error) {
        throw new Error(`cannot read design approval in ${runDir}: ${(error as Error).message}`);
    }
    const approval = parseApproval(parsed, session);
    if (!approval) {throw new Error(`invalid design approval in ${runDir}`);}
    return approval;
}

function designsRoot(stateRoot: string, slug: string): string {
    return join(stateRoot, "projects", safeSegment(slug, "unknown"), "designs");
}

export function listDesignRuns(stateRoot: string, slug: string): ListedDesignRun[] {
    const root = designsRoot(stateRoot, slug);
    if (!existsSync(root)) {return [];}
    const found: ListedDesignRun[] = [];
    for (const entry of readdirSync(root, {withFileTypes: true})) {
        if (!entry.isDirectory()) {continue;}
        const runDir = join(root, entry.name);
        try {
            const session = readDesignSession(runDir);
            if (session.slug === safeSegment(slug, "unknown")) {found.push({runDir, session});}
        } catch {}
    }
    return found.sort((left, right) =>
        left.session.createdAt.localeCompare(right.session.createdAt)
        || left.session.runId.localeCompare(right.session.runId));
}

export function listDesignApprovals(stateRoot: string, slug: string): ListedDesignApproval[] {
    const found: ListedDesignApproval[] = [];
    for (const run of listDesignRuns(stateRoot, slug)) {
        try {
            found.push({...run, approval: readDesignApproval(run.runDir)});
        } catch {}
    }
    return found;
}
