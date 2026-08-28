#!/usr/bin/env bun
/**
 * @fileoverview 管理设计运行、产物、审计与设计看板守护进程
 */
import {randomBytes} from "node:crypto";
import {existsSync, readFileSync} from "node:fs";
import {homedir} from "node:os";
import {join, resolve} from "node:path";

import {collaborationPaths} from "../lib/project-settings.ts";

import {deriveSlug} from "./parax-slug.ts";
import {
    createDesignRun,
    importGeneratedImage,
    listDesignRuns,
    readDesignApproval,
    readDesignSession,
    transitionDesignRun,
    writeDesignApproval,
    DESIGN_INPUT_TYPES,
    DESIGN_RUN_KINDS,
    type DesignInputType,
    type DesignRunKind,
    type VisualInspectionStatus,
} from "../lib/design-artifact.ts";
import {inspectDesignSystem, writeDesignSystem} from "../lib/design-system-artifact.ts";
import {
    FINALIZED_OUTPUT_TYPES,
    FINALIZED_PRETEXT_VERSION,
    listFinalizedDesigns,
    readFinalizedDependencies,
    readFinalizedDesign,
    writeFinalizedDesign,
    type FinalizedOutputType,
} from "../lib/design-finalized.ts";
import {
    addDesignAuditScreenshot,
    createDesignAudit,
    finalizeDesignAudit,
    listFinalizedDesignAudits,
    readDesignAudit,
    type DesignAuditScreenshotPhase,
} from "../lib/design-audit.ts";
import {generateDesignBoardHtml} from "../lib/design-board.ts";
import {
    designDaemonStatus,
    ensureDesignDaemon,
    publishDesignBoard,
    stopDesignDaemon,
} from "../lib/design-daemon-client.ts";
import {startDesignDaemon} from "../lib/design-daemon.ts";
import {designDaemonPaths, readDesignDaemonState} from "../lib/design-daemon-state.ts";
import {
    normalizeDesignTasteEvidence,
    readDesignTasteProfile,
    recordApprovedDesignTaste,
    type DesignTasteEvidence,
} from "../lib/design-taste.ts";
import {writeFileAtomic} from "../lib/file-transaction.ts";

// 设计 CLI 支持的子命令
export const DESIGN_SUBCOMMANDS = [
    "run",
    "image",
    "board",
    "system",
    "finalized",
    "audit",
    "taste",
    "daemon",
    "daemon-run",
] as const;

// 已解析的设计 CLI 参数
type DesignArgs =
    | {cmd: "run"; action: "create" | "approve" | "list" | "show"}
    | {cmd: "image"; action: "import"}
    | {cmd: "board"; action: "render" | "publish" | "list"}
    | {cmd: "system"; action: "check" | "write"}
    | {cmd: "finalized"; action: "write" | "read" | "dependencies" | "list"}
    | {cmd: "audit"; action: "create" | "add-screenshot" | "finalize" | "read" | "list"}
    | {cmd: "taste"; action: "show"}
    | {cmd: "daemon"; action: "status" | "stop"; force: boolean}
    | {cmd: "daemon-run"; stateFile: string; runtimeVersion: string};

// 设计 CLI 参数解析结果
export type DesignArgvResult =
    | {ok: true; value: DesignArgs}
    | {ok: false; error: string};

/**
 * 读取指定旗标后的值
 *
 * @param argv 命令参数
 * @param name 旗标名
 * @returns 旗标值，不存在时返回空字符串
 */
function flag(argv: readonly string[], name: string): string {
    const index = argv.indexOf(name);
    if (index < 0) {
        return "";
    }
    return argv[index + 1] ?? "";
}

/**
 * 解析设计 CLI 参数
 *
 * @param argv 命令参数
 * @returns 成功时返回结构化参数，失败时返回错误信息
 */
