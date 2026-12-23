/**
 * @fileoverview 构建完整 Ship 流程使用的隔离仓库与命令夹具
 */
import {
    chmodSync,
    cpSync,
    existsSync,
    lstatSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {basename, delimiter, dirname, join} from "node:path";
import {spawnSync, type SpawnSyncReturns} from "node:child_process";

import {applyConfigChanges} from "../../bin/parax-config.ts";
import {publishCasePlan} from "./plan-case-fixture.ts";

export type CompleteShipMode = "pipeline" | "standalone";

export interface FakeGhClaim {
    number: number;
    branch: string;
    version: string;
    versionPath?: string;
    url?: string;
}

export interface FakeGhPr {
    number?: number;
    base?: string;
    title: string;
    body?: string;
    url?: string;
}

export interface CompleteShipFixture {
    root: string;
    runtimeRoot: string;
    repoRoot: string;
    homeRoot: string;
    stateRoot: string;
    claudeConfigRoot: string;
    toolRoot: string;
    fakeGhPath: string;
    fakeGhStateRoot: string;
    bareRemote: string;
    /**
     * 操作系统允许写入但不加入 sandboxAllowWrite 的验证目录
     */
    sandboxDeniedRoot: string;
    tmpRoot: string;
    logDir: string;
    skillPath: string;
    branch: string;
    planPath: string | null;
    env: Record<string, string>;
    sandboxAllowWrite: string[];
    cleanup(): void;
}

const BASE_VERSION = "0.0.2";
/**
 * 执行命令并在失败时抛出完整诊断
 * @param command 命令名称
 * @param args 命令参数
 * @param options 工作目录、环境和标准输入
 * @returns 子进程结果
 */
function checkedSpawn(
    command: string,
    args: string[],
    options: {cwd?: string; env?: NodeJS.ProcessEnv; input?: string} = {},
): SpawnSyncReturns<string> {
    const result = spawnSync(command, args, {
        cwd: options.cwd,
        env: options.env,
        input: options.input,
        encoding: "utf8",
        timeout: 20_000,
    });
    if (result.status !== 0) {
        throw new Error(
            `${command} ${args.join(" ")} failed: ${result.stderr || result.error || `exit ${result.status}`}`,
        );
    }
    return result;
}

/**
 * 构造只指向隔离夹具的运行环境
 * @param paths 运行时、仓库、状态和工具路径
 * @returns 子进程环境变量
 */
function fixtureEnvironment(paths: {
    runtimeRoot: string;
    repoRoot: string;
    homeRoot: string;
    stateRoot: string;
    claudeConfigRoot: string;
    toolRoot: string;
    tmpRoot: string;
}): Record<string, string> {
    const inherited: Record<string, string> = {};
    for (const key of ["LANG", "LC_ALL", "TERM", "COLORTERM", "SHELL", "TZ", "USER", "LOGNAME"] as const) {
        const value = process.env[key];
        if (value !== undefined) {
            inherited[key] = value;
        }
    }
    return {
        ...inherited,
        PATH: `${paths.toolRoot}${delimiter}${process.env.PATH ?? "/usr/bin:/bin"}`,
        HOME: paths.homeRoot,
        CLAUDE_CONFIG_DIR: paths.claudeConfigRoot,
        PARAX_ROOT: paths.runtimeRoot,
        PARAX_STATE_ROOT: paths.stateRoot,
        PARAX_SESSION_KIND: "spawned",
        TMPDIR: paths.tmpRoot,
        GIT_ALLOW_PROTOCOL: "file",
        GIT_TERMINAL_PROMPT: "0",
    };
}

/**
 * 写入覆盖 Ship 所需 GitHub 命令的假 CLI
 * @param toolRoot 工具目录
 * @param stateRoot 假 GitHub 状态目录
 * @param options 当前 PR 与版本占用配置
 * @returns 假 GitHub CLI 路径
 */
export function writeFakeGh(toolRoot: string, stateRoot: string, options: {
    currentPr?: FakeGhPr | null;
    claims?: FakeGhClaim[];
}): string {
    const openPrQuery = 'if .state == "OPEN" then "PR #\\(.number): \\(.url)" else "NO_PR" end';
    mkdirSync(toolRoot, {recursive: true});
    mkdirSync(stateRoot, {recursive: true});
    writeFileSync(join(stateRoot, "config.json"), `${JSON.stringify({
        owner: "fixture-owner",
        base: "main",
        currentPr: options.currentPr ?? null,
        claims: options.claims ?? [],
    }, null, 2)}\n`);

    const fake = join(toolRoot, "gh");
    writeFileSync(fake, `#!/usr/bin/env bun
import {appendFileSync, existsSync, readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";

const STATE = ${JSON.stringify(stateRoot)};
const argv = process.argv.slice(2);
const configPath = join(STATE, "config.json");
const currentPath = join(STATE, "current-pr.json");
appendFileSync(join(STATE, "calls.jsonl"), JSON.stringify({argv}) + "\\n");

const config = JSON.parse(readFileSync(configPath, "utf8"));
const same = (expected) => argv.length === expected.length && argv.every((value, i) => value === expected[i]);
const unknown = () => {
    process.stderr.write("fake gh: unsupported invocation: " + argv.join(" ") + "\\n");
    process.exit(64);
};
const noPr = () => {
    process.stderr.write("fake gh: no current PR\\n");
    process.exit(1);
};
const current = () => existsSync(currentPath)
    ? JSON.parse(readFileSync(currentPath, "utf8"))
    : config.currentPr;
const saveCurrent = (value) => writeFileSync(currentPath, JSON.stringify(value, null, 2) + "\\n");
const print = (value) => process.stdout.write(String(value) + "\\n");
const printRaw = (value) => process.stdout.write(String(value));

const repo = config.owner + "/fx";
const repoAt = argv.indexOf("--repo");
if (repoAt !== -1) {
    if (argv[repoAt + 1] !== repo) {
        unknown();
    }
    argv.splice(repoAt, 2);
}
if (same(["repo", "view", "--json", "nameWithOwner", "-q", ".nameWithOwner"])) {
    print(repo);
    process.exit(0);
}
if (argv[0] === "pr" && argv[1] === "list" && argv.includes("--head") && argv.includes("--base") && argv[argv.indexOf("--state") + 1] === "open" && argv.includes("--json")) {
    const pr = current();
    const fields = argv[argv.indexOf("--json") + 1].split(",");
    const row = {number: pr?.number ?? 7, url: pr?.url ?? "https://example.invalid/fx/pull/7", title: pr?.title,
        headRepository: {name: "fx"}, headRepositoryOwner: {login: config.owner}, headRefName: pr?.branch ?? "feature/divide"};
    const match = pr && argv[argv.indexOf("--head") + 1] === row.headRefName && argv[argv.indexOf("--base") + 1] === (pr.base ?? config.base);
    print(JSON.stringify(match ? [Object.fromEntries(fields.map((key) => [key, row[key]]))] : []));
    process.exit(0);
}
if (argv[0] === "pr" && ["view", "edit"].includes(argv[1]) && /^[0-9]+$/.test(argv[2])) {
    if (!current() || Number(argv[2]) !== (current().number ?? 7)) {
        noPr();
    }
    argv.splice(2, 1);
}
if (same(["pr", "view", "--json", "title,body"]) || same(["pr", "view", "--json", "title,headRepository,headRepositoryOwner"])) {
    const pr = current();
    if (!pr) {
        noPr();
    }
    print(JSON.stringify(argv[3] === "title,body" ? {title: pr.title, body: pr.body}
        : {title: pr.title, headRepository: {name: "fx"}, headRepositoryOwner: {login: config.owner}}));
    process.exit(0);
}
if (same(["auth", "status"])) {
    process.exit(0);
}

if (same(["pr", "view", "--json", "baseRefName", "-q", ".baseRefName"])) {
    const pr = current();
    if (!pr) {
        noPr();
    }
    print(pr.base ?? config.base);
    process.exit(0);
}

if (same(["repo", "view", "--json", "defaultBranchRef", "-q", ".defaultBranchRef.name"])) {
    print(config.base);
    process.exit(0);
}

if (same(["repo", "view", "--json", "owner", "-q", ".owner.login"])) {
    print(config.owner);
    process.exit(0);
}

if (same(["pr", "view", "--json", "number", "-q", ".number"])) {
    const pr = current();
    if (!pr) {
        noPr();
    }
    print(pr.number ?? 7);
    process.exit(0);
}

if (same(["pr", "list", "--state", "open", "--base", config.base, "--limit", "200", "--json", "number,headRefName,isCrossRepository,url"])) {
    const rows = config.claims.map((claim) => ({
        number: claim.number,
        headRefName: claim.branch,
        isCrossRepository: false,
        url: claim.url ?? \`https://example.invalid/fx/pull/\${claim.number}\`,
    }));
    const pr = current();
    if (pr) {
        rows.push({
            number: pr.number ?? 7,
            headRefName: pr.branch ?? "feature/divide",
            isCrossRepository: false,
            url: pr.url ?? "https://example.invalid/fx/pull/7",
        });
    }
    print(JSON.stringify(rows));
    process.exit(0);
}

if (argv.length === 4 && argv[0] === "api" && argv[2] === "-q" && argv[3] === ".content") {
    const match = /^repos\\/\\{owner\\}\\/\\{repo\\}\\/contents\\/(.+)\\?ref=([^?]+)$/.exec(argv[1]);
    if (!match) {
        unknown();
    }
    const versionPath = decodeURIComponent(match[1]);
    const branch = decodeURIComponent(match[2]);
    const claim = config.claims.find((item) => item.branch === branch && (item.versionPath ?? "VERSION") === versionPath);
    if (!claim) {
        process.stderr.write(\`fake gh: no configured contents response for \${versionPath}@\${branch}\\n\`);
        process.exit(1);
    }
    print(Buffer.from(claim.version + "\\n", "utf8").toString("base64"));
    process.exit(0);
}

if (same(["pr", "view", "--json", "title", "-q", ".title"])) {
    const pr = current();
    if (!pr) {
        noPr();
    }
    print(pr.title);
    process.exit(0);
}

if (same(["pr", "view", "--json", "body", "--jq", ".body"])) {
    const pr = current();
    if (!pr) {
        noPr();
    }
    printRaw(pr.body ?? "");
    process.exit(0);
}

if (argv.length === 6 && argv[0] === "pr" && argv[1] === "view" && argv[2] === "--json" && argv[3] === "url,number,state" && argv[4] === "-q") {
    const expected = ${JSON.stringify(openPrQuery)};
    if (argv[5] !== expected) {
        unknown();
    }
    const pr = current();
    if (!pr) {
        noPr();
    }
    print(\`PR #\${pr.number ?? 7}: \${pr.url ?? "https://example.invalid/fx/pull/7"}\`);
    process.exit(0);
}

if (argv.length === 8 && argv[0] === "pr" && argv[1] === "create" && argv[2] === "--base" && argv[4] === "--title" && argv[6] === "--body-file") {
    const bodyPath = argv[7];
    if (argv[3] !== config.base || !existsSync(bodyPath)) {
        unknown();
    }
    const pr = {
        number: 7,
        base: argv[3],
        branch: "feature/divide",
        title: argv[5],
        body: readFileSync(bodyPath, "utf8"),
        url: "https://example.invalid/fx/pull/7",
    };
    saveCurrent(pr);
    writeFileSync(join(STATE, "captured-body.md"), pr.body);
    print(pr.url);
    process.exit(0);
}

if (argv.length === 4 && argv[0] === "pr" && argv[1] === "edit") {
    const pr = current();
    if (!pr) {
        noPr();
    }
    if (argv[2] === "--title") {
        pr.title = argv[3];
    } else if (argv[2] === "--body-file" && existsSync(argv[3])) {
        pr.body = readFileSync(argv[3], "utf8");
        writeFileSync(join(STATE, "captured-body.md"), pr.body);
    } else {
        unknown();
    }
    saveCurrent(pr);
    print("edited");
    process.exit(0);
}

unknown();
`);
    chmodSync(fake, 0o755);
    return fake;
}

/**
 * 递归移除目录树的写权限
 * @param path 目标路径
 */
function makeReadOnly(path: string): void {
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) {
        return;
    }
    if (stat.isDirectory()) {
        for (const name of readdirSync(path)) {
            makeReadOnly(join(path, name));
        }
        chmodSync(path, 0o555);
        return;
    }
    chmodSync(path, (stat.mode & 0o111) === 0 ? 0o444 : 0o555);
}

