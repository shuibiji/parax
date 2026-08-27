// Tier: gate · Cost: free · Method: production CLI subprocesses in an isolated repository and HOME
/**
 * @fileoverview 协作产物范围切换必须安全迁移并支持中断后重跑
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {collaborationPaths, resolveArtifactScope} from "../lib/project-settings.ts";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax.ts");

let sandbox = UNINITIALIZED_DIR;
let projectRoot = UNINITIALIZED_DIR;
let env: NodeJS.ProcessEnv;

/**
 * 在隔离环境运行协作产物命令
 * @param args 命令参数
 * @returns 进程结果
 */
function run(...args: string[]): {
    exitCode: number;
    stdout: string;
    stderr: string;
} {
    const child = Bun.spawnSync(
        [process.execPath, CLI, "artifacts", ...args],
        {
            cwd: projectRoot,
            env: {...process.env, ...env},
            stdin: "ignore",
            stdout: "pipe",
            stderr: "pipe",
        },
    );
    return {
        exitCode: child.exitCode,
        stdout: child.stdout.toString(),
        stderr: child.stderr.toString(),
    };
}

beforeEach(() => {
    sandbox = mkdtempSync(join(tmpdir(), "parax-artifact-scope-"));
    projectRoot = join(sandbox, "project");
    mkdirSync(projectRoot, {recursive: true});
    env = {
        HOME: join(sandbox, "home"),
        PARAX_STATE_ROOT: join(sandbox, "state"),
    };
});

afterEach(() => {
    rmSync(sandbox, {recursive: true, force: true});
});

