#!/usr/bin/env bun
/**
 * @fileoverview 管理设计运行、产物、审计与设计看板守护进程
 */
import {spawn} from "node:child_process";
import {existsSync, lstatSync, readFileSync, readdirSync, realpathSync} from "node:fs";
import {basename, dirname, isAbsolute, join, resolve} from "node:path";

import {collaborationPaths, paraxStateRoot, safeSlug} from "../lib/project-settings.ts";

import {deriveSlug} from "./parax-slug.ts";
import {snapshotDurablePlan} from "./parax-plan.ts";
import {execCodexImagegenToStdout} from "./parax-codex.ts";
import {codexAnalysis} from "./parax-visual-compare.ts";
import {normalizeAnalysis, resultStatus} from "../lib/design-visual-comparison.ts";
import {
    createDesignRun,
    listDesignRuns,
    readDesignApproval,
    readDesignFeedback,
    writeDesignApproval,
    DESIGN_INPUT_TYPES,
    DESIGN_RUN_KINDS,
    type DesignInputType,
    type DesignRunKind,
} from "../lib/design-artifact.ts";
import {
    inspectDesignSystem,
    readDesignSystemInputFile,
    renderDesignSystemInput,
    writeDesignSystemInput,
    type ParsedDesignSystem,
} from "../lib/design-system-artifact.ts";
import {
    listFinalizedDesigns,
    prepareFinalizedDesign,
    readFinalizedDesign,
    writeFinalizedDesign,
} from "../lib/design-finalized.ts";
import {
    createDesignReport,
    readDesignReport,
    writeDesignReportSection,
    writeDesignReportFinding,
    writeDesignReportScores,
    readDesignBaseline,
    writeDesignBaseline,
    finalizeDesignReport,
    designTestBootstrapMarker,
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
import {readDesignTasteProfile, recordDesignTaste} from "../lib/design-taste.ts";
import {writeFileAtomic} from "../lib/file-transaction.ts";

// 设计 CLI 支持的子命令
export const DESIGN_SUBCOMMANDS = [
    "run",
    "imagegen",
    "compare",
    "verify",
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
    | {cmd: "run"; action: "create" | "list" | "show"}
    | {cmd: "imagegen"; brief: string; output: string}
    | {cmd: "compare"; images: string[]; output: string; serve: boolean}
    | {cmd: "verify"; mockup: string; screenshot: string}
    | {cmd: "feedback"}
    | {cmd: "approval"; action: "list"}
    | {cmd: "approval"; action: "read"; designDir: string}
    | {cmd: "approval"; action: "write"; designDir: string; input: string}
    | {cmd: "board"; action: "list"}
    | {cmd: "board"; action: "reload"; open?: string}
    | {cmd: "system"; action: "check" | "render" | "write"}
    | {cmd: "finalized"; action: "list"}
    | {cmd: "finalized"; action: "prepare"; screen: string}
    | {cmd: "finalized"; action: "read"; designDir: string}
    | {cmd: "finalized"; action: "write"; designDir: string; input: string; stagedPath: string}
    | {cmd: "audit"; action: "bootstrap-status" | "bootstrap-decline"}
    | {cmd: "audit"; action: "report-create"; input: string}
    | {cmd: "audit"; action: "report-read" | "report-finalize" | "baseline-write"; reportPath: string}
    | {cmd: "audit"; action: "baseline-read"; baselinePath: string}
    | {cmd: "audit"; action: "report-section" | "report-finding" | "report-scores"; reportPath: string; target: string; input: string}
    | {cmd: "taste"; action: "show"}
    | {cmd: "taste"; action: "approved" | "rejected"; variant: string; reason?: string}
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
            && action !== "list"
            && action !== "show"
        ) {
            return {ok: false, error: "run requires create, list, or show"};
        }
        return {ok: true, value: {cmd, action}};
    }
    if (cmd === "imagegen") {
        const brief = flag(argv, "--brief");
        const output = flag(argv, "--output");
        if (!brief.trim() || !output || brief.startsWith("--") || output.startsWith("--") || argv.length !== 5) {
            return {ok: false, error: "imagegen requires --brief <text> --output <path>"};
        }
        return {ok: true, value: {cmd, brief, output}};
    }
    if (cmd === "verify") {
        const mockup = flag(argv, "--mockup");
        const screenshot = flag(argv, "--screenshot");
        if (!mockup || !screenshot || mockup.startsWith("--") || screenshot.startsWith("--") || argv.length !== 5) {
            return {ok: false, error: "verify requires --mockup <path> --screenshot <path>"};
        }
        return {ok: true, value: {cmd, mockup, screenshot}};
    }
    if (cmd === "compare") {
        const images = flag(argv, "--images");
        const output = flag(argv, "--output");
        const serve = argv.includes("--serve");
        if (!images || !output || images.startsWith("--") || output.startsWith("--") || argv.length !== (serve ? 6 : 5)) {
            return {ok: false, error: "compare requires --images <paths> --output <path> [--serve]"};
        }
        return {ok: true, value: {cmd, images: images.split(","), output, serve}};
    }
    if (cmd === "feedback") {
        if (argv[1] !== "read" || argv.length !== 4) {
            return {ok: false, error: "feedback requires read <design-dir> <board-id>"};
        }
        return {ok: true, value: {cmd}};
    }
    if (cmd === "approval") {
        if (argv[1] === "list" && argv.length === 2) {
            return {ok: true, value: {cmd, action: "list"}};
        }
        const designDir = argv[2] ?? "";
        if (argv[1] === "read" && designDir && argv.length === 3) {
            return {ok: true, value: {cmd, action: "read", designDir}};
        }
        if (argv[1] === "write" && designDir && argv[3] && argv.length === 4) {
            return {ok: true, value: {cmd, action: "write", designDir, input: argv[3]}};
        }
        return {ok: false, error: "approval requires read <design-dir> or write <design-dir> <input.json>"};
    }
    if (cmd === "board") {
        const action = argv[1] ?? "";
        if (action === "list" && argv.length === 2) {
            return {ok: true, value: {cmd, action}};
        }
        if (action === "reload" && argv[2] && argv[3]) {
            if (argv.length === 4) {
                return {ok: true, value: {cmd, action}};
            }
            if (argv.length === 6 && argv[4] === "--open" && argv[5]?.trim()) {
                return {ok: true, value: {cmd, action, open: argv[5]}};
            }
        }
        return {ok: false, error: "board requires reload <design-dir> <board-id> [--open <board-url>] or list"};
    }
    if (cmd === "system") {
        const action = argv[1] ?? "";
        if (action !== "check" && action !== "render" && action !== "write") {
            return {ok: false, error: "system requires check, render, or write"};
        }
        return {ok: true, value: {cmd, action}};
    }
    if (cmd === "finalized") {
        const action = argv[1];
        if (action === "list" && argv.length === 2) {
            return {ok: true, value: {cmd, action}};
        }
        if (action === "prepare" && argv.length === 3 && argv[2]) {
            return {ok: true, value: {cmd, action, screen: argv[2]}};
        }
        if (action === "read" && argv.length === 3 && argv[2]) {
            return {ok: true, value: {cmd, action, designDir: argv[2]}};
        }
        if (action === "write" && argv.length === 5 && argv[2] && argv[3] && argv[4]) {
            return {ok: true, value: {cmd, action, designDir: argv[2], input: argv[3], stagedPath: argv[4]}};
        }
        return {ok: false, error: "finalized requires list, prepare <screen>, read <design-dir>, or write <design-dir> <input.json> <staged-output>"};
    }
    if (cmd === "audit") {
        const action = argv[1] ?? "";
        if ((action === "bootstrap-status" || action === "bootstrap-decline") && argv.length === 2) {
            return {ok: true, value: {cmd, action}};
        }
        if (action === "report-create" && argv.length === 3 && argv[2]) {
            return {ok: true, value: {cmd, action, input: argv[2]}};
        }
        if ((action === "report-read" || action === "report-finalize" || action === "baseline-write") && argv.length === 3 && argv[2]) {
            return {ok: true, value: {cmd, action, reportPath: argv[2]}};
        }
        if (action === "baseline-read" && argv.length === 3 && argv[2]) {
            return {ok: true, value: {cmd, action, baselinePath: argv[2]}};
        }
        if ((action === "report-section" || action === "report-finding" || action === "report-scores")
            && argv.length === 5 && argv[2] && argv[3] && argv[4]) {
            return {ok: true, value: {cmd, action, reportPath: argv[2], target: argv[3], input: argv[4]}};
        }
        return {ok: false, error: "audit requires report-create|read|section|finding|scores|finalize or baseline-read|write with exact arguments"};
    }
    if (cmd === "taste") {
        const action = argv[1];
        if (action === "show" && argv.length === 2) {
            return {ok: true, value: {cmd, action}};
        }
        if ((action === "approved" || action === "rejected") && argv[2] && !argv[2].startsWith("--")) {
            if (argv.length === 3) {
                return {ok: true, value: {cmd, action, variant: argv[2]}};
            }
            if (argv.length === 5 && argv[3] === "--reason" && argv[4]?.trim()) {
                return {ok: true, value: {cmd, action, variant: argv[2], reason: argv[4]}};
            }
        }
        return {ok: false, error: "taste requires show or approved|rejected <variant-path> [--reason <text>]"};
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
    return paraxStateRoot();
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
 * 读取报告命令提交的 JSON 语义输入
 * @param path 输入文件路径
 */
function reportInput(path: string): unknown {
    return JSON.parse(new TextDecoder("utf-8", {fatal: true}).decode(readFileSync(resolve(path))));
}

/**
 * 限制报告操作到当前项目的固定日期目录
 * @param path 报告或基线文件路径
 * @param name 该操作要求的文件名
 */
function checkProjectReport(path: string, name: "report" | "baseline"): void {
    const designs = join(stateRoot(), "projects", safeSlug(slug()), "designs");
    if (!isAbsolute(path) || resolve(path) !== path || dirname(dirname(path)) !== designs
        || !/^design-audit-\d{8}$/.test(basename(dirname(path)))
        || (name === "baseline" ? basename(path) !== "design-baseline.json"
            : !/^design-audit-[a-zA-Z0-9._-]+\.md$/.test(basename(path)))) {
        throw new Error("audit report requires an exact file in the current project's dated design directory");
    }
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
 * 打开看板地址并报告浏览器命令的实际结果
 * @param url 已成功发布或重新加载的准确看板地址
 */
async function openDesignBoard(url: string): Promise<void> {
    try {
        await new Promise<void>((resolve, reject) => {
            const opener = process.platform === "darwin" ? "open" : "xdg-open";
            const child = spawn(opener, [url], {stdio: ["ignore", "ignore", "pipe"], detached: true});
            let stderr = "";
            child.stderr!.setEncoding("utf8");
            child.stderr!.on("data", (text: string) => {
                stderr += text;
            });
            child.once("error", reject);
            child.once("close", (code, signal) => {
                if (code === 0) {
                    resolve();
                } else {
                    reject(new Error(`${opener} exited with ${signal ?? code}: ${stderr.trim()}`));
                }
            });
            child.unref();
        });
        process.stderr.write(`BROWSER_OPENED: ${url}\n`);
    } catch (error) {
        process.stderr.write(`Cannot open browser: ${(error as Error).message}\nOpen this URL in your browser: ${url}\n`);
    }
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
        if (args.action === "list") {
            const root = join(stateRoot(), "projects", safeSlug(slug()), "designs");
            const approvals = existsSync(root) ? readdirSync(root, {withFileTypes: true})
                .filter((entry) => entry.isDirectory() && /^[a-z0-9]+(?:-[a-z0-9]+)*-\d{8}$/.test(entry.name))
                .map((entry) => join(root, entry.name))
                .filter((designDir) => existsSync(join(designDir, "approved.json")))
                .sort()
                .map((designDir) => ({designDir, approval: readDesignApproval(designDir)})) : [];
            process.stdout.write(`${JSON.stringify({approvals})}\n`);
            return 0;
        }
        if (dirname(args.designDir) !== join(stateRoot(), "projects", slug(), "designs")
            || !/^[a-z0-9]+(?:-[a-z0-9]+)*-\d{8}$/.test(basename(args.designDir))) {
            throw new Error("approval requires the exact project design directory");
        }
        if (args.action === "read") {
            process.stdout.write(`${JSON.stringify(readDesignApproval(args.designDir))}\n`);
            return 0;
        }
        const input = resolve(args.input);
        const managedDir = join(stateRoot(), "tmp");
        if (dirname(input) !== managedDir || !input.endsWith(".json")
            || !lstatSync(input).isFile()
            || dirname(realpathSync(input)) !== realpathSync(managedDir)) {
            throw new Error("approval input must be a JSON file in the managed temporary directory");
        }
        const value: unknown = JSON.parse(new TextDecoder("utf-8", {fatal: true}).decode(readFileSync(input)));
        const branch = Bun.spawnSync(["git", "branch", "--show-current"], {
            cwd: repositoryRoot(), stdout: "pipe", stderr: "pipe",
        });
        if (branch.exitCode !== 0) {
            throw new Error(`cannot read current branch: ${branch.stderr.toString().trim()}`);
        }
        const approval = writeDesignApproval(args.designDir, value, branch.stdout.toString().trim());
        process.stdout.write(`${JSON.stringify(approval)}\n`);
        return 0;
    }
    if (args.cmd === "taste") {
        if (args.action === "show") {
            process.stdout.write(`${JSON.stringify(readDesignTasteProfile(stateRoot(), slug()))}\n`);
        } else {
            const result = recordDesignTaste({stateRoot: stateRoot(), slug: slug(), action: args.action, variant: args.variant, reason: args.reason});
            for (const conflict of result.conflicts) {
                process.stderr.write(`NOTE: ${conflict}\n`);
            }
            process.stdout.write(`${JSON.stringify(result)}\n`);
        }
        return 0;
    }
    if (args.cmd === "run" && args.action === "create") {
        const plan = optionalEnv("DESIGN_PLAN");
        const kindValue = requiredEnv("DESIGN_KIND");
        const inputTypeValue = requiredEnv("DESIGN_INPUT_TYPE");
        const inputValue = requiredEnv("DESIGN_INPUT_VALUE");
        if (!DESIGN_RUN_KINDS.includes(kindValue as DesignRunKind)) {
            throw new Error(`DESIGN_KIND must be ${DESIGN_RUN_KINDS.join(" | ")}`);
        }
        if (!DESIGN_INPUT_TYPES.includes(inputTypeValue as DesignInputType)) {
            throw new Error(`DESIGN_INPUT_TYPE must be ${DESIGN_INPUT_TYPES.join(" | ")}`);
        }
        const created = createDesignRun({
            stateRoot: stateRoot(),
            slug: slug(),
            screen: requiredEnv("DESIGN_SCREEN"),
            branch: requiredEnv("DESIGN_BRANCH"),
            plan,
            kind: kindValue as DesignRunKind,
            input: {type: inputTypeValue as DesignInputType, value: inputValue},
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
        });
        process.stdout.write(`${JSON.stringify(written)}\n`);
        return 0;
    }
    if (args.cmd === "finalized") {
        if (args.action === "list") {
            process.stdout.write(`${JSON.stringify({finalized: listFinalizedDesigns(stateRoot(), slug())})}\n`);
            return 0;
        }
        if (args.action === "prepare") {
            process.stdout.write(`${JSON.stringify({designDir: prepareFinalizedDesign(stateRoot(), slug(), args.screen)})}\n`);
            return 0;
        }
        if (dirname(args.designDir) !== join(stateRoot(), "projects", safeSlug(slug()), "designs")) {
            throw new Error("finalized requires the exact project design directory");
        }
        if (args.action === "read") {
            process.stdout.write(`${JSON.stringify(readFinalizedDesign(args.designDir))}\n`);
            return 0;
        }
        const input: unknown = JSON.parse(new TextDecoder("utf-8", {fatal: true}).decode(readFileSync(resolve(args.input))));
        if (typeof input === "object" && input !== null && "source_plan" in input && typeof input.source_plan === "string") {
            snapshotDurablePlan(input.source_plan);
        }
        const branch = Bun.spawnSync(["git", "branch", "--show-current"], {cwd: repositoryRoot(), stdout: "pipe", stderr: "pipe"});
        if (branch.exitCode !== 0) {
            throw new Error(`cannot read current branch: ${branch.stderr.toString().trim()}`);
        }
        const written = writeFinalizedDesign({designDir: args.designDir, input, stagedPath: resolve(args.stagedPath), branch: branch.stdout.toString().trim()});
        process.stdout.write(`${JSON.stringify(written)}\n`);
        return 0;
    }
    if (args.cmd === "audit" && (args.action === "bootstrap-status" || args.action === "bootstrap-decline")) {
        process.stdout.write(`${JSON.stringify(designTestBootstrapMarker(stateRoot(), slug(), args.action === "bootstrap-decline"))}\n`);
        return 0;
    }
    if (args.cmd === "audit" && args.action === "report-create") {
        process.stdout.write(`${JSON.stringify(createDesignReport(stateRoot(), slug(), reportInput(args.input)))}\n`);
        return 0;
    }
    if (args.cmd === "audit" && args.action === "baseline-read") {
        checkProjectReport(args.baselinePath, "baseline");
        process.stdout.write(`${JSON.stringify(readDesignBaseline(args.baselinePath))}\n`);
        return 0;
    }
    if (args.cmd === "audit" && "reportPath" in args) {
        checkProjectReport(args.reportPath, "report");
        let result: unknown;
        if (args.action === "report-read") {
            result = readDesignReport(args.reportPath);
        } else if (args.action === "report-section") {
            result = writeDesignReportSection(args.reportPath, args.target, reportInput(args.input));
        } else if (args.action === "report-finding") {
            result = writeDesignReportFinding(args.reportPath, args.target, reportInput(args.input));
        } else if (args.action === "report-scores") {
            result = writeDesignReportScores(args.reportPath, args.target, reportInput(args.input));
        } else if (args.action === "baseline-write") {
            result = writeDesignBaseline(args.reportPath);
        } else {
            const user = Bun.spawnSync(["git", "config", "user.name"], {cwd: repositoryRoot(), stdout: "pipe", stderr: "pipe"});
            const branch = Bun.spawnSync(["git", "branch", "--show-current"], {cwd: repositoryRoot(), stdout: "pipe", stderr: "pipe"});
            if (user.exitCode !== 0 || branch.exitCode !== 0 || !user.stdout.toString().trim() || !branch.stdout.toString().trim()) {
                throw new Error("audit report finalization requires the actual Git user and branch");
            }
            result = finalizeDesignReport(args.reportPath, user.stdout.toString().trim(), branch.stdout.toString().trim());
        }
        process.stdout.write(`${JSON.stringify(result)}\n`);
        return 0;
    }
    if (args.cmd === "feedback") {
        process.stdout.write(`${JSON.stringify(readDesignFeedback(argv[2]!, argv[3]!))}\n`);
        return 0;
    }
    if (args.cmd === "imagegen") {
        return execCodexImagegenToStdout(args.brief, args.output, repositoryRoot());
    }
    if (args.cmd === "verify") {
        const mockup = resolve(args.mockup);
        const screenshot = resolve(args.screenshot);
        readFileSync(mockup);
        readFileSync(screenshot);
        const compared = codexAnalysis(mockup, screenshot);
        if (!compared.analysis) {
            throw new Error(`visual verification unavailable: ${compared.reason}`);
        }
        const diff = normalizeAnalysis(compared.analysis);
        process.stdout.write(`${JSON.stringify({pass: resultStatus(diff) === "PASS", matchScore: diff.matchScore, diff})}\n`);
        return 0;
    }
    if (args.cmd === "compare") {
        const designDir = dirname(args.output);
        if (!isAbsolute(args.output) || args.output !== resolve(args.output)
            || basename(args.output) !== "design-board.html"
            || dirname(designDir) !== join(stateRoot(), "projects", slug(), "designs")
            || !/^[a-z0-9]+(?:-[a-z0-9]+)*-\d{8}$/.test(basename(designDir))
            || args.images.some((image) => image !== resolve(image) || dirname(image) !== designDir)) {
            throw new Error("compare requires exact image paths and design-board.html in one design directory");
        }
        writeFileAtomic(args.output, generateDesignBoardHtml(args.images));
        process.stdout.write(`${JSON.stringify({outputPath: args.output, variants: args.images.length})}\n`);
        if (args.serve) {
            const daemon = await daemonForProject();
            process.stderr.write(`${daemon.spawned ? "DAEMON_STARTED" : "DAEMON_ATTACHED"} port=${daemon.port} version=${daemon.version}\n`);
            const board = await publishDesignBoard({daemon, html: args.output});
            process.stderr.write(`BOARD_PUBLISHED: ${board.url}\nBOARD_URL: ${board.url}\nSERVE_STARTED: port=${daemon.port} html=${args.output}\n`);
            process.stdout.write(`${JSON.stringify(board)}\n`);
            await openDesignBoard(board.url);
        }
        return 0;
    }
    if (args.cmd === "daemon-run") {
        startDesignDaemon({
            stateFile: args.stateFile,
            runtimeVersion: args.runtimeVersion,
            idleMs: Number(process.env["PARAX_DESIGN_DAEMON_IDLE_MS"]) || undefined,
            checkMs: Number(process.env["PARAX_DESIGN_DAEMON_CHECK_MS"]) || undefined,
            maxBoards: Number(process.env["PARAX_DESIGN_DAEMON_MAX_BOARDS"]) || undefined,
            logPath: process.env["PARAX_DESIGN_DAEMON_LOG"],
            /**
             * 延迟退出设计守护进程
             * @param code 进程退出码
             */
            onExit: (code) => setTimeout(() => process.exit(code), 25),
        });
        return 0;
    }
    const paths = designDaemonPaths(stateRoot(), slug());
    const state = readDesignDaemonState(paths.stateFile);
    const daemon = state === null ? null : {
        port: state.port,
        pid: state.pid,
        version: state.version,
        stateFile: paths.stateFile,
        spawned: false,
    };
    if (args.cmd === "board" && args.action === "reload") {
        if (daemon === null) {
            throw new Error("design board reload requires a running design daemon");
        }
        const designDir = argv[2]!;
        const id = argv[3]!;
        const board = {id, url: args.open ?? `http://127.0.0.1:${daemon.port}/boards/${id}/`, sourceDir: designDir};
        const result = await reloadDesignBoard({daemon, board, html: join(designDir, "design-board.html")});
        process.stdout.write(`${JSON.stringify(result)}\n`);
        if (args.open) {
            await openDesignBoard(args.open);
        }
        return 0;
    }
    if (args.cmd === "board" && args.action === "list") {
        const boards = daemon === null ? [] : await listDesignBoards(daemon);
        process.stdout.write(`${JSON.stringify({boards})}\n`);
        return 0;
    }
    if (args.cmd !== "daemon") {
        throw new Error("unreachable design command");
    }
    if (daemon === null) {
        if (args.action === "status") {
            process.stdout.write('{"running":false}\n');
        } else {
            process.stdout.write('{"stopped":false,"running":false}\n');
        }
        return 0;
    }
    if (args.action === "status") {
        process.stdout.write(`${JSON.stringify({running: true, ...await designDaemonStatus(daemon)})}\n`);
        return 0;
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