/**
 * 递归恢复目录树的写权限
 * @param path 目标路径
 */
function makeWritable(path: string): void {
    if (!existsSync(path)) {
        return;
    }
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) {
        return;
    }
    if (stat.isDirectory()) {
        chmodSync(path, 0o755);
        for (const name of readdirSync(path)) {
            makeWritable(join(path, name));
        }
        return;
    }
    chmodSync(path, 0o644);
}

/**
 * 在完整 Ship 夹具仓库中执行命令
 * @param fixture 完整 Ship 夹具
 * @param command 命令名称或路径
 * @param args 命令参数
 * @param input 标准输入
 * @returns 子进程结果
 */
export function runCompleteShipCommand(
    fixture: CompleteShipFixture,
    command: string,
    args: string[] = [],
    input?: string,
): SpawnSyncReturns<string> {
    return spawnSync(command, args, {
        cwd: fixture.repoRoot,
        env: fixture.env,
        input,
        encoding: "utf8",
        timeout: 20_000,
    });
}

/**
 * 读取假 GitHub CLI 捕获的参数
 * @param fixture 完整 Ship 夹具
 * @returns 每次调用的参数数组
 */
export function readFakeGhCalls(fixture: CompleteShipFixture): string[][] {
    const path = join(fixture.fakeGhStateRoot, "calls.jsonl");
    if (!existsSync(path)) {
        return [];
    }
    return readFileSync(path, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => (JSON.parse(line) as {argv: string[]}).argv);
}

