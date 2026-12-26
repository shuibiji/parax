/**
 * @fileoverview 验证设计守护进程的状态文件、锁和进程身份
 */
import {afterEach, describe, expect, spyOn, test} from "bun:test";
import childProcess from "node:child_process";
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
} from "../lib/design/design-daemon-state.ts";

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

    test("preserves valid project slugs and rejects invalid paths", () => {
        const {stateRoot} = fixture();
        expect(designDaemonPaths(stateRoot, "-demo").projectDir).toBe(join(stateRoot, "projects", "-demo"));
        for (const slug of ["", "..", "a/b", "a b"]) {
            expect(() => designDaemonPaths(stateRoot, slug)).toThrow("invalid project slug");
        }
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
        removeDesignDaemonState(paths.stateFile);
        expect(() => removeDesignDaemonState(paths.projectDir)).toThrow(/EISDIR|EPERM|EACCES/);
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
        expect(Number.parseInt(readFileSync(lockFile, "utf8"), 10)).toBe(process.pid);
        reclaimed!.release();
    });

    test("two processes contending on an empty lock elect one owner", async () => {
        const {stateRoot, slug} = fixture();
        const {lockFile, projectDir} = designDaemonPaths(stateRoot, slug);
        mkdirSync(projectDir, {recursive: true});
        writeFileSync(lockFile, "");
        const program = `import {acquireDesignDaemonLock} from "./lib/design/design-daemon-state.ts";
            const lock = acquireDesignDaemonLock(process.argv[1]);
            console.log(lock ? "held" : "busy");
            await Bun.stdin.text();
            lock?.release();`;
        const children = [0, 1].map(() => Bun.spawn([process.execPath, "-e", program, lockFile], {
            cwd: join(import.meta.dir, ".."), stdin: "pipe", stdout: "pipe",
        }));
        try {
            const results = await Promise.all(children.map(async child => {
                const {value} = await child.stdout.getReader().read();
                return new TextDecoder().decode(value).trim();
            }));
            expect(results.toSorted()).toEqual(["busy", "held"]);
            expect(Number.parseInt(readFileSync(lockFile, "utf8"), 10)).toBe(children[results.indexOf("held")]!.pid);
        } finally {
            for (const child of children) {
                child.stdin.end();
            }
            await Promise.all(children.map(child => child.exited));
        }
        expect(existsSync(lockFile)).toBe(false);
    });

    test("an old handle preserves a replacement lock held by the same process", () => {
        const {stateRoot, slug} = fixture();
        const {lockFile} = designDaemonPaths(stateRoot, slug);
        const first = acquireDesignDaemonLock(lockFile)!;
        rmSync(lockFile);
        const second = acquireDesignDaemonLock(lockFile)!;
        first.release();
        expect(acquireDesignDaemonLock(lockFile)).toBeNull();
        second.release();
        expect(existsSync(lockFile)).toBe(false);
    });

    test("checks the Windows PID through CIM and falls back to WMIC", () => {
        const platform = process.platform;
        const query = spyOn(childProcess, "execFileSync");
        try {
            Object.defineProperty(process, "platform", {value: "win32"});
            query.mockReturnValueOnce("bun daemon-run --marker parax-design-daemon");
            expect(verifyDesignDaemonIdentity(process.pid, "parax-design-daemon")).toBe(true);
            expect(query.mock.calls[0]?.[0]).toBe("powershell.exe");
            expect(query.mock.calls[0]?.[1]).toContain(`$ErrorActionPreference='Stop'; (Get-CimInstance Win32_Process -Filter 'ProcessId=${process.pid}').CommandLine`);
            query.mockImplementationOnce(() => { throw new Error("CIM unavailable"); });
            query.mockReturnValueOnce("CommandLine=bun daemon-run --marker parax-design-daemon");
            expect(verifyDesignDaemonIdentity(process.pid, "parax-design-daemon")).toBe(true);
            expect(query.mock.calls[2]?.slice(0, 2)).toEqual(["wmic", ["process", "where", `processid=${process.pid}`, "get", "commandline", "/value"]]);
            query.mockReturnValueOnce("unrelated command");
            expect(verifyDesignDaemonIdentity(process.pid, "parax-design-daemon")).toBe(false);
        } finally {
            Object.defineProperty(process, "platform", {value: platform});
            query.mockRestore();
        }
    });

    test("requires the command marker before treating a live PID as the daemon", () => {
        expect(verifyDesignDaemonIdentity(process.pid, "parax-design-daemon")).toBe(false);
        expect(verifyDesignDaemonIdentity(999999999, "parax-design-daemon")).toBe(false);
        expect(verifyDesignDaemonIdentity(process.pid, "")).toBe(false);
    });
});
