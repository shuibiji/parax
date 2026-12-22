#!/usr/bin/env bun
/**
 * @fileoverview 管理产物、审计与设计看板守护进程
 */
import {spawn} from "node:child_process";
import {lstatSync, readFileSync, realpathSync} from "node:fs";
import {userInfo} from "node:os";
import {basename, dirname, isAbsolute, join, resolve, sep} from "node:path";

import {
    collaborationPaths,
    paraxStateRoot,
    readProjectNoTestBootstrap,
    safeSlug,
    setProjectNoTestBootstrap,
} from "../lib/config/settings.ts";

import {assertAbsoluteStateRoot, deriveSlug} from "./parax-slug.ts";
import {readImageMetadata} from "../lib/image-metadata.ts";
import {execCodexImagegenToStdout} from "./parax-codex.ts";
import {codexAnalysis} from "./parax-visual-compare.ts";
import {normalizeAnalysis, resultStatus} from "../lib/artifacts/qa-visual-comparison.ts";
import {
    clearPendingFeedback,
    listDesignApprovals,
    readDesignApproval,
    readDesignFeedback,
    writeDesignApproval,
} from "../lib/design/design-artifact.ts";
import {
    inspectDesignSystem,
    readDesignSystemInputFile,
    renderDesignSystemInput,
    writeDesignSystemInput,
    type ParsedDesignSystem,
} from "../lib/design/design-system-artifact.ts";
import {
    listFinalizedDesigns,
    prepareFinalizedDesign,
    readFinalizedDesign,
    writeFinalizedDesign,
} from "../lib/design/design-finalized.ts";
import {
    createDesignReport,
    readDesignReport,
    writeDesignReportSection,
    writeDesignReportFinding,
    writeDesignReportScores,
    readDesignBaseline,
    writeDesignBaseline,
    finalizeDesignReport,
    listDesignBaselines,
} from "../lib/design/design-audit.ts";
import {generateDesignBoardHtml} from "../lib/design/design-board.ts";
import {
    designDaemonStatus,
    ensureDesignDaemon,
    listDesignBoards,
    publishDesignBoard,
    reloadDesignBoard,
    stopDesignDaemon,
} from "../lib/design/design-daemon-client.ts";
import {startDesignDaemon} from "../lib/design/design-daemon.ts";
import {designDaemonPaths, isProcessAlive, readDesignDaemonState} from "../lib/design/design-daemon-state.ts";
import {readDesignTasteProfile, recordDesignTaste} from "../lib/design/design-taste.ts";
import {writeFileAtomic} from "../lib/atomic-file.ts";

