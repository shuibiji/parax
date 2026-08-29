/**
 * @fileoverview 验证上下文检查点命令的写入、发现、读取和并发合同
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {
    chmodSync,
    existsSync,
    lstatSync,
    mkdtempSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-context-checkpoint.ts");
const SLUG = "fixture";

let home = "";
let workdir = "";
let stateRoot = "";

interface CommandResult {
    status: number;
    stdout: string;
    stderr: string;
}

interface SaveInput {
    title: string;
    source_skill: string;
    summary: string;
    decisions_made: string;
    remaining_work: string;
    notes: string;
}

/**
 * 返回完整的检查点目录
 * @returns 检查点目录
 */
function checkpointDir(): string {
    return join(stateRoot, "projects", SLUG, "checkpoints");
}

/**
 * 返回标准保存输入
 * @param overrides 需要覆盖的字段
 * @returns 保存输入
 */
function input(overrides: Partial<SaveInput> = {}): SaveInput {
    return {
        title: "Authentication refactor",
        source_skill: "implement",
        summary: "The authentication flow is partially implemented.",
        decisions_made: "- Keep session validation at the service boundary.",
        remaining_work: "1. Add the expired-session case.",
        notes: "- The external review timed out once.",
        ...overrides,
    };
}

/**
 * 执行上下文检查点命令
 * @param args 命令参数
 * @param body 标准输入对象
 * @param overrides 环境变量覆盖值
 * @returns 完整子进程结果
 */
function run(
    args: string[],
    body?: unknown,
    overrides: Record<string, string> = {},
): CommandResult {
    let commandArgs = args;
    if (body !== undefined) {
        const inputPath = join(home, `context-input-${crypto.randomUUID()}.json`);
        writeFileSync(inputPath, `${JSON.stringify(body)}\n`, {mode: 0o600});
        commandArgs = args[0] === "save" ? [...args, inputPath] : args;
    }
    const result = Bun.spawnSync([process.execPath, CLI, ...commandArgs], {
        cwd: workdir,
        env: {
            ...process.env,
            HOME: home,
            PARAX_STATE_ROOT: stateRoot,
            PARAX_CONTEXT_TIMESTAMP: "20260812-120000",
            SLUG,
            ...overrides,
        },
        stdin: "ignore",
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
 * 在夹具仓库中执行 Git 命令
 * @param args Git 参数
 * @returns 标准输出
 */
function git(...args: string[]): string {
    const result = Bun.spawnSync(["git", ...args], {
        cwd: workdir,
        stdout: "pipe",
        stderr: "pipe",
    });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    return result.stdout.toString().trim();
}

/**
 * 保存检查点并返回闭合结果
 * @param body 保存输入
 * @param overrides 环境变量覆盖值
 * @returns 保存结果
 */
function save(
    body: SaveInput = input(),
    overrides: Record<string, string> = {},
): Record<string, unknown> {
    const result = run(["save"], body, overrides);
    expect(result.status, result.stderr).toBe(0);
    return JSON.parse(result.stdout) as Record<string, unknown>;
}

beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "parax-context-home-"));
    workdir = mkdtempSync(join(tmpdir(), "parax-context-work-"));
    stateRoot = join(home, "state");
    git("init", "-q");
    git("config", "user.email", "fixture@example.test");
    git("config", "user.name", "Fixture");
    writeFileSync(join(workdir, "README.md"), "# Fixture\n");
    git("add", "README.md");
    git("commit", "-qm", "fixture");
});

afterEach(() => {
    rmSync(home, {recursive: true, force: true});
    rmSync(workdir, {recursive: true, force: true});
});

describe("Context Save Skill ownership", () => {
    test("delegates structure allocation and publication to the TypeScript command", () => {
        const skill = readFileSync(join(ROOT, "skills", "context-save", "SKILL.md"), "utf8");
        expect(skill).toContain("bin/parax-context-checkpoint.ts save");
        expect(skill).not.toContain("PARAX_CONTEXT_PREPARE_SAVE_BEGIN");
        expect(skill).not.toContain("CONTEXT_TEMP");
        expect(skill).not.toContain("mv --");
        expect(skill).not.toContain("rmdir --");
        expect(skill).not.toContain("Write to the exact");
    });

    test("makes Restore consume strict list and read JSON without shell discovery", () => {
        const skill = readFileSync(join(ROOT, "skills", "context-restore", "SKILL.md"), "utf8");
        expect(skill).toContain("bin/parax-context-checkpoint.ts list --all");
        expect(skill).toContain("bin/parax-context-checkpoint.ts read");
        expect(skill).not.toContain("find \"$CONTEXT_DIR\"");
        expect(skill).not.toContain("read the selected file");
        expect(skill).toContain("Never read a checkpoint Markdown file directly");
    });
});

