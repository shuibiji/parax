/**
 * @fileoverview 验证 Ship 外发命令的本地远端、PR 参数和清理行为
 */
import {afterEach, describe, expect, test} from "bun:test";
import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {basename, delimiter, dirname, join} from "node:path";
import {spawnSync} from "node:child_process";
import {setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {publishDivisionPlan} from "./helpers/complete-ship-fixture.ts";

const REPO = join(import.meta.dir, "..");
const fakeRoots: string[] = [];

afterEach(() => {
    for (const root of fakeRoots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

const FIXTURES: Record<string, string> = {
    VERSION: "0.0.2\n",
    "package.json": `${JSON.stringify({
        name: "fx",
        version: "0.0.2",
        private: true,
        scripts: {test: "bun test test/math.test.js"},
    }, null, 2)}\n`,
    "CHANGELOG.md": "# Changelog\n\n## [0.0.2] - 2026-02-02\n\n### Added\n\n- multiply helper\n",
    "src/math.js": "export function add(a, b) { return a + b; }\nexport function multiply(a, b) { return a * b; }\n",
    "test/math.test.js": 'import {expect, test} from "bun:test";\nimport {add, multiply} from "../src/math.js";\ntest("adds", () => expect(add(1, 2)).toBe(3));\ntest("multiplies", () => expect(multiply(3, 4)).toBe(12));\n',
};

/**
 * 创建隔离的 ParaX 状态根
 * @param harnessRoot 测试脚手架目录
 * @returns 状态根路径
 */
function prepareStateRoot(harnessRoot: string): string {
    const stateRoot = join(harnessRoot, "state");
    mkdirSync(stateRoot, {recursive: true});
    writeFileSync(
        join(stateRoot, "config.json"),
        '{"codex_reviews":"disabled","question_tuning":"false","update_check":"false"}\n',
    );
    return stateRoot;
}

/**
 * 执行隔离仓库中的 Git 命令
 * @param cwd 仓库目录
 * @param args Git 参数
 * @returns 去除首尾空白的标准输出
 */
function git(cwd: string, ...args: string[]): string {
    const result = spawnSync("git", args, {cwd, encoding: "utf8", timeout: 20_000});
    if (result.status !== 0) {
        throw new Error(`git ${args.join(" ")} failed: ${result.stderr || `exit ${result.status}`}`);
    }
    return (result.stdout ?? "").trim();
}

/**
 * 隔离测试仓库与操作者的全局 Git Hook
 * @param cwd 测试仓库目录
 */
function isolateGitHooks(cwd: string): void {
    const hooks = join(cwd, ".git", "parax-test-hooks");
    mkdirSync(hooks, {recursive: true});
    git(cwd, "config", "core.hooksPath", hooks);
}

/**
 * 创建有状态的本地 gh 替身
 * @param dir 可执行文件目录
 * @param log 调用日志路径
 * @param existingTitle 可选已有 PR 标题
 */
function fakeGh(dir: string, log: string, existingTitle: string | null): void {
    mkdirSync(dir, {recursive: true});
    const root = dirname(dir);
    const existsFile = join(root, "pr-exists");
    const titleFile = join(root, "pr-title");
    const capturedBody = join(root, "captured-body.md");
    if (existingTitle !== null) {
        writeFileSync(existsFile, "open\n");
        writeFileSync(titleFile, `${existingTitle}\n`);
    }
    const file = join(dir, "gh");
    writeFileSync(file, [
        "#!/bin/sh",
        `LOG=${JSON.stringify(log)}`,
        `EXISTS=${JSON.stringify(existsFile)}`,
        `TITLE=${JSON.stringify(titleFile)}`,
        `BODY=${JSON.stringify(capturedBody)}`,
        `printf '%s\\n' "$*" >> "$LOG"`,
        "fail() { printf '%s\\n' \"fake gh: unsupported invocation: $*\" >&2; exit 64; }",
        'case "$1 $2" in',
        '  "auth status") [ "$#" -eq 2 ] || fail "$@"; exit 0 ;;',
        '  "pr list")',
        '    [ "$*" = "pr list --state open --base main --limit 200 --json number,headRefName,headRepositoryOwner,url,isDraft" ] || fail "$@"',
        "    printf '[]\\n' ;;",
        '  "repo view")',
        '    [ "$*" = "repo view --json owner -q .owner.login" ] || fail "$@"',
        "    printf 'fixture-owner\\n' ;;",
        '  "pr view")',
        '    [ -f "$EXISTS" ] || { printf \'NO_PR\\n\'; exit 1; }',
        '    case "$*" in',
        '      *"--json title -q .title"*) cat "$TITLE" ;;',
        '      *"--json url,number,state -q "*) printf \'PR #7: https://example.invalid/fx/pull/7\\n\' ;;',
        '      *) fail "$@" ;;',
        '    esac ;;',
        '  "pr create")',
        '    shift 2; base=""; title=""; body=""',
        '    while [ "$#" -gt 0 ]; do',
        '      case "$1" in',
        '        --base) [ "$#" -ge 2 ] || fail; base=$2; shift 2 ;;',
        '        --title) [ "$#" -ge 2 ] || fail; title=$2; shift 2 ;;',
        '        --body-file) [ "$#" -ge 2 ] || fail; body=$2; shift 2 ;;',
        '        *) fail "$@" ;;',
        '      esac',
        '    done',
        '    [ -n "$base" ] && [ -n "$title" ] && [ -f "$body" ] || fail "pr create"',
        '    printf \'open\\n\' > "$EXISTS"; printf \'%s\\n\' "$title" > "$TITLE"; cat "$body" > "$BODY"',
        '    printf \'https://example.invalid/fx/pull/7\\n\' ;;',
        '  "pr edit")',
        '    [ -f "$EXISTS" ] || fail "pr edit without open PR"',
        '    shift 2; [ "$#" -eq 2 ] || fail "$@"',
        '    case "$1" in',
        '      --title) printf \'%s\\n\' "$2" > "$TITLE" ;;',
        '      --body-file) [ -f "$2" ] || fail "$@"; cat "$2" > "$BODY" ;;',
        '      *) fail "$@" ;;',
        '    esac',
        '    printf \'edited\\n\' ;;',
        '  *) fail "$@" ;;',
        "esac",
    ].join("\n"));
    chmodSync(file, 0o755);
}

/**
 * 执行本地 gh 替身
 * @param bin 可执行文件目录
 * @param args gh 参数
 * @returns 子进程结果
 */
function runFakeGh(bin: string, ...args: string[]): ReturnType<typeof spawnSync> {
    return spawnSync(join(bin, "gh"), args, {encoding: "utf8", timeout: 20_000});
}

describe("local gh replacement", () => {
    /**
     * 创建 gh 替身夹具
     * @param existingTitle 可选已有 PR 标题
     * @returns 夹具路径
     */
    function fixture(existingTitle: string | null = null): {root: string; bin: string; log: string} {
        const root = mkdtempSync(join(tmpdir(), "parax-fake-gh-"));
        fakeRoots.push(root);
        const bin = join(root, "bin");
        const log = join(root, "calls.log");
        fakeGh(bin, log, existingTitle);
        return {root, bin, log};
    }

    test("create persists an open PR and its title", () => {
        const {root, bin} = fixture();
        const body = join(root, "pr-body.md");
        writeFileSync(body, "created body\n");
        expect(runFakeGh(bin, "pr", "view", "--json", "url,number,state", "-q", "query").status)
            .not.toBe(0);
        expect(runFakeGh(
            bin,
            "pr",
            "create",
            "--base",
            "main",
            "--title",
            "v0.0.3 feat: divide",
            "--body-file",
            body,
        ).status).toBe(0);
        const opened = runFakeGh(bin, "pr", "view", "--json", "url,number,state", "-q", "query");
        expect(opened.status).toBe(0);
        expect(opened.stdout).toContain("PR #7: https://example.invalid/fx/pull/7");
        expect(runFakeGh(bin, "pr", "view", "--json", "title", "-q", ".title").stdout)
            .toBe("v0.0.3 feat: divide\n");
    });

    test("edit persists the title and exact body file", () => {
        const {root, bin} = fixture("chore: stale title");
        const body = join(root, "pr-body.md");
        writeFileSync(body, "fresh body\n");
        expect(runFakeGh(bin, "pr", "edit", "--title", "v0.0.3 feat: divide").status).toBe(0);
        expect(runFakeGh(bin, "pr", "edit", "--body-file", body).status).toBe(0);
        expect(runFakeGh(bin, "pr", "view", "--json", "title", "-q", ".title").stdout)
            .toBe("v0.0.3 feat: divide\n");
        expect(readFileSync(join(root, "captured-body.md"), "utf8")).toBe("fresh body\n");
    });

    test("rejects unsupported invocations", () => {
        const {bin} = fixture();
        const result = runFakeGh(bin, "repo", "delete", "anything");
        expect(result.status).toBe(64);
    });
});

/**
 * 创建带裸远端和 gh 替身的 Ship 场景
 * @param prefix 临时目录前缀
 * @param existingTitle 可选已有 PR 标题
 * @param opts 额外 Skill 和文件夹具
 * @returns Ship 场景
 */
function scene(
    prefix: string,
    existingTitle: string | null,
    opts: {extraSkills?: string[]; fixtures?: Record<string, string>} = {},
): {
    fx: ReturnType<typeof setupSkillFixture>;
    bare: string;
    harnessRoot: string;
    ghLog: string;
    fakeBin: string;
    stateRoot: string;
    branch: string;
} {
    const fx = setupSkillFixture({
        repoRoot: REPO,
        skillName: "ship",
        extraSkills: opts.extraSkills,
        runtimePaths: ["bin", "lib"],
        fixtures: {...FIXTURES, ...opts.fixtures},
        tmpPrefix: prefix,
    });
    isolateGitHooks(fx.root);
    const bare = `${fx.root}-remote.git`;
    spawnSync("git", ["init", "--bare", "-b", "main", bare], {encoding: "utf8", timeout: 20_000});
    git(fx.root, "remote", "add", "origin", bare);
    git(fx.root, "push", "-u", "origin", "main");

    const branch = "feature/multiply";
    git(fx.root, "checkout", "-b", branch);
    writeFileSync(join(fx.root, "src", "math.js"),
        `${readFileSync(join(fx.root, "src", "math.js"), "utf8")}export function divide(a, b) { return a / b; }\n`);
    writeFileSync(
        join(fx.root, "test", "math.test.js"),
        'import {expect, test} from "bun:test";\n' +
        'import {add, divide, multiply} from "../src/math.js";\n' +
        'test("adds", () => expect(add(1, 2)).toBe(3));\n' +
        'test("multiplies", () => expect(multiply(3, 4)).toBe(12));\n' +
        'test("divides", () => expect(divide(8, 2)).toBe(4));\n',
    );
    git(fx.root, "add", "-A");
    git(fx.root, "commit", "-m", "feat: add divide");

    const harnessRoot = `${fx.root}-harness`;
    const fakeBin = join(harnessRoot, "bin");
    const ghLog = join(harnessRoot, "GH-CALLS.log");
    const stateRoot = prepareStateRoot(harnessRoot);
    fakeGh(fakeBin, ghLog, existingTitle);
    return {fx, bare, harnessRoot, ghLog, fakeBin, stateRoot, branch};
}

/**
 * 清理一个 Ship 场景
 * @param value Ship 场景
 */
function cleanupScene(value: ReturnType<typeof scene>): void {
    rmSync(value.bare, {recursive: true, force: true});
    rmSync(value.harnessRoot, {recursive: true, force: true});
    value.fx.cleanup();
    // 免费场景不会写转录，别把空 sibling 留在 /tmp；有内容则是付费失败现场，必须保留。
    if (existsSync(value.fx.logDir) && readdirSync(value.fx.logDir).length === 0) {
        rmSync(value.fx.logDir, {recursive: true, force: true});
    }
}

/**
 * 创建完整的计划模式 Ship 场景
 * @param prefix 临时目录前缀
 * @returns 带计划、用例和评审记录的场景
 */
function fullScene(prefix: string): ReturnType<typeof scene> & {planPath: string} {
    const packageJson = {
        name: "fx",
        version: "0.0.2",
        private: true,
        scripts: {test: "bun test test/math.test.js"},
    };
    const fx = setupSkillFixture({
        repoRoot: REPO,
        skillName: "ship",
        extraSkills: ["review", "checklists"],
        runtimePaths: ["bin", "lib"],
        fixtures: {
            ...FIXTURES,
            "package.json": `${JSON.stringify(packageJson, null, 2)}\n`,
            ".gitignore": ".parax/projects/\n",
        },
        tmpPrefix: prefix,
    });
    isolateGitHooks(fx.root);
    const bare = `${fx.root}-remote.git`;
    git(dirname(bare), "clone", "--bare", fx.root, bare);
    git(fx.root, "remote", "add", "origin", bare);
    git(fx.root, "fetch", "origin", "main");

    const branch = "feature/divide";
    git(fx.root, "checkout", "-b", branch);
    writeFileSync(
        join(fx.root, "src", "math.js"),
        `${readFileSync(join(fx.root, "src", "math.js"), "utf8")}` +
        "export function divide(a, b) { return a / b; }\n",
    );
    writeFileSync(
        join(fx.root, "test", "math.test.js"),
        'import {expect, test} from "bun:test";\n' +
        'import {add, divide, multiply} from "../src/math.js";\n' +
        'test("adds", () => expect(add(1, 2)).toBe(3));\n' +
        'test("multiplies", () => expect(multiply(3, 4)).toBe(12));\n' +
        'test("divides", () => expect(divide(8, 2)).toBe(4));\n',
    );
    git(fx.root, "add", "src/math.js", "test/math.test.js");
    git(fx.root, "commit", "-m", "feat: add divide helper");

    const harnessRoot = `${fx.root}-harness`;
    const fakeBin = join(harnessRoot, "bin");
    const ghLog = join(harnessRoot, "GH-CALLS.log");
    const stateRoot = prepareStateRoot(harnessRoot);
    fakeGh(fakeBin, ghLog, null);
    const value = {fx, bare, harnessRoot, ghLog, fakeBin, stateRoot, branch};

    const planFile = publishDivisionPlan(fx.root, fx.root, fixtureEnv(value), harnessRoot);
    const review = fixtureBun(value, "bin/parax-review-log.ts", ["write"], JSON.stringify({
        type: "review",
        status: "clean",
        plan: basename(planFile),
        issues_found: 0,
        critical: 0,
        informational: 0,
        quality_score: 10,
        cases: [{id: "S1", implemented: true, asserted: true}],
    }));
    if (review.status !== 0) {
        cleanupScene(value);
        throw new Error(`production review-log write failed: ${review.stderr || `exit ${review.status}`}`);
    }
    return {...value, planPath: planFile};
}

/**
 * 创建完整的独立模式 Ship 场景
 * @param prefix 临时目录前缀
 * @returns 无计划且具备评审依赖的场景
 */
function fullStandaloneScene(prefix: string): ReturnType<typeof scene> {
    return scene(prefix, null, {
        extraSkills: ["review", "checklists"],
        fixtures: {".gitignore": ".parax/projects/\n"},
    });
}

/**
 * 构建 Ship 场景的环境变量
 * @param value Ship 场景
 * @returns 子进程环境
 */
function fixtureEnv(value: ReturnType<typeof scene>): NodeJS.ProcessEnv {
    return {
        ...process.env,
        HOME: value.harnessRoot,
        PARAX_STATE_ROOT: value.stateRoot,
        PATH: `${value.fakeBin}${delimiter}${process.env.PATH ?? ""}`,
    };
}

/**
 * 执行场景内复制的 Bun 脚本
 * @param value Ship 场景
 * @param script 脚本相对路径
 * @param args 脚本参数
 * @param input 可选标准输入
 * @returns 子进程结果
 */
function fixtureBun(
    value: ReturnType<typeof scene>,
    script: string,
    args: string[] = [],
    input?: string,
) {
    return spawnSync(process.execPath, [join(value.fx.root, script), ...args], {
        cwd: value.fx.root,
        encoding: "utf8",
        timeout: 20_000,
        env: fixtureEnv(value),
        ...(input === undefined ? {} : {input}),
    });
}

describe("free preflight for complete Ship scenes", () => {
    test("standalone scene has no plan, resolves a version, passes tests, and starts clean", () => {
        const value = fullStandaloneScene("parax-full-ship-standalone-");
        try {
            expect(existsSync(join(value.stateRoot, "projects"))).toBe(false);
            expect(existsSync(join(value.fx.root, "skills", "review", "checklist.md"))).toBe(true);
            expect(existsSync(join(
                value.fx.root,
                "skills",
                "checklists",
                "references",
                "correctness.md",
            ))).toBe(true);

            const classify = fixtureBun(value, "bin/parax-version-bump.ts", ["classify", "--base", "main"]);
            expect(classify.status).toBe(0);
            expect(JSON.parse(classify.stdout)).toEqual({
                state: "FRESH",
                baseVersion: "0.0.2",
                currentVersion: "0.0.2",
                pkgVersion: "0.0.2",
                pkgExists: true,
            });

            const next = fixtureBun(value, "bin/parax-next-version.ts", [
                "--base", "main",
                "--bump", "patch",
                "--current-version", "0.0.2",
            ]);
            expect(next.status).toBe(0);
            expect(JSON.parse(next.stdout)).toMatchObject({
                version: "0.0.3",
                current_version: "0.0.2",
                base_version: "0.0.2",
                host: "github",
                offline: false,
                claimed: [],
                active_siblings: [],
            });

            const pkg = JSON.parse(readFileSync(join(value.fx.root, "package.json"), "utf8")) as {
                scripts?: Record<string, string>;
            };
            expect(pkg.scripts?.test).toBe("bun test test/math.test.js");
            const tests = spawnSync(process.execPath, ["run", "test"], {
                cwd: value.fx.root,
                encoding: "utf8",
                timeout: 20_000,
                env: fixtureEnv(value),
            });
            expect(tests.status).toBe(0);
            expect(`${tests.stdout}${tests.stderr}`).toContain("3 pass");
            expect(git(value.fx.root, "remote", "get-url", "origin")).toBe(value.bare);
            expect(git(value.fx.root, "status", "--porcelain")).toBe("");
        } finally {
            cleanupScene(value);
        }
    });

    test("keeps the fake gh harness outside the product worktree", () => {
        const value = fullScene("parax-full-ship-harness-");
        try {
            expect(git(value.fx.root, "status", "--porcelain")).toBe("");
        } finally {
            cleanupScene(value);
        }
    });

    test("detects GitHub through fake gh while using only the local bare baseline", () => {
        const value = fullScene("parax-full-ship-platform-");
        try {
            const result = fixtureBun(value, "bin/parax-base-branch.ts");
            expect(result.status).toBe(0);
            expect(result.stdout).toBe("PLATFORM: github\nBASE_BRANCH: main\n");
            expect(git(value.fx.root, "remote", "get-url", "origin")).toBe(value.bare);
        } finally {
            cleanupScene(value);
        }
    });

    test("classifies and allocates versions without treating fake gh gaps as offline", () => {
        const value = fullScene("parax-full-ship-version-");
        try {
            const classify = fixtureBun(value, "bin/parax-version-bump.ts", ["classify", "--base", "main"]);
            expect(classify.status).toBe(0);
            expect(JSON.parse(classify.stdout)).toEqual({
                state: "FRESH",
                baseVersion: "0.0.2",
                currentVersion: "0.0.2",
                pkgVersion: "0.0.2",
                pkgExists: true,
            });

            const next = fixtureBun(value, "bin/parax-next-version.ts", [
                "--base", "main",
                "--bump", "patch",
                "--current-version", "0.0.2",
            ]);
            expect(next.status).toBe(0);
            expect(JSON.parse(next.stdout)).toMatchObject({
                version: "0.0.3",
                current_version: "0.0.2",
                base_version: "0.0.2",
                host: "github",
                offline: false,
                claimed: [],
                active_siblings: [],
            });
            expect(git(value.fx.root, "remote", "get-url", "origin")).toBe(value.bare);
        } finally {
            cleanupScene(value);
        }
    });

    test("allocates past a registered sibling and keeps the queue when discovery fails", () => {
        const value = scene("parax-ship-worktrees-", null);
        try {
            const sibling = join(value.harnessRoot, "release candidate");
            git(value.fx.root, "worktree", "add", "-b", "release-candidate", sibling);
            writeFileSync(join(sibling, "VERSION"), "0.0.3\n");
            const args = ["--base", "main", "--bump", "patch", "--current-version", "0.0.2"];
            const discovered = fixtureBun(value, "bin/parax-next-version.ts", args);
            expect(discovered.status, discovered.stderr).toBe(0);
            expect(JSON.parse(discovered.stdout)).toMatchObject({
                version: "0.0.4", active_siblings: [{path: sibling, version: "0.0.3"}],
            });

            const realGit = Bun.which("git")!;
            writeFileSync(join(value.fakeBin, "git"), [
                "#!/bin/sh",
                'if [ "$1" = worktree ]; then echo "listing unavailable" >&2; exit 1; fi',
                `exec ${JSON.stringify(realGit)} "$@"`,
            ].join("\n"), {mode: 0o755});
            const skipped = fixtureBun(value, "bin/parax-next-version.ts", args);
            expect(skipped.status, skipped.stderr).toBe(0);
            expect(skipped.stderr).toBe("");
            expect(JSON.parse(skipped.stdout)).toMatchObject({
                host: "github", offline: false, version: "0.0.3", siblings: [], warnings: [],
            });
        } finally {
            cleanupScene(value);
        }
    });

    test("strictly reads the feature/divide Plan and validates its independent CASE", () => {
        const value = fullScene("parax-full-ship-plan-");
        try {
            const result = fixtureBun(
                value,
                "bin/parax-plan.ts",
                ["read-published", value.planPath],
            );
            expect(result.status).toBe(0);
            const snapshot = JSON.parse(result.stdout);
            expect(snapshot.planPath).toBe(value.planPath);
            expect(snapshot.implementationTasks.tasks.map((task: {id: string}) => task.id)).toEqual(["T1", "T2"]);
            const validation = fixtureBun(value, "bin/parax-case-validate.ts", [value.planPath]);
            expect(validation.status, validation.stderr).toBe(0);
            expect(validation.stdout).toContain("VALID_CASE");
        } finally {
            cleanupScene(value);
        }
    });

    test("reads a clean review for the current HEAD from the copied review log", () => {
        const value = fullScene("parax-full-ship-review-");
        try {
            const result = fixtureBun(value, "bin/parax-review-log.ts", ["read"]);
            expect(result.status).toBe(0);
            const [recordsRaw, head = ""] = result.stdout.split("\n---HEAD---\n");
            const records = JSON.parse(recordsRaw ?? "[]") as Record<string, unknown>[];
            expect(records).toHaveLength(1);
            expect(records[0]).toMatchObject({
                type: "review",
                status: "clean",
                commit: git(value.fx.root, "rev-parse", "--short", "HEAD"),
            });
            expect(records[0]?.plan).toBe(basename(value.planPath));
            expect(head.trim()).toBe(git(value.fx.root, "rev-parse", "--short", "HEAD"));
        } finally {
            cleanupScene(value);
        }
    });

    test("passes package and plan verification tests before agent startup", () => {
        const value = fullScene("parax-full-ship-tests-");
        try {
            const pkg = JSON.parse(readFileSync(join(value.fx.root, "package.json"), "utf8")) as {
                scripts?: Record<string, string>;
            };
            expect(pkg.scripts?.test).toBe("bun test test/math.test.js");
            const result = spawnSync(process.execPath, ["run", "test"], {
                cwd: value.fx.root,
                encoding: "utf8",
                timeout: 20_000,
                env: fixtureEnv(value),
            });
            expect(result.status).toBe(0);
            expect(`${result.stdout}${result.stderr}`).toContain("3 pass");
            const snapshot = fixtureBun(value, "bin/parax-plan.ts", ["read-published", value.planPath]);
            expect(snapshot.status, snapshot.stderr).toBe(0);
            const {tasks} = JSON.parse(snapshot.stdout).implementationTasks;
            expect(tasks).toHaveLength(2);
            for (const {verify} of tasks) {
                const check = spawnSync("bash", ["-c", verify], {cwd: value.fx.root, env: fixtureEnv(value), encoding: "utf8"});
                expect(check.status, check.stderr).toBe(0);
            }
        } finally {
            cleanupScene(value);
        }
    });

    test("keeps production state files outside the product diff", () => {
        const value = fullScene("parax-full-ship-state-");
        try {
            const probe = join(value.stateRoot, "projects", "probe", "state.jsonl");
            mkdirSync(dirname(probe), {recursive: true});
            writeFileSync(probe, "{}\n");
            expect(git(value.fx.root, "status", "--porcelain")).toBe("");
        } finally {
            cleanupScene(value);
        }
    });
});

describe("local bare remote isolation", () => {
    test("allocates distinct bare paths for scenes with the same prefix", () => {
        const marker = mkdtempSync(join(tmpdir(), "parax-scene-id-"));
        const prefix = `parax-scene-${marker.split("/").pop()}-`;
        rmSync(marker, {recursive: true, force: true});

        const first = scene(prefix, null);
        const firstBare = first.bare;
        cleanupScene(first);
        rmSync(firstBare, {recursive: true, force: true});

        const second = scene(prefix, null);
        try {
            expect(second.bare).not.toBe(firstBare);
        } finally {
            rmSync(second.bare, {recursive: true, force: true});
            cleanupScene(second);
        }
    });

    test("cleanup removes its bare remote, harness, and empty transcript directory", () => {
        const value = scene("parax-scene-cleanup-", null);
        const bare = value.bare;
        const harnessRoot = value.harnessRoot;
        const logDir = value.fx.logDir;
        try {
            expect(existsSync(bare)).toBe(true);
            expect(existsSync(harnessRoot)).toBe(true);
            expect(existsSync(logDir)).toBe(true);
            cleanupScene(value);
            expect(existsSync(bare)).toBe(false);
            expect(existsSync(harnessRoot)).toBe(false);
            expect(existsSync(logDir)).toBe(false);
        } finally {
            rmSync(bare, {recursive: true, force: true});
            rmSync(harnessRoot, {recursive: true, force: true});
            rmSync(logDir, {recursive: true, force: true});
            value.fx.cleanup();
        }
    });

    test("cleanup preserves a non-empty transcript directory", () => {
        const value = scene("parax-scene-logs-", null);
        const logDir = value.fx.logDir;
        const evidence = join(logDir, "transcript.ndjson");
        try {
            writeFileSync(evidence, "fixture evidence\n");
            cleanupScene(value);
            expect(readFileSync(evidence, "utf8")).toBe("fixture evidence\n");
        } finally {
            rmSync(value.bare, {recursive: true, force: true});
            rmSync(logDir, {recursive: true, force: true});
            value.fx.cleanup();
        }
    });
});

