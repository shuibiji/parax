/**
 * @fileoverview 验证 Claude Freeze 的会话挂载、状态读取和实际编辑位置
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {canRevokeReads} from "./helpers/fs-caps.ts";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {freezeStatePath, writeFreezeBoundary} from "../lib/safety/freeze.ts";
import {claudeRuntimePaths} from "../scripts/host-docs.ts";

import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");
const WINDOWS = process.platform === "win32";
const HOOK = join(ROOT, "hooks/claude/freeze-hook");
const SLUG = "fixture";
let home = UNINITIALIZED_DIR;
let boundary = "";

/**
 * 返回隔离的状态环境
 * @param overrides 环境覆盖值
 */
function environment(overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
    return {...process.env, HOME: home, TMPDIR: home, PARAX_STATE_ROOT: undefined,
        PARAX_PROJECT_SLUG: undefined, SLUG, ...overrides};
}

/**
 * 返回当前项目的状态路径
 */
function marker(): string {
    return freezeStatePath(SLUG, environment());
}

/**
 * 通过生产写入器设置边界
 * @param overrides 环境覆盖值
 */
function publishBoundary(overrides: NodeJS.ProcessEnv = {}): void {
    writeFreezeBoundary(SLUG, boundary, home, environment(overrides));
}

/**
 * 构造带真实工作目录的编辑事件
 * @param filePath 编辑目标
 * @param cwd 本次请求的工作目录
 * @param toolName 编辑工具
 */
function editInput(filePath: unknown, cwd = home, toolName = "Edit"): Record<string, unknown> {
    return {hook_event_name: "PreToolUse", tool_name: toolName, cwd, tool_input: {file_path: filePath}};
}

/**
 * 启动实际 Hook 并解析宿主决定
 * @param input 原生事件或原始输入
 * @param overrides 环境覆盖值
 */
function output(input: unknown, overrides: NodeJS.ProcessEnv = {}): {hookSpecificOutput?: {hookEventName?: string; permissionDecision?: string; permissionDecisionReason?: string}} {
    const args = WINDOWS ? ["/d", "/s", "/c", `""${HOOK}.cmd""`] : [HOOK];
    const result = spawnSync(WINDOWS ? process.env.ComSpec! : "/bin/bash", args, {
        windowsVerbatimArguments: WINDOWS,
        input: typeof input === "string" ? input : JSON.stringify(input),
        cwd: home, encoding: "utf8", timeout: 5000, env: environment(overrides),
    });
    expect(result.status, result.stderr).toBe(0);
    return JSON.parse(result.stdout);
}

/**
 * 核对拒绝协议并返回实际原因
 * @param input 原生事件或原始输入
 * @param overrides 环境覆盖值
 */
function denial(input: unknown, overrides: NodeJS.ProcessEnv = {}): string {
    const result = output(input, overrides).hookSpecificOutput;
    expect(result?.hookEventName).toBe("PreToolUse");
    expect(result?.permissionDecision).toBe("deny");
    expect(result?.permissionDecisionReason).toStartWith("[freeze] ");
    return result!.permissionDecisionReason!;
}

beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "parax-freeze-home-"));
    boundary = join(home, "project");
    mkdirSync(boundary);
});
afterEach(() => {
    rmSync(home, {recursive: true, force: true});
});

