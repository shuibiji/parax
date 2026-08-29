/**
 * @fileoverview 验证设计守护进程的反馈提交、重载和版本边界
 */
import {createHash} from "node:crypto";
import {afterEach, describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {
    createDesignRun,
    importGeneratedImage,
    transitionDesignRun,
} from "../lib/design-artifact.ts";
import {
    designDaemonStatus,
    ensureDesignDaemon,
    postDesignFeedback,
    publishDesignBoard,
    reloadDesignBoard,
    stopDesignDaemon,
    type EnsuredDesignDaemon,
} from "../lib/design-daemon-client.ts";
import {isProcessAlive} from "../lib/design-daemon-state.ts";

const ROOT = join(import.meta.dir, "..");
const PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/58BAwAI/AL+hc2rNAAAAABJRU5ErkJggg==",
    "base64",
);
const sandboxes: string[] = [];
const daemons: EnsuredDesignDaemon[] = [];

/**
 * 创建带两个变体的设计运行目录
 * @param stateRoot 设计状态根目录
 * @param slug 项目标识
 * @param runId 设计运行标识
 * @param screen 界面名称
 * @returns 设计运行目录
 */
function createRun(stateRoot: string, slug: string, runId: string, screen: string): string {
    const created = createDesignRun({
        stateRoot,
        slug,
        screen,
        branch: "main",
        runId,
        now: new Date("2026-08-24T10:00:00.000Z"),
    });
    for (const label of ["A", "B"]) {
        const source = join(stateRoot, `${runId}-${label}.png`);
        writeFileSync(source, PNG);
        importGeneratedImage({
            runDir: created.runDir,
            label,
            savedPath: source,
            inspection: {status: "pass", issues: ""},
        });
    }
    transitionDesignRun(created.runDir, "board_ready", {revision: 1});
    return created.runDir;
}

/**
 * 创建隔离的设计反馈状态目录
 * @returns 测试目录和设计运行路径
 */
function fixture(): {root: string; stateRoot: string; slug: string; runDir: string} {
    const root = mkdtempSync(join(tmpdir(), "parax-design-roundtrip-"));
    sandboxes.push(root);
    const stateRoot = join(root, ".parax");
    const slug = "owner-repo";
    const runDir = createRun(stateRoot, slug, "run-a", "Checkout");
    return {root, stateRoot, slug, runDir};
}

/**
 * 写入一份设计面板 HTML
 * @param runDir 设计运行目录
 * @param name HTML 文件名
 * @param text 面板正文
 * @returns HTML 文件路径
 */
function html(runDir: string, name: string, text: string): string {
    const path = join(runDir, name);
    writeFileSync(path, `<!doctype html><title>Board</title><p>${text}</p>`);
    return path;
}

/**
 * 计算测试 HTML 的字节摘要
 * @param path HTML 文件路径
 * @returns SHA-256 小写十六进制摘要
 */
function htmlDigest(path: string): string {
    return createHash("sha256").update(readFileSync(path)).digest("hex");
}

