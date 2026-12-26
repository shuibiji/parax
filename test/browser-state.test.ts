/**
 * @fileoverview 验证浏览器守护进程状态、进程身份和 Profile 锁
 */
import {afterEach, describe, expect, spyOn, test} from "bun:test";
import childProcess from "node:child_process";
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {
    BROWSER_DAEMON_MARKER,
    acquireBrowserProfileLock,
    browserPaths,
    readBrowserState,
    removeBrowserState,
    removeStaleBrowserState,
    verifyBrowserProcessIdentity,
    worktreeBrowserKey,
    writeBrowserState,
    type BrowserDaemonState,
} from "../lib/browser/browser-state.ts";

const originalProfile = process.env.PARAX_CHROMIUM_PROFILE;
const roots: string[] = [];
const children: Array<ReturnType<typeof Bun.spawn>> = [];

/**
 * 创建隔离浏览器状态根目录
 * @returns 状态根目录
 */
function fixture(): string {
    delete process.env.PARAX_CHROMIUM_PROFILE;
    const root = mkdtempSync(join(tmpdir(), "parax-browser-state-"));
    roots.push(root);
    return root;
}

/**
 * 构造有效的浏览器守护进程状态
 * @param overrides 状态字段覆盖值
 * @returns 浏览器守护进程状态
 */
function daemonState(overrides: Partial<BrowserDaemonState> = {}): BrowserDaemonState {
    return {
        version: 1,
        slug: "owner-repo",
        pid: process.pid,
        port: 43123,
        startedAt: "2026-08-24T00:00:00.000Z",
        runtimeVersion: "1.0.0",
        commandMarker: BROWSER_DAEMON_MARKER,
        controlToken: "secret-token-value",
        ...overrides,
    };
}

afterEach(async () => {
    for (const child of children.splice(0)) {
        child.kill("SIGKILL");
        await child.exited;
    }
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
    if (originalProfile !== undefined) {
        process.env.PARAX_CHROMIUM_PROFILE = originalProfile;
    }
});

