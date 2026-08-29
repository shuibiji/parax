/**
 * @fileoverview 验证 Freeze 状态命令的路径、事务和清理合同
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    statSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-freeze.ts");
const SLUG = "fixture";

let home = "";
let workdir = UNINITIALIZED_DIR;

interface CommandResult {
    status: number;
    stdout: string;
    stderr: string;
}

/**
 * 返回 Freeze 状态文件路径
 * @param stateRoot 可选状态根目录
 * @returns 状态文件路径
 */
function stateFile(stateRoot = join(home, ".parax")): string {
    return join(stateRoot, "projects", SLUG, "freeze-dir.txt");
}

/**
 * 执行 Freeze 状态命令
 * @param args 命令参数
 * @param overrides 环境变量覆盖值
 * @returns 完整子进程结果
 */
function run(
    args: string[],
    overrides: Record<string, string> = {},
): CommandResult {
    const result = Bun.spawnSync([process.execPath, CLI, ...args], {
        cwd: workdir,
        env: {...process.env, HOME: home, SLUG, ...overrides},
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        status: result.exitCode,
        stdout: result.stdout.toString().trim(),
        stderr: result.stderr.toString().trim(),
    };
}

/**
 * 设置 Freeze 边界
 * @param userPath 用户提供的目录路径
 * @param overrides 环境变量覆盖值
 * @returns 完整子进程结果
 */
function runSetup(
    userPath: string,
    overrides: Record<string, string> = {},
): CommandResult {
    return run(["set", userPath], overrides);
}

/**
 * 清除 Freeze 边界
 * @param overrides 环境变量覆盖值
 * @returns 完整子进程结果
 */
function runUnfreeze(
    overrides: Record<string, string> = {},
): CommandResult {
    return run(["clear"], overrides);
}

beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "parax-freeze-home-"));
    workdir = mkdtempSync(join(tmpdir(), "parax-freeze-work-"));
});

afterEach(() => {
    for (const directory of [home, workdir]) {
        rmSync(directory, {recursive: true, force: true});
    }
});

describe("Freeze Skill state ownership", () => {
    test("delegates formal state writes and removal to the TypeScript command", () => {
        const freeze = readFileSync(join(ROOT, "skills", "freeze", "SKILL.md"), "utf8");
        const unfreeze = readFileSync(join(ROOT, "skills", "unfreeze", "SKILL.md"), "utf8");
        expect(freeze).toContain("bin/parax-freeze.ts set");
        expect(unfreeze).toContain("bin/parax-freeze.ts clear");
        expect(freeze).not.toContain("FREEZE_DIR=$(cd");
        expect(freeze).not.toContain("printf '%s\\n' \"$FREEZE_DIR\"");
        expect(unfreeze).not.toContain("rm -f \"$STATE\"");
        expect(unfreeze).not.toContain("cat \"$STATE\"");
    });
});

describe("invalid Freeze paths", () => {
    test("rejects a missing path without writing state", () => {
        const result = runSetup("/no/such/dir/anywhere");
        expect(existsSync(stateFile()), "Invalid path wrote a state file").toBe(false);
        expect(result.status, "Invalid path exited successfully").not.toBe(0);
        expect(result.stderr, "Invalid path failure was not explained")
            .toMatch(/not found|directory|freeze/i);
    });

    test("never stores the root directory as the boundary", () => {
        const initial = runSetup(workdir);
        expect(initial.status).toBe(0);
        const before = readFileSync(stateFile(), "utf8");
        const result = runSetup("/");
        expect(result.status).not.toBe(0);
        expect(readFileSync(stateFile(), "utf8")).toBe(before);
    });

    test("rejects an empty path without silently freezing the working directory", () => {
        const result = runSetup("");
        expect(result.status).not.toBe(0);
        expect(result.stderr).toMatch(/path|directory|freeze/i);
        expect(existsSync(stateFile())).toBe(false);
    });
});

