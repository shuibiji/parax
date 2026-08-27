/**
 * @fileoverview 验证设计守护进程的状态文件、锁和进程身份
 */
// Tier: gate · Cost: free · Method: isolated state files, locks, and live PID identity.
import {afterEach, describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    statSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {
    acquireDesignDaemonLock,
    designDaemonPaths,
    readDesignDaemonState,
    removeDesignDaemonState,
    verifyDesignDaemonIdentity,
    writeDesignDaemonState,
} from "../lib/design-daemon-state.ts";

const dirs: string[] = [];

/**
 * 创建隔离的设计守护进程状态目录
 * @returns 状态根目录和项目标识
 */
function fixture(): {stateRoot: string; slug: string} {
    const stateRoot = mkdtempSync(join(tmpdir(), "parax-design-daemon-state-"));
    dirs.push(stateRoot);
    return {stateRoot, slug: "owner-repo"};
}

afterEach(() => {
    for (const dir of dirs.splice(0)) {
        rmSync(dir, {recursive: true, force: true});
    }
});

describe("design daemon state", () => {
    test("keeps discovery and startup lock in the project state bucket", () => {
        const {stateRoot, slug} = fixture();
        expect(designDaemonPaths(stateRoot, slug)).toEqual({
            projectDir: join(stateRoot, "projects", slug),
            stateFile: join(stateRoot, "projects", slug, "design-daemon.json"),
            lockFile: join(stateRoot, "projects", slug, "design-daemon.lock"),
        });
    });

    test("atomically writes, reads, and removes private discovery state", () => {
        const {stateRoot, slug} = fixture();
        const paths = designDaemonPaths(stateRoot, slug);
        const state = {
            version: 1 as const,
            pid: process.pid,
            port: 41234,
            startedAt: "2026-08-22T12:00:00.000Z",
            runtimeVersion: "1.2.3",
            commandMarker: "parax-design-daemon",
            controlToken: "control-secret-123",
        };

        writeDesignDaemonState(paths.stateFile, state);
        expect(readDesignDaemonState(paths.stateFile)).toEqual(state);
        expect(statSync(paths.stateFile).mode & 0o077).toBe(0);
        expect(readdirSync(paths.projectDir).some((name) => name.includes(".tmp"))).toBe(false);

        removeDesignDaemonState(paths.stateFile);
        expect(readDesignDaemonState(paths.stateFile)).toBeNull();
    });

    test("rejects malformed state instead of trusting partial PID and port fields", () => {
        const {stateRoot, slug} = fixture();
        const {stateFile} = designDaemonPaths(stateRoot, slug);
        mkdirSync(join(stateRoot, "projects", slug), {recursive: true});
        writeFileSync(stateFile, JSON.stringify({pid: process.pid, port: "41234"}));
        expect(readDesignDaemonState(stateFile)).toBeNull();
    });

    test("uses an exclusive startup lock and reclaims only dead owners", () => {
        const {stateRoot, slug} = fixture();
        const {lockFile} = designDaemonPaths(stateRoot, slug);
        const first = acquireDesignDaemonLock(lockFile);
        expect(first).not.toBeNull();
        expect(acquireDesignDaemonLock(lockFile)).toBeNull();
        first!.release();
        expect(existsSync(lockFile)).toBe(false);

        mkdirSync(join(stateRoot, "projects", slug), {recursive: true});
        writeFileSync(lockFile, "999999998\n");
        const reclaimed = acquireDesignDaemonLock(lockFile);
        expect(reclaimed).not.toBeNull();
        expect(readFileSync(lockFile, "utf8").trim()).toBe(String(process.pid));
        reclaimed!.release();
    });

    test("requires the command marker before treating a live PID as the daemon", () => {
        expect(verifyDesignDaemonIdentity(process.pid, "parax-design-daemon")).toBe(false);
        expect(verifyDesignDaemonIdentity(999999999, "parax-design-daemon")).toBe(false);
        expect(verifyDesignDaemonIdentity(process.pid, "")).toBe(false);
    });
});
