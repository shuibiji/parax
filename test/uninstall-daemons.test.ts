/**
 * @fileoverview 验证卸载仅停止已确认的 ParaX 守护进程
 */
import {describe, expect, test} from "bun:test";
import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";

import {writeDesignDaemonState} from "../lib/design/design-daemon-state.ts";
import {lifecycleEnvironment} from "./helpers/lifecycle-isolation.ts";

const ROOT = join(import.meta.dir, "..");
const UNINSTALL = join(ROOT, "bin", "parax-uninstall.ts");
const TOKEN = "0123456789abcdef0123456789abcdef";

interface ControlledProcess {
    pid: number;
    port: number;
}

interface CommandResult {
    exitCode: number;
    stdout: string;
    stderr: string;
}

/**
 * 判断进程当前是否存在
 * @param pid 进程编号
 */
function isAlive(pid: number): boolean {
    if (process.platform === "linux") {
        try {
            const state = readFileSync(`/proc/${pid}/stat`, "utf8").match(/^.*\)\s+([A-Z])/s)?.[1];
            if (state === "Z" || state === "X") {
                return false;
            }
        } catch {}
    }
    try {
        process.kill(pid, 0);
        return true;
    } catch {
        return false;
    }
}

/**
 * 等待条件成立并在超时时终止测试
 * @param check 待轮询条件
 * @param label 超时错误说明
 */
async function waitFor(check: () => boolean, label: string): Promise<void> {
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
        if (check()) {
            return;
        }
        await Bun.sleep(25);
    }
    throw new Error(`timed out waiting for ${label}`);
}

/**
 * 启动只实现停机协议的受控子进程
 * @param sandbox 生命周期临时根目录
 * @param script 子进程脚本路径
 * @param kind 守护进程协议
 * @param marker 命令行身份标记
 */
async function startControlledProcess(
    sandbox: string,
    script: string,
    kind: "browser" | "design" | "foreign",
    marker: string,
): Promise<ControlledProcess> {
    const ready = join(sandbox, `ready-${kind}-${crypto.randomUUID()}.json`);
    const child = Bun.spawn([process.execPath, script, kind, ready, marker], {
        cwd: sandbox,
        env: {...process.env, ...lifecycleEnvironment(sandbox)},
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
    });
    child.unref();
    await waitFor(() => existsSync(ready), `${kind} daemon startup`);
    const value = JSON.parse(readFileSync(ready, "utf8")) as ControlledProcess;
    expect(value.pid).toBe(child.pid);
    return value;
}

/**
 * 写入生产读取器能够校验的 Browser 状态
 * @param path 状态文件路径
 * @param process 受控进程
 */
function writeBrowserState(path: string, process: ControlledProcess): void {
    mkdirSync(dirname(path), {recursive: true});
    writeFileSync(path, `${JSON.stringify({
        version: 1,
        slug: "browser-project",
        pid: process.pid,
        port: process.port,
        startedAt: new Date().toISOString(),
        runtimeVersion: "test",
        commandMarker: "parax-browser-daemon",
        controlToken: TOKEN,
    }, null, 2)}\n`);
}

/**
 * 写入生产读取器能够校验的 Design 状态
 * @param path 状态文件路径
 * @param process 受控进程
 */
function writeDesignState(path: string, process: ControlledProcess): void {
    writeDesignDaemonState(path, {
        pid: process.pid,
        port: process.port,
        startedAt: new Date().toISOString(),
        version: "test",
        serverPath: join(ROOT, "bin", "parax-design.ts"),
        cmdlineMarker: "parax-design-daemon",
    });
}

/**
 * 在隔离环境执行生产卸载命令
 * @param sandbox 生命周期临时根目录
 * @param args 卸载参数
 */