export function parseDesignArgv(argv: readonly string[]): DesignArgvResult {
    const cmd = argv[0] ?? "";
    if (!(DESIGN_SUBCOMMANDS as readonly string[]).includes(cmd)) {
        return {ok: false, error: `unknown subcommand (${DESIGN_SUBCOMMANDS.join(" | ")})`};
    }
    if (cmd === "run") {
        const action = argv[1] ?? "";
        if (
            action !== "create"
            && action !== "approve"
            && action !== "list"
            && action !== "show"
        ) {
            return {ok: false, error: "run requires create, approve, list, or show"};
        }
        return {ok: true, value: {cmd, action}};
    }
    if (cmd === "image") {
        if (argv[1] !== "import") {
            return {ok: false, error: "image requires import"};
        }
        return {ok: true, value: {cmd, action: "import"}};
    }
    if (cmd === "board") {
        const action = argv[1] ?? "";
        if (action !== "render" && action !== "publish" && action !== "list") {
            return {ok: false, error: "board requires render, publish, or list"};
        }
        return {ok: true, value: {cmd, action}};
    }
    if (cmd === "system") {
        const action = argv[1] ?? "";
        if (action !== "check" && action !== "write") {
            return {ok: false, error: "system requires check or write"};
        }
        return {ok: true, value: {cmd, action}};
    }
    if (cmd === "finalized") {
        const action = argv[1] ?? "";
        if (
            action !== "write"
            && action !== "read"
            && action !== "dependencies"
            && action !== "list"
        ) {
            return {ok: false, error: "finalized requires write, read, dependencies, or list"};
        }
        return {ok: true, value: {cmd, action}};
    }
    if (cmd === "audit") {
        const action = argv[1] ?? "";
        if (
            action !== "create"
            && action !== "add-screenshot"
            && action !== "finalize"
            && action !== "read"
            && action !== "list"
        ) {
            return {ok: false, error: "audit requires create, add-screenshot, finalize, read, or list"};
        }
        return {ok: true, value: {cmd, action}};
    }
    if (cmd === "taste") {
        if (argv[1] !== "show") {
            return {ok: false, error: "taste requires show"};
        }
        return {ok: true, value: {cmd, action: "show"}};
    }
    if (cmd === "daemon") {
        const action = argv[1] ?? "status";
        if (action !== "status" && action !== "stop") {
            return {ok: false, error: "daemon requires status or stop"};
        }
        return {ok: true, value: {cmd, action, force: argv.includes("--force")}};
    }
    const stateFile = flag(argv, "--state-file");
    const runtimeVersion = flag(argv, "--runtime-version");
    if (!stateFile || !runtimeVersion) {
        return {ok: false, error: "daemon-run requires --state-file and --runtime-version"};
    }
    return {ok: true, value: {cmd: "daemon-run", stateFile, runtimeVersion}};
}

/**
 * 返回设计状态根目录
 *
 * @returns 设计状态根目录
 */
function stateRoot(): string {
    return process.env["PARAX_STATE_ROOT"]?.trim() || join(homedir(), ".parax");
}

/**
 * 读取当前 ParaX 运行时版本
 *
 * @returns 运行时版本，无法读取时返回 unknown
 */
function runtimeVersion(): string {
    try {
        return readFileSync(join(import.meta.dir, "..", "VERSION"), "utf8").trim() || "unknown";
    } catch {
        return "unknown";
    }
}

/**
 * 返回当前项目标识
 *
 * @returns 环境中指定或自动推导的项目标识
 */
function slug(): string {
    return process.env["SLUG"]?.trim() || deriveSlug();
}

/**
 * 返回当前仓库根目录
 * @returns 仓库根目录或当前目录
 */
function repositoryRoot(): string {
    const result = Bun.spawnSync(["git", "rev-parse", "--show-toplevel"], {
        stdout: "pipe",
        stderr: "pipe",
    });
    if (result.exitCode === 0) {
        return resolve(result.stdout.toString().trim());
    }
    return resolve(process.cwd());
}

/**
 * 返回当前设计系统产物路径
 * @param action 设计系统操作
 * @returns 显式检查目标或当前范围的设计系统路径
 */
function designSystemTarget(action: "check" | "write"): string {
    const explicit = optionalEnv("DESIGN_SYSTEM_TARGET");
    if (explicit && action === "write") {
        throw new Error("DESIGN_SYSTEM_TARGET is only supported for system check");
    }
    if (explicit) {
        return explicit;
    }
    return collaborationPaths(repositoryRoot(), slug()).designSystem;
}

/**
 * 读取必需的环境变量
 *
 * @param name 环境变量名
 * @returns 去除首尾空白后的值
 */
function requiredEnv(name: string): string {
    const value = process.env[name]?.trim() ?? "";
    if (!value) {
        throw new Error(`${name} is required`);
    }
    return value;
}

