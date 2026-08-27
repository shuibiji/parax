/**
 * @fileoverview ship 外发命令的免费本地测试。
 *
 * 远端是临时目录里的裸仓库，`gh` 是不会联网的假命令。这里验证本地推送、
 * PR 参数和清理行为；`skill-e2e-ship-mode-routing.test.ts` 只负责真代理在 plan mode
 * 分清 pipeline / standalone，绝不重复执行这些确定性外发动作。
 *
 * ## 为什么**不叫** `skill-e2e-ship-outward.test.ts`
 *
 * 这个文件不起真代理（全文没有 runSkill / agent-sdk-runner，没有 costUsd），
 * 零 API 花费。而 `skill-e2e-` 前缀在本仓是「付费真代理用例」的判据，被两处
 * 按字面消费：
 *   - package.json 的 `test` 用 `--path-ignore-patterns` 按 `skill-e2e-` 前缀
 *     把它们排除在免费门外（那个 glob 的字面量不能写进本注释：它含有
 *     结束块注释的两个字符，写进来会当场把这个文件截断成语法错误）；
 *   - `test:gate` / `test:periodic` 用 `test/skill-e2e-*.test.ts` 把它们收进来。
 *
 * 它曾经顶着那个前缀，于是两头都错：14 条断言被免费门排除（`bun run test`
 * 一次都没跑过 ship 的推送/PR 参数/清理），同时因为自身没有 evalsEnabled 档位闸，
 * 在 gate 和 periodic 两档无条件重复跑，白占付费跑的墙上时间。
 *
 * 所以命名跟同类免费子进程测试对齐（`ship-merge-base-run.test.ts`、
 * `ship-release-bash-run.test.ts`）。**要改回带 `skill-e2e-` 的名字，
 * 先让它真的起代理**，否则只是把上面那两个毛病再犯一次。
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

function prepareStateRoot(harnessRoot: string): string {
    const stateRoot = join(harnessRoot, "state");
    mkdirSync(stateRoot, {recursive: true});
    writeFileSync(
        join(stateRoot, "config.json"),
        '{"codex_reviews":"disabled","question_tuning":"false","update_check":"false"}\n',
    );
    return stateRoot;
}

function git(cwd: string, ...args: string[]): string {
    const result = spawnSync("git", args, {cwd, encoding: "utf8", timeout: 20_000});
    if (result.status !== 0) {
        throw new Error(`git ${args.join(" ")} failed: ${result.stderr || `exit ${result.status}`}`);
    }
    return (result.stdout ?? "").trim();
}

/** 有状态、闭集的本地 gh：只模拟 ship 散文实际调用的 PR 命令。 */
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

function runFakeGh(bin: string, ...args: string[]): ReturnType<typeof spawnSync> {
    return spawnSync(join(bin, "gh"), args, {encoding: "utf8", timeout: 20_000});
}