function uninstall(sandbox: string, args: string[] = []): CommandResult {
    const env = lifecycleEnvironment(sandbox);
    const child = Bun.spawnSync([process.execPath, UNINSTALL, "--force", ...args], {
        cwd: sandbox,
        env: {PATH: process.env.PATH, ...env},
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        exitCode: child.exitCode,
        stdout: child.stdout.toString(),
        stderr: child.stderr.toString(),
    };
}

/**
 * 终止测试创建但未自行退出的进程
 * @param pids 进程编号列表
 */
function cleanupProcesses(pids: readonly number[]): void {
    for (const pid of pids) {
        if (!isAlive(pid)) {
            continue;
        }
        try {
            process.kill(pid, "SIGKILL");
        } catch {}
    }
}

/**
 * 写入支持 Browser 和 Design 停机协议的测试脚本
 * @param sandbox 生命周期临时根目录
 * @param invalidate 浏览器退出时覆盖的设计服务状态文件
 */
function writeControlledDaemonScript(sandbox: string, invalidate?: string): string {
    const script = join(sandbox, "controlled-daemon.ts");
    writeFileSync(script, `
import {writeFileSync} from "node:fs";
const [kind, ready, marker] = process.argv.slice(2);
const server = Bun.serve({
    port: 0,
    fetch(request) {
        const path = new URL(request.url).pathname;
        if (path === "/health") {
            return Response.json(kind === "browser"
                ? {ok: true, runtimeVersion: "test", active: false, stopping: false}
                : {ok: true, runtimeVersion: "test", boards: 0, activeBoards: 0, uptime: 1});
        }
        const stopping = (kind === "browser" && path === "/stop")
            || (kind !== "browser" && path === "/shutdown");
        if (stopping) {
            ${invalidate ? `writeFileSync(${JSON.stringify(invalidate)}, "{}");` : ""}
            setTimeout(() => {
                server.stop(true);
                process.exit(0);
            }, 10);
            return Response.json({ok: true});
        }
        return new Response("not found", {status: 404});
    },
});
await Bun.write(ready, JSON.stringify({pid: process.pid, port: server.port, marker}));
`);
    return script;
}

describe("uninstall daemon shutdown", () => {
    test("stops verified daemons, preserves a foreign process, and leaves the shared browser cache", async () => {
        const sandbox = mkdtempSync(join(tmpdir(), "parax-uninstall-daemons-"));
        const script = writeControlledDaemonScript(sandbox);
        const env = lifecycleEnvironment(sandbox);
        const browserState = join(env.PARAX_STATE_ROOT, "projects", "browser-project", "browser", "daemon.json");
        const designState = join(env.PARAX_STATE_ROOT, "projects", "design-project", "design.json");
        const foreignState = join(env.PARAX_STATE_ROOT, "projects", "foreign-project", "design.json");
        const cacheSentinel = join(env.PLAYWRIGHT_BROWSERS_PATH, "shared-cache-sentinel");
        const pids: number[] = [];

        try {
            const browser = await startControlledProcess(
                sandbox,
                script,
                "browser",
                "parax-browser-daemon",
            );
            const design = await startControlledProcess(
                sandbox,
                script,
                "design",
                "parax-design-daemon",
            );
            const foreign = await startControlledProcess(sandbox, script, "foreign", "foreign-daemon");
            pids.push(browser.pid, design.pid, foreign.pid);
            writeBrowserState(browserState, browser);
            writeDesignState(designState, design);
            writeDesignState(foreignState, foreign);
            writeFileSync(cacheSentinel, "shared\n");

            const result = uninstall(sandbox);
            expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0);
            await waitFor(() => !isAlive(browser.pid), "browser daemon shutdown");
            await waitFor(() => !isAlive(design.pid), "design daemon shutdown");
            expect(isAlive(foreign.pid)).toBe(true);
            expect(existsSync(env.PARAX_STATE_ROOT)).toBe(false);
            expect(readFileSync(cacheSentinel, "utf8")).toBe("shared\n");
            expect(result.stdout).toContain("Git source checkout and shared Bun installation were not removed");
        } finally {
            cleanupProcesses(pids);
            rmSync(sandbox, {recursive: true, force: true});
        }
    }, 30_000);

    test.each(["default", "--keep-state"])("skips corrupt records and stops verified daemons across worktrees: %s", async (mode) => {
        const keepState = mode === "--keep-state";
        const sandbox = mkdtempSync(join(tmpdir(), "parax-uninstall-corrupt-"));
        const script = writeControlledDaemonScript(sandbox);
        const {PARAX_STATE_ROOT: root} = lifecycleEnvironment(sandbox);
        const browserProject = join(root, "projects", "browser-project");
        const designProject = join(root, "projects", "design-project");
        const linkedState = join(browserProject, "browser", "worktrees", "feature", "daemon.json");
        const badBrowser = join(designProject, "browser", "daemon.json");
        const badDesign = join(browserProject, "design.json");
        const pids: number[] = [];
        try {
            const browser = await startControlledProcess(sandbox, script, "browser", "parax-browser-daemon");
            pids.push(browser.pid);
            const design = await startControlledProcess(sandbox, script, "design", "parax-design-daemon");
            pids.push(design.pid);
            const linked = await startControlledProcess(sandbox, script, "browser", "parax-browser-daemon");
            pids.push(linked.pid);
            writeBrowserState(linkedState, linked);
            writeBrowserState(join(browserProject, "browser", "daemon.json"), browser);
            writeDesignState(join(designProject, "design.json"), design);
            mkdirSync(dirname(badBrowser), {recursive: true});
            writeFileSync(badBrowser, "{}\n");
            writeFileSync(badDesign, "{\n");

            const result = uninstall(sandbox, keepState ? ["--keep-state"] : []);
            expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0);
            expect(result.stdout).toContain(linkedState);
            expect(result.stdout).toContain("Stopped: 3 daemons");
            await waitFor(() => !isAlive(linked.pid), "linked browser daemon shutdown");
            expect(existsSync(linkedState)).toBe(false);
            expect(result.stderr).toContain(`  warning: skipped Browser daemon state ${badBrowser}: Invalid browser daemon state schema`);
            expect(result.stderr).toContain(`  warning: skipped Design daemon state ${badDesign}: JSON Parse error: Expected '}'`);
            await waitFor(() => !isAlive(browser.pid), "browser daemon shutdown");
            await waitFor(() => !isAlive(design.pid), "design daemon shutdown");
            expect(existsSync(root)).toBe(keepState);
            if (keepState) {
                expect(readFileSync(badBrowser, "utf8")).toBe("{}\n");
                expect(readFileSync(badDesign, "utf8")).toBe("{\n");
            }
        } finally {
            cleanupProcesses(pids);
            rmSync(sandbox, {recursive: true, force: true});
        }
    }, 30_000);

    test.each([false, true])("reports completed shutdowns on failure with read-only browser state: %s", async (readOnly) => {
        const sandbox = mkdtempSync(join(tmpdir(), "parax-uninstall-partial-"));
        const {PARAX_STATE_ROOT: root} = lifecycleEnvironment(sandbox);
        const project = join(root, "projects", "browser-project");
        const browserState = join(project, "browser", "daemon.json");
        const designState = join(project, "design.json");
        const script = writeControlledDaemonScript(sandbox, designState);
        const pids: number[] = [];
        try {
            const browser = await startControlledProcess(sandbox, script, "browser", "parax-browser-daemon");
            pids.push(browser.pid);
            const design = await startControlledProcess(sandbox, script, "design", "parax-design-daemon");
            pids.push(design.pid);
            writeBrowserState(browserState, browser);
            writeDesignState(designState, design);
            if (readOnly) {
                if (process.platform === "win32") {
                    // 拒绝在状态目录里创建清理所需的目录锁
                    const acl = Bun.spawnSync(["icacls", dirname(browserState), "/deny", "*S-1-1-0:(AD)"]);
                    expect(acl.exitCode, acl.stderr.toString()).toBe(0);
                } else {
                    chmodSync(dirname(browserState), 0o555);
                }
            }

            const result = uninstall(sandbox);
            expect(result.exitCode).toBe(1);
            expect(isAlive(browser.pid)).toBe(false);
            expect(existsSync(browserState)).toBe(readOnly);
            if (readOnly) {
                expect(result.stderr).toContain("could not clean up state for Browser daemon");
                expect(result.stderr).not.toContain("could not stop Browser daemon");
            }
            expect(isAlive(design.pid)).toBe(true);
            expect(existsSync(designState)).toBe(true);
            expect(result.stderr).toContain("could not stop Design daemon");
            expect(result.stderr).toContain("Stopped: 1 daemon(s)");
            expect(result.stderr).toContain(`Removed: ${readOnly ? 0 : 1} daemon state file(s)`);
            expect(result.stderr).toContain("Skipping the rest of uninstall");
            expect(result.stderr).not.toContain("No files were removed");
        } finally {
            if (readOnly && process.platform !== "win32" && existsSync(browserState)) {
                chmodSync(dirname(browserState), 0o755);
            }
            cleanupProcesses(pids);
            rmSync(sandbox, {recursive: true, force: true});
        }
    }, 30_000);

    test("keep-state still stops daemons while preserving other project state", async () => {
        const sandbox = mkdtempSync(join(tmpdir(), "parax-uninstall-keep-state-"));
        const script = join(sandbox, "controlled-daemon.ts");
        const env = lifecycleEnvironment(sandbox);
        const browserState = join(env.PARAX_STATE_ROOT, "projects", "browser-project", "browser", "daemon.json");
        const retained = join(env.PARAX_STATE_ROOT, "projects", "browser-project", "run.json");
        const pids: number[] = [];

        writeFileSync(script, `
const [, ready] = process.argv.slice(2);
const server = Bun.serve({
    port: 0,
    fetch(request) {
        const path = new URL(request.url).pathname;
        if (path === "/health") {
            return Response.json({ok: true, runtimeVersion: "test", active: false, stopping: false});
        }
        if (path === "/stop") {
            setTimeout(() => {
                server.stop(true);
                process.exit(0);
            }, 10);
            return Response.json({ok: true});
        }
        return new Response("not found", {status: 404});
    },
});
await Bun.write(ready, JSON.stringify({pid: process.pid, port: server.port}));
`);

        try {
            const browser = await startControlledProcess(
                sandbox,
                script,
                "browser",
                "parax-browser-daemon",
            );
            pids.push(browser.pid);
            writeBrowserState(browserState, browser);
            writeFileSync(retained, "retained\n");

            const result = uninstall(sandbox, ["--keep-state"]);
            expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0);
            await waitFor(() => !isAlive(browser.pid), "browser daemon shutdown");
            expect(readFileSync(retained, "utf8")).toBe("retained\n");
            expect(existsSync(browserState)).toBe(false);
        } finally {
            cleanupProcesses(pids);
            rmSync(sandbox, {recursive: true, force: true});
        }
    }, 30_000);
});