describe("Claude freeze hook wrapper", () => {
    test("mounts Edit and Write only through the installed Skill frontmatter", () => {
        const template = readFileSync(join(ROOT, "skills/freeze/SKILL.md"), "utf8");
        const installed = claudeRuntimePaths(template, home);
        const frontmatter = Bun.YAML.parse(installed.split("---\n")[1]!) as {hooks: {PreToolUse: Array<{matcher: string; hooks: Array<{type: string; command: string}>}>}};
        const command = process.platform === "win32"
            ? `"${home.replaceAll("\\", "/")}/hooks/claude/freeze-hook.cmd"` : `"${home}"/hooks/claude/freeze-hook`;
        expect(frontmatter.hooks.PreToolUse).toEqual(["Edit", "Write"].map((matcher) => ({
            matcher, hooks: [{type: "command", command}],
        })));
        const config = JSON.parse(readFileSync(join(ROOT, "hooks/claude/hooks.json"), "utf8"));
        expect(JSON.stringify(config)).not.toContain("freeze-hook");
    });

    test("adds no directory restriction when the current project boundary is absent", () => {
        writeFreezeBoundary("other-project", boundary, home, environment());
        expect(output(editInput(join(home, "outside.ts")))).toEqual({});
    });

    test("passes inside paths, new suffixes, the boundary itself and dot-prefixed names", () => {
        publishBoundary();
        for (const path of [boundary, join(boundary, "new/child/app.ts"), join(boundary, "..cache/app.ts")]) {
            expect(output(editInput(path))).toEqual({});
        }
    });

    test("denies sibling and outside paths", () => {
        publishBoundary();
        for (const path of [join(home, "project-sibling/app.ts"), join(home, 'outside"quote.ts'), join(home, "outside\nline.ts")]) {
            const reason = denial(editInput(path, home, "Write"));
            expect(reason).toStartWith(`[freeze] Target ${JSON.stringify(path)} is outside the frozen boundary`);
            expect(reason).toContain("use /parax:unfreeze.");
        }
    });

    test("checks control files by the same containment rule", () => {
        publishBoundary();
        expect(denial(editInput(marker()))).toContain(` is outside the frozen boundary ${JSON.stringify(`${boundary}/`)}. Choose a new boundary or use /parax:unfreeze.`);
    });

    test("uses the request cwd for relative targets and project selection", () => {
        publishBoundary();
        expect(output(editInput("new.ts", boundary))).toEqual({});
        expect(denial(editInput("new.ts", home))).toContain(` is outside the frozen boundary ${JSON.stringify(`${boundary}/`)}. Choose a new boundary or use /parax:unfreeze.`);
        writeFileSync(join(boundary, "package.json"), "{}\n");
        const project = "project";
        writeFreezeBoundary(project, boundary, home, environment());
        expect(output(editInput("app.ts", boundary), {SLUG: project})).toEqual({});
        expect(denial(editInput(join(home, "outside.ts"), boundary), {SLUG: undefined})).toContain(` is outside the frozen boundary ${JSON.stringify(`${boundary}/`)}. Choose a new boundary or use /parax:unfreeze.`);
        expect(existsSync(join(home, ".parax", "slug-cache"))).toBe(false);
        expect(output(editInput(join(home, "outside.ts"), home), {SLUG: "another"})).toEqual({});
    });

    test("rejects invalid supplied cwd and permits an absent cwd in the unchanged wrapper directory", () => {
        publishBoundary();
        const input = editInput(join(boundary, "file"));
        for (const cwd of [null, 42, "", "relative"]) {
            expect(denial({...input, cwd})).toBe("[freeze] Edit check failed: request cwd must be an absolute directory");
        }
        expect(output({...input, cwd: undefined})).toEqual({});
    });

    test("preserves legal spaces in directory and file names", () => {
        boundary = join(home, " project with spaces ");
        mkdirSync(boundary);
        publishBoundary();
        expect(output(editInput(join(boundary, " file name ")))).toEqual({});
    });

    test("follows content targets but resolves symlinks before parent components", () => {
        const outside = join(home, "outside");
        mkdirSync(join(outside, "nested"), {recursive: true});
        writeFileSync(join(outside, "secret"), "outside");
        writeFileSync(join(boundary, "inside"), "inside");
        symlinkSync(join(outside, "secret"), join(boundary, "escape"));
        symlinkSync(join(boundary, "inside"), join(outside, "entry"));
        symlinkSync(join(outside, "nested"), join(boundary, "link"));
        symlinkSync("link/..", join(boundary, "relative-link"));
        publishBoundary();
        expect(denial(editInput(join(boundary, "escape")))).toContain(` is outside the frozen boundary ${JSON.stringify(`${boundary}/`)}. Choose a new boundary or use /parax:unfreeze.`);
        expect(output(editInput(join(outside, "entry")))).toEqual({});
        expect(denial(editInput(`${boundary}/link/../new.ts`))).toContain(` is outside the frozen boundary ${JSON.stringify(`${boundary}/`)}. Choose a new boundary or use /parax:unfreeze.`);
        expect(denial(editInput(`${boundary}/relative-link/new.ts`))).toContain(` is outside the frozen boundary ${JSON.stringify(`${boundary}/`)}. Choose a new boundary or use /parax:unfreeze.`);
        expect(readFileSync(join(outside, "secret"), "utf8")).toBe("outside");
    });

    test("rejects dangling links, cycles and nondirectory parents", () => {
        symlinkSync("missing", join(boundary, "dangling"));
        symlinkSync("cycle", join(boundary, "cycle"));
        writeFileSync(join(boundary, "file"), "text");
        publishBoundary();
        for (const [path, cause] of [[join(boundary, "dangling/new.ts"), "ENOENT"],
            [join(boundary, "cycle"), "ELOOP"], [join(boundary, "file/new.ts"), "Freeze path parent is not a directory"],
            [`${boundary}/nul\0file`, "Freeze target path or request directory is invalid"]] as const) {
            expect(denial(editInput(path))).toStartWith(`[freeze] Edit check failed: ${cause}`);
        }
    });

    test("rejects a boundary that disappeared or was replaced by a link", () => {
        publishBoundary();
        const moved = join(home, "moved");
        renameSync(boundary, moved);
        expect(denial(editInput(join(boundary, "file")))).toStartWith("[freeze] Edit check failed: Freeze boundary cannot be confirmed: ENOENT");
        symlinkSync(moved, boundary);
        expect(denial(editInput(join(boundary, "file")))).toBe("[freeze] Edit check failed: Freeze boundary cannot be confirmed: saved physical directory has changed");
    });

    test("rejects each invalid stored format without calling it absent", () => {
        mkdirSync(join(marker(), ".."), {recursive: true});
        for (const content of ["", `${boundary}/`, `${boundary}\n`, `${boundary}/\n\n`,
            ` ${boundary}/\n`, `${boundary}//\n`, "relative/\n", "/\n", "//\n",
            `${home}/other/../project/\n`, "x".repeat(4098), `\uFEFF${boundary}/\n`, Buffer.from([0xff, 0x0a])]) {
            writeFileSync(marker(), content);
            let cause = "contains a non-canonical boundary";
            if (content === "" || content.length > 4097) {
                cause = "has invalid byte length";
            } else if (Buffer.isBuffer(content)) {
                cause = "is not valid UTF-8";
            }
            expect(denial(editInput(join(boundary, "file")))).toBe(`[freeze] Edit check failed: Freeze state ${cause}`);
        }
    });

    test("rejects state symlinks without reading their target", () => {
        mkdirSync(join(marker(), ".."), {recursive: true});
        const foreign = join(home, "foreign");
        writeFileSync(foreign, `${boundary}/\n`);
        symlinkSync(foreign, marker());
        expect(denial(editInput(join(boundary, "file")))).toBe("[freeze] Edit check failed: Freeze state must be a regular file, not a symlink");
    });

    test.skipIf(!canRevokeReads())("distinguishes state read errors from empty content", () => {
        publishBoundary();
        chmodSync(marker(), 0);
        try {
            expect(() => readFileSync(marker())).toThrow();
            const reason = denial(editInput(join(boundary, "file")));
            expect(reason).toStartWith("[freeze] Edit check failed: EACCES");
            expect(reason).not.toContain("empty");
        } finally {
            chmodSync(marker(), 0o600);
        }
    });

    test("checks the default boundary with an empty state root", () => {
        publishBoundary();
        const env = {PARAX_STATE_ROOT: ""};
        expect(output(editInput(join(boundary, "file")), env)).toEqual({});
        expect(denial(editInput("outside", home, "Write"), env))
            .toContain(`[freeze] Target "outside" is outside the frozen boundary ${JSON.stringify(`${boundary}/`)}`);
    });

    test("uses an absolute override and rejects a relative state root", () => {
        const custom = join(home, "custom-state");
        publishBoundary({PARAX_STATE_ROOT: custom});
        expect(denial(editInput(join(home, "outside")), {PARAX_STATE_ROOT: custom})).toContain(` is outside the frozen boundary ${JSON.stringify(`${boundary}/`)}. Choose a new boundary or use /parax:unfreeze.`);
        for (const root of ["   ", "relative"]) {
            expect(denial(editInput(join(boundary, "file")), {PARAX_STATE_ROOT: root}))
                .toBe("[freeze] Edit check failed: ParaX state root must be absolute");
        }
    });

    test("rejects invalid JSON and unknown event shapes before reading state", () => {
        for (const input of ["", "bad-json", null, [], 42, {}, {hook_event_name: 42},
            {hook_event_name: "PreToolUse", tool_name: []},
            {...editInput("file"), tool_input: []}]) {
            let cause = "Hook event cannot be identified";
            if (typeof input === "string") {
                cause = "JSON Parse error:";
            } else if ("hook_event_name" in Object(input) && (input as {hook_event_name?: unknown}).hook_event_name === "PreToolUse") {
                cause = "Hook tool input has an invalid shape";
            }
            expect(denial(input)).toStartWith(`[freeze] Edit check failed: ${cause}`);
        }
    });

    test("distinguishes nonediting events from missing editing targets", () => {
        publishBoundary();
        expect(output({hook_event_name: "PostToolUse", tool_name: "Write"})).toEqual({});
        expect(output({hook_event_name: "PreToolUse", tool_name: "Bash", cwd: home, tool_input: {command: "pwd"}})).toEqual({});
        for (const path of [undefined, null, 42, [], ""]) {
            expect(denial(editInput(path))).toBe("[freeze] Edit check failed: Edit or Write requires a nonempty string file_path");
        }
    });

    test("returns a valid deny when Bun cannot run", () => {
        const path = join(home, "empty-path");
        mkdirSync(path);
        expect(denial(editInput(join(boundary, "file")), {PATH: path, BUN_INSTALL: "", USERPROFILE: home})).toStartWith("[freeze] Edit checks could not run;");
    });
});