describe("browser state", () => {
    test("uses database slugs for private runtime paths within the browser length limit", () => {
        const root = fixture();
        const first = browserPaths(root, "owner-repo");
        const second = browserPaths(root, "other-repo");
        expect(first.browserDir).toBe(join(root, "projects", "owner-repo", "browser"));
        for (const slug of ["_demo", ".demo", "-demo", "worktrees", "x".repeat(128)]) {
            const {daemonFile} = browserPaths(root, slug);
            writeBrowserState(daemonFile, daemonState({slug}));
            expect(readBrowserState(daemonFile)?.slug).toBe(slug);
        }
        expect(second.daemonFile).not.toBe(first.daemonFile);
        for (const slug of ["", "../escape", ".", "...", "owner/repo", "x".repeat(129)]) {
            expect(() => browserPaths(root, slug), slug).toThrow(/slug/i);
        }
    });

    test("a linked worktree and its directory alias use the same browser key", () => {
        const root = fixture();
        const tree = join(root, "tree");
        const alias = join(root, "alias");
        mkdirSync(tree);
        writeFileSync(join(tree, ".git"), `gitdir: ${join(root, ".git/worktrees/tree")}\n`);
        symlinkSync(tree, alias, "junction");
        expect(worktreeBrowserKey(tree)).toBeDefined();
        expect(worktreeBrowserKey(alias)).toBe(worktreeBrowserKey(tree));
    });

    test("isolates linked worktree state and rejects invalid directory keys", () => {
        const root = fixture();
        const main = browserPaths(root, "owner-repo");
        const keys = ["%2Ftmp%2Fa%2Fb", "%2Ftmp%2Fa-b"];
        for (const key of keys) {
            const paths = browserPaths(root, "owner-repo", undefined, key);
            expect(paths.browserDir).toBe(join(main.browserDir, "worktrees", key));
            expect(paths.profileDir).toBe(join(paths.browserDir, "chromium-profile"));
            expect(readBrowserState(paths.daemonFile)).toBeNull();
            writeBrowserState(paths.daemonFile, daemonState());
            expect(readBrowserState(paths.daemonFile)).toEqual(daemonState());
        }
        expect(readBrowserState(main.daemonFile)).toBeNull();
        for (const key of ["", ".", "..", "a/b", "a\\b", "x".repeat(256)]) {
            expect(() => browserPaths(root, "owner-repo", undefined, key)).toThrow(/worktree/i);
        }
        expect(() => readBrowserState(join(main.browserDir, "worktrees", "a", "b", "daemon.json"))).toThrow(/path/i);
    });

    test("atomically persists canonical private daemon state and preserves exact retries", () => {
        const paths = browserPaths(fixture(), "owner-repo");
        const state = daemonState();
        writeBrowserState(paths.daemonFile, state);
        const expected = `${JSON.stringify(state, null, 2)}\n`;
        expect(readFileSync(paths.daemonFile, "utf8")).toBe(expected);
        expect(readBrowserState(paths.daemonFile)).toEqual(state);
        writeBrowserState(paths.daemonFile, state);
        expect(() => writeBrowserState(
            paths.daemonFile,
            daemonState({port: 43124}),
        )).toThrow(/identity|existing|state/i);
        expect(readFileSync(paths.daemonFile, "utf8")).toBe(expected);
        expect(statSync(paths.browserDir).mode & 0o077).toBe(0);
        expect(statSync(paths.daemonFile).mode & 0o077).toBe(0);
    });

    test("returns null only for absent state and rejects malformed existing state", () => {
        const paths = browserPaths(fixture(), "owner-repo");
        expect(readBrowserState(paths.daemonFile)).toBeNull();
        mkdirSync(paths.browserDir, {recursive: true});
        for (const value of [
            {...daemonState(), slug: ""},
            {...daemonState(), slug: "other-repo"},
            {...daemonState(), pid: 0},
            {...daemonState(), port: 65536},
            {...daemonState(), startedAt: "not-a-date"},
            {...daemonState(), runtimeVersion: ""},
            {...daemonState(), commandMarker: "unrelated-process"},
            {...daemonState(), controlToken: "short"},
            {...daemonState(), controlToken: "unsafe token value"},
            {...daemonState(), controlToken: "x".repeat(129)},
            {...daemonState(), extra: true},
        ]) {
            writeFileSync(paths.daemonFile, `${JSON.stringify(value, null, 2)}\n`);
            expect(
                () => readBrowserState(paths.daemonFile),
                JSON.stringify(value),
            ).toThrow(/state|schema/i);
        }
        expect(() => writeBrowserState(
            paths.daemonFile,
            daemonState({commandMarker: "unrelated-process"}),
        )).toThrow(/state/i);
        const alternate = join(paths.browserDir, "alternate.json");
        expect(() => writeBrowserState(alternate, daemonState())).toThrow(/path|state/i);
        expect(() => readBrowserState(alternate)).toThrow(/path|state/i);
    });

    test("reads valid schema independently of formatting and key order", () => {
        const paths = browserPaths(fixture(), "owner-repo");
        const state = daemonState();
        writeBrowserState(paths.daemonFile, state);
        const reordered = Object.fromEntries(Object.entries(state).reverse());
        writeFileSync(paths.daemonFile, JSON.stringify(reordered));
        expect(readBrowserState(paths.daemonFile)).toEqual(state);
        removeBrowserState(paths.daemonFile, state);
        expect(readBrowserState(paths.daemonFile)).toBeNull();
    });

    test("verifies process identity and reclaims dead daemon state", async () => {
        const paths = browserPaths(fixture(), "owner-repo");
        const child = Bun.spawn(["bun", "-e", "await Bun.sleep(30000)", BROWSER_DAEMON_MARKER], {stdout: "ignore", stderr: "ignore"});
        children.push(child);
        const deadline = Date.now() + 2000;
        while (!verifyBrowserProcessIdentity(child.pid, BROWSER_DAEMON_MARKER) && Date.now() < deadline) {
            await Bun.sleep(10);
        }
        expect(verifyBrowserProcessIdentity(child.pid, BROWSER_DAEMON_MARKER)).toBe(true);
        expect(verifyBrowserProcessIdentity(child.pid, "not-the-marker")).toBe(false);

        writeBrowserState(paths.daemonFile, daemonState({pid: 999999998}));
        expect(removeStaleBrowserState(paths.daemonFile)).toBe(true);
        expect(existsSync(paths.daemonFile)).toBe(false);
    });

    if (process.platform !== "win32" && process.getuid?.() !== 0) {
        test("preserves a live daemon record on a permission error", () => {
            const {daemonFile} = browserPaths(fixture(), "owner-repo");
            const child = Bun.spawn([process.execPath, "-e", "await Bun.sleep(30000)", BROWSER_DAEMON_MARKER]);
            children.push(child);
            const state = daemonState({pid: child.pid});
            writeBrowserState(daemonFile, state);
            chmodSync(daemonFile, 0);
            expect(() => removeStaleBrowserState(daemonFile)).toThrow(/EACCES/);
            chmodSync(daemonFile, 0o600);
            expect(readBrowserState(daemonFile)).toEqual(state);
        });
    }

    test("uses CIM first and preserves live state when both Windows queries fail", () => {
        const paths = browserPaths(fixture(), "owner-repo");
        const state = daemonState();
        writeBrowserState(paths.daemonFile, state);
        const platform = process.platform;
        const query = spyOn(childProcess, "execFileSync");
        try {
            Object.defineProperty(process, "platform", {value: "win32"});
            query.mockReturnValueOnce(BROWSER_DAEMON_MARKER);
            expect(verifyBrowserProcessIdentity(state.pid, state.commandMarker)).toBe(true);
            expect(query.mock.calls[0]?.[0]).toBe("powershell.exe");
            expect(JSON.stringify(query.mock.calls[0]?.[1])).toContain("Get-CimInstance Win32_Process");
            query.mockImplementationOnce(() => { throw new Error("CIM unavailable"); });
            query.mockReturnValueOnce(`CommandLine=${BROWSER_DAEMON_MARKER}`);
            expect(verifyBrowserProcessIdentity(state.pid, state.commandMarker)).toBe(true);
            expect(query.mock.calls[2]?.[0]).toBe("wmic");
            query.mockImplementation(() => { throw new Error("query denied"); });
            expect(() => removeStaleBrowserState(paths.daemonFile)).toThrow("query denied");
            expect(readBrowserState(paths.daemonFile)).toEqual(state);
        } finally {
            Object.defineProperty(process, "platform", {value: platform});
            query.mockRestore();
        }
    });

    test("does not delete daemon state replaced by another ParaX process", () => {
        const paths = browserPaths(fixture(), "owner-repo");
        const current = daemonState();
        writeBrowserState(paths.daemonFile, current);
        removeBrowserState(paths.daemonFile, daemonState({port: 43124}));
        expect(readBrowserState(paths.daemonFile)).toEqual(current);
        removeBrowserState(paths.daemonFile, current);
        expect(readBrowserState(paths.daemonFile)).toBeNull();
    });

    test("serializes profile ownership and does not delete a replaced lock", () => {
        const paths = browserPaths(fixture(), "owner-repo");
        const first = acquireBrowserProfileLock(paths.profileLockFile);
        expect(first).not.toBeNull();
        expect(acquireBrowserProfileLock(paths.profileLockFile)).toBeNull();

        writeFileSync(paths.profileLockFile, "999999998 replacement-token\n");
        first!.release();
        expect(readFileSync(paths.profileLockFile, "utf8")).toContain("replacement-token");
        rmSync(paths.profileLockFile);

        writeFileSync(paths.profileLockFile, "");
        const recovered = acquireBrowserProfileLock(paths.profileLockFile);
        expect(recovered).not.toBeNull();
        expect(readFileSync(paths.profileLockFile, "utf8")).toStartWith(`${process.pid} `);
        recovered!.release();
        writeFileSync(paths.profileLockFile, "999999998 stale-token\n");
        const reclaimed = acquireBrowserProfileLock(paths.profileLockFile);
        expect(reclaimed).not.toBeNull();
        reclaimed!.release();
        expect(existsSync(paths.profileLockFile)).toBe(false);
    });
});
