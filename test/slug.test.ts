/**
 * @fileoverview 验证项目标识和分支名称清洗的命令行行为
 */
import {afterEach, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, join} from "node:path";
import {projectDir, sanitizeBranch, slugify} from "../bin/parax-slug.ts";

const ROOT = join(import.meta.dir, "..");
const BIN = join(ROOT, "bin/parax-slug.ts");
const dirs: string[] = [];

/**
 * 创建没有 origin 的临时仓库和其中的子目录
 * @returns 仓库根目录、子目录和隔离的状态目录
 */
function originlessRepo(): {repo: string; subdir: string; home: string; state: string} {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "parax-slug-")));
    dirs.push(root);
    const repo = join(root, "originless-project");
    const subdir = join(repo, "packages", "web");
    const home = join(root, "home");
    mkdirSync(subdir, {recursive: true});
    mkdirSync(home);
    const init = Bun.spawnSync(["git", "init", "-q", "-b", "main", repo], {stdout: "pipe", stderr: "pipe"});
    expect(init.exitCode, init.stderr.toString()).toBe(0);
    return {repo, subdir, home, state: join(root, "state")};
}

/**
 * 在指定目录用隔离状态运行 ParaX 命令
 * @param cwd 命令工作目录
 * @param env 隔离环境变量
 * @param args 命令和参数
 * @param stdin 标准输入正文
 * @returns 标准输出
 */
function runIn(cwd: string, env: Record<string, string>, args: string[], stdin?: string): string {
    const result = Bun.spawnSync(["bun", ...args], {
        cwd,
        env: {...process.env, ...env},
        stdin: stdin === undefined ? undefined : Buffer.from(stdin),
        stdout: "pipe",
        stderr: "pipe",
    });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    return result.stdout.toString();
}

afterEach(() => {
    for (const dir of dirs.splice(0)) {
        rmSync(dir, {recursive: true, force: true});
    }
});

/**
 * 执行项目标识命令
 * @param args 命令行参数
 * @returns 标准输出
 */
function cli(...args: string[]): string {
    const process = Bun.spawnSync(["bun", BIN, ...args], {
        cwd: ROOT,
        stdout: "pipe",
        stderr: "pipe",
    });
    expect(process.exitCode).toBe(0);
    return process.stdout.toString();
}

describe("project slug", () => {
    test("derives a non-empty slug without arguments", () => {
        const output = cli();
        expect(output.length).toBeGreaterThan(0);
        expect(output).not.toBe("unknown");
    });

    test("matches the slug derived from the Git remote", () => {
        const remote = Bun.spawnSync(["git", "remote", "get-url", "origin"], {
            cwd: ROOT,
            stdout: "pipe",
            stderr: "pipe",
        });
        const url = remote.stdout.toString().trim();
        expect(cli()).toBe(cli(url));
    });

    test("removes path traversal segments", () => {
        expect(slugify("../../../etc")).toBe("etc");
        expect(slugify("../../../etc")).not.toContain("/");
        expect(slugify("../../../etc")).not.toContain("..");
    });

    test("blocks path traversal when building the project directory", () => {
        expect(projectDir("../../../etc")).toBe("~/.parax/projects/etc");
        expect(projectDir("../../../etc")).not.toContain("..");
    });

    test("project directories follow the current state root without changing slug sanitization", () => {
        const original = process.env.PARAX_STATE_ROOT;
        try {
            process.env.PARAX_STATE_ROOT = "/tmp/parax-custom-state/";
            expect(projectDir("../../../etc")).toBe("/tmp/parax-custom-state/projects/etc");
            process.env.PARAX_STATE_ROOT = "/tmp/parax-other-state";
            expect(projectDir("owner-repo")).toBe("/tmp/parax-other-state/projects/owner-repo");
            process.env.PARAX_STATE_ROOT = "";
            expect(projectDir("owner-repo")).toBe("~/.parax/projects/owner-repo");
        } finally {
            if (original === undefined) {
                delete process.env.PARAX_STATE_ROOT;
            } else {
                process.env.PARAX_STATE_ROOT = original;
            }
        }
    });

    test("keeps valid project slugs idempotent", () => {
        for (const slug of ["skills-parax", "owner-repo", "a.b_c-d", "unknown"]) {
            expect(slugify(slug)).toBe(slug);
            expect(projectDir(slug)).toBe(`~/.parax/projects/${slug}`);
        }
    });

    test("extracts owner and repository from common Git URL forms", () => {
        expect(slugify("git@github.com:owner/repo.git")).toBe("owner-repo");
        expect(slugify("https://github.com/owner/repo.git")).toBe("owner-repo");
        expect(slugify("ssh://git@host.com/owner/repo")).toBe("owner-repo");
        expect(slugify("github.com:owner/repo.git")).toBe("owner-repo");
    });

    test("does not parse Windows drive paths as SCP addresses", () => {
        expect(slugify("C:/Users/x/proj")).toBe("proj");
    });

    test("uses the final segment of an ordinary directory path", () => {
        expect(slugify("/home/user/myproject")).toBe("myproject");
    });

    test("emits only safe slug characters", () => {
        const dirty = slugify("a/b\\c;d`e$f'g\"h i");
        expect(dirty).toMatch(/^[a-zA-Z0-9._-]*$/);
    });
});

