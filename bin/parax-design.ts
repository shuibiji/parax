#!/usr/bin/env bun
/**
 * @fileoverview 管理设计运行、产物、审计与设计看板守护进程
 */
import {createHash, randomBytes} from "node:crypto";
import {existsSync, lstatSync, readFileSync} from "node:fs";
import {homedir} from "node:os";
import {join, resolve} from "node:path";

import {collaborationPaths} from "../lib/project-settings.ts";

import {deriveSlug} from "./parax-slug.ts";
import {
    createDesignRun,
    importGeneratedImage,
    listDesignRuns,
    readDesignApproval,
    readDesignFeedback,
    readDesignFeedbackPending,
    readDesignSession,
    readOptionalDesignApproval,
    transitionDesignRun,
    withDesignRunTransaction,
    writeDesignApproval,
    DESIGN_INPUT_TYPES,
    DESIGN_RUN_KINDS,
    type DesignInputType,
    type DesignRunKind,
    type VisualInspectionStatus,
} from "../lib/design-artifact.ts";
import {
    designSystemDigest,
    inspectDesignSystem,
    readDesignSystemInputFile,
    renderDesignSystemInput,
    writeDesignSystemInput,
    type ParsedDesignSystem,
} from "../lib/design-system-artifact.ts";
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
    listDesignBoards,
    publishDesignBoard,
    reloadDesignBoard,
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
    "feedback",
    "approval",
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
    | {cmd: "feedback"; action: "pending" | "submitted"}
    | {cmd: "approval"; action: "read"}
    | {cmd: "board"; action: "render" | "publish" | "reload" | "list"}
    | {cmd: "system"; action: "check" | "render" | "write"}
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
    if (cmd === "feedback") {
        const action = argv[1] ?? "";
        if (action !== "pending" && action !== "submitted") {
            return {ok: false, error: "feedback requires pending or submitted"};
        }
        return {ok: true, value: {cmd, action}};
    }
    if (cmd === "approval") {
        if (argv[1] !== "read") {
            return {ok: false, error: "approval requires read"};
        }
        return {ok: true, value: {cmd, action: "read"}};
    }
    if (cmd === "board") {
        const action = argv[1] ?? "";
        if (
            action !== "render"
            && action !== "publish"
            && action !== "reload"
            && action !== "list"
        ) {
            return {ok: false, error: "board requires render, publish, reload, or list"};
        }
        return {ok: true, value: {cmd, action}};
    }
    if (cmd === "system") {
        const action = argv[1] ?? "";
        if (action !== "check" && action !== "render" && action !== "write") {
            return {ok: false, error: "system requires check, render, or write"};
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
 * @returns 当前项目根目录的设计系统路径
 */
function designSystemTarget(): string {
    if (optionalEnv("DESIGN_SYSTEM_TARGET")) {
        throw new Error("DESIGN_SYSTEM_TARGET is not supported; DESIGN.md is fixed at the project root");
    }
    return collaborationPaths(repositoryRoot(), slug()).designSystem;
}

/**
 * 生成设计系统命令的闭合内容字段
 * @param design 已严格解析的设计系统
 * @returns 摘要项目正文和固定节点
 */
function designSystemPayload(design: ParsedDesignSystem) {
    return {
        digest: designSystemDigest(design.content),
        project: design.project,
        content: design.content,
        sections: {
            product_context: design.sections.get("Product Context")!,
            aesthetic_direction: design.sections.get("Aesthetic Direction")!,
            typography: design.sections.get("Typography")!,
            color: design.sections.get("Color")!,
            spacing: design.sections.get("Spacing")!,
            layout: design.sections.get("Layout")!,
            motion: design.sections.get("Motion")!,
            decisions_log: design.sections.get("Decisions Log")!,
        },
    };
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

// 设计看板能力令牌允许的格式
const DESIGN_CAPABILITY_TOKEN = /^[A-Za-z0-9_-]{16,128}$/;

/**
 * 获取设计看板能力令牌
 *
 * @returns 已提供或随机生成的能力令牌
 */
function capabilityToken(): string {
    const supplied = process.env["DESIGN_CAPABILITY_TOKEN"]?.trim() ?? "";
    if (supplied && !DESIGN_CAPABILITY_TOKEN.test(supplied)) {
        throw new Error(
            "DESIGN_CAPABILITY_TOKEN must contain 16 to 128 URL-safe characters",
        );
    }
    return supplied || randomBytes(24).toString("base64url");
}

// 已持久化的设计看板渲染身份
interface StoredDesignBoardRender {
    version: 2;
    html: string;
    htmlSha256: string;
    htmlBytes: number;
    runId: string;
    revision: number;
    title: string;
    capabilityToken: string;
    variants: Array<{
        label: string;
        imagePath: string;
        mimeType: "image/png" | "image/jpeg" | "image/webp";
        imageSha256: string;
        imageBytes: number;
    }>;
}

// 设计看板身份允许的字段
const DESIGN_BOARD_FIELDS = [
    "version",
    "html",
    "htmlSha256",
    "htmlBytes",
    "runId",
    "revision",
    "title",
    "capabilityToken",
    "variants",
] as const;
// 设计看板方案允许的字段
const DESIGN_BOARD_VARIANT_FIELDS = [
    "label",
    "imagePath",
    "mimeType",
    "imageSha256",
    "imageBytes",
] as const;
// 设计看板运行标识允许的格式
const DESIGN_BOARD_RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
// 设计看板方案标签允许的格式
const DESIGN_BOARD_LABEL = /^[A-Z][A-Z0-9_-]{0,31}$/;
// SHA-256 文本格式
const SHA256 = /^[a-f0-9]{64}$/;

/**
 * 检查记录是否只含指定字段
 * @param value 待检查的记录
 * @param fields 允许出现的全部字段
 * @returns 字段是否完全匹配
 */
function exactBoardFields(
    value: Record<string, unknown>,
    fields: readonly string[],
): boolean {
    const actual = Object.keys(value).sort();
    const expected = [...fields].sort();
    return actual.length === expected.length
        && actual.every((field, index) => field === expected[index]);
}

/**
 * 计算设计看板内容的 SHA-256
 * @param value 待计算的内容
 * @returns 小写十六进制摘要
 */
function boardSha256(value: string | Buffer): string {
    return createHash("sha256").update(value).digest("hex");
}

/**
 * 序列化规范的设计看板身份字节
 * @param value 待序列化的看板身份
 * @returns 使用 LF 且仅含一个结尾换行的 JSON
 */
function serializeBoardRender(value: StoredDesignBoardRender): string {
    return `${JSON.stringify(value, null, 2)}\n`;
}

/**
 * 读取并校验设计看板渲染身份
 * @param path 看板身份文件
 * @param runDir 所属设计运行目录
 * @param html 看板固定 HTML 路径
 * @returns 已有渲染身份；文件不存在时返回 null
 */
function readStoredBoardRender(
    path: string,
    runDir: string,
    html: string,
): StoredDesignBoardRender | null {
    if (!existsSync(path)) {
        return null;
    }
    const metadataStat = lstatSync(path);
    if (metadataStat.isSymbolicLink() || !metadataStat.isFile()) {
        throw new Error("design board identity conflict: invalid render metadata");
    }
    const content = readFileSync(path, "utf8");
    let value: unknown;
    try {
        value = JSON.parse(content);
    } catch {
        throw new Error("design board identity conflict: invalid render metadata");
    }
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new Error("design board identity conflict: invalid render metadata");
    }
    const record = value as Record<string, unknown>;
    if (
        !exactBoardFields(record, DESIGN_BOARD_FIELDS)
        || record.version !== 2
        || record.html !== html
        || typeof record.htmlSha256 !== "string"
        || !SHA256.test(record.htmlSha256)
        || !Number.isSafeInteger(record.htmlBytes)
        || (record.htmlBytes as number) < 1
        || typeof record.runId !== "string"
        || !DESIGN_BOARD_RUN_ID.test(record.runId)
        || !Number.isSafeInteger(record.revision)
        || (record.revision as number) < 1
        || typeof record.title !== "string"
        || record.title.trim() !== record.title
        || record.title.length === 0
        || record.title.includes("\0")
        || Buffer.byteLength(record.title) > 4_096
        || typeof record.capabilityToken !== "string"
        || !DESIGN_CAPABILITY_TOKEN.test(record.capabilityToken)
        || !Array.isArray(record.variants)
        || record.variants.length === 0
    ) {
        throw new Error("design board identity conflict: invalid render metadata");
    }
    const variants: StoredDesignBoardRender["variants"] = [];
    const labels = new Set<string>();
    for (const value of record.variants) {
        if (typeof value !== "object" || value === null || Array.isArray(value)) {
            throw new Error("design board identity conflict: invalid board variant");
        }
        const variant = value as Record<string, unknown>;
        if (
            !exactBoardFields(variant, DESIGN_BOARD_VARIANT_FIELDS)
            || typeof variant.label !== "string"
            || !DESIGN_BOARD_LABEL.test(variant.label)
            || labels.has(variant.label)
            || typeof variant.imagePath !== "string"
            || (
                variant.mimeType !== "image/png"
                && variant.mimeType !== "image/jpeg"
                && variant.mimeType !== "image/webp"
            )
            || typeof variant.imageSha256 !== "string"
            || !SHA256.test(variant.imageSha256)
            || !Number.isSafeInteger(variant.imageBytes)
            || (variant.imageBytes as number) < 1
        ) {
            throw new Error("design board identity conflict: invalid board variant");
        }
        const extension = variant.mimeType === "image/png"
            ? ".png"
            : variant.mimeType === "image/jpeg"
                ? ".jpg"
                : ".webp";
        const expectedImage = join(runDir, `variant-${variant.label}${extension}`);
        if (variant.imagePath !== expectedImage || !existsSync(expectedImage)) {
            throw new Error("design board identity conflict: invalid board variant path");
        }
        const imageStat = lstatSync(expectedImage);
        if (imageStat.isSymbolicLink() || !imageStat.isFile()) {
            throw new Error("design board identity conflict: invalid board variant path");
        }
        const image = readFileSync(expectedImage);
        if (
            image.byteLength !== variant.imageBytes
            || boardSha256(image) !== variant.imageSha256
        ) {
            throw new Error("design board identity conflict: board variant bytes changed");
        }
        labels.add(variant.label);
        variants.push({
            label: variant.label,
            imagePath: variant.imagePath,
            mimeType: variant.mimeType,
            imageSha256: variant.imageSha256,
            imageBytes: variant.imageBytes,
        });
    }
    const stored: StoredDesignBoardRender = {
        version: 2,
        html: record.html,
        htmlSha256: record.htmlSha256,
        htmlBytes: record.htmlBytes as number,
        runId: record.runId,
        revision: record.revision as number,
        title: record.title,
        capabilityToken: record.capabilityToken,
        variants,
    };
    if (content !== serializeBoardRender(stored)) {
        throw new Error("design board identity conflict: non-canonical render metadata");
    }
    return stored;
}

/**
 * 生成看板内容的稳定身份
 * @param value 看板运行标题和方案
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
 * 生成看板 HTML 及其字节身份
 * @param value 看板运行身份、修订号、令牌和方案
 * @returns HTML 正文、摘要和字节数
 */
function renderBoardPayload(
    value: Pick<
        StoredDesignBoardRender,
        "runId" | "revision" | "title" | "capabilityToken" | "variants"
    >,
): {content: string; sha256: string; bytes: number} {
    const content = generateDesignBoardHtml({
        title: value.title,
        runId: value.runId,
        revision: value.revision,
        capabilityToken: value.capabilityToken,
        variants: value.variants,
    });
    return {
        content,
        sha256: boardSha256(content),
        bytes: Buffer.byteLength(content),
    };
}

/**
 * 按身份重新生成并校验设计看板 HTML
 * @param value 已存看板身份
 * @returns 按身份重新生成的 HTML 正文
 */
function storedBoardHtml(value: StoredDesignBoardRender): string {
    const rendered = renderBoardPayload(value);
    if (
        rendered.sha256 !== value.htmlSha256
        || rendered.bytes !== value.htmlBytes
    ) {
        throw new Error("design board identity conflict: render metadata changed");
    }
    return rendered.content;
}

/**
 * 校验已存看板 HTML 与身份记录一致
 * @param value 已存看板身份
 * @returns 按身份重新生成的 HTML 正文
 */
function validateStoredBoardHtml(value: StoredDesignBoardRender): string {
    const content = storedBoardHtml(value);
    if (!existsSync(value.html)) {
        return content;
    }
    const htmlStat = lstatSync(value.html);
    if (htmlStat.isSymbolicLink() || !htmlStat.isFile()) {
        throw new Error("design board identity conflict: invalid board HTML path");
    }
    if (readFileSync(value.html, "utf8") !== content) {
        throw new Error("design board identity conflict: board HTML bytes changed");
    }
    return content;
}

/**
 * 读取与当前设计运行一致的完整看板
 * @param runDir 设计运行目录
 * @param label 事务操作名称
 * @returns 已严格校验的看板身份
 */
function readCurrentBoardRender(
    runDir: string,
    label: string,
): StoredDesignBoardRender {
    return withDesignRunTransaction(runDir, label, () => {
        const session = readDesignSession(runDir);
        const html = join(runDir, "design-board.html");
        const metadataPath = join(runDir, "design-board.json");
        const stored = readStoredBoardRender(metadataPath, runDir, html);
        if (stored === null) {
            throw new Error("design board render metadata is missing");
        }
        validateStoredBoardHtml(stored);
        if (!existsSync(stored.html)) {
            throw new Error("design board HTML is missing");
        }
        if (
            stored.runId !== session.runId
            || stored.revision !== session.revision
        ) {
            throw new Error(
                "design board identity conflict: render does not match the current run",
            );
        }
        return stored;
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
    if (args.cmd === "approval") {
        const runDir = requiredEnv("DESIGN_RUN_DIR");
        process.stdout.write(`${JSON.stringify({
            approval: readOptionalDesignApproval(runDir),
        })}\n`);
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
        const target = designSystemTarget();
        const inspected = inspectDesignSystem(target);
        if (inspected.status === "invalid") {
            throw new Error(`invalid DESIGN.md: ${inspected.errors.join("; ")}`);
        }
        if (args.action === "check") {
            if (inspected.status === "missing") {
                process.stdout.write(`${JSON.stringify({status: "missing", target})}\n`);
                return 0;
            }
            process.stdout.write(`${JSON.stringify({
                status: "canonical",
                target,
                ...designSystemPayload(inspected.design),
            })}\n`);
            return 0;
        }
        const staged = requiredEnv("DESIGN_SYSTEM_STAGED");
        const input = readDesignSystemInputFile(staged);
        if (args.action === "render") {
            const design = renderDesignSystemInput(
                input,
                inspected.status === "canonical" ? inspected.design : null,
            );
            process.stdout.write(`${JSON.stringify({
                status: "preview",
                target,
                base_digest: inspected.status === "canonical"
                    ? designSystemDigest(inspected.design.content)
                    : null,
                ...designSystemPayload(design),
            })}\n`);
            return 0;
        }
        const approvalRunDir = optionalEnv("DESIGN_APPROVAL_RUN_DIR");
        const textApproved = optionalEnv("DESIGN_SYSTEM_TEXT_APPROVED");
        if (textApproved !== null && textApproved !== "true") {
            throw new Error("DESIGN_SYSTEM_TEXT_APPROVED must be true when provided");
        }
        const written = writeDesignSystemInput({
            target,
            input,
            ...(approvalRunDir ? {approvalRunDir} : {}),
            ...(textApproved === "true" ? {textApproved: true as const} : {}),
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
                id: requiredEnv("DESIGN_AUDIT_SCREENSHOT_ID"),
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
    if (args.cmd === "feedback") {
        const runDir = requiredEnv("DESIGN_RUN_DIR");
        const feedback = args.action === "pending"
            ? readDesignFeedbackPending(runDir)
            : readDesignFeedback(runDir);
        process.stdout.write(`${JSON.stringify({feedback})}\n`);
        return 0;
    }
    if (args.cmd === "board" && args.action === "render") {
        const runDir = requiredEnv("DESIGN_RUN_DIR");
        const output = withDesignRunTransaction(
            runDir,
            "design board render",
            () => {
                const session = readDesignSession(runDir);
                const requestedRevision = process.env["DESIGN_REVISION"]?.trim();
                const title = process.env["DESIGN_TITLE"]?.trim()
                    || `Design review: ${session.screen}`;
                if (title.includes("\0") || Buffer.byteLength(title) > 4_096) {
                    throw new Error("DESIGN_TITLE is invalid or exceeds the size limit");
                }
                const html = join(runDir, "design-board.html");
                const metadataPath = join(runDir, "design-board.json");
                const variants = session.variants.map((variant) => {
                    const imageStat = lstatSync(variant.path);
                    if (imageStat.isSymbolicLink() || !imageStat.isFile()) {
                        throw new Error("design board variant must be a regular run-local file");
                    }
                    const image = readFileSync(variant.path);
                    return {
                        label: variant.label,
                        imagePath: variant.path,
                        mimeType: variant.mimeType,
                        imageSha256: boardSha256(image),
                        imageBytes: image.byteLength,
                    };
                });
                const identity = boardRenderIdentity({
                    runId: session.runId,
                    title,
                    variants,
                });
                const existing = readStoredBoardRender(metadataPath, runDir, html);
                if (existing && existing.runId !== session.runId) {
                    throw new Error("design board identity conflict: run mismatch");
                }
                if (
                    existing
                    && existing.revision !== session.revision
                    && existing.revision !== session.revision + 1
                ) {
                    throw new Error("design board identity conflict: revision does not match the run");
                }
                if (
                    existing
                    && boardRenderIdentity(existing) === identity
                    && (!requestedRevision || Number(requestedRevision) === existing.revision)
                ) {
                    const existingPayload = validateStoredBoardHtml(existing);
                    if (!existsSync(existing.html)) {
                        writeFileAtomic(existing.html, existingPayload);
                    }
                    transitionDesignRun(runDir, "board_ready", {
                        revision: existing.revision,
                    });
                    return {
                        html: existing.html,
                        runId: existing.runId,
                        revision: existing.revision,
                        labels: existing.variants.map((variant) => variant.label),
                        capabilityToken: existing.capabilityToken,
                    };
                }
                if (existing && requestedRevision && Number(requestedRevision) === existing.revision) {
                    throw new Error("design board identity conflict: revision already exists");
                }
                if (session.status === "approved" || session.status === "review_complete") {
                    throw new Error("design board identity conflict: approved run cannot change");
                }
                const revision = requestedRevision
                    ? Number(requestedRevision)
                    : session.revision + 1;
                if (!Number.isInteger(revision) || revision !== session.revision + 1) {
                    throw new Error("DESIGN_REVISION must be the next positive run revision");
                }
                const suppliedToken = optionalEnv("DESIGN_CAPABILITY_TOKEN");
                if (suppliedToken && !DESIGN_CAPABILITY_TOKEN.test(suppliedToken)) {
                    throw new Error(
                        "DESIGN_CAPABILITY_TOKEN must contain 16 to 128 URL-safe characters",
                    );
                }
                if (existing && suppliedToken && suppliedToken !== existing.capabilityToken) {
                    throw new Error("design board identity conflict: capability token cannot change");
                }
                const token = existing?.capabilityToken ?? capabilityToken();
                const rendered = renderBoardPayload({
                    title,
                    runId: session.runId,
                    revision,
                    capabilityToken: token,
                    variants,
                });
                let shouldWriteHtml = true;
                if (existing) {
                    const previousPayload = storedBoardHtml(existing);
                    if (!existsSync(existing.html)) {
                        throw new Error("design board identity conflict: incomplete prior render");
                    }
                    const htmlStat = lstatSync(existing.html);
                    if (htmlStat.isSymbolicLink() || !htmlStat.isFile()) {
                        throw new Error("design board identity conflict: invalid board HTML path");
                    }
                    const currentHtml = readFileSync(existing.html, "utf8");
                    if (currentHtml !== previousPayload && currentHtml !== rendered.content) {
                        throw new Error("design board identity conflict: board HTML bytes changed");
                    }
                    shouldWriteHtml = currentHtml !== rendered.content;
                } else if (existsSync(html)) {
                    const htmlStat = lstatSync(html);
                    if (htmlStat.isSymbolicLink() || !htmlStat.isFile()) {
                        throw new Error("design board identity conflict: invalid orphan HTML");
                    }
                }
                if (shouldWriteHtml) {
                    writeFileAtomic(html, rendered.content);
                }
                const stored: StoredDesignBoardRender = {
                    version: 2,
                    html,
                    htmlSha256: rendered.sha256,
                    htmlBytes: rendered.bytes,
                    runId: session.runId,
                    revision,
                    title,
                    capabilityToken: token,
                    variants,
                };
                writeFileAtomic(metadataPath, serializeBoardRender(stored));
                transitionDesignRun(runDir, "board_ready", {revision});
                return {
                    html,
                    runId: session.runId,
                    revision,
                    labels: variants.map((variant) => variant.label),
                    capabilityToken: token,
                };
            },
        );
        process.stdout.write(`${JSON.stringify(output)}\n`);
        return 0;
    }
    if (args.cmd === "run" && args.action === "approve") {
        const runDir = requiredEnv("DESIGN_RUN_DIR");
        const result = withDesignRunTransaction(
            runDir,
            "design run approval",
            () => {
                const session = readDesignSession(runDir);
                const tasteEvidence = session.kind === "consultation"
                    || session.kind === "shotgun"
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
                    approvedAt: process.env["DESIGN_APPROVED_AT"]?.trim()
                        || new Date().toISOString(),
                };
                writeDesignApproval(runDir, approval);
                return {approval: readDesignApproval(runDir), tasteEvidence};
            },
        );
        if (result.tasteEvidence) {
            recordApprovedDesignTaste({
                stateRoot: stateRoot(),
                slug: slug(),
                runDir,
                evidence: result.tasteEvidence,
            });
        }
        process.stdout.write(`${JSON.stringify(result.approval)}\n`);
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
        const runDir = requiredEnv("DESIGN_RUN_DIR");
        const publication = readCurrentBoardRender(
            runDir,
            "design board publication read",
        );
        const daemon = await daemonForProject();
        const board = await publishDesignBoard({
            daemon,
            html: publication.html,
            htmlSha256: publication.htmlSha256,
            runId: publication.runId,
            revision: publication.revision,
            labels: publication.variants.map((variant) => variant.label),
            title: publication.title,
            capabilityToken: publication.capabilityToken,
        });
        process.stdout.write(`${JSON.stringify({
            ...board,
            daemonPid: daemon.pid,
            daemonPort: daemon.port,
        })}\n`);
        return 0;
    }
    if (args.cmd === "board" && args.action === "reload") {
        const runDir = requiredEnv("DESIGN_RUN_DIR");
        const publication = readCurrentBoardRender(
            runDir,
            "design board reload read",
        );
        const paths = designDaemonPaths(stateRoot(), slug());
        const state = readDesignDaemonState(paths.stateFile);
        if (state === null) {
            throw new Error("design board reload requires a running design daemon");
        }
        const daemon = {
            port: state.port,
            pid: state.pid,
            runtimeVersion: state.runtimeVersion,
            controlToken: state.controlToken,
            stateFile: paths.stateFile,
            spawned: false,
        };
        const matches = (await listDesignBoards(daemon)).filter(
            (board) => board.runId === publication.runId && board.state !== "done",
        );
        if (matches.length === 0) {
            throw new Error(`active design board not found for run ${publication.runId}`);
        }
        if (matches.length > 1) {
            throw new Error(`active design board is ambiguous for run ${publication.runId}`);
        }
        const current = matches[0]!;
        if (
            publication.revision < 2
            || (
                current.revision !== publication.revision - 1
                && current.revision !== publication.revision
            )
        ) {
            throw new Error("design board reload revision does not follow the active board");
        }
        const result = await reloadDesignBoard({
            daemon,
            board: {
                id: current.id,
                url: `http://127.0.0.1:${state.port}/boards/${current.id}/`,
                token: publication.capabilityToken,
                revision: current.revision,
                sourceDir: runDir,
                runId: publication.runId,
            },
            html: publication.html,
            htmlSha256: publication.htmlSha256,
            revision: publication.revision - 1,
        });
        process.stdout.write(`${JSON.stringify({
            ...result,
            boardId: current.id,
            runId: publication.runId,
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
        const boards = await listDesignBoards({
            port: state.port,
            pid: state.pid,
            runtimeVersion: state.runtimeVersion,
            controlToken: state.controlToken,
            stateFile: paths.stateFile,
            spawned: false,
        });
        process.stdout.write(`${JSON.stringify({boards})}\n`);
        return 0;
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
