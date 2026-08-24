// Tier: gate · Cost: free · Method: isolated state files and marked child processes.
import {afterEach, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {
    BROWSER_DAEMON_MARKER,
    acquireBrowserProfileLock,
    browserPaths,
    readBrowserSession,
    readBrowserState,
    removeStaleBrowserState,
    verifyBrowserProcessIdentity,
    writeBrowserSession,
    writeBrowserState,
    type BrowserDaemonState,
    type BrowserSessionState,
} from "../lib/browser-state.ts";

const roots: string[] = [];
const children: Array<ReturnType<typeof Bun.spawn>> = [];

function fixture(): string {
    const root = mkdtempSync(join(tmpdir(), "parax-browser-state-"));
    roots.push(root);
    return root;
}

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

function sessionState(overrides: Partial<BrowserSessionState> = {}): BrowserSessionState {
    return {
        version: 1,
        slug: "owner-repo",
        activeTabId: "tab-1",
        ephemeralStorageLost: false,
        tabs: [{id: "tab-1", url: "https://example.test/path", title: "Example", order: 0}],
        ...overrides,
    };
}

afterEach(async () => {
    for (const child of children.splice(0)) {
        child.kill("SIGKILL");
        await child.exited;
    }
    for (const root of roots.splice(0)) rmSync(root, {recursive: true, force: true});
});

describe("browser state", () => {
    test("isolates private browser paths and rejects unsafe slugs", () => {
        const root = fixture();
        expect(browserPaths(root, "owner-repo").profileDir).toBe(join(root, "projects", "owner-repo", "browser", "profile"));
        expect(browserPaths(root, "other-repo").profileDir).not.toBe(browserPaths(root, "owner-repo").profileDir);
        for (const slug of ["", "../escape", ".", "owner/repo", "x".repeat(129)]) {
            expect(() => browserPaths(root, slug), slug).toThrow(/slug/i);
        }
    });

    test("atomically persists validated private daemon and session state", () => {
        const paths = browserPaths(fixture(), "owner-repo");
        writeBrowserState(paths.daemonFile, daemonState());
        writeBrowserSession(paths.sessionFile, sessionState());
        expect(readBrowserState(paths.daemonFile)).toEqual(daemonState());
        expect(readBrowserSession(paths.sessionFile)).toEqual(sessionState());
        expect(readFileSync(paths.sessionFile, "utf8")).not.toMatch(/cookie|localStorage|sessionStorage|secret-token-value/i);
        expect(statSync(paths.browserDir).mode & 0o077).toBe(0);
        expect(statSync(paths.daemonFile).mode & 0o077).toBe(0);
        expect(statSync(paths.sessionFile).mode & 0o077).toBe(0);
    });

    test("rejects malformed daemon state instead of trusting caller-controlled identity", () => {
        const paths = browserPaths(fixture(), "owner-repo");
        mkdirSync(paths.browserDir, {recursive: true});
        for (const value of [
            {...daemonState(), slug: ""},
            {...daemonState(), pid: 0},
            {...daemonState(), port: 65536},
            {...daemonState(), startedAt: "not-a-date"},
            {...daemonState(), runtimeVersion: ""},
            {...daemonState(), commandMarker: "unrelated-process"},
            {...daemonState(), controlToken: "short"},
            {...daemonState(), extra: true},
        ]) {
            writeFileSync(paths.daemonFile, JSON.stringify(value));
            expect(readBrowserState(paths.daemonFile), JSON.stringify(value)).toBeNull();
        }
        expect(() => writeBrowserState(paths.daemonFile, daemonState({commandMarker: "unrelated-process"}))).toThrow(/state/i);
    });

    test("rejects inconsistent or credential-bearing session metadata", () => {
        const paths = browserPaths(fixture(), "owner-repo");
        mkdirSync(paths.browserDir, {recursive: true});
        for (const value of [
            sessionState({activeTabId: "missing"}),
            sessionState({tabs: [
                {id: "tab-1", url: "https://example.test", title: "One", order: 0},
                {id: "tab-1", url: "https://example.test/two", title: "Two", order: 1},
            ]}),
            sessionState({tabs: [{id: "tab-1", url: "https://user:password@example.test", title: "One", order: 0}]}),
            sessionState({tabs: [{id: "tab-1", url: "https://example.test/?token=secret", title: "One", order: 0}]}),
            sessionState({tabs: [{id: "tab-1", url: "javascript:alert(1)", title: "One", order: 0}]}),
        ]) {
            writeFileSync(paths.sessionFile, JSON.stringify(value));
            expect(readBrowserSession(paths.sessionFile), JSON.stringify(value)).toBeNull();
            expect(() => writeBrowserSession(paths.sessionFile, value)).toThrow(/session/i);
        }
        expect(() => writeBrowserSession(paths.sessionFile, sessionState({
            tabs: [{id: "tab-1", url: "https://example.test/?token=%5BREDACTED%5D", title: "One", order: 0}],
        }))).not.toThrow();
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
