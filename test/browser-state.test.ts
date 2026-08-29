/**
 * @fileoverview 验证浏览器守护进程状态、进程身份和 Profile 锁
 */
import {afterEach, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync} from "node:fs";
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
    writeBrowserState,
    type BrowserDaemonState,
} from "../lib/browser-state.ts";

const roots: string[] = [];
const children: Array<ReturnType<typeof Bun.spawn>> = [];

/**
 * 创建隔离浏览器状态根目录
 * @returns 状态根目录
 */
function fixture(): string {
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
});

describe("browser state", () => {
    test("shares the default Profile while isolating private daemon paths and rejecting unsafe slugs", () => {
        const root = fixture();
        const first = browserPaths(root, "owner-repo");
        const second = browserPaths(root, "other-repo");
        expect(first.profileDir).toBe(join(root, "chromium-profile"));
        expect(second.profileDir).toBe(first.profileDir);
        expect(second.daemonFile).not.toBe(first.daemonFile);
        for (const slug of ["", "../escape", ".", "owner/repo", "x".repeat(129)]) {
            expect(() => browserPaths(root, slug), slug).toThrow(/slug/i);
        }
    });

    test("atomically persists canonical private daemon state and preserves exact retries", () => {
        const paths = browserPaths(fixture(), "owner-repo");
        const state = daemonState();
        writeBrowserState(paths.daemonFile, state);
        const expected = `${JSON.stringify(state, null, 2)}\n`;
        expect(readFileSync(paths.daemonFile, "utf8")).toBe(expected);
        expect(readBrowserState(paths.daemonFile)).toEqual(state);
        const temporary = `${paths.daemonFile}.123.123e4567-e89b-42d3-a456-426614174000.tmp`;
        writeFileSync(temporary, "partial");
        writeBrowserState(paths.daemonFile, state);
        expect(existsSync(temporary)).toBe(false);
        expect(readFileSync(paths.daemonFile, "utf8")).toBe(expected);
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

    test("rejects non-canonical daemon bytes without changing the stored file", () => {
        const paths = browserPaths(fixture(), "owner-repo");
        writeBrowserState(paths.daemonFile, daemonState());
        const canonical = readFileSync(paths.daemonFile, "utf8");
        const reordered = {
            slug: "owner-repo",
            version: 1,
            pid: process.pid,
            port: 43123,
            startedAt: "2026-08-24T00:00:00.000Z",
            runtimeVersion: "1.0.0",
            commandMarker: BROWSER_DAEMON_MARKER,
            controlToken: "secret-token-value",
        };
        const mutations = [
            canonical.slice(0, -1),
            `${canonical}\n`,
            canonical.replaceAll("\n", "\r\n"),
            `${JSON.stringify(reordered, null, 2)}\n`,
            "{not-json}\n",
        ];
        for (const mutation of mutations) {
            writeFileSync(paths.daemonFile, mutation);
            expect(() => readBrowserState(paths.daemonFile)).toThrow(/state|JSON|canonical|newline|text/i);
            expect(() => writeBrowserState(paths.daemonFile, daemonState())).toThrow();
            expect(readFileSync(paths.daemonFile, "utf8")).toBe(mutation);
        }
        expect(removeStaleBrowserState(paths.daemonFile)).toBe(true);
        expect(existsSync(paths.daemonFile)).toBe(false);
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

        writeFileSync(paths.profileLockFile, "999999998 stale-token\n");
        const reclaimed = acquireBrowserProfileLock(paths.profileLockFile);
        expect(reclaimed).not.toBeNull();
        reclaimed!.release();
        expect(existsSync(paths.profileLockFile)).toBe(false);
    });
});