describe("ship fake gh 本地替身", () => {
    function fixture(existingTitle: string | null = null): {root: string; bin: string; log: string} {
        const root = mkdtempSync(join(tmpdir(), "parax-fake-gh-"));
        fakeRoots.push(root);
        const bin = join(root, "bin");
        const log = join(root, "calls.log");
        fakeGh(bin, log, existingTitle);
        return {root, bin, log};
    }

    test("create 后 view 能看见同一个开放 PR 和标题", () => {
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

    test("edit 持久化标题，并捕获指定 body file 的真实内容", () => {
        const {root, bin} = fixture("chore: stale title");
        const body = join(root, "pr-body.md");
        writeFileSync(body, "fresh body\n");
        expect(runFakeGh(bin, "pr", "edit", "--title", "v0.0.3 feat: divide").status).toBe(0);
        expect(runFakeGh(bin, "pr", "edit", "--body-file", body).status).toBe(0);
        expect(runFakeGh(bin, "pr", "view", "--json", "title", "-q", ".title").stdout)
            .toBe("v0.0.3 feat: divide\n");
        expect(readFileSync(join(root, "captured-body.md"), "utf8")).toBe("fresh body\n");
    });

    test("未知调用失败而不是伪装成功", () => {
        const {bin} = fixture();
        const result = runFakeGh(bin, "repo", "delete", "anything");
        expect(result.status).toBe(64);
    });
});

/** 造好：一次性裸远端 + 功能分支 + 假 gh。返回运行所需的一切。 */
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

function cleanupScene(value: ReturnType<typeof scene>): void {
    rmSync(value.bare, {recursive: true, force: true});
    rmSync(value.harnessRoot, {recursive: true, force: true});
    value.fx.cleanup();
    // 免费场景不会写转录，别把空 sibling 留在 /tmp；有内容则是付费失败现场，必须保留。
    if (existsSync(value.fx.logDir) && readdirSync(value.fx.logDir).length === 0) {
        rmSync(value.fx.logDir, {recursive: true, force: true});
    }
}

/** 完整 ship 的计划模式：生产格式的计划/用例/clean review，全在一次性 HOME 里。 */
function fullScene(prefix: string): ReturnType<typeof scene> {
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
    const bare = `${fx.root}-remote.git`;
    git(dirname(bare), "init", "--bare", "-b", "main", bare);
    git(fx.root, "remote", "add", "origin", bare);
    git(fx.root, "push", "-u", "origin", "main");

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

    const slugResult = fixtureBun(value, "bin/parax-slug.ts");
    if (slugResult.status !== 0 || slugResult.stdout.trim() === "") {
        cleanupScene(value);
        throw new Error(`production slug failed: ${slugResult.stderr || `exit ${slugResult.status}`}`);
    }
    const project = join(stateRoot, "projects", slugResult.stdout.trim());
    mkdirSync(project, {recursive: true});
    const planFile = join(project, "parax-feature-divide-plan-20260807-120000.md");
    writeFileSync(planFile, [
        "# Plan: add division to the math helper",
        "",
        "## Problem Statement",
        "The fixture exposes add and multiply but cannot divide two numbers.",
        "",
        "## Implementation Tasks",
        "- [ ] **T1 (P1)** — math — Add the divide helper",
        "  - Surfaced by: Engineering — the public math API lacks division",
        "  - Files: src/math.js",
        "  - Verify: bun -e 'import {divide} from \"./src/math.js\"; if (divide(8, 2) !== 4) process.exit(1)'",
        "- [ ] **T2 (P1)** — tests — Cover division behavior",
        "  - Surfaced by: Test coverage — division has no executable assertion",
        "  - Files: test/math.test.js",
        "  - Verify: bun test test/math.test.js",
        "",
        "## PARAX CASE REPORT",
        "",
        "### S1: Divide two numbers",
        "Given the math helper exports divide",
        "When divide is called with 8 and 2",
        "Then it returns 4",
        "",
    ].join("\n"));

    const review = fixtureBun(value, "bin/parax-review-log.ts", ["write"], JSON.stringify({
        type: "review",
        status: "clean",
        via: "review",
        commit: git(fx.root, "rev-parse", "--short", "HEAD"),
        plan: basename(planFile),
        ts: "2026-08-07T12:00:00.000Z",
        cases: [{id: "S1", implemented: true, asserted: true}],
    }));
    if (review.status !== 0) {
        cleanupScene(value);
        throw new Error(`production review-log write failed: ${review.stderr || `exit ${review.status}`}`);
    }
    return value;
}

/** 完整 ship 的独立模式：无计划，但备齐 Step 9 的真实 review/checklists 读取依赖。 */
function fullStandaloneScene(prefix: string): ReturnType<typeof scene> {
    return scene(prefix, null, {
        extraSkills: ["review", "checklists"],
        fixtures: {".gitignore": ".parax/projects/\n"},
    });
}

function fixtureEnv(value: ReturnType<typeof scene>): NodeJS.ProcessEnv {
    return {
        ...process.env,
        HOME: value.fx.root,
        PARAX_STATE_ROOT: value.stateRoot,
        PATH: `${value.fakeBin}${delimiter}${process.env.PATH ?? ""}`,
    };
}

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

describe("ship 完整场景的免费前置自检", () => {
    test("完整 standalone 场景无计划、版本在线排号、测试真绿且启动前工作树干净", () => {
        const value = fullStandaloneScene("parax-full-ship-standalone-");
        try {
            const located = fixtureBun(value, "bin/parax-plan-locate.ts");
            expect(located.status).toBe(0);
            expect(located.stdout).toBe("NO_PLAN\n");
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

    test("完整场景启动前，fake gh 脚手架不进入产品工作树", () => {
        const value = fullScene("parax-full-ship-harness-");
        try {
            expect(git(value.fx.root, "status", "--porcelain")).toBe("");
        } finally {
            cleanupScene(value);
        }
    });

    test("生产 base 探测通过 fake gh 选择 GitHub，同时基线只来自本地 bare", () => {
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

    test("生产版本分类和排号走正常队列分支，不把 fake gh 缺命令伪装成离线", () => {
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

    test("production locator finds one feature/divide plan with embedded CASE", () => {
        const value = fullScene("parax-full-ship-plan-");
        try {
            const result = fixtureBun(value, "bin/parax-plan-locate.ts");
            expect(result.status).toBe(0);
            const plans = result.stdout.split("\n").filter((line) => line.startsWith("PLAN: "));
            expect(plans).toHaveLength(1);
            expect(plans[0]).toMatch(/-feature-divide-plan-\d{8}-\d{6}\.md$/);
            expect(result.stdout).not.toContain("CANDIDATE:");
            const selected = plans[0]!.slice("PLAN: ".length);
            expect(readFileSync(selected, "utf8")).toContain("## PARAX CASE REPORT");
        } finally {
            cleanupScene(value);
        }
    });

    test("copied 生产 review-log 读到当前 HEAD 的 clean review", () => {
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
            expect(records[0]?.plan).toMatch(/-feature-divide-plan-\d{8}-\d{6}\.md$/);
            expect(head.trim()).toBe(git(value.fx.root, "rev-parse", "--short", "HEAD"));
        } finally {
            cleanupScene(value);
        }
    });

    test("项目声明的 test script 和计划 Verify 所需测试在代理启动前就真绿", () => {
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
        } finally {
            cleanupScene(value);
        }
    });

    test("生产状态目录即使写入文件也不进入产品 diff", () => {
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

describe("ship 本地裸远端隔离", () => {
    test("同一测试前缀的两次 scene 仍分配不同 bare 路径", () => {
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

    test("scene cleanup 精确移除自己的 sibling bare、harness 和空转录目录", () => {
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

    test("scene cleanup 保留非空转录目录作为失败现场", () => {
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