afterEach(async () => {
    for (const daemon of daemons.splice(0)) {
        try {
            await stopDesignDaemon({daemon, force: true});
        } catch {
            if (isProcessAlive(daemon.pid)) {
                try {
                    process.kill(daemon.pid, "SIGKILL");
                } catch {
                    // 进程已经退出时无需再次处理
                }
            }
        }
    }
    for (const root of sandboxes.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("design daemon feedback round-trip", () => {
    test("two starters converge, two boards stay isolated, and stale feedback cannot overwrite round two", async () => {
        const fx = fixture();
        const options = {
            stateRoot: fx.stateRoot,
            slug: fx.slug,
            runtimeVersion: "test-version",
            runtimeRoot: ROOT,
            daemonEnv: {
                PARAX_STATE_ROOT: fx.stateRoot,
                HOME: fx.root,
                PARAX_DESIGN_DAEMON_IDLE_MS: "60000",
                PARAX_DESIGN_DAEMON_CHECK_MS: "100",
            },
        };
        const [first, second] = await Promise.all([
            ensureDesignDaemon(options),
            ensureDesignDaemon(options),
        ]);
        daemons.push(first);
        expect(first.port).toBe(second.port);
        expect(first.pid).toBe(second.pid);
        expect([first.spawned, second.spawned].filter(Boolean)).toHaveLength(1);

        const otherRun = createRun(fx.stateRoot, fx.slug, "run-b", "Profile");
        const boardAHtml = html(fx.runDir, "design-board.html", "checkout round one");
        const boardA = await publishDesignBoard({
            daemon: first,
            html: boardAHtml,
            htmlSha256: htmlDigest(boardAHtml),
            runId: "run-a",
            revision: 1,
            labels: ["A", "B"],
        });
        const boardBHtml = html(otherRun, "design-board.html", "profile round one");
        const boardB = await publishDesignBoard({
            daemon: first,
            html: boardBHtml,
            htmlSha256: htmlDigest(boardBHtml),
            runId: "run-b",
            revision: 1,
            labels: ["A", "B"],
        });
        expect(boardA.id).not.toBe(boardB.id);
        expect((await designDaemonStatus(first)).activeBoards).toBe(2);

        const regen = await postDesignFeedback({
            daemon: first,
            board: boardA,
            feedback: {
                runId: "run-a",
                revision: 1,
                action: "regenerate",
                preferred: "A",
                ratings: {A: 4},
                comments: {A: "Keep the layout"},
                overall: "Increase contrast",
            },
        });
        expect(regen.action).toBe("regenerate");
        expect(existsSync(join(fx.runDir, "feedback-pending.json"))).toBe(true);
        expect(existsSync(join(otherRun, "feedback-pending.json"))).toBe(false);

        const secondHtml = html(fx.runDir, "design-board-v2.html", "checkout round two");
        const reloaded = await reloadDesignBoard({
            daemon: first,
            board: boardA,
            html: secondHtml,
            htmlSha256: htmlDigest(secondHtml),
            revision: 1,
        });
        expect(reloaded.revision).toBe(2);
        const roundTwo = {...boardA, revision: 2};

        await expect(postDesignFeedback({
            daemon: first,
            board: boardA,
            feedback: {
                runId: "run-a",
                revision: 1,
                action: "submit",
                preferred: "B",
                ratings: {B: 5},
                comments: {},
                overall: "Use B",
            },
        })).rejects.toThrow(/revision|409/i);
        expect(existsSync(join(fx.runDir, "feedback.json"))).toBe(false);

        const submitted = await postDesignFeedback({
            daemon: first,
            board: roundTwo,
            feedback: {
                runId: "run-a",
                revision: 2,
                action: "submit",
                preferred: "B",
                ratings: {B: 5},
                comments: {},
                overall: "Use B",
            },
        });
        expect(submitted.action).toBe("submitted");
        const feedback = JSON.parse(readFileSync(join(fx.runDir, "feedback.json"), "utf8"));
        expect(feedback).toMatchObject({runId: "run-a", revision: 2, preferred: "B"});
        expect(existsSync(join(otherRun, "feedback.json"))).toBe(false);
    }, 20_000);

    test("version mismatch refuses to replace a daemon that owns an active board", async () => {
        const fx = fixture();
        const daemon = await ensureDesignDaemon({
            stateRoot: fx.stateRoot,
            slug: fx.slug,
            runtimeVersion: "version-one",
            runtimeRoot: ROOT,
            daemonEnv: {PARAX_STATE_ROOT: fx.stateRoot, HOME: fx.root},
        });
        daemons.push(daemon);
        const activeHtml = html(fx.runDir, "design-board.html", "active");
        await publishDesignBoard({
            daemon,
            html: activeHtml,
            htmlSha256: htmlDigest(activeHtml),
            runId: "run-active",
            revision: 1,
            labels: ["A"],
        });

        await expect(ensureDesignDaemon({
            stateRoot: fx.stateRoot,
            slug: fx.slug,
            runtimeVersion: "version-two",
            runtimeRoot: ROOT,
            daemonEnv: {PARAX_STATE_ROOT: fx.stateRoot, HOME: fx.root},
        })).rejects.toThrow(/version|active board|refus/i);
        expect(isProcessAlive(daemon.pid)).toBe(true);
    }, 20_000);
});