describe("valid Freeze paths", () => {
    test("stores canonical private state below the slug directory", () => {
        const result = runSetup(workdir);
        expect(result.status, result.stderr).toBe(0);
        expect(readFileSync(stateFile(), "utf8")).toBe(`${workdir}/\n`);
        expect(statSync(stateFile()).mode & 0o777).toBe(0o600);
        expect(JSON.parse(result.stdout)).toEqual({
            changed: true,
            path: stateFile(),
            boundary: `${workdir}/`,
        });
        const inspected = run(["read"]);
        expect(inspected.status, inspected.stderr).toBe(0);
        expect(JSON.parse(inspected.stdout)).toEqual({
            active: true,
            path: stateFile(),
            boundary: `${workdir}/`,
        });
    });

    test("resolves a relative path to an absolute physical directory", () => {
        const result = runSetup(".");
        expect(result.status, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout).boundary).toBe(`${workdir}/`);
    });

    test("does not duplicate an existing trailing slash", () => {
        expect(runSetup(`${workdir}/`).status).toBe(0);
        expect(readFileSync(stateFile(), "utf8")).toBe(`${workdir}/\n`);
    });

    test("stores state below the slug in PARAX_STATE_ROOT", () => {
        const customState = join(home, "custom-state");
        const result = runSetup(workdir, {PARAX_STATE_ROOT: customState});
        expect(result.status, result.stderr).toBe(0);
        expect(readFileSync(stateFile(customState), "utf8")).toBe(`${workdir}/\n`);
        expect(existsSync(stateFile())).toBe(false);
    });

    test("keeps identical retries unchanged and replaces a different valid boundary", () => {
        const other = join(workdir, "other");
        mkdirSync(other);
        expect(JSON.parse(runSetup(workdir).stdout).changed).toBe(true);
        expect(JSON.parse(runSetup(workdir).stdout).changed).toBe(false);
        const replaced = runSetup(other);
        expect(replaced.status, replaced.stderr).toBe(0);
        expect(JSON.parse(replaced.stdout)).toMatchObject({
            changed: true,
            boundary: `${other}/`,
        });
        expect(readFileSync(stateFile(), "utf8")).toBe(`${other}/\n`);
    });

    test("preserves malformed or symlink state instead of overwriting it", () => {
        mkdirSync(join(stateFile(), ".."), {recursive: true});
        writeFileSync(stateFile(), "corrupt\nstate\n");
        const inspected = run(["read"]);
        expect(inspected.status).not.toBe(0);
        expect(inspected.stdout).toBe("");
        const malformed = runSetup(workdir);
        expect(malformed.status).not.toBe(0);
        expect(readFileSync(stateFile(), "utf8")).toBe("corrupt\nstate\n");

        rmSync(stateFile());
        const foreign = join(home, "foreign.txt");
        writeFileSync(foreign, "foreign\n");
        symlinkSync(foreign, stateFile());
        const linked = runSetup(workdir);
        expect(linked.status).not.toBe(0);
        expect(readFileSync(foreign, "utf8")).toBe("foreign\n");

        rmSync(stateFile());
        mkdirSync(stateFile());
        const conflict = runSetup(workdir);
        expect(conflict.status).not.toBe(0);
        expect(statSync(stateFile()).isDirectory()).toBe(true);
    });

    test("cleans recognized interrupted temp files and preserves unrelated files", () => {
        expect(runSetup(workdir).status).toBe(0);
        const interrupted = `${stateFile()}.${process.pid}.${crypto.randomUUID()}.tmp`;
        const unrelated = `${stateFile()}.backup`;
        writeFileSync(interrupted, "partial\n");
        writeFileSync(unrelated, "backup\n");
        expect(runSetup(workdir).status).toBe(0);
        expect(existsSync(interrupted)).toBe(false);
        expect(readFileSync(unrelated, "utf8")).toBe("backup\n");
    });

    test("publishes one complete marker under concurrent writes", async () => {
        const firstBoundary = join(workdir, "first");
        const secondBoundary = join(workdir, "second");
        const customState = join(home, "concurrent-state");
        mkdirSync(firstBoundary, {recursive: true});
        mkdirSync(secondBoundary, {recursive: true});
        const children = [firstBoundary, secondBoundary].map((candidate) => Bun.spawn([
            process.execPath,
            CLI,
            "set",
            candidate,
        ], {
            cwd: workdir,
            env: {
                ...process.env,
                HOME: home,
                SLUG,
                PARAX_STATE_ROOT: customState,
            },
            stdin: "ignore",
            stdout: "pipe",
            stderr: "pipe",
        }));
        const results = await Promise.all(children.map(async (child) => ({
            exitCode: await child.exited,
            stderr: await new Response(child.stderr).text(),
        })));
        expect(
            results.map((result) => result.exitCode),
            results.map((result) => result.stderr).join("\n"),
        ).toEqual([0, 0]);
        expect([
            `${firstBoundary}/\n`,
            `${secondBoundary}/\n`,
        ]).toContain(readFileSync(stateFile(customState), "utf8"));
        expect(readdirSync(join(customState, "projects", SLUG))).toEqual(["freeze-dir.txt"]);
    });
});

describe("Unfreeze state removal", () => {
    test("removes a valid marker from the slug directory", () => {
        const customState = join(home, "custom-state");
        expect(runSetup(workdir, {PARAX_STATE_ROOT: customState}).status).toBe(0);
        const result = runUnfreeze({PARAX_STATE_ROOT: customState});
        expect(result.status, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout)).toEqual({
            changed: true,
            path: stateFile(customState),
            removed: "valid",
            boundary: `${workdir}/`,
        });
        expect(existsSync(stateFile(customState))).toBe(false);
    });

    test("explicitly removes malformed state and remains idempotent", () => {
        const customState = join(home, "custom-state");
        const marker = stateFile(customState);
        mkdirSync(join(marker, ".."), {recursive: true});
        writeFileSync(marker, "corrupt\nstate\n");
        const corrupt = runUnfreeze({PARAX_STATE_ROOT: customState});
        expect(corrupt.status, corrupt.stderr).toBe(0);
        expect(JSON.parse(corrupt.stdout)).toMatchObject({
            changed: true,
            removed: "corrupt",
            boundary: null,
        });
        expect(existsSync(marker)).toBe(false);

        const foreign = join(home, "foreign-freeze.txt");
        writeFileSync(foreign, "foreign\n");
        symlinkSync(foreign, marker);
        const linked = runUnfreeze({PARAX_STATE_ROOT: customState});
        expect(linked.status, linked.stderr).toBe(0);
        expect(JSON.parse(linked.stdout)).toMatchObject({
            changed: true,
            removed: "corrupt",
            boundary: null,
        });
        expect(readFileSync(foreign, "utf8")).toBe("foreign\n");
        expect(existsSync(marker)).toBe(false);

        const repeated = runUnfreeze({PARAX_STATE_ROOT: customState});
        expect(repeated.status, repeated.stderr).toBe(0);
        expect(JSON.parse(repeated.stdout)).toEqual({
            changed: false,
            path: marker,
            removed: "absent",
            boundary: null,
        });
    });
});