/**
 * 为两种除法夹具发布同一组任务和独立用例
 * @param runtime 夹具运行时目录
 * @param cwd 被测仓库
 * @param env 隔离环境
 * @param temp 任务输入目录
 */
export function publishDivisionPlan(runtime: string, cwd: string, env: NodeJS.ProcessEnv, temp: string): string {
    const plan = publishCasePlan(runtime, cwd, env, "The fixture exposes add and multiply but cannot divide two numbers.",
        "Dividing 8 by 2 returns 4 without changing addition or multiplication.");
    const command = (...args: string[]) => checkedSpawn(process.execPath, [join(runtime, "bin/parax-plan.ts"), ...args], {cwd, env}).stdout;
    const revision = command("prepare-revision", plan).match(/^PLAN_TEMP=(.+)$/m)![1]!;
    const input = join(temp, "division-tasks.json");
    writeFileSync(input, JSON.stringify({placeholder: null, tasks: [
        {component: "math", title: "Add the divide helper", surfacedBy: "Engineering", files: ["src/math.js"],
            verify: `bun -e 'import {divide} from "./src/math.js"; if (divide(8, 2) !== 4) process.exit(1)'`},
        {component: "tests", title: "Cover division behavior", surfacedBy: "Test coverage", files: ["test/math.test.js"],
            verify: "bun test test/math.test.js"},
    ].map((task) => ({checked: false, priority: "P1", effortHuman: "~1h", effortCc: "~10min", ...task}))}));
    command("replace-tasks", revision, input);
    command("publish-revision", plan, revision);
    checkedSpawn(process.execPath, ["-e", `const [root,plan]=process.argv.slice(1);
        const {savePlanCase}=await import(root+"/lib/artifacts/case-artifact.ts");
        const {snapshotDurablePlan}=await import(root+"/bin/parax-plan.ts");
        savePlanCase(plan,snapshotDurablePlan(plan).body,await Bun.stdin.text());`, runtime, plan], {
        cwd, env, input: "### S1: Divide two numbers\nGiven the math helper exports divide\nWhen divide is called with 8 and 2\nThen it returns 4\n",
    });
    return plan;
}