// 设计 CLI 支持的子命令
const DESIGN_SUBCOMMANDS = [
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
    | {cmd: "imagegen"; brief: string; output: string}
    | {cmd: "compare"; images: string[]; output: string; serve: boolean}
    | {cmd: "verify"; mockup: string; screenshot: string}
    | {cmd: "feedback"; action: "read" | "clear-pending"}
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
    | {cmd: "audit"; action: "bootstrap-status" | "bootstrap-decline" | "bootstrap-clear" | "baseline-list"}
    | {cmd: "audit"; action: "report-create"; input: string}
    | {cmd: "audit"; action: "report-read" | "report-finalize" | "baseline-write"; reportPath: string}
    | {cmd: "audit"; action: "baseline-read"; baselinePath: string}
    | {cmd: "audit"; action: "report-section" | "report-finding" | "report-scores"; reportPath: string; target: string; input: string}
    | {cmd: "taste"; action: "show"}
    | {cmd: "taste"; action: "approved" | "rejected"; variant: string; reason?: string}
    | {cmd: "daemon"; action: "status" | "stop"; force: boolean}
    | {cmd: "daemon-run"; stateFile: string; runtimeVersion: string};

// 设计 CLI 参数解析结果
type DesignArgvResult =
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
        if ((argv[1] !== "read" && argv[1] !== "clear-pending") || argv.length !== 4) {
            return {ok: false, error: "feedback requires read or clear-pending <design-dir> <board-id>"};
        }
        return {ok: true, value: {cmd, action: argv[1]}};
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
        return {ok: false, error: "approval requires list, read <design-dir> or write <design-dir> <input.json>"};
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
        if (argv.length !== 2 || (action !== "check" && action !== "render" && action !== "write")) {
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
        return {
            ok: false,
            error: "finalized requires list, prepare <screen>, read <design-dir>, or write <design-dir> <input.json> <staged-output>",
        };
    }
    if (cmd === "audit") {
        const action = argv[1] ?? "";
        if (
            (action === "bootstrap-status" || action === "bootstrap-decline" || action === "bootstrap-clear" || action === "baseline-list")
            && argv.length === 2
        ) {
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
        return {
            ok: false,
            error: "audit requires report-create|read|section|finding|scores|finalize or baseline-list|read|write"
                + " or bootstrap-status|decline|clear with exact arguments",
        };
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
        if (
            (action !== "status" && action !== "stop")
            || (argv.length > 2 && !(action === "stop" && argv.length === 3 && argv[2] === "--force"))
        ) {
            return {ok: false, error: "daemon requires status or stop"};
        }
        return {ok: true, value: {cmd, action, force: argv.includes("--force")}};
    }
    const stateFile = flag(argv, "--state-file");
    const version = flag(argv, "--runtime-version");
    if (!stateFile || !version) {
        return {ok: false, error: "daemon-run requires --state-file and --runtime-version"};
    }
    return {ok: true, value: {cmd: "daemon-run", stateFile, runtimeVersion: version}};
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
    return safeSlug(process.env.PARAX_PROJECT_SLUG?.trim() || process.env.SLUG?.trim() || deriveSlug(process.cwd(), false));
}

/**
 * 定位仓库根目录，回退到当前目录时保留 Git 错误
 */
function repositoryRoot() {
    const result = Bun.spawnSync(["git", "rev-parse", "--show-toplevel"], {
        stdout: "pipe",
        stderr: "pipe",
        env: {...process.env, LC_ALL: "C"},
    });
    if (result.exitCode === 0) {
        return {cwd: resolve(result.stdout.toString().trim()), error: null};
    }
    return {cwd: resolve(process.cwd()), error: result.stderr.toString().trim()};
}

/**
 * 读取当前分支，分离头指针时使用 HEAD
 * @param allowNonGit 是否允许在非 Git 目录用 HEAD 发布审计索引
 */
function currentBranch(allowNonGit = false): string {
    const {cwd, error} = repositoryRoot();
    if (error !== null) {
        if (allowNonGit && /^(?:fatal: )?not a git repository(?: \(|$)/.test(error)) {
            return "HEAD";
        }
        throw new Error(`cannot read current branch: ${error}`);
    }
    const branch = Bun.spawnSync(["git", "branch", "--show-current"], {
        cwd, stdout: "pipe", stderr: "pipe",
    });
    if (branch.exitCode !== 0) {
        throw new Error(`cannot read current branch: ${branch.stderr.toString().trim()}`);
    }
    return branch.stdout.toString().trim() || "HEAD";
}

/**
 * 返回当前设计系统产物路径
 * @returns 当前项目根目录的设计系统路径
 */
function designSystemTarget(): string {
    return collaborationPaths(repositoryRoot().cwd, slug()).designSystem;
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
 * 核对设计产物所在的项目和日期目录
 * @param dir 当前操作的目录
 */
function checkProjectDesignDir(dir: string): void {
    if (dirname(dir) !== join(stateRoot(), "projects", slug(), "designs") || resolve(dir) !== dir
        || !/^[a-z0-9]+(?:-[a-z0-9]+)*-\d{8}$/.test(basename(dir))) {
        throw new Error("expected the exact project design directory");
    }
}

/**
 * 限制报告操作到当前项目的固定日期目录
 * @param path 主报告路径
 */
function checkProjectReport(path: string): void {
    checkProjectDesignDir(dirname(path));
    if (resolve(path) !== path
        || !/^design-audit-\d{8}$/.test(basename(dirname(path)))
        || !/^design-audit-[a-zA-Z0-9._-]+\.md$/.test(basename(path))) {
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
        await new Promise<void>((done, reject) => {
            let opener = "xdg-open";
            if (process.platform === "win32") {
                opener = "cmd";
            } else if (process.platform === "darwin") {
                opener = "open";
            }
            const args = process.platform === "win32" ? ["/c", "start", '""', url] : [url];
            const child = spawn(opener, args, {stdio: ["ignore", "ignore", "pipe"], detached: true,
                windowsVerbatimArguments: process.platform === "win32"});
            let diagnostic = "";
            child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
                diagnostic += chunk;
            });
            child.once("error", reject);
            child.once("exit", (code, signal) => {
                child.stderr.destroy();
                if (code === 0) {
                    done();
                } else {
                    reject(new Error(`${opener} exited with ${signal ?? code}: ${diagnostic.trim()}`));
                }
            });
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
    assertAbsoluteStateRoot();
    const args = parsed.value;
    if (args.cmd === "approval") {
        if (args.action === "list") {
            const approvals = listDesignApprovals(stateRoot(), slug());
            process.stdout.write(`${JSON.stringify({approvals})}\n`);
            return 0;
        }
        checkProjectDesignDir(args.designDir);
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
        const approval = writeDesignApproval(args.designDir, value, currentBranch());
        process.stdout.write(`${JSON.stringify(approval)}\n`);
        return 0;
    }
    if (args.cmd === "taste") {
        if (args.action === "show") {
            process.stdout.write(`${JSON.stringify(readDesignTasteProfile(stateRoot(), slug()))}\n`);
        } else {
            const result = recordDesignTaste({
                stateRoot: stateRoot(),
                slug: slug(),
                action: args.action,
                variant: args.variant,
                reason: args.reason,
            });
            for (const conflict of result.conflicts) {
                process.stderr.write(`NOTE: ${conflict}\n`);
            }
            process.stdout.write(`${JSON.stringify(result)}\n`);
        }
        return 0;
    }
    if (args.cmd === "system") {
        const target = designSystemTarget();
        const inspected = args.action === "write" ? null : inspectDesignSystem(target);
        if (inspected?.status === "invalid") {
            throw new Error(`invalid DESIGN.md: ${inspected.errors.join("; ")}`);
        }
        if (args.action === "check" && inspected) {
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
        if (args.action === "render" && inspected) {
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
        if (approvalRunDir) {
            checkProjectDesignDir(approvalRunDir);
        }
        const textApproved = optionalEnv("DESIGN_SYSTEM_TEXT_APPROVED");
        if (textApproved !== null && textApproved !== "true") {
            throw new Error("DESIGN_SYSTEM_TEXT_APPROVED must be true when provided");
        }
        const written = writeDesignSystemInput({
            target,
            input,
            ...(approvalRunDir ? {approvalRunDir} : {}),
            ...(textApproved === "true" ? {textApproved: true} : {}),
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
        checkProjectDesignDir(args.designDir);
        if (args.action === "read") {
            process.stdout.write(`${JSON.stringify(readFinalizedDesign(args.designDir))}\n`);
            return 0;
        }
        const input: unknown = JSON.parse(new TextDecoder("utf-8", {fatal: true}).decode(readFileSync(resolve(args.input))));
        const written = writeFinalizedDesign({
            designDir: args.designDir,
            input,
            stagedPath: resolve(args.stagedPath),
            branch: currentBranch(),
        });
        process.stdout.write(`${JSON.stringify(written)}\n`);
        return 0;
    }
    if (args.cmd === "audit" && args.action === "baseline-list") {
        process.stdout.write(`${JSON.stringify({baselines: listDesignBaselines(stateRoot(), slug())})}\n`);
        return 0;
    }
    if (args.cmd === "audit" && args.action.startsWith("bootstrap-")) {
        const project = slug();
        const declined = args.action === "bootstrap-status" ? readProjectNoTestBootstrap(project) : args.action === "bootstrap-decline";
        if (args.action === "bootstrap-decline" || (args.action === "bootstrap-clear" && readProjectNoTestBootstrap(project))) {
            setProjectNoTestBootstrap(project, declined);
        }
        process.stdout.write(`${JSON.stringify({declined})}\n`);
        return 0;
    }
    if (args.cmd === "audit" && args.action === "report-create") {
        process.stdout.write(`${JSON.stringify(createDesignReport(stateRoot(), slug(), reportInput(args.input)))}\n`);
        return 0;
    }
    if (args.cmd === "audit" && args.action === "baseline-read") {
        if (!resolve(args.baselinePath).startsWith(join(stateRoot(), "projects", slug(), "designs") + sep)) {
            throw new Error("audit baseline requires an exact file in the current project's designs directory");
        }
        process.stdout.write(`${JSON.stringify(readDesignBaseline(args.baselinePath))}\n`);
        return 0;
    }
    if (args.cmd === "audit" && "reportPath" in args) {
        checkProjectReport(args.reportPath);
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
            result = finalizeDesignReport(args.reportPath, userInfo().username, currentBranch(true));
        }
        process.stdout.write(`${JSON.stringify(result)}\n`);
        return 0;
    }
    if (args.cmd === "feedback") {
        checkProjectDesignDir(argv[2]!);
        const result = args.action === "read"
            ? readDesignFeedback(argv[2]!, argv[3]!)
            : {cleared: clearPendingFeedback(argv[2]!, argv[3]!)};
        process.stdout.write(`${JSON.stringify(result)}\n`);
        return 0;
    }
    if (args.cmd === "imagegen") {
        return execCodexImagegenToStdout(args.brief, args.output, repositoryRoot().cwd);
    }
    if (args.cmd === "verify") {
        const mockup = resolve(args.mockup);
        const screenshot = resolve(args.screenshot);
        for (const path of [mockup, screenshot]) {
            if (readImageMetadata(path).mimeType !== "image/png") {
                throw new Error(`verify requires a PNG: ${path}`);
            }
        }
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
        checkProjectDesignDir(designDir);
        if (!isAbsolute(args.output) || args.output !== resolve(args.output)
            || basename(args.output) !== "design-board.html"
            || args.images.some((image) => image !== resolve(image) || dirname(image) !== designDir)) {
            throw new Error("compare requires exact image paths and design-board.html in one design directory");
        }
        writeFileAtomic(args.output, generateDesignBoardHtml(args.images));
        process.stdout.write(`${JSON.stringify({outputPath: args.output, variants: args.images.length})}\n`);
        if (args.serve) {
            const daemon = await daemonForProject();
            process.stderr.write(
                `${daemon.spawned ? "DAEMON_STARTED" : "DAEMON_ATTACHED"} port=${daemon.port} version=${daemon.version}\n`,
            );
            const board = await publishDesignBoard({daemon, html: args.output});
            process.stderr.write(
                `BOARD_PUBLISHED: ${board.url}\nBOARD_URL: ${board.url}\nSERVE_STARTED: port=${daemon.port} html=${args.output}\n`,
            );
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
        const health = isProcessAlive(daemon.pid) ? await designDaemonStatus(daemon).catch((error) => {
            if (error instanceof Error && error.message === "design daemon is not responding") {
                return null;
            }
            throw error;
        }) : null;
        process.stdout.write(`${JSON.stringify(health ? {running: true, ...health} : {running: false})}\n`);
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