/**
 * 读取可选的环境变量
 *
 * @param name 环境变量名
 * @returns 非空值，未设置时返回 null
 */
function optionalEnv(name: string): string | null {
    const value = process.env[name]?.trim() ?? "";
    return value || null;
}

/**
 * 读取并规范化必需的设计品味证据
 *
 * @returns 规范化后的设计品味证据
 */
function requiredTasteEvidence(): DesignTasteEvidence {
    const raw = requiredEnv("DESIGN_TASTE_EVIDENCE");
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch (error) {
        throw new Error(`DESIGN_TASTE_EVIDENCE must be valid JSON: ${(error as Error).message}`);
    }
    return normalizeDesignTasteEvidence(parsed);
}

/**
 * 读取必需的正整数环境变量
 *
 * @param name 环境变量名
 * @returns 解析后的正整数
 */
function requiredIntegerEnv(name: string): number {
    const value = requiredEnv(name);
    if (!/^\d+$/.test(value)) {
        throw new Error(`${name} must be a positive integer`);
    }
    const parsed = Number(value);
    if (!Number.isSafeInteger(parsed) || parsed < 1) {
        throw new Error(`${name} must be a positive integer`);
    }
    return parsed;
}

/**
 * 获取设计看板能力令牌
 *
 * @returns 已提供或随机生成的能力令牌
 */
function capabilityToken(): string {
    const supplied = process.env["DESIGN_CAPABILITY_TOKEN"]?.trim() ?? "";
    if (supplied && supplied.length < 16) {
        throw new Error("DESIGN_CAPABILITY_TOKEN must contain at least 16 characters");
    }
    return supplied || randomBytes(24).toString("base64url");
}

// 已持久化的设计看板渲染身份
interface StoredDesignBoardRender {
    version: 1;
    html: string;
    runId: string;
    revision: number;
    title: string;
    capabilityToken: string;
    variants: Array<{
        label: string;
        imagePath: string;
        mimeType: "image/png" | "image/jpeg" | "image/webp";
    }>;
}

/**
 * 读取并校验设计看板渲染身份
 * @param path 看板身份文件
 * @returns 已有渲染身份；文件不存在时返回 null
 */
function readStoredBoardRender(path: string): StoredDesignBoardRender | null {
    if (!existsSync(path)) {
        return null;
    }
    let value: unknown;
    try {
        value = JSON.parse(readFileSync(path, "utf8"));
    } catch {
        throw new Error("design board identity conflict: invalid render metadata");
    }
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new Error("design board identity conflict: invalid render metadata");
    }
    const record = value as Partial<StoredDesignBoardRender>;
    if (
        record.version !== 1
        || typeof record.html !== "string"
        || typeof record.runId !== "string"
        || !Number.isInteger(record.revision)
        || typeof record.title !== "string"
        || typeof record.capabilityToken !== "string"
        || !Array.isArray(record.variants)
        || !record.variants.every((variant) =>
            typeof variant === "object"
            && variant !== null
            && typeof variant.label === "string"
            && typeof variant.imagePath === "string"
            && (variant.mimeType === "image/png"
                || variant.mimeType === "image/jpeg"
                || variant.mimeType === "image/webp"))
    ) {
        throw new Error("design board identity conflict: invalid render metadata");
    }
    return record as StoredDesignBoardRender;
}

/**
 * 生成看板内容的稳定身份
 * @param value 看板运行标题和变体
 * @returns 稳定身份字符串
 */
function boardRenderIdentity(
    value: Pick<StoredDesignBoardRender, "runId" | "title" | "variants">,
): string {
    return JSON.stringify({
        runId: value.runId,
        title: value.title,
        variants: value.variants,
    });
}

/**
 * 确保当前项目的设计守护进程正在运行
 *
 * @returns 设计守护进程连接信息
 */
async function daemonForProject() {
    return ensureDesignDaemon({
        stateRoot: stateRoot(),
        slug: slug(),
        runtimeVersion: runtimeVersion(),
        runtimeRoot: join(import.meta.dir, ".."),
    });
}

/**
 * 分派设计 CLI 子命令
 *
 * @param argv 命令参数
 * @returns 进程退出码
 */
