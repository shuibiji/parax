/**
 * @fileoverview 验证设计守护进程的状态文件、锁和进程身份
 */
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
            stateFile: join(stateRoot, "projects", slug, "design.json"),
            lockFile: join(stateRoot, "projects", slug, "design.json.lock"),
        });
    });

    test("atomically writes, reads, and removes private discovery state", () => {
        const {stateRoot, slug} = fixture();
        const paths = designDaemonPaths(stateRoot, slug);
        const state = {
            pid: process.pid,
            port: 41234,
            startedAt: "2026-08-22T12:00:00.000Z",
            version: "1.2.3",
            serverPath: join(import.meta.dir, "..", "bin", "parax-design.ts"),
            cmdlineMarker: "parax-design-daemon",
        };

        writeDesignDaemonState(paths.stateFile, state);
        expect(readDesignDaemonState(paths.stateFile)).toEqual(state);
        expect(statSync(paths.stateFile).mode & 0o077).toBe(0);
        expect(readdirSync(paths.projectDir).some((name) => name.includes(".tmp"))).toBe(false);

        removeDesignDaemonState(paths.stateFile);
        expect(readDesignDaemonState(paths.stateFile)).toBeNull();
    });

    test.each(["fields", "json", "directory"])("rejects malformed or unreadable discovery without changing it: %s", (kind) => {
        const {stateRoot, slug} = fixture();
        const {stateFile} = designDaemonPaths(stateRoot, slug);
        mkdirSync(join(stateRoot, "projects", slug), {recursive: true});
        if (kind === "directory") {
            mkdirSync(stateFile);
        } else {
            writeFileSync(stateFile, kind === "json" ? "{" : JSON.stringify({pid: process.pid, port: "41234"}));
        }
        const before = kind === "directory" ? readdirSync(stateFile) : readFileSync(stateFile);
        expect(() => readDesignDaemonState(stateFile)).toThrow();
        expect(kind === "directory" ? readdirSync(stateFile) : readFileSync(stateFile)).toEqual(before);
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