describe("Context checkpoint writer", () => {
    test("renders canonical private Markdown below the project slug", () => {
        const result = save();
        const expected = join(
            checkpointDir(),
            "20260812-120000-0001-authentication-refactor.md",
        );
        expect(result).toMatchObject({changed: true, path: expected});
        expect(result["checkpoint"]).toMatchObject({
            title: "Authentication refactor",
            branch: git("branch", "--show-current") || "unknown",
            head: git("rev-parse", "HEAD"),
            dirty: "no",
            source_skill: "implement",
        });
        expect(readFileSync(expected, "utf8")).toBe([
            "---",
            `branch: ${git("branch", "--show-current") || "unknown"}`,
            `head: ${git("rev-parse", "HEAD")}`,
            "dirty: no",
            "source_skill: implement",
            "---",
            "",
            "## Working on: Authentication refactor",
            "",
            "### Summary",
            "",
            "The authentication flow is partially implemented.",
            "",
            "### Decisions Made",
            "",
            "- Keep session validation at the service boundary.",
            "",
            "### Remaining Work",
            "",
            "1. Add the expired-session case.",
            "",
            "### Notes",
            "",
            "- The external review timed out once.",
            "",
        ].join("\n"));
        expect(lstatSync(expected).mode & 0o777).toBe(0o600);
        expect(lstatSync(checkpointDir()).mode & 0o777).toBe(0o700);
        expect(lstatSync(join(checkpointDir(), "..")).mode & 0o777).toBe(0o700);
    });

    test("uses a valid UTC filename timestamp during normal runs", () => {
        const inputPath = join(home, "normal-clock-input.json");
        writeFileSync(inputPath, `${JSON.stringify(input())}\n`, {mode: 0o600});
        const env = {
            ...process.env,
            HOME: home,
            PARAX_STATE_ROOT: stateRoot,
            SLUG,
        };
        const result = Bun.spawnSync([process.execPath, CLI, "save", inputPath], {
            cwd: workdir,
            env,
            stdin: "ignore",
            stdout: "pipe",
            stderr: "pipe",
        });
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        const parsed = JSON.parse(result.stdout.toString()) as {path: string};
        expect(parsed.path).toMatch(
            /\/\d{8}-\d{6}-0001-authentication-refactor\.md$/,
        );
    });

    test("derives a bounded filename slug without changing the saved title", () => {
        const title = "登录流程 / Résumé cleanup";
        const result = save(input({title}));
        expect(String(result["path"])).toMatch(
            /20260812-120000-0001-resume-cleanup\.md$/,
        );
        expect((result["checkpoint"] as Record<string, unknown>)["title"]).toBe(title);
    });

    test("keeps an identical retry idempotent and allocates changed content", () => {
        const first = save();
        const repeated = save();
        const changed = save(input({summary: "A different saved state."}));
        expect(repeated).toEqual({...first, changed: false});
        expect(changed).toMatchObject({changed: true});
        expect(String(changed["path"])).toMatch(/-0002-authentication-refactor\.md$/);
        expect(readdirSync(checkpointDir()).filter((name) => name.endsWith(".md"))).toHaveLength(2);
    });

    test("rejects unsupported deletion and preserves the formal checkpoint", () => {
        const written = save();
        const path = String(written["path"]);
        const removed = run(["remove", path]);
        expect(removed.status).not.toBe(0);
        expect(removed.stdout).toBe("");
        expect(existsSync(path)).toBe(true);
    });

    test("rejects malformed input without publishing a partial checkpoint", () => {
        for (const body of [
            {},
            {...input(), extra: true},
            {...input(), source_skill: "context-save"},
            {...input(), summary: ""},
            {...input(), notes: "bad\0value"},
        ]) {
            const result = run(["save"], body);
            expect(result.status).not.toBe(0);
            expect(result.stdout).toBe("");
        }
        expect(existsSync(checkpointDir())
            ? readdirSync(checkpointDir()).filter((name) => name.endsWith(".md"))
            : []).toEqual([]);
    });

    test("does not overwrite malformed state or a symlink collision", () => {
        mkdirSync(checkpointDir(), {recursive: true});
        const collision = join(
            checkpointDir(),
            "20260812-120000-0001-authentication-refactor.md",
        );
        writeFileSync(collision, "corrupt\n");
        const malformed = run(["save"], input());
        expect(malformed.status).not.toBe(0);
        expect(readFileSync(collision, "utf8")).toBe("corrupt\n");

        rmSync(collision);
        const foreign = join(home, "foreign.md");
        writeFileSync(foreign, "foreign\n");
        symlinkSync(foreign, collision);
        const linked = run(["save"], input());
        expect(linked.status).not.toBe(0);
        expect(readFileSync(foreign, "utf8")).toBe("foreign\n");
    });

    test("cleans recognized atomic temps and preserves unrelated files", () => {
        const first = save();
        const path = String(first["path"]);
        const interrupted = `${path}.${process.pid}.${crypto.randomUUID()}.tmp`;
        const unrelated = `${path}.backup`;
        writeFileSync(interrupted, "partial\n");
        writeFileSync(unrelated, "backup\n");
        const repeated = save();
        expect(repeated).toMatchObject({changed: false, path});
        expect(existsSync(interrupted)).toBe(false);
        expect(readFileSync(unrelated, "utf8")).toBe("backup\n");
    });

    test("serializes concurrent saves into complete unique files", async () => {
        const bodies = [
            input({summary: "First concurrent state."}),
            input({summary: "Second concurrent state."}),
        ];
        const inputPaths = bodies.map((body) => {
            const path = join(home, `concurrent-input-${crypto.randomUUID()}.json`);
            writeFileSync(path, `${JSON.stringify(body)}\n`, {mode: 0o600});
            return path;
        });
        const children = inputPaths.map((inputPath) => Bun.spawn([
            process.execPath,
            CLI,
            "save",
            inputPath,
        ], {
            cwd: workdir,
            env: {
                ...process.env,
                HOME: home,
                PARAX_STATE_ROOT: stateRoot,
                PARAX_CONTEXT_TIMESTAMP: "20260812-120000",
                SLUG,
            },
            stdin: "ignore",
            stdout: "pipe",
            stderr: "pipe",
        }));
        const results = await Promise.all(children.map(async (child) => ({
            status: await child.exited,
            stdout: await new Response(child.stdout).text(),
            stderr: await new Response(child.stderr).text(),
        })));
        expect(
            results.map((result) => result.status),
            results.map((result) => result.stderr).join("\n"),
        ).toEqual([0, 0]);
        const paths = results.map((result) =>
            String((JSON.parse(result.stdout) as Record<string, unknown>)["path"])
        );
        expect(new Set(paths).size).toBe(2);
        expect(readdirSync(checkpointDir()).filter((name) => name.endsWith(".md")).sort())
            .toEqual([
                "20260812-120000-0001-authentication-refactor.md",
                "20260812-120000-0002-authentication-refactor.md",
            ]);
        for (const path of paths) {
            expect(readFileSync(path, "utf8")).toMatch(/^---\n[\s\S]+\n$/);
        }
    });
});