async function dispatch(argv: readonly string[]): Promise<number> {
    const parsed = parseDesignArgv(argv);
    if (!parsed.ok) {
        process.stderr.write(`parax-design: ${parsed.error}\n`);
        return 2;
    }
    const args = parsed.value;
    if (args.cmd === "run" && args.action === "list") {
        process.stdout.write(`${JSON.stringify({runs: listDesignRuns(stateRoot(), slug())})}\n`);
        return 0;
    }
    if (args.cmd === "run" && args.action === "show") {
        const runId = requiredEnv("DESIGN_RUN_ID");
        const matches = listDesignRuns(stateRoot(), slug()).filter((item) => item.session.runId === runId);
        if (matches.length === 0) {
            throw new Error(`design run not found: ${runId}`);
        }
        if (matches.length > 1) {
            throw new Error(`design run ID is ambiguous: ${runId}`);
        }
        process.stdout.write(`${JSON.stringify(matches[0])}\n`);
        return 0;
    }
    if (args.cmd === "taste") {
        process.stdout.write(`${JSON.stringify(readDesignTasteProfile(stateRoot(), slug()))}\n`);
        return 0;
    }
    if (args.cmd === "run" && args.action === "create") {
        const plan = optionalEnv("DESIGN_PLAN");
        const kindValue = optionalEnv("DESIGN_KIND");
        const inputTypeValue = optionalEnv("DESIGN_INPUT_TYPE");
        const inputValue = optionalEnv("DESIGN_INPUT_VALUE");
        const backwardPlan = plan !== null
            && kindValue === null
            && inputTypeValue === null
            && inputValue === null;
        if (
            !backwardPlan
            && (
                kindValue === null
                || inputTypeValue === null
                || inputValue === null
            )
        ) {
            throw new Error([
                "DESIGN_KIND, DESIGN_INPUT_TYPE, and DESIGN_INPUT_VALUE",
                "are required for a standalone run",
            ].join(" "));
        }
        if (kindValue !== null && !DESIGN_RUN_KINDS.includes(kindValue as DesignRunKind)) {
            throw new Error(`DESIGN_KIND must be ${DESIGN_RUN_KINDS.join(" | ")}`);
        }
        if (inputTypeValue !== null && !DESIGN_INPUT_TYPES.includes(inputTypeValue as DesignInputType)) {
            throw new Error(`DESIGN_INPUT_TYPE must be ${DESIGN_INPUT_TYPES.join(" | ")}`);
        }
        const created = createDesignRun({
            stateRoot: stateRoot(),
            slug: slug(),
            screen: requiredEnv("DESIGN_SCREEN"),
            branch: requiredEnv("DESIGN_BRANCH"),
            plan,
            kind: kindValue as DesignRunKind | undefined,
            input: inputTypeValue && inputValue
                ? {type: inputTypeValue as DesignInputType, value: inputValue}
                : undefined,
            runId: process.env["DESIGN_RUN_ID"]?.trim() || undefined,
        });
        process.stdout.write(`${JSON.stringify({runDir: created.runDir, session: created.session})}\n`);
        return 0;
    }
    if (args.cmd === "system") {
        const target = designSystemTarget(args.action);
        if (args.action === "check") {
            process.stdout.write(`${JSON.stringify({
                ...inspectDesignSystem(target),
                target,
            })}\n`);
            return 0;
        }
        const staged = requiredEnv("DESIGN_SYSTEM_STAGED");
        const written = writeDesignSystem({
            target,
            content: readFileSync(staged, "utf8"),
            approvalRunDir: requiredEnv("DESIGN_APPROVAL_RUN_DIR"),
            ...(optionalEnv("DESIGN_SYSTEM_EXPECTED_DIGEST")
                ? {expectedCurrentDigest: optionalEnv("DESIGN_SYSTEM_EXPECTED_DIGEST")!}
                : {}),
        });
        process.stdout.write(`${JSON.stringify(written)}\n`);
        return 0;
    }
    if (args.cmd === "finalized") {
        if (args.action === "list") {
            const finalized = listFinalizedDesigns(stateRoot(), slug());
            process.stdout.write(`${JSON.stringify({finalized})}\n`);
            return 0;
        }
        const runDir = requiredEnv("DESIGN_RUN_DIR");
        if (args.action === "read") {
            process.stdout.write(`${JSON.stringify(readFinalizedDesign(runDir))}\n`);
            return 0;
        }
        if (args.action === "dependencies") {
            process.stdout.write(`${JSON.stringify(readFinalizedDependencies(runDir))}\n`);
            return 0;
        }
        const sourceType = requiredEnv("DESIGN_FINALIZED_SOURCE_TYPE");
        if (!DESIGN_INPUT_TYPES.includes(sourceType as DesignInputType)) {
            throw new Error(`DESIGN_FINALIZED_SOURCE_TYPE must be ${DESIGN_INPUT_TYPES.join(" | ")}`);
        }
        const outputType = requiredEnv("DESIGN_FINALIZED_OUTPUT_TYPE");
        if (!FINALIZED_OUTPUT_TYPES.includes(outputType as FinalizedOutputType)) {
            throw new Error(`DESIGN_FINALIZED_OUTPUT_TYPE must be ${FINALIZED_OUTPUT_TYPES.join(" | ")}`);
        }
        const metadata = writeFinalizedDesign({
            runDir,
            source: {
                type: sourceType as DesignInputType,
                value: requiredEnv("DESIGN_FINALIZED_SOURCE_VALUE"),
            },
            stagedPath: requiredEnv("DESIGN_FINALIZED_STAGED"),
            outputType: outputType as FinalizedOutputType,
            pretextVersion: FINALIZED_PRETEXT_VERSION,
        });
        process.stdout.write(`${JSON.stringify(metadata)}\n`);
        return 0;
    }
    if (args.cmd === "audit") {
        if (args.action === "list") {
            const audits = listFinalizedDesignAudits(stateRoot(), slug());
            process.stdout.write(`${JSON.stringify({audits})}\n`);
            return 0;
        }
        if (args.action === "create") {
            const compared: {plan?: string; mockupRunId?: string; finalizedRunId?: string} = {};
            const plan = optionalEnv("DESIGN_AUDIT_COMPARE_PLAN");
            const mockup = optionalEnv("DESIGN_AUDIT_COMPARE_MOCKUP");
            const finalized = optionalEnv("DESIGN_AUDIT_COMPARE_FINALIZED");
            if (plan) {
                compared.plan = plan;
            }
            if (mockup) {
                compared.mockupRunId = mockup;
            }
            if (finalized) {
                compared.finalizedRunId = finalized;
            }
            const created = createDesignAudit({
                stateRoot: stateRoot(),
                slug: slug(),
                auditId: requiredEnv("DESIGN_AUDIT_ID"),
                targetUrl: requiredEnv("DESIGN_AUDIT_URL"),
                compared,
            });
            process.stdout.write(`${JSON.stringify(created)}\n`);
            return 0;
        }
        const auditDir = requiredEnv("DESIGN_AUDIT_DIR");
        if (args.action === "read") {
            process.stdout.write(`${JSON.stringify(readDesignAudit(auditDir))}\n`);
            return 0;
        }
        if (args.action === "add-screenshot") {
            const phase = optionalEnv("DESIGN_AUDIT_SCREENSHOT_PHASE") ?? "evidence";
            if (!(phase === "evidence" || phase === "before" || phase === "after")) {
                throw new Error("DESIGN_AUDIT_SCREENSHOT_PHASE must be evidence, before, or after");
            }
            const added = addDesignAuditScreenshot(auditDir, {
                phase: phase as DesignAuditScreenshotPhase,
                width: requiredIntegerEnv("DESIGN_AUDIT_WIDTH"),
                height: requiredIntegerEnv("DESIGN_AUDIT_HEIGHT"),
                path: requiredEnv("DESIGN_AUDIT_SCREENSHOT"),
            });
            process.stdout.write(`${JSON.stringify(added)}\n`);
            return 0;
        }
        const finalized = finalizeDesignAudit(auditDir, {
            stagedReportPath: requiredEnv("DESIGN_AUDIT_REPORT"),
            summary: requiredEnv("DESIGN_AUDIT_SUMMARY"),
        });
        process.stdout.write(`${JSON.stringify(finalized)}\n`);
        return 0;
    }
    if (args.cmd === "image") {
        const status = requiredEnv("DESIGN_INSPECTION_STATUS");
        if (!(["pass", "fail", "unchecked"] as const).includes(status as VisualInspectionStatus)) {
            throw new Error("DESIGN_INSPECTION_STATUS must be pass, fail, or unchecked");
        }
        const variant = importGeneratedImage({
            runDir: requiredEnv("DESIGN_RUN_DIR"),
            label: requiredEnv("DESIGN_LABEL"),
            savedPath: requiredEnv("DESIGN_IMAGE_PATH"),
            inspection: {
                status: status as VisualInspectionStatus,
                issues: process.env["DESIGN_INSPECTION_ISSUES"]?.trim() ?? "",
            },
        });
        process.stdout.write(`${JSON.stringify(variant)}\n`);
        return 0;
    }
    if (args.cmd === "board" && args.action === "render") {
        const runDir = requiredEnv("DESIGN_RUN_DIR");
        const session = readDesignSession(runDir);
        const requestedRevision = process.env["DESIGN_REVISION"]?.trim();
        const title = process.env["DESIGN_TITLE"]?.trim() || `Design review: ${session.screen}`;
        const html = join(runDir, "design-board.html");
        const metadataPath = join(runDir, "design-board.json");
        const variants = session.variants.map((variant) => ({
            label: variant.label,
            imagePath: variant.path,
            mimeType: variant.mimeType,
        }));
        const identity = boardRenderIdentity({
            runId: session.runId,
            title,
            variants,
        });
        const existing = readStoredBoardRender(metadataPath);
        if (existing && existing.runId !== session.runId) {
            throw new Error("design board identity conflict: run mismatch");
        }
        if (
            existing
            && boardRenderIdentity(existing) === identity
            && (!requestedRevision || Number(requestedRevision) === existing.revision)
        ) {
            if (!existsSync(existing.html)) {
                writeFileAtomic(existing.html, generateDesignBoardHtml({
                    title: existing.title,
                    runId: existing.runId,
                    revision: existing.revision,
                    capabilityToken: existing.capabilityToken,
                    variants: existing.variants,
                }));
            }
            transitionDesignRun(runDir, "board_ready", {
                revision: existing.revision,
            });
            process.stdout.write(`${JSON.stringify({
                html: existing.html,
                runId: existing.runId,
                revision: existing.revision,
                labels: existing.variants.map((variant) => variant.label),
                capabilityToken: existing.capabilityToken,
            })}\n`);
            return 0;
        }
        if (existing && requestedRevision && Number(requestedRevision) === existing.revision) {
            throw new Error("design board identity conflict: revision already exists");
        }
        if (session.status === "approved" || session.status === "review_complete") {
            throw new Error("design board identity conflict: approved run cannot change");
        }
        const revision = requestedRevision ? Number(requestedRevision) : session.revision + 1;
        if (!Number.isInteger(revision) || revision <= session.revision) {
            throw new Error("DESIGN_REVISION must be an integer newer than the current run revision");
        }
        const token = capabilityToken();
        writeFileAtomic(html, generateDesignBoardHtml({
            title,
            runId: session.runId,
            revision,
            capabilityToken: token,
            variants,
        }));
        const stored: StoredDesignBoardRender = {
            version: 1,
            html,
            runId: session.runId,
            revision,
            title,
            capabilityToken: token,
            variants,
        };
        writeFileAtomic(metadataPath, `${JSON.stringify(stored, null, 2)}\n`);
        transitionDesignRun(runDir, "board_ready", {revision});
        process.stdout.write(`${JSON.stringify({
            html,
            runId: session.runId,
            revision,
            labels: variants.map((variant) => variant.label),
            capabilityToken: token,
        })}\n`);
        return 0;
    }
    if (args.cmd === "run" && args.action === "approve") {
        const runDir = requiredEnv("DESIGN_RUN_DIR");
        const session = readDesignSession(runDir);
        const tasteEvidence = session.kind === "consultation" || session.kind === "shotgun"
            ? requiredTasteEvidence()
            : null;
        const label = requiredEnv("DESIGN_APPROVED_LABEL").toUpperCase();
        const variant = session.variants.find((item) => item.label === label);
        if (!variant) {
            throw new Error(`approved variant ${label} is not part of this design run`);
        }
        const approval = {
            runId: session.runId,
            revision: session.revision,
            screen: session.screen,
            imagePath: variant.path,
            direction: requiredEnv("DESIGN_DIRECTION"),
            branch: session.branch,
            plan: session.plan,
            approvedAt: process.env["DESIGN_APPROVED_AT"]?.trim() || new Date().toISOString(),
        };
        writeDesignApproval(runDir, approval);
        if (tasteEvidence) {
            recordApprovedDesignTaste({
                stateRoot: stateRoot(),
                slug: slug(),
                runDir,
                evidence: tasteEvidence,
            });
        }
        process.stdout.write(`${JSON.stringify(readDesignApproval(runDir))}\n`);
        return 0;
    }
    if (args.cmd === "daemon-run") {
        startDesignDaemon({
            stateFile: args.stateFile,
            runtimeVersion: args.runtimeVersion,
            idleMs: Number(process.env["PARAX_DESIGN_DAEMON_IDLE_MS"]) || undefined,
            checkMs: Number(process.env["PARAX_DESIGN_DAEMON_CHECK_MS"]) || undefined,
            maxBoards: Number(process.env["PARAX_DESIGN_DAEMON_MAX_BOARDS"]) || undefined,
            bodyLimitBytes: Number(process.env["PARAX_DESIGN_DAEMON_BODY_LIMIT"]) || undefined,
            logPath: process.env["PARAX_DESIGN_DAEMON_LOG"],
            /**
             * 延迟退出设计守护进程
             * @param code 进程退出码
             */
            onExit: (code) => setTimeout(() => process.exit(code), 25),
        });
        return 0;
    }
    if (args.cmd === "board" && args.action === "publish") {
        const html = process.env["DESIGN_HTML"]?.trim() || "";
        const runId = process.env["DESIGN_RUN_ID"]?.trim() || "";
        const revision = Number(process.env["DESIGN_REVISION"]);
        const labels = (process.env["DESIGN_LABELS"] ?? "")
            .split(",")
            .map((value) => value.trim())
            .filter(Boolean);
        if (!html || !runId || !Number.isInteger(revision) || labels.length === 0) {
            process.stderr.write([
                "parax-design: board publish requires DESIGN_HTML,",
                "DESIGN_RUN_ID, DESIGN_REVISION, and DESIGN_LABELS\n",
            ].join(" "));
            return 2;
        }
        const daemon = await daemonForProject();
        const board = await publishDesignBoard({
            daemon,
            html,
            runId,
            revision,
            labels,
            title: process.env["DESIGN_TITLE"]?.trim() || undefined,
            capabilityToken: process.env["DESIGN_CAPABILITY_TOKEN"]?.trim() || undefined,
        });
        process.stdout.write(`${JSON.stringify({
            ...board,
            daemonPid: daemon.pid,
            daemonPort: daemon.port,
        })}\n`);
        return 0;
    }
    const paths = designDaemonPaths(stateRoot(), slug());
    const state = readDesignDaemonState(paths.stateFile);
    if (args.cmd === "board" && args.action === "list") {
        if (!state) {
            process.stdout.write('{"boards":[]}\n');
            return 0;
        }
        const response = await fetch(`http://127.0.0.1:${state.port}/api/boards`);
        process.stdout.write(`${await response.text()}\n`);
        return response.ok ? 0 : 1;
    }
    if (args.cmd !== "daemon") {
        throw new Error("unreachable design command");
    }
    if (!state) {
        if (args.action === "status") {
            process.stdout.write('{"running":false}\n');
        } else {
            process.stdout.write('{"stopped":false,"running":false}\n');
        }
        return 0;
    }
    const daemon = {
        port: state.port,
        pid: state.pid,
        runtimeVersion: state.runtimeVersion,
        controlToken: state.controlToken,
        stateFile: paths.stateFile,
        spawned: false,
    };
    if (args.action === "status") {
        try {
            process.stdout.write(`${JSON.stringify({running: true, ...await designDaemonStatus(daemon)})}\n`);
            return 0;
        } catch {
            process.stdout.write('{"running":false}\n');
            return 1;
        }
    }
    await stopDesignDaemon({daemon, force: args.force});
    process.stdout.write('{"stopped":true}\n');
    return 0;
}

if (import.meta.main) {
    try {
        process.exitCode = await dispatch(process.argv.slice(2));
    } catch (error) {
        process.stderr.write(`parax-design: ${(error as Error).message}\n`);
        process.exitCode = 1;
    }
}