describe("artifact scope migration", () => {
    test("moves portable local artifacts to shared paths and reruns unchanged", () => {
        const local = collaborationPaths(projectRoot, "owner-repo", "local", env);
        mkdirSync(local.root, {recursive: true});
        writeFileSync(local.todos, "# TODOs\n", "utf8");
        writeFileSync(local.designSystem, "# Design System — Example\n", "utf8");
        writeFileSync(
            join(local.planDir, "feat-demo-plan-20260827-040000.md"),
            "# Plan\n",
            "utf8",
        );
        writeFileSync(
            join(local.reviewDir, "feat-demo-reviews.jsonl"),
            '{"type":"review"}\n',
            "utf8",
        );
        const machineState = join(local.root, "design-daemon.json");
        writeFileSync(machineState, '{"pid":123}\n', "utf8");

        const first = run(
            "set", "--scope", "shared", "--migrate",
            "--project", projectRoot, "--slug", "owner-repo",
        );
        expect(first.exitCode, first.stderr).toBe(0);
        expect(first.stdout).toContain("ARTIFACTS_MIGRATED shared");
        expect(resolveArtifactScope(projectRoot, "owner-repo", env)).toBe("shared");

        const shared = collaborationPaths(projectRoot, "owner-repo", "shared", env);
        expect(readFileSync(shared.todos, "utf8")).toBe("# TODOs\n");
        expect(readFileSync(shared.designSystem, "utf8"))
            .toBe("# Design System — Example\n");
        expect(existsSync(
            join(shared.planDir, "feat-demo-plan-20260827-040000.md"),
        )).toBe(true);
        expect(existsSync(
            join(shared.reviewDir, "feat-demo-reviews.jsonl"),
        )).toBe(true);
        expect(existsSync(local.todos)).toBe(false);
        expect(readFileSync(machineState, "utf8")).toBe('{"pid":123}\n');

        const second = run(
            "set", "--scope", "shared", "--migrate",
            "--project", projectRoot, "--slug", "owner-repo",
        );
        expect(second.exitCode, second.stderr).toBe(0);
        expect(second.stdout).toContain("ARTIFACTS_UNCHANGED shared");
    });

    test("keeps the active scope and source when target content conflicts", () => {
        const local = collaborationPaths(projectRoot, "owner-repo", "local", env);
        const shared = collaborationPaths(projectRoot, "owner-repo", "shared", env);
        mkdirSync(local.root, {recursive: true});
        writeFileSync(local.todos, "local\n", "utf8");
        writeFileSync(shared.todos, "shared\n", "utf8");

        const result = run(
            "set", "--scope", "shared", "--migrate",
            "--project", projectRoot, "--slug", "owner-repo",
        );
        expect(result.exitCode).toBe(2);
        expect(result.stderr).toContain("artifact migration conflict");
        expect(resolveArtifactScope(projectRoot, "owner-repo", env)).toBe("local");
        expect(readFileSync(local.todos, "utf8")).toBe("local\n");
        expect(readFileSync(shared.todos, "utf8")).toBe("shared\n");
    });

    test("moves portable shared artifacts back to local storage", () => {
        const shared = collaborationPaths(projectRoot, "owner-repo", "shared", env);
        mkdirSync(shared.planDir, {recursive: true});
        writeFileSync(shared.todos, "shared todos\n", "utf8");
        writeFileSync(
            join(shared.planDir, "feat-demo-plan-20260827-050000.md"),
            "# Plan\n",
            "utf8",
        );
        const switched = run(
            "set",
            "--scope",
            "shared",
            "--project",
            projectRoot,
            "--slug",
            "owner-repo",
        );
        expect(switched.exitCode, switched.stderr).toBe(0);

        const result = run(
            "set", "--scope", "local", "--migrate",
            "--project", projectRoot, "--slug", "owner-repo",
        );
        expect(result.exitCode, result.stderr).toBe(0);
        const local = collaborationPaths(projectRoot, "owner-repo", "local", env);
        expect(readFileSync(local.todos, "utf8")).toBe("shared todos\n");
        expect(existsSync(
            join(local.planDir, "feat-demo-plan-20260827-050000.md"),
        )).toBe(true);
        expect(existsSync(shared.todos)).toBe(false);
        expect(resolveArtifactScope(projectRoot, "owner-repo", env)).toBe("local");
    });

    test("resumes cleanup after copies and scope update already succeeded", () => {
        const local = collaborationPaths(projectRoot, "owner-repo", "local", env);
        const shared = collaborationPaths(projectRoot, "owner-repo", "shared", env);
        mkdirSync(local.root, {recursive: true});
        writeFileSync(local.todos, "same\n", "utf8");
        writeFileSync(shared.todos, "same\n", "utf8");
        const switched = run(
            "set",
            "--scope",
            "shared",
            "--project",
            projectRoot,
            "--slug",
            "owner-repo",
        );
        expect(switched.exitCode, switched.stderr).toBe(0);

        const resumed = run(
            "set", "--scope", "shared", "--migrate",
            "--project", projectRoot, "--slug", "owner-repo",
        );
        expect(resumed.exitCode, resumed.stderr).toBe(0);
        expect(resumed.stdout).toContain("ARTIFACTS_MIGRATED shared");
        expect(existsSync(local.todos)).toBe(false);
        expect(readFileSync(shared.todos, "utf8")).toBe("same\n");
    });

    test("rejects symbolic-link artifacts without changing active scope", () => {
        const local = collaborationPaths(projectRoot, "owner-repo", "local", env);
        mkdirSync(local.root, {recursive: true});
        const outside = join(sandbox, "outside.md");
        writeFileSync(outside, "outside\n", "utf8");
        symlinkSync(outside, local.todos);

        const result = run(
            "set", "--scope", "shared", "--migrate",
            "--project", projectRoot, "--slug", "owner-repo",
        );
        expect(result.exitCode).toBe(2);
        expect(result.stderr).toMatch(/regular file|symbolic-link/i);
        expect(resolveArtifactScope(projectRoot, "owner-repo", env)).toBe("local");
        expect(readFileSync(outside, "utf8")).toBe("outside\n");
    });

    test("rejects a symbolic-link ancestor anywhere in the migration path", () => {
        const realState = join(sandbox, "real-state");
        const linkedState = join(sandbox, "linked-state");
        mkdirSync(realState, {recursive: true});
        symlinkSync(realState, linkedState, "dir");
        env = {...env, PARAX_STATE_ROOT: linkedState};
        const local = collaborationPaths(projectRoot, "owner-repo", "local", env);
        mkdirSync(local.root, {recursive: true});
        writeFileSync(local.todos, "local\n", "utf8");

        const result = run(
            "set", "--scope", "shared", "--migrate",
            "--project", projectRoot, "--slug", "owner-repo",
        );
        expect(result.exitCode).toBe(2);
        expect(result.stderr).toMatch(/symbolic-link/i);
        expect(readFileSync(local.todos, "utf8")).toBe("local\n");
        expect(resolveArtifactScope(projectRoot, "owner-repo", env)).toBe("local");
    });

    test("preflights an invalid target before copying or changing scope", () => {
        const local = collaborationPaths(projectRoot, "owner-repo", "local", env);
        const shared = collaborationPaths(projectRoot, "owner-repo", "shared", env);
        mkdirSync(local.root, {recursive: true});
        writeFileSync(local.todos, "local\n", "utf8");
        mkdirSync(shared.todos, {recursive: true});

        const result = run(
            "set", "--scope", "shared", "--migrate",
            "--project", projectRoot, "--slug", "owner-repo",
        );
        expect(result.exitCode).toBe(2);
        expect(result.stderr).toContain("requires a regular file");
        expect(resolveArtifactScope(projectRoot, "owner-repo", env)).toBe("local");
        expect(readFileSync(local.todos, "utf8")).toBe("local\n");
    });

    test("preserves source and scope when the target directory is not writable", () => {
        const local = collaborationPaths(projectRoot, "owner-repo", "local", env);
        const shared = collaborationPaths(projectRoot, "owner-repo", "shared", env);
        mkdirSync(local.planDir, {recursive: true});
        const source = join(local.planDir, "feat-demo-plan-20260827-060000.md");
        writeFileSync(source, "# Plan\n", "utf8");
        mkdirSync(shared.planDir, {recursive: true});
        chmodSync(shared.planDir, 0o500);
        try {
            const result = run(
                "set", "--scope", "shared", "--migrate",
                "--project", projectRoot, "--slug", "owner-repo",
            );
            expect(result.exitCode).toBe(2);
            expect(result.stderr).toMatch(/permission denied|EACCES/i);
            expect(readFileSync(source, "utf8")).toBe("# Plan\n");
            expect(resolveArtifactScope(projectRoot, "owner-repo", env)).toBe("local");
        } finally {
            chmodSync(shared.planDir, 0o700);
        }
    });

    test("switches future writes without moving existing files", () => {
        const local = collaborationPaths(projectRoot, "owner-repo", "local", env);
        mkdirSync(local.root, {recursive: true});
        writeFileSync(local.todos, "local\n", "utf8");

        const result = run(
            "set", "--scope", "shared",
            "--project", projectRoot, "--slug", "owner-repo",
        );
        expect(result.exitCode, result.stderr).toBe(0);
        expect(resolveArtifactScope(projectRoot, "owner-repo", env)).toBe("shared");
        expect(readFileSync(local.todos, "utf8")).toBe("local\n");
    });
});