describe("Context checkpoint strict consumers", () => {
    test("lists validated metadata in filename order and filters the current branch", () => {
        const mainBranch = git("branch", "--show-current") || "unknown";
        save(input({title: "Main checkpoint"}), {PARAX_CONTEXT_TIMESTAMP: "20260812-120000"});
        git("checkout", "-qb", "other-branch");
        save(input({title: "Other checkpoint"}), {PARAX_CONTEXT_TIMESTAMP: "20260812-120100"});

        const current = run(["list"]);
        expect(current.status, current.stderr).toBe(0);
        expect(JSON.parse(current.stdout)).toMatchObject({
            branch: "other-branch",
            checkpoints: [{title: "Other checkpoint", branch: "other-branch"}],
        });
        const all = run(["list", "--all"]);
        expect(all.status, all.stderr).toBe(0);
        const parsed = JSON.parse(all.stdout) as {
            branch: string;
            checkpoints: Array<{title: string; branch: string}>;
        };
        expect(parsed.branch).toBe("other-branch");
        expect(parsed.checkpoints).toEqual([
            expect.objectContaining({title: "Other checkpoint", branch: "other-branch"}),
            expect.objectContaining({title: "Main checkpoint", branch: mainBranch}),
        ]);
    });

    test("returns a validated empty list only when no formal candidate exists", () => {
        const result = run(["list", "--all"]);
        expect(result.status, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout)).toEqual({
            branch: git("branch", "--show-current") || "unknown",
            checkpoints: [],
        });
    });

    test("fails the whole list for malformed unreadable or linked candidates", () => {
        mkdirSync(checkpointDir(), {recursive: true});
        const candidate = join(checkpointDir(), "20260812-120000-0001-corrupt.md");
        const mutations: Array<() => void> = [
            () => writeFileSync(candidate, "corrupt\n"),
            () => writeFileSync(candidate, Buffer.from([0xff, 0x0a])),
            () => {
                writeFileSync(join(home, "foreign-checkpoint.md"), "foreign\n");
                symlinkSync(join(home, "foreign-checkpoint.md"), candidate);
            },
        ];
        for (const mutate of mutations) {
            rmSync(candidate, {recursive: true, force: true});
            mutate();
            const result = run(["list", "--all"]);
            expect(result.status).not.toBe(0);
            expect(result.stdout).toBe("");
            expect(result.stderr).toContain(candidate);
        }
    });

    test("fails the whole list for a malformed formal filename", () => {
        mkdirSync(checkpointDir(), {recursive: true});
        const candidate = join(checkpointDir(), "checkpoint.md");
        writeFileSync(candidate, "corrupt\n");
        const result = run(["list", "--all"]);
        expect(result.status).not.toBe(0);
        expect(result.stdout).toBe("");
        expect(result.stderr).toContain(candidate);
    });

    test("rejects a project directory symlink before reading its candidates", () => {
        const written = save();
        const content = readFileSync(String(written["path"]));
        const foreignProject = join(home, "foreign-project");
        const foreignCheckpoints = join(foreignProject, "checkpoints");
        mkdirSync(foreignCheckpoints, {recursive: true});
        writeFileSync(join(
            foreignCheckpoints,
            "20260812-120000-0001-authentication-refactor.md",
        ), content);
        const projectDirectory = join(stateRoot, "projects", SLUG);
        rmSync(projectDirectory, {recursive: true, force: true});
        symlinkSync(foreignProject, projectDirectory);

        const listed = run(["list", "--all"]);
        expect(listed.status).not.toBe(0);
        expect(listed.stdout).toBe("");
        expect(listed.stderr).toContain(projectDirectory);
        const attemptedSave = run(["save"], input());
        expect(attemptedSave.status).not.toBe(0);
        expect(attemptedSave.stdout).toBe("");
        expect(readFileSync(join(
            foreignCheckpoints,
            "20260812-120000-0001-authentication-refactor.md",
        ))).toEqual(content);
    });

    test("reads only an exact validated path inside the current project directory", () => {
        const saved = save();
        const path = String(saved["path"]);
        const read = run(["read", path]);
        expect(read.status, read.stderr).toBe(0);
        expect(JSON.parse(read.stdout)).toEqual({
            path,
            checkpoint: saved["checkpoint"],
        });

        const outside = join(home, "outside.md");
        writeFileSync(outside, readFileSync(path));
        const escaped = run(["read", outside]);
        expect(escaped.status).not.toBe(0);
        expect(escaped.stdout).toBe("");
    });

    test("rejects a checkpoint changed after publication without partial output", () => {
        const saved = save();
        const path = String(saved["path"]);
        writeFileSync(path, readFileSync(path, "utf8").replace(
            "### Summary\n\n",
            "### Notes\n\n",
        ));
        chmodSync(path, 0o600);
        const read = run(["read", path]);
        expect(read.status).not.toBe(0);
        expect(read.stdout).toBe("");
        expect(read.stderr).toContain(path);
    });
});
