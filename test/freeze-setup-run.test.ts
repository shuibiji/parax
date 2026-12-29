/**
 * @fileoverview 验证 Freeze 状态命令的路径、事务和清理合同
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {
    chmodSync,
    cpSync,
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
import {canRevokeReads} from "./helpers/fs-caps.ts";
import {basename, dirname, join, parse} from "node:path";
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
 * @param cwd 请求所在项目目录
 * @returns 完整子进程结果
 */
function run(
    args: string[],
    overrides: NodeJS.ProcessEnv = {},
    cwd = workdir,
): CommandResult {
    const result = Bun.spawnSync([process.execPath, CLI, ...args], {
        cwd,
        env: {...process.env, HOME: home, TMPDIR: home, PARAX_STATE_ROOT: undefined, PARAX_PROJECT_SLUG: undefined, SLUG, ...overrides},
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
        expect(freeze).toMatch(/bin\/parax-freeze\.ts"\s+set/);
        expect(unfreeze).toMatch(/bin\/parax-freeze\.ts"\s+clear/);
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
        expect(result.status, "Invalid path exited successfully").toBe(1);
        expect(result.stderr, "Invalid path failure was not explained")
            .toStartWith("parax-freeze: Freeze directory cannot be resolved: /no/such/dir/anywhere: ENOENT");
    });

    test("rejects missing components before parent traversal without replacing the boundary", () => {
        const selected = join(workdir, "selected");
        mkdirSync(selected);
        expect(runSetup(selected).status).toBe(0);
        const before = readFileSync(stateFile());
        for (const requested of ["missing/..", `${workdir}/missing/..`]) {
            const result = runSetup(requested);
            expect(result.status).toBe(1);
            expect(result.stdout).toBe("");
            expect(result.stderr).toStartWith(`parax-freeze: Freeze directory cannot be resolved: ${requested}: ENOENT`);
            expect(readFileSync(stateFile())).toEqual(before);
        }
    });

    test("rejects files and directories that cannot fit the state format", () => {
        const file = join(workdir, "file");
        writeFileSync(file, "text");
        expect(runSetup(file)).toEqual({status: 1, stdout: "",
            stderr: `parax-freeze: Freeze directory cannot be resolved: ${file}: Freeze path is not a directory: ${file}`,
        });
        const multiline = join(workdir, "line\nbreak");
        mkdirSync(multiline);
        expect(runSetup(multiline)).toEqual({status: 1, stdout: "",
            stderr: "parax-freeze: Freeze directory cannot be represented as canonical state",
        });
        expect(existsSync(stateFile())).toBe(false);
    });

    test("never stores the root directory as the boundary", () => {
        const initial = runSetup(workdir);
        expect(initial.status).toBe(0);
        const before = readFileSync(stateFile(), "utf8");
        const result = runSetup("/");
        expect(result).toEqual({status: 1, stdout: "", stderr: "parax-freeze: Freeze directory cannot be the filesystem root"});
        expect(readFileSync(stateFile(), "utf8")).toBe(before);
    });

    test("rejects an empty path without silently freezing the working directory", () => {
        const result = runSetup("");
        expect(result.status).toBe(1);
        expect(result.stderr).toBe("parax-freeze: Freeze directory path cannot be empty");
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

    test("replaces malformed or symlink state without modifying its former target", () => {
        mkdirSync(join(stateFile(), ".."), {recursive: true});
        writeFileSync(stateFile(), "corrupt\nstate\n");
        const inspected = run(["read"]);
        expect(inspected).toEqual({status: 1, stdout: "", stderr: "parax-freeze: Freeze state contains a non-canonical boundary"});
        const malformed = runSetup(workdir);
        expect(malformed.status, malformed.stderr).toBe(0);
        expect(JSON.parse(malformed.stdout).changed).toBe(true);
        expect(readFileSync(stateFile(), "utf8")).toBe(`${workdir}/\n`);

        rmSync(stateFile());
        const foreign = join(home, "foreign.txt");
        writeFileSync(foreign, "foreign\n");
        symlinkSync(foreign, stateFile());
        const linked = runSetup(workdir);
        expect(linked.status, linked.stderr).toBe(0);
        expect(readFileSync(stateFile(), "utf8")).toBe(`${workdir}/\n`);
        expect(readFileSync(foreign, "utf8")).toBe("foreign\n");

        rmSync(stateFile());
        mkdirSync(stateFile());
        const conflict = runSetup(workdir);
        expect(conflict.status).toBe(1);
        expect(conflict.stderr).toStartWith("parax-freeze: EISDIR");
        expect(statSync(stateFile()).isDirectory()).toBe(true);
    });

    test("rejects BOM state, replaces it on set and classifies it as corrupt on clear", () => {
        expect(runSetup(workdir).status).toBe(0);
        const bytes = Buffer.from(`\uFEFF${workdir}/\n`);
        writeFileSync(stateFile(), bytes);
        const inspected = run(["read"]);
        expect(inspected).toEqual({status: 1, stdout: "", stderr: "parax-freeze: Freeze state contains a non-canonical boundary"});
        const replaced = runSetup(workdir);
        expect(replaced.status, replaced.stderr).toBe(0);
        expect(JSON.parse(replaced.stdout).changed).toBe(true);
        expect(readFileSync(stateFile())).toEqual(Buffer.from(`${workdir}/\n`));
        writeFileSync(stateFile(), bytes);
        const cleared = runUnfreeze();
        expect(cleared.status, cleared.stderr).toBe(0);
        expect(JSON.parse(cleared.stdout)).toEqual({
            changed: true, path: stateFile(), removed: "corrupt", boundary: null,
        });
        expect(existsSync(stateFile())).toBe(false);
    });

    test("rejects the filesystem root and clears it as corrupt state", () => {
        expect(runSetup(workdir).status).toBe(0);
        writeFileSync(stateFile(), `${parse(workdir).root}/\n`);
        const inspected = run(["read"]);
        expect(inspected).toEqual({status: 1, stdout: "", stderr: "parax-freeze: Freeze state contains a non-canonical boundary"});
        const cleared = runUnfreeze();
        expect(cleared.status, cleared.stderr).toBe(0);
        expect(JSON.parse(cleared.stdout)).toEqual({
            changed: true, path: stateFile(), removed: "corrupt", boundary: null,
        });
        expect(existsSync(stateFile())).toBe(false);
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
                HOME: home, TMPDIR: home,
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
    test("rejects fallback project identity but preserves explicit unknown for set, read and clear", () => {
        const project = join(workdir, "项目");
        mkdirSync(project);
        const explicit = {SLUG: "unknown"};
        const initial = run(["set", workdir], explicit, project);
        expect(initial.status, initial.stderr).toBe(0);
        for (const args of [["set", project], ["read"], ["clear"]]) {
            expect(run(args, {SLUG: undefined}, project)).toEqual({
                status: 1, stdout: "", stderr: "parax-freeze: Freeze cannot identify the current project",
            });
        }
        const read = run(["read"], {SLUG: undefined, PARAX_PROJECT_SLUG: "unknown"}, project);
        expect(JSON.parse(read.stdout).boundary).toBe(`${workdir}/`);
        expect(JSON.parse(run(["clear"], explicit, project).stdout).removed).toBe("valid");
    });

    test("read and clear derive the project without creating state or a slug cache", () => {
        const root = join(home, ".parax");
        const path = join(root, "projects", basename(workdir), "freeze-dir.txt");
        for (const action of ["read", "clear"]) {
            const result = run([action], {SLUG: undefined});
            expect(result.status, result.stderr).toBe(0);
            expect(JSON.parse(result.stdout)).toEqual(action === "read" ? {path, active: false, boundary: null}
                : {path, changed: false, removed: "absent", boundary: null});
            expect(existsSync(root)).toBe(false);
        }
    });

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

        const repeated = runUnfreeze({PARAX_STATE_ROOT: customState});
        expect(repeated.status, repeated.stderr).toBe(0);
        expect(JSON.parse(repeated.stdout)).toEqual({
            changed: false,
            path: stateFile(customState),
            removed: "absent",
            boundary: null,
        });
    });

    test.skipIf(!canRevokeReads())("clear classifies unreadable state as corrupt without inventing a boundary", () => {
        expect(runSetup(workdir).status).toBe(0);
        chmodSync(stateFile(), 0);
        expect(() => readFileSync(stateFile())).toThrow();
        const cleared = runUnfreeze();
        expect(cleared.status, cleared.stderr).toBe(0);
        expect(JSON.parse(cleared.stdout)).toEqual({
            changed: true, path: stateFile(), removed: "corrupt", boundary: null,
        });
        expect(existsSync(stateFile())).toBe(false);
    });

    test("clear rejects invalid context without removing the current boundary", () => {
        expect(runSetup(workdir).status).toBe(0);
        const before = readFileSync(stateFile());
        const contexts: Record<string, string>[] = [{SLUG: "../other"}, {SLUG: ""}, {PARAX_STATE_ROOT: "relative"}, {PARAX_STATE_ROOT: "   "}];
        for (const overrides of contexts) {
            const cleared = runUnfreeze(overrides);
            expect(cleared.status).toBe(1);
            expect(cleared.stdout).toBe("");
            expect(cleared.stderr).toBe(overrides.SLUG === undefined ? "parax-freeze: ParaX state root must be absolute"
                : `parax-freeze: invalid project slug: ${overrides.SLUG}`.trimEnd());
            expect(readFileSync(stateFile())).toEqual(before);
        }
        expect(existsSync(join(workdir, "relative"))).toBe(false);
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


describe("Freeze context and input", () => {
    test("runs the Unfreeze command without a preset slug from an installation with spaces", () => {
        const installation = join(home, "installed runtime");
        for (const file of ["bin/parax-freeze.ts", "lib/safety/freeze.ts", "lib/file-write.ts",
            "lib/config/settings.ts", "lib/safety/branch-guard.ts", "lib/git-repo.ts", "lib/db", "lib/orchestrator/runtime-types.ts"]) {
            const dst = join(installation, file);
            mkdirSync(dirname(dst), {recursive: true});
            cpSync(join(ROOT, file), dst, {recursive: true});
        }
        writeFileSync(join(workdir, "package.json"), '{"name":"standalone"}\n');
        const template = readFileSync(join(ROOT, "skills/unfreeze/SKILL.md.tmpl"), "utf8");
        const [clear, read] = [...template.matchAll(/```bash\n([\s\S]*?)```/g)]
            .map(match => match[1]!).filter(cmd => /parax-freeze\.ts" (?:clear|read)\b/.test(cmd));
        expect(clear).toBeDefined();
        expect(read).toBeDefined();
        const env = {...process.env, HOME: home, TMPDIR: home, PARAX_STATE_ROOT: join(home, "custom state"),
            SLUG: undefined, PARAX_PROJECT_SLUG: undefined, PARAX_ROOT: installation};
        const seeded = Bun.spawnSync([process.execPath, CLI, "set", workdir], {
            cwd: workdir, env, stdout: "pipe", stderr: "pipe",
        });
        expect(seeded.exitCode, seeded.stderr.toString()).toBe(0);
        const previous = JSON.parse(seeded.stdout.toString());
        const result = Bun.spawnSync(["/bin/bash", "-c", clear!], {
            cwd: workdir, env, stdout: "pipe", stderr: "pipe",
        });
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        expect(JSON.parse(result.stdout.toString())).toEqual({
            changed: true, path: previous.path, removed: "valid", boundary: `${workdir}/`,
        });
        expect(existsSync(previous.path)).toBe(false);
        const inspected = Bun.spawnSync(["/bin/bash", "-c", read!], {
            cwd: workdir, env, stdout: "pipe", stderr: "pipe",
        });
        expect(inspected.exitCode, inspected.stderr.toString()).toBe(0);
        expect(JSON.parse(inspected.stdout.toString())).toEqual({
            active: false, path: previous.path, boundary: null,
        });
        const invalid = Bun.spawnSync(["/bin/bash", "-c", clear!], {
            cwd: workdir, env: {...env, PARAX_STATE_ROOT: "relative-state"}, stdout: "pipe", stderr: "pipe",
        });
        expect(invalid.exitCode).toBe(1);
        expect(invalid.stderr.toString()).toBe("parax-freeze: ParaX state root must be absolute\n");
        expect(existsSync(join(workdir, "relative-state"))).toBe(false);
    });

    test("activate only requests native activation and accepts no extra argument", () => {
        const result = run(["activate"]);
        expect(result.status, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout)).toEqual({requested: true});
        expect(existsSync(join(home, ".parax"))).toBe(false);
        expect(run(["activate", "session-id"])).toEqual({status: 1, stdout: "",
            stderr: "parax-freeze: invalid arguments for Freeze activate",
        });
    });

    test("rejects whitespace-only directories and preserves spaces in real names", () => {
        mkdirSync(join(workdir, "   "));
        expect(runSetup("   ")).toEqual({status: 1, stdout: "", stderr: "parax-freeze: Freeze directory path cannot be empty"});
        const named = join(workdir, " path with spaces ");
        mkdirSync(named);
        expect(JSON.parse(runSetup(named).stdout).boundary).toBe(`${named}/`);
    });

    test("passes quotes and shell-looking directory names as one literal argument", () => {
        const selected = join(workdir, ' directory "quote" \'single\' $(touch never-run) ');
        mkdirSync(selected);
        const result = runSetup(selected);
        expect(result.status, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout).boundary).toBe(`${selected}/`);
        expect(existsSync(join(workdir, "never-run"))).toBe(false);
    });

    test.each([SLUG, undefined])("shares the default boundary across empty and unset state roots with slug %s", (slug) => {
        const empty = {SLUG: slug, PARAX_STATE_ROOT: ""};
        const path = join(home, ".parax", "projects", slug ?? basename(workdir), "freeze-dir.txt");
        const boundary = `${workdir}/`;
        const set = run(["set", workdir], empty);
        expect(set.status, set.stderr).toBe(0);
        expect(JSON.parse(set.stdout)).toEqual({changed: true, path, boundary});
        expect(readFileSync(path, "utf8")).toBe(`${boundary}\n`);
        for (const env of [{SLUG: slug}, empty]) {
            const read = run(["read"], env);
            expect(read.status, read.stderr).toBe(0);
            expect(JSON.parse(read.stdout)).toEqual({active: true, path, boundary});
        }
        const clear = run(["clear"], empty);
        expect(clear.status, clear.stderr).toBe(0);
        expect(JSON.parse(clear.stdout)).toEqual({changed: true, path, removed: "valid", boundary});
        expect(existsSync(path)).toBe(false);
    });

    test("rejects relative state roots and illegal explicit project names", () => {
        for (const root of ["relative", "   "]) {
            for (const action of [["set", workdir], ["read"], ["clear"]]) {
                expect(run(action, {PARAX_STATE_ROOT: root})).toEqual({
                    status: 1, stdout: "", stderr: "parax-freeze: ParaX state root must be absolute",
                });
            }
        }
        expect(existsSync(join(workdir, "relative"))).toBe(false);
        for (const slug of ["../outside", ".", "..", "bad/name", " padded ", ""]) {
            expect(runSetup(workdir, {SLUG: slug})).toEqual({status: 1, stdout: "",
                stderr: `parax-freeze: invalid project slug: ${slug}`.trimEnd(),
            });
        }
    });

    test("resolves a chosen link before its following parent component", () => {
        const outside = join(home, "outside");
        mkdirSync(join(outside, "nested"), {recursive: true});
        symlinkSync(join(outside, "nested"), join(workdir, "link"));
        const result = runSetup("link/..");
        expect(result.status, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout).boundary).toBe(`${outside}/`);
    });

    test.skipIf(!canRevokeReads())("replaces unreadable old state with a new boundary", () => {
        expect(runSetup(workdir).status).toBe(0);
        chmodSync(stateFile(), 0);
        expect(() => readFileSync(stateFile())).toThrow();
        const result = runSetup(workdir);
        expect(result.status, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout).changed).toBe(true);
        expect(readFileSync(stateFile(), "utf8")).toBe(`${workdir}/\n`);
    });

    test("clear preserves a stale but valid old boundary and refuses recursive removal", () => {
        const selected = join(workdir, "selected");
        mkdirSync(selected);
        expect(runSetup(selected).status).toBe(0);
        rmSync(selected, {recursive: true});
        const result = runUnfreeze();
        expect(result.status, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout)).toMatchObject({removed: "valid", boundary: `${selected}/`});
        mkdirSync(stateFile());
        writeFileSync(join(stateFile(), "keep"), "keep");
        const conflict = runUnfreeze();
        expect(conflict.status).toBe(1);
        expect(conflict.stderr).toContain("rm returned EISDIR");
        expect(readFileSync(join(stateFile(), "keep"), "utf8")).toBe("keep");
    });
});

/**
 * 在真实状态命令中注入一个文件操作失败
 * @param action 状态操作
 * @param argument 可选设置目录
 * @param stage 失败所在的文件操作阶段
 */
function failAt(action: string, argument: string | null, stage: "before-write" | "before-clear"): CommandResult {
    const preload = join(home, "state-failure.js");
    writeFileSync(preload, `
/**
 * @fileoverview 在指定状态文件操作处报告失败，其他文件操作照常执行
 */
import {mock} from "bun:test";
import * as fs from "node:fs";
const original = {...fs};
const target = ${JSON.stringify(stateFile())};
const stage = ${JSON.stringify(stage)};
mock.module("node:fs", () => ({
    ...original,
    /**
     * 在替换目标前报告失败
     * @param source 临时文件
     * @param destination 正式文件
     */
    renameSync: (source, destination) => {
        if (destination === target && stage === "before-write") {
            throw new Error("Injected before publication");
        }
        return original.renameSync(source, destination);
    },
    /**
     * 在删除目标前报告失败
     * @param args 文件删除参数
     */
    rmSync: (...args) => {
        if (args[0] === target && stage === "before-clear") {
            throw new Error("Injected before removal");
        }
        return original.rmSync(...args);
    },
}));
`);
    const result = Bun.spawnSync([process.execPath, "--preload", preload, CLI, action,
        ...(argument === null ? [] : [argument])], {
        cwd: workdir,
        env: {...process.env, HOME: home, TMPDIR: home, PARAX_STATE_ROOT: undefined, SLUG},
        stdout: "pipe", stderr: "pipe",
    });
    return {status: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString()};
}

describe("Freeze failed state operations", () => {
    test("preserves the old boundary when publication fails before replacement", () => {
        expect(runSetup(workdir).status).toBe(0);
        const selected = join(workdir, "selected");
        mkdirSync(selected);
        const result = failAt("set", selected, "before-write");
        expect(result.status).toBe(1);
        expect(result.stderr).toContain("Injected before publication");
        expect(result.stdout).toBe("");
        expect(JSON.parse(run(["read"]).stdout).boundary).toBe(`${workdir}/`);
        expect(readdirSync(join(stateFile(), ".."))).toEqual(["freeze-dir.txt"]);
    });

    test("reports failed removal while the original boundary remains readable", () => {
        expect(runSetup(workdir).status).toBe(0);
        const result = failAt("clear", null, "before-clear");
        expect(result.status).toBe(1);
        expect(result.stderr).toContain("Injected before removal");
        expect(result.stdout).toBe("");
        const inspected = run(["read"]);
        expect(inspected.status, inspected.stderr).toBe(0);
        expect(JSON.parse(inspected.stdout)).toEqual({
            active: true, path: stateFile(), boundary: `${workdir}/`,
        });
    });
});
