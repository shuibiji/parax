#!/usr/bin/env bun
import {randomBytes} from "node:crypto";
import {readFileSync} from "node:fs";
import {homedir} from "node:os";
import {join} from "node:path";

import {deriveSlug} from "./parax-slug.ts";
import {
    createDesignRun,
    importGeneratedImage,
    readDesignSession,
    transitionDesignRun,
    writeDesignApproval,
    type VisualInspectionStatus,
} from "../lib/design-artifact.ts";
import {generateDesignBoardHtml} from "../lib/design-board.ts";
import {
    designDaemonStatus,
    ensureDesignDaemon,
    publishDesignBoard,
    stopDesignDaemon,
} from "../lib/design-daemon-client.ts";
import {startDesignDaemon} from "../lib/design-daemon.ts";
import {designDaemonPaths, readDesignDaemonState} from "../lib/design-daemon-state.ts";
import {writeFileAtomic} from "../lib/file-transaction.ts";

export const DESIGN_SUBCOMMANDS = ["run", "image", "board", "daemon", "daemon-run"] as const;

type DesignArgs =
    | {cmd: "run"; action: "create" | "approve"}
    | {cmd: "image"; action: "import"}
    | {cmd: "board"; action: "render" | "publish" | "list"}
    | {cmd: "daemon"; action: "status" | "stop"; force: boolean}
    | {cmd: "daemon-run"; stateFile: string; runtimeVersion: string};

export type DesignArgvResult = {ok: true; value: DesignArgs} | {ok: false; error: string};

function flag(argv: readonly string[], name: string): string {
    const index = argv.indexOf(name);
    return index >= 0 ? argv[index + 1] ?? "" : "";
}

export function parseDesignArgv(argv: readonly string[]): DesignArgvResult {
    const cmd = argv[0] ?? "";
    if (!(DESIGN_SUBCOMMANDS as readonly string[]).includes(cmd)) {
        return {ok: false, error: `unknown subcommand (${DESIGN_SUBCOMMANDS.join(" | ")})`};
    }
    if (cmd === "run") {
        const action = argv[1] ?? "";
        if (action !== "create" && action !== "approve") {
            return {ok: false, error: "run requires create or approve"};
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

function stateRoot(): string {
    return process.env["PARAX_STATE_ROOT"]?.trim() || join(homedir(), ".parax");
}

function runtimeVersion(): string {
    try { return readFileSync(join(import.meta.dir, "..", "VERSION"), "utf8").trim() || "unknown"; }
    catch { return "unknown"; }
}

function slug(): string {
    return process.env["SLUG"]?.trim() || deriveSlug();
}

function requiredEnv(name: string): string {
    const value = process.env[name]?.trim() ?? "";
    if (!value) {throw new Error(`${name} is required`);}
    return value;
}

function capabilityToken(): string {
    const supplied = process.env["DESIGN_CAPABILITY_TOKEN"]?.trim() ?? "";
    if (supplied && supplied.length < 16) {
        throw new Error("DESIGN_CAPABILITY_TOKEN must contain at least 16 characters");
    }
    return supplied || randomBytes(24).toString("base64url");
}

async function daemonForProject() {
    return ensureDesignDaemon({
        stateRoot: stateRoot(),
        slug: slug(),
        runtimeVersion: runtimeVersion(),
        runtimeRoot: join(import.meta.dir, ".."),
    });
}

async function dispatch(argv: readonly string[]): Promise<number> {
    const parsed = parseDesignArgv(argv);
    if (!parsed.ok) {
        process.stderr.write(`parax-design: ${parsed.error}\n`);
        return 2;
    }
    const args = parsed.value;
    if (args.cmd === "run" && args.action === "create") {
        const created = createDesignRun({
            stateRoot: stateRoot(),
            slug: slug(),
            screen: requiredEnv("DESIGN_SCREEN"),
            branch: requiredEnv("DESIGN_BRANCH"),
            plan: requiredEnv("DESIGN_PLAN"),
            runId: process.env["DESIGN_RUN_ID"]?.trim() || undefined,
        });
        process.stdout.write(`${JSON.stringify({runDir: created.runDir, session: created.session})}\n`);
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
        const revision = requestedRevision ? Number(requestedRevision) : session.revision + 1;
        if (!Number.isInteger(revision) || revision <= session.revision) {
            throw new Error("DESIGN_REVISION must be an integer newer than the current run revision");
        }
        const token = capabilityToken();
        const html = join(runDir, "design-board.html");
        writeFileAtomic(html, generateDesignBoardHtml({
            title: process.env["DESIGN_TITLE"]?.trim() || `Design review: ${session.screen}`,
            runId: session.runId,
            revision,
            capabilityToken: token,
            variants: session.variants.map((variant) => ({
                label: variant.label,
                imagePath: variant.path,
                mimeType: variant.mimeType,
            })),
        }));
        transitionDesignRun(runDir, "board_ready", {revision});
        process.stdout.write(`${JSON.stringify({
            html,
            runId: session.runId,
            revision,
            labels: session.variants.map((variant) => variant.label),
            capabilityToken: token,
        })}\n`);
        return 0;
    }
    if (args.cmd === "run" && args.action === "approve") {
        const runDir = requiredEnv("DESIGN_RUN_DIR");
        const session = readDesignSession(runDir);
        const label = requiredEnv("DESIGN_APPROVED_LABEL").toUpperCase();
        const variant = session.variants.find((item) => item.label === label);
        if (!variant) {throw new Error(`approved variant ${label} is not part of this design run`);}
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
        process.stdout.write(`${JSON.stringify(approval)}\n`);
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
            process.stderr.write(
                "parax-design: board publish requires DESIGN_HTML, DESIGN_RUN_ID, DESIGN_REVISION, and DESIGN_LABELS\n",
            );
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
        process.stdout.write(`${JSON.stringify({...board, daemonPid: daemon.pid, daemonPort: daemon.port})}\n`);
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
    if (args.cmd !== "daemon") {throw new Error("unreachable design command");}
    if (!state) {
        process.stdout.write('{"running":false}\n');
        return args.action === "status" ? 0 : 1;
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