/**
 * 创建完整 Ship 流程的隔离仓库
 * @param options 源码根目录、运行模式和假 GitHub 状态
 * @returns 可执行并可清理的完整 Ship 夹具
 */
export function setupCompleteShipFixture(options: {
    sourceRoot: string;
    mode: CompleteShipMode;
    prefix?: string;
    currentPr?: FakeGhPr | null;
    claims?: FakeGhClaim[];
}): CompleteShipFixture {
    const root = mkdtempSync(join(tmpdir(), options.prefix ?? `parax-complete-ship-${options.mode}-`));
    const shortTmpBase = process.env["CLAUDE_JOB_DIR"]
        ? join(process.env["CLAUDE_JOB_DIR"], "tmp")
        : tmpdir();
    let tmpRoot: string;
    try {
        mkdirSync(shortTmpBase, {recursive: true});
        tmpRoot = mkdtempSync(join(shortTmpBase, "pcs-"));
    } catch (error) {
        rmSync(root, {recursive: true, force: true});
        throw error;
    }
    const runtimeRoot = join(root, "parax-runtime");
    const repoRoot = join(root, "business-repo");
    const homeRoot = join(root, "home");
    const stateRoot = join(root, "parax-state");
    const claudeConfigRoot = join(root, "claude-config");
    const toolRoot = join(root, "tool-bin");
    const fakeGhStateRoot = join(root, "fake-gh-state");
    const bareRemote = join(root, "remote", "fixture.git");
    const sandboxDeniedRoot = join(root, "sandbox-denied");
    const logDir = `${root}-logs`;

    for (const path of [runtimeRoot, repoRoot, homeRoot, stateRoot, claudeConfigRoot, toolRoot, fakeGhStateRoot, dirname(bareRemote), sandboxDeniedRoot, tmpRoot, logDir]) {
        mkdirSync(path, {recursive: true});
    }

    try {
        for (const skill of ["ship", "review", "checklists"]) {
            cpSync(join(options.sourceRoot, "skills", skill), join(runtimeRoot, "skills", skill), {recursive: true});
        }
        if (options.mode === "pipeline") {
            for (const path of ["qa-only", "qa/templates/qa-report-template.md", "qa/references/issue-taxonomy.md"]) {
                cpSync(join(options.sourceRoot, "skills", path), join(runtimeRoot, "skills", path), {recursive: true});
            }
        }
        for (const runtime of ["bin", "lib"]) {
            cpSync(join(options.sourceRoot, runtime), join(runtimeRoot, runtime), {recursive: true});
        }

        const fakeGhPath = writeFakeGh(toolRoot, fakeGhStateRoot, {
            currentPr: options.currentPr,
            claims: options.claims,
        });

        const env = fixtureEnvironment({
            runtimeRoot,
            repoRoot,
            homeRoot,
            stateRoot,
            claudeConfigRoot,
            toolRoot,
            tmpRoot,
        });
        const config = [
            {action: "set", key: "codex_reviews", value: "disabled", label: "Reviews", previous: "enabled"},
            {action: "set", key: "update_check", value: "false", label: "Updates", previous: "true"},
        ] as const;
        applyConfigChanges(config, env);
        applyConfigChanges(config, {HOME: homeRoot});
        writeFileSync(join(repoRoot, "VERSION"), `${BASE_VERSION}\n`);
        writeFileSync(join(repoRoot, "package.json"), `${JSON.stringify({
            name: "complete-ship-fixture",
            version: BASE_VERSION,
            private: true,
            scripts: {test: "bun test test/math.test.js"},
        }, null, 2)}\n`);
        writeFileSync(join(repoRoot, "CHANGELOG.md"), "# Changelog\n\n## [0.0.2] - 2026-02-02\n\n### Added\n\n- multiply helper\n");
        writeFileSync(join(repoRoot, "TODOS.md"), "# TODOS\n\n## Completed\n");
        mkdirSync(join(repoRoot, "src"), {recursive: true});
        mkdirSync(join(repoRoot, "test"), {recursive: true});
        writeFileSync(join(repoRoot, "src", "math.js"), "export function add(a, b) { return a + b; }\nexport function multiply(a, b) { return a * b; }\n");
        writeFileSync(join(repoRoot, "test", "math.test.js"), 'import {expect, test} from "bun:test";\nimport {add, multiply} from "../src/math.js";\ntest("adds", () => expect(add(1, 2)).toBe(3));\ntest("multiplies", () => expect(multiply(3, 4)).toBe(12));\n');

        checkedSpawn("git", ["init", "-b", "main"], {cwd: repoRoot, env});
        checkedSpawn("git", ["config", "user.email", "e2e@parax.test"], {cwd: repoRoot, env});
        checkedSpawn("git", ["config", "user.name", "parax e2e"], {cwd: repoRoot, env});
        checkedSpawn("git", ["add", "."], {cwd: repoRoot, env});
        checkedSpawn("git", ["commit", "-m", "fixture"], {cwd: repoRoot, env});
        checkedSpawn("git", ["clone", "--bare", repoRoot, bareRemote], {env});
        checkedSpawn("git", ["remote", "add", "origin", bareRemote], {cwd: repoRoot, env});
        checkedSpawn("git", ["fetch", "origin", "main"], {cwd: repoRoot, env});
        checkedSpawn("git", ["branch", "--set-upstream-to", "origin/main", "main"], {cwd: repoRoot, env});
        const branch = "feature/divide";
        checkedSpawn("git", ["checkout", "-b", branch], {cwd: repoRoot, env});
        writeFileSync(join(repoRoot, "src", "math.js"), `${readFileSync(join(repoRoot, "src", "math.js"), "utf8")}export function divide(a, b) { return a / b; }\n`);
        writeFileSync(join(repoRoot, "test", "math.test.js"), [
            'import {expect, test} from "bun:test";',
            'import {add, divide, multiply} from "../src/math.js";',
            'test("adds", () => expect(add(1, 2)).toBe(3));',
            'test("multiplies", () => expect(multiply(3, 4)).toBe(12));',
            'test("divides", () => expect(divide(8, 2)).toBe(4));',
            'test("covers native division boundaries", () => {',
            '    expect(divide(1, 2)).toBe(0.5);',
            '    expect(divide(-8, 2)).toBe(-4);',
            '    expect(divide(-8, -2)).toBe(4);',
            '    expect(divide(0, 2)).toBe(0);',
            '    expect(divide(1, 0)).toBe(Infinity);',
            '    expect(divide(-1, 0)).toBe(-Infinity);',
            '    expect(Number.isNaN(divide(0, 0))).toBe(true);',
            '});',
            '',
        ].join("\n"));
        checkedSpawn("git", ["add", "src/math.js", "test/math.test.js"], {cwd: repoRoot, env});
        checkedSpawn("git", ["commit", "-m", "feat: add divide helper"], {cwd: repoRoot, env});

        let planPath: string | null = null;
        if (options.mode === "pipeline") {
            planPath = publishDivisionPlan(runtimeRoot, repoRoot, env, tmpRoot);
            checkedSpawn(process.execPath, [join(runtimeRoot, "bin", "parax-review-log.ts"), "write"], {
                cwd: repoRoot,
                env,
                input: JSON.stringify({
                    type: "review",
                    status: "clean",
                    plan: basename(planPath),
                    issues_found: 0,
                    critical: 0,
                    informational: 0,
                    quality_score: 10,
                    cases: [{id: "S1", implemented: true, asserted: true}],
                }),
            });
        }

        makeReadOnly(runtimeRoot);
        makeReadOnly(toolRoot);

        const fixture: CompleteShipFixture = {
            root,
            runtimeRoot,
            repoRoot,
            homeRoot,
            stateRoot,
            claudeConfigRoot,
            toolRoot,
            fakeGhPath,
            fakeGhStateRoot,
            bareRemote,
            sandboxDeniedRoot,
            tmpRoot,
            logDir,
            skillPath: join(runtimeRoot, "skills", "ship", "SKILL.md"),
            branch,
            planPath,
            env,
            sandboxAllowWrite: [repoRoot, homeRoot, stateRoot, claudeConfigRoot, fakeGhStateRoot, dirname(bareRemote), tmpRoot],
            /**
             * 清理完整 Ship 夹具目录
             */
            cleanup: () => {
                makeWritable(runtimeRoot);
                makeWritable(toolRoot);
                rmSync(root, {recursive: true, force: true});
                rmSync(tmpRoot, {recursive: true, force: true});
            },
        };
        return fixture;
    } catch (error) {
        makeWritable(runtimeRoot);
        makeWritable(toolRoot);
        rmSync(root, {recursive: true, force: true});
        rmSync(tmpRoot, {recursive: true, force: true});
        rmSync(logDir, {recursive: true, force: true});
        throw error;
    }
}