describe("project slug resolution without origin", () => {
    test("uses the repository root name from a subdirectory", () => {
        const fx = originlessRepo();
        const env = {HOME: fx.home, PARAX_STATE_ROOT: fx.state};
        expect(runIn(fx.subdir, env, [BIN])).toBe("originless-project");
        expect(runIn(fx.repo, env, [BIN])).toBe("originless-project");
    });

    test("uses the current directory name outside a Git repository", () => {
        const root = realpathSync(mkdtempSync(join(tmpdir(), "parax-slug-plain-")));
        dirs.push(root);
        const plain = join(root, "plain-folder");
        mkdirSync(plain);
        const env = {HOME: root, PARAX_STATE_ROOT: join(root, "state"), GIT_CEILING_DIRECTORIES: root};
        expect(runIn(plain, env, [BIN])).toBe(basename(plain));
    });

    test("stores the Plan and the Decision Log of a subdirectory run under one project directory", () => {
        const fx = originlessRepo();
        const env = {HOME: fx.home, PARAX_STATE_ROOT: fx.state};
        const sections = Object.fromEntries([
            "motivation", "constraints", "narrowestWedge", "nonGoals", "premises",
            "approachesConsidered", "recommendedApproach", "risksAndDrawbacks", "dependencies",
            "openQuestions", "successCriteria", "distributionPlan", "nextSteps",
        ].map((field) => [field, null]));
        runIn(fx.subdir, env, [join(ROOT, "bin/parax-plan.ts"), "publish"], JSON.stringify({
            problemStatement: "Publish from a subdirectory.",
            ...sections,
            independentReviewEvidence: null,
        }));
        runIn(fx.subdir, env, [join(ROOT, "bin/parax-decision.ts"), "write"], JSON.stringify({
            decision: "Keep one project directory",
            rationale: "Every consumer derives the project from the repository root",
            scope: "repo",
            source: "user",
            confidence: 8,
        }));

        expect(readdirSync(join(fx.state, "projects"))).toEqual(["originless-project"]);
        const project = join(fx.state, "projects", "originless-project");
        expect(readdirSync(project).some((name) => /-main-plan-\d{8}-\d{6}\.md$/.test(name))).toBe(true);
        expect(existsSync(join(project, "decisions.jsonl"))).toBe(true);
    });
});

describe("branch name sanitization", () => {
    test("converts slashes and uppercase letters to lowercase hyphens", () => {
        expect(sanitizeBranch("feature/Auth")).toBe("feature-auth");
    });

    test("returns unknown for empty or invalid input", () => {
        expect(sanitizeBranch("")).toBe("unknown");
        expect(sanitizeBranch("///")).toBe("unknown");
    });

    test("uses the same sanitizer in the branch subcommand", () => {
        expect(cli("branch", "feature/Auth")).toBe("feature-auth");
    });
});
