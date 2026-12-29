/**
 * @fileoverview 用隔离仓库检验发布测试的真实退出码、记录和版本同步
 */
import {afterEach, beforeEach, expect, test} from "bun:test";
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";

import {withParaxDb, withParaxDbReadOnly, type TestEvidenceRow} from "../lib/db";

const bin = join(import.meta.dir, "../bin");
let root: string;
let repo: string;
let home: string;
let ledger: string;

/**
 * 在夹具内执行程序并保留实际输出
 * @param argv 程序和参数
 */
function exec(argv: string[]) {
    const env = {...process.env, HOME: home, TMPDIR: root, PARAX_PROJECT_SLUG: "fixture", GIT_CONFIG_NOSYSTEM: "1"};
    delete (env as NodeJS.ProcessEnv).PARAX_STATE_ROOT;
    const proc = Bun.spawnSync(argv, {cwd: repo, env, stdout: "pipe", stderr: "pipe"});
    return {rc: proc.exitCode, out: proc.stdout.toString().trim(), err: proc.stderr.toString().trim()};
}

/**
 * 执行正式 CLI
 * @param name 工具名
 * @param args 子命令和参数
 */
function cli(name: string, ...args: string[]) {
    return exec([process.execPath, "--no-env-file", join(bin, `parax-${name}.ts`), ...args]);
}

/**
 * 读取最新的测试记录
 */
function latest() {
    return withParaxDbReadOnly(join(home, ".parax"), (db) => db.query<TestEvidenceRow, []>(
        "SELECT * FROM parax_test_evidence ORDER BY rowid DESC LIMIT 1",
    ).get())!;
}

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "ship-runtime-"));
    repo = join(root, "repo");
    home = join(root, "home");
    mkdirSync(repo);
    mkdirSync(home);
    ledger = join(home, ".parax/parax.db");
    expect(exec(["git", "init", "-qb", "main"]).rc).toBe(0);
    writeFileSync(join(repo, "file.txt"), "tested\n");
    writeFileSync(join(repo, "package.json"), '{"name":"local","version":"0.1.0"}\n');
    expect(exec(["git", "add", "file.txt", "package.json"]).rc).toBe(0);
    expect(exec(["git", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", "commit", "-qm", "fixture"]).rc).toBe(0);
});

afterEach(() => {
    rmSync(root, {recursive: true, force: true});
});

test("Ship includes untracked entries even when the project hides them by default", () => {
    const ship = readFileSync(join(import.meta.dir, "../skills/ship/SKILL.md.tmpl"), "utf8");
    const command = ship.match(/2\. Run `(git status[^`]*)`/)![1]!;
    expect(exec(["git", "config", "status.showUntrackedFiles", "no"]).rc).toBe(0);
    mkdirSync(join(repo, "bin"));
    writeFileSync(join(repo, "bin/worker"), "");
    expect(exec(["bash", "-c", command]).out).toContain("bin/worker");
});

/**
 * 按相邻标记提取交付文档中的业务分支
 * @param source 交付文档
 * @param start 当前分支的开头
 * @param end 下一段的开头
 */
function section(source: string, start: string, end: string): string {
    const from = source.indexOf(start);
    const to = source.indexOf(end, from + start.length);
    expect(from, start).toBeGreaterThanOrEqual(0);
    expect(to, end).toBeGreaterThan(from);
    return source.slice(from, to).replace(/\s+/g, " ");
}

test("distribution checks every delivery path, including pending work", () => {
    const ship = readFileSync(join(import.meta.dir, "../skills/ship/SKILL.md"), "utf8");
    const distribution = section(ship, "## Step 2:", "## Step 3:");
    expect(distribution).toMatch(/Check every delivery path[^.]*committed, staged, unstaged and untracked/);
    expect(distribution).toMatch(/shortened paths[^.]*use `git diff <comparison-ref>\.\.\.HEAD --name-only` for the full committed names/);
});

test("completion and scope audits inherit the merged remote base", () => {
    const ship = readFileSync(join(import.meta.dir, "../skills/ship/SKILL.md"), "utf8");
    const merge = section(ship, "## Step 3:", "\n---");
    expect(merge).toMatch(/set `<comparison-ref>` to `refs\/remotes\/origin\/<base>`[^.]*merged/);
    expect(merge).toMatch(/Pass that merged ref as `DIFF_BASE`[^.]*Completion Audit[^.]*and Scope Drift/);
});

test("existing suites resolve unclear commands before skipping bootstrap", () => {
    const tests = readFileSync(join(import.meta.dir, "../skills/ship/sections/tests.md"), "utf8");
    const existing = section(tests, "**If an existing suite is found**", "When no tests are found");
    expect(existing).toMatch(/Only if it remains unclear, ask[^.]*exact command[^.]*use the answer/);
    expect(existing).toMatch(/Save it in CLAUDE\.md[^.]*only with permission and write access/);
});

test("bootstrap preserves existing CI before creating a workflow", () => {
    const tests = readFileSync(join(import.meta.dir, "../skills/ship/sections/tests.md"), "utf8");
    const ci = section(tests, "### B5.5.", "### B6.");
    expect(ci).toMatch(/Preserve existing CI\. For non-GitHub CI, skip generation/);
    expect(ci).toMatch(/only if [^.]*workflow is missing and creation is authorized, create `\.github\/workflows\/test\.yml` without overwriting/);
});

test("coverage dispatch carries permission and returns test receipts before its four-field result", () => {
    const coverage = readFileSync(join(import.meta.dir, "../skills/ship/sections/test-coverage.md"), "utf8");
    const dispatch = section(coverage, "**Subagent prompt:**", "After your analysis");
    expect(dispatch).toMatch(/permission to write and run tests[^.]*`LABEL`, `TEST_COMMAND` and repo-relative `SUITE_CWD`/);
    expect(dispatch).toMatch(/Before the JSON, report each suite's test paths[^.]*label[^.]*exact command[^.]*working directory[^.]*actual exit[^.]*receipt or save error/);
    expect(dispatch).toContain("List each passing test file once in `tests_added`");
    const parent = section(coverage, "**Parent processing:**", "**If same-workspace dispatch");
    expect(parent).toMatch(/Print: `Coverage:[^`]*\{tests_added\.length\} test files added/);
});

test("Ship runs, checks and reruns suites in their original subdirectory", () => {
    const ship = join(import.meta.dir, "../skills/ship");
    const tests = readFileSync(join(ship, "sections/tests.md.tmpl"), "utf8");
    const coverage = readFileSync(join(ship, "sections/test-coverage.md.tmpl"), "utf8");
    const entry = readFileSync(join(ship, "SKILL.md.tmpl"), "utf8");
    const initial = tests.split("## Step 5:")[1]!.split("```bash\n")[1]!.split("```")[0]!;
    const generated = coverage.match(/`([^`]*parax-evidence\.ts" run[^`]*)`/)![1]!;
    const gate = entry.split("## Step 16:")[1]!.split("```bash\n")[1]!.split("```")[0]!;
    const cwd = "packages/web ui";
    mkdirSync(join(repo, cwd), {recursive: true});
    const command = 'test "${PWD##*/}" = "web ui"';
    const env = ["env", `PARAX_ROOT=${dirname(bin)}`, `SUITE_CWD=${cwd}`, `TEST_COMMAND=${command}`];
    for (const [label, script] of [["unit", initial], ["coverage", generated]] as const) {
        const result = exec([...env, `LABEL=${label}`, "bash", "-c", script]);
        expect(result.rc, result.err).toBe(0);
        expect(latest()).toMatchObject({cwd, label, command, exit_code: 0});
        const checked = exec([...env, `LABEL=${label}`, "bash", "-c", gate]);
        expect(checked.rc, checked.err).toBe(0);
        expect(JSON.parse(checked.out)).toMatchObject({status: "FRESH", exit: 0});
    }
    const missing = exec([...env, "LABEL=repair", "bash", "-c", gate]);
    expect(missing.rc, missing.err).toBe(0);
    expect(JSON.parse(missing.out)).toMatchObject({status: "MISSING", exit: null});
    expect(latest()).toMatchObject({cwd, label: "repair", command, exit_code: 0});
});

test("replacement QA runs update both delivery consumers from one final receipt", () => {
    const ship = readFileSync(join(import.meta.dir, "../skills/ship/SKILL.md"), "utf8");
    const gate = section(ship, "## Step 16:", "## Step 17:");
    expect(gate).toMatch(/QA run replaces[^.]*documentation commit[^.]*finalized receipt for both the PR and the ledger/);
    expect(gate).toMatch(/Update `SHIP_QA_RUN_DIR`, `qa_run_id`, `qa_result` and `qa_unverified` together/);
    const ledgerStep = section(ship, "## Step 20:", "## Section self-check");
    expect(ledgerStep).toMatch(/qa_run_id \/ qa_result \/ qa_unverified[^.]*final applicable bounded Ship QA receipt used in the PR/);
});

test("Step 4 detects Maven, Gradle and Django projects and lists their offline choices", () => {
    const tests = readFileSync(join(import.meta.dir, "../skills/ship/sections/tests.md"), "utf8");
    const step = tests.split("## Step 5:")[0]!;
    const probe = step.split("# Detect project runtime\n")[1]!.split("# Check for existing test infrastructure")[0]!;
    for (const file of ["pom.xml", "build.gradle", "build.gradle.kts", "manage.py"]) {
        writeFileSync(join(repo, file), "");
        const {out} = exec(["bash", "-c", probe]);
        const lines = out.split("\n");
        if (file === "manage.py") {
            expect(lines).toContain("RUNTIME:python");
            expect(lines).toContain("FRAMEWORK:django");
        } else {
            expect(lines).toContain("RUNTIME:jvm");
        }
        rmSync(join(repo, file));
    }
    const menu = section(step, "**If NO runtime detected**", "**If runtime detected but no test framework");
    const options = section(menu, "Options:", "If the user picks");
    expect(options).toMatch(/[A-Z]\) JVM \(Maven\/Gradle\)/);
    const decline = options.match(/([A-Z])\) This project doesn't need tests\./);
    expect(decline).not.toBeNull();
    expect(menu).toContain(`If the user picks ${decline![1]}, run ` + '`bun "${PARAX_ROOT}/bin/parax-design.ts" audit bootstrap-decline`');
    const rows = step.split("\n").map(line => line.split("|").map(cell => cell.trim()));
    expect(rows).toContainEqual(["", "Django", "pytest + pytest-django", "`python manage.py test`", ""]);
    expect(rows).toContainEqual(["", "JVM (Maven/Gradle)", "JUnit 5 + AssertJ", "JUnit 5 only", ""]);
});

test("runs the exact shell command and keeps separate results for a failing suite", () => {
    const command = "printf passed; printf diagnostic >&2";
    const pass = cli("evidence", "run", "--label", "unit", "--", command);
    expect(pass).toMatchObject({rc: 0, out: "passed"});
    expect(pass.err).toContain("diagnostic");
    const row = latest();
    expect(row).toMatchObject({cwd: ".", label: "unit", command, exit_code: 0, is_dirty: 0, is_redacted: 0});
    const log = join(home, ".parax/projects/fixture", row.log_rel_path!);
    expect(pass.err).toContain(`ledger=${ledger} log=${log}`);
    expect([ledger, log].map((p) => statSync(p).mode & 0o777)).toEqual([0o600, 0o600]);
    expect(readFileSync(log, "utf8")).toContain("diagnostic");
    expect(cli("evidence", "run", "--label", "integration", "--", "sh", "-c", "exit 2").rc).toBe(2);
    expect(latest().exit_code).toBe(2);
    const checked = cli("evidence", "check", "--label", "unit", "--expect-cmd", command, "--label", "integration", "--expect-cmd", "sh -c 'exit 2'");
    expect(checked.rc).toBe(1);
    expect(checked.out.split("\n").map((line) => JSON.parse(line))).toMatchObject([{status: "FRESH", exit: 0}, {status: "STALE", exit: 2, reason: "test exited 2"}]);
});

test("keeps the last result and log for each project on the same branch", () => {
    expect(cli("evidence", "run", "--label", "unit", "--", "printf first").rc).toBe(0);
    const other = exec(["env", "PARAX_PROJECT_SLUG=other", process.execPath, join(bin, "parax-evidence.ts"),
        "run", "--label", "unit", "--", "exit 9"]);
    expect(other.rc).toBe(9);
    expect(other.err).toContain(join(home, ".parax/projects/other/logs"));
    const checked = cli("evidence", "check", "--all");
    expect(checked.rc, checked.err).toBe(0);
    const row = JSON.parse(checked.out);
    expect(row).toMatchObject({status: "FRESH", exit: 0});
    expect(row.log_path).toStartWith(join(home, ".parax/projects/fixture/logs"));
    expect(readFileSync(row.log_path, "utf8")).toBe("first");
});

test("same-label test evidence stays in the directory that ran the command", () => {
    const api = join(repo, "packages/api");
    const web = join(repo, "packages/web");
    mkdirSync(api, {recursive: true});
    mkdirSync(web);
    const command = 'test "${PWD##*/}" = api';
    const run = ["run", "--label", "unit", "--", command];
    const check = ["check", "--label", "unit", "--expect-cmd", command];
    repo = api;
    expect(cli("evidence", ...run).rc).toBe(0);
    const fresh = cli("evidence", ...check);
    expect(fresh.rc).toBe(0);
    expect(JSON.parse(fresh.out)).toMatchObject({status: "FRESH", exit: 0});
    repo = web;
    const missing = cli("evidence", ...check);
    expect(missing.rc).toBe(1);
    expect(JSON.parse(missing.out)).toMatchObject({status: "MISSING", exit: null});
    expect(cli("evidence", "check", "--all")).toMatchObject({rc: 1, out: ""});
    expect(cli("evidence", ...run).rc).toBe(1);
    repo = api;
    expect(cli("evidence", ...run).rc).toBe(0);
    expect(latest().cwd).toBe("packages/api");
    repo = web;
    for (const result of [cli("evidence", ...check), cli("evidence", "check", "--all")]) {
        expect(result.rc).toBe(1);
        expect(JSON.parse(result.out)).toMatchObject({label: "unit", status: "STALE", exit: 1, reason: "test exited 1"});
    }
});

test("last appended failure supersedes a newer dated success for the same branch and label", () => {
    const check = ["check", "--label", "unit", "--expect-cmd", "true"];
    expect(JSON.parse(cli("evidence", ...check).out).status).toBe("MISSING");
    expect(existsSync(join(home, ".parax"))).toBe(false);
    expect(cli("evidence", "run", "--label", "unit", "--", "true").rc).toBe(0);
    expect(cli("evidence", "run", "--label", "unit", "--", "exit 9").rc).toBe(9);
    withParaxDb(join(home, ".parax"), (db) => {
        db.run("UPDATE parax_test_evidence SET created_at = '2020-01-01T00:00:00.000Z' WHERE exit_code = 9");
    });
    chmodSync(dirname(ledger), 0o555);
    try {
        expect(JSON.parse(cli("evidence", ...check).out)).toMatchObject({status: "STALE", exit: 9, reason: "test exited 9"});
        expect(JSON.parse(cli("evidence", "check", "--all").out).exit).toBe(9);
    } finally {
        chmodSync(dirname(ledger), 0o755);
    }
    expect(exec(["git", "switch", "-qc", "other"]).rc).toBe(0);
    expect(JSON.parse(cli("evidence", ...check).out).status).toBe("MISSING");
});

test("grades real staged, unstaged, untracked and release-only changes", () => {
    expect(cli("evidence", "run", "--label", "unit", "--", "true").rc).toBe(0);
    const args = ["check", "--label", "unit", "--expect-cmd", "true", "--allow-paths", "CHANGELOG.md, package.json , "];
    expect(exec(["git", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", "commit", "--allow-empty", "-qm", "same content"]).rc).toBe(0);
    expect(cli("evidence", ...args).rc).toBe(0);
    writeFileSync(join(repo, "CHANGELOG.md"), "fixture release\n");
    writeFileSync(join(repo, "package.json"), '{"name":"local","version":"0.2.0"}\n');
    expect(cli("evidence", ...args).rc).toBe(0);
    /**
     * 核对内容变化触发的凭证失效原因
     */
    function expectChanged() {
        const result = cli("evidence", ...args);
        expect(result.rc).toBe(1);
        expect(JSON.parse(result.out)).toMatchObject({status: "STALE", reason: "content changed"});
    }
    const source = join(repo, "new.ts");
    writeFileSync(source, "export const value=1;\n");
    expectChanged();
    rmSync(source);
    writeFileSync(join(repo, "package.json"), '{"version":"0.2.0","scripts":{"build":"true"}}\n');
    expectChanged();
    expect(exec(["git", "add", "package.json"]).rc).toBe(0);
    writeFileSync(join(repo, "package.json"), '{"name":"local","version":"0.1.0"}\n');
    expectChanged();
});

test.each([
    ["file.txt", "pending\n", "STALE"],
    ["package.json", '{"name":"local","version":"0.2.0","scripts":{"test":"false"}}', "STALE"],
    ["package.json", '{"name":"local","version":"0.2.0"}', "FRESH"],
])("checks outgoing %s content %s when the index and worktree match the tested tree", (path, content, status) => {
    expect(cli("evidence", "run", "--label", "unit", "--", "true").rc).toBe(0);
    writeFileSync(join(repo, path), content);
    expect(exec(["git", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", "commit", "-qm", "outgoing", "--", path]).rc).toBe(0);
    expect(exec(["git", "restore", "--source=HEAD^", "--staged", "--worktree", "--", path]).rc).toBe(0);
    const check = cli("evidence", "check", "--label", "unit", "--expect-cmd", "true", "--allow-paths", "package.json");
    expect(JSON.parse(check.out).status).toBe(status);
    expect(check.rc).toBe(status === "FRESH" ? 0 : 1);
});

test("separates stale, malformed, launch and usage results", () => {
    const check = ["check", "--label", "unit", "--expect-cmd", "true"];
    expect(cli("evidence", "run", "--label", "unit", "--", "missing-fixture-program", "arg").rc).toBe(127);
    expect(latest().exit_code).toBe(127);
    expect(cli("evidence", "check", "--expect-cmd", "true").rc).toBe(2);
    expect(cli("evidence", "run", "--label", "unit", "--", "true").rc).toBe(0);
    const changed = cli("evidence", "check", "--label", "unit", "--expect-cmd", "false");
    expect(changed.rc).toBe(1);
    expect(JSON.parse(changed.out).reason).toBe("command changed");
    withParaxDb(join(home, ".parax"), (db) => {
        db.run("UPDATE parax_test_evidence SET created_at = ?", [new Date(Date.now() - 25 * 3600000).toISOString()]);
    });
    expect(JSON.parse(cli("evidence", ...check).out).reason).toBe("outside time window");
    writeFileSync(ledger, "bad record\n");
    const broken = cli("evidence", ...check);
    expect(broken.rc).toBe(1);
    expect(broken.err).toContain("parax-evidence:");
    expect(broken.out).toBe("");
});

test("rejects an invalid evidence timestamp without emitting a stale result", () => {
    expect(cli("evidence", "run", "--label", "unit", "--", "true").rc).toBe(0);
    withParaxDb(join(home, ".parax"), (db) => {
        db.run("UPDATE parax_test_evidence SET created_at = 'invalid'");
    });
    const checked = cli("evidence", "check", "--label", "unit");
    expect(checked.rc).toBe(1);
    expect(checked.err).toContain("invalid test record");
    expect(checked.out).toBe("");
});

test("retains command exit when storage fails and limits only saved test logs", () => {
    const logs = join(home, ".parax/projects/fixture", "logs");
    mkdirSync(logs, {recursive: true});
    symlinkSync(join(logs, "missing"), join(logs, "test-broken.log"));
    const old = join(logs, "test-old.log");
    const other = join(logs, "other.log");
    for (const path of [old, other]) {
        writeFileSync(path, "old");
        utimesSync(path, new Date(0), new Date(0));
    }
    const result = cli("evidence", "run", "--label", "unit", "--", "head -c 2200000 /dev/zero");
    expect(result.rc).toBe(0);
    expect(result.err).toContain("truncated");
    expect(Buffer.byteLength(result.out)).toBe(2_200_000);
    expect(statSync(join(home, ".parax/projects/fixture", latest().log_rel_path!)).size).toBe(2 * 1024 * 1024);
    expect(existsSync(old)).toBe(false);
    expect(existsSync(other)).toBe(true);
    rmSync(ledger);
    mkdirSync(ledger);
    const failure = cli("evidence", "run", "--label", "broken", "--", "exit 7");
    expect(failure.rc).toBe(7);
    expect(failure.err).toContain("warning");
    expect(failure.err).not.toContain("recorded label=");
});

test("marks changed checkout or masked command unverified", () => {
    expect(cli("evidence", "run", "--label", "unit", "--", "printf change >> file.txt").rc).toBe(0);
    expect(JSON.parse(cli("evidence", "check", "--all").out)).toMatchObject({status: "STALE", reason: "tested content is unverified"});
    const token = `ghp_${"Z".repeat(36)}`;
    const cmd = `true # ${token}`;
    expect(cli("evidence", "run", "--label", "unit", "--", cmd).rc).toBe(0);
    const row = latest();
    expect(row).toMatchObject({command: "[REDACTED]", is_redacted: 1});
    expect(JSON.stringify(row)).not.toContain(token);
    expect(JSON.parse(cli("evidence", "check", "--label", "unit", "--expect-cmd", cmd).out).reason).toBe("command redacted");
});

test("classifies a versionless private package and matching lock as fresh", () => {
    writeFileSync(join(repo, "package.json"), '{"private":true}');
    writeFileSync(join(repo, "package-lock.json"), '{"lockfileVersion":3,"packages":{"":{}}}');
    expect(exec(["git", "update-ref", "refs/remotes/origin/main", "HEAD"]).rc).toBe(0);
    expect(JSON.parse(cli("version-bump", "classify", "--base", "main").out).state).toBe("FRESH");
});

test("writes and repairs only the selected manifest and its existing npm locks", () => {
    const dir = join(repo, "pkg");
    mkdirSync(dir);
    const manifest = join(dir, "package.json");
    const locked = join(dir, "package-lock.json");
    const other = join(dir, "npm-shrinkwrap.json");
    writeFileSync(manifest, '{"version":"0.1.0"}');
    const lock = {version: "0.1.0", packages: {"": {version: "0.1.0"}, "node_modules/dep": {version: "4.0.0"}}};
    for (const file of [locked, other]) {
        writeFileSync(file, JSON.stringify(lock));
    }
    const args = ["--manifest", "pkg/package.json"];
    expect(cli("version-bump", "write", "--version", "0.2.0", ...args).rc).toBe(0);
    expect(JSON.parse(readFileSync(manifest, "utf8")).version).toBe("0.2.0");
    for (const file of [locked, other]) {
        expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({version: "0.2.0", packages: {"": {version: "0.2.0"}, "node_modules/dep": {version: "4.0.0"}}});
    }
    expect(JSON.parse(readFileSync(join(repo, "package.json"), "utf8")).version).toBe("0.1.0");
    rmSync(other);
    writeFileSync(locked, JSON.stringify(lock));
    expect(exec(["git", "update-ref", "refs/remotes/origin/main", "HEAD"]).rc).toBe(0);
    expect(JSON.parse(cli("version-bump", "classify", "--base", "main", ...args).out).state).toBe("DRIFT_STALE_PKG");
    expect(cli("version-bump", "repair", ...args).rc).toBe(0);
    expect(JSON.parse(readFileSync(locked, "utf8")).packages[""].version).toBe("0.2.0");
    expect(existsSync(other)).toBe(false);
    expect(JSON.parse(cli("version-bump", "classify", "--base", "main", ...args).out).state).toBe("ALREADY_BUMPED");
});

test("rejects a whitespace-only evidence command before creating databases", () => {
    const stateRoot = mkdtempSync(join(tmpdir(), "parax-evidence-"));
    try {
        const result = Bun.spawnSync([
            process.execPath, join(import.meta.dir, "../bin/parax-evidence.ts"), "run", "--label", "unit", "--", " \t ",
        ], {env: {...process.env, PARAX_STATE_ROOT: stateRoot}});
        expect(result.exitCode).toBe(2);
        expect(existsSync(join(stateRoot, "parax.db"))).toBe(false);
        expect(existsSync(join(stateRoot, "projects"))).toBe(false);
    } finally {
        rmSync(stateRoot, {recursive: true, force: true});
    }
});

test("rejects relative state roots before starting a suite or reading its ledger", () => {
    for (const args of [["run", "--label", "unit", "--", "touch started"], ["check", "--all"]]) {
        const result = exec(["env", "PARAX_STATE_ROOT=relative", process.execPath, join(bin, "parax-evidence.ts"), ...args]);
        expect(result.rc).toBe(1);
        expect(result.err).toContain("state root must be absolute");
    }
    expect(existsSync(join(repo, "started"))).toBe(false);
    expect(existsSync(join(repo, "relative"))).toBe(false);
});

test("checks content without resolving a version pin when no path is exempt", () => {
    mkdirSync(join(repo, ".parax"));
    writeFileSync(join(repo, ".parax/version-path"), "../outside\n");
    expect(exec(["git", "add", ".parax/version-path"]).rc).toBe(0);
    expect(exec(["git", "-c", "user.name=Fixture", "-c", "user.email=t@t", "commit", "-qm", "pin"]).rc).toBe(0);
    expect(cli("evidence", "run", "--label", "unit", "--", "true").rc).toBe(0);
    expect(JSON.parse(cli("evidence", "check", "--all").out).status).toBe("FRESH");
});

test("returns stale JSON for deleted, malformed and newly staged manifests", () => {
    const path = join(repo, "package.json");
    const check = ["check", "--all", "--allow-paths", "package.json"];
    writeFileSync(path, '{"version":"1.0.0"}');
    expect(exec(["git", "-c", "user.name=Fixture", "-c", "user.email=t@t", "commit", "-qm", "version only", "--", "package.json"]).rc).toBe(0);
    expect(cli("evidence", "run", "--label", "unit", "--", "true").rc).toBe(0);
    writeFileSync(path, "[]");
    expect(JSON.parse(cli("evidence", ...check).out).status).toBe("STALE");
    writeFileSync(path, "{");
    expect(JSON.parse(cli("evidence", ...check).out).status).toBe("STALE");
    expect(exec(["git", "rm", "-f", "package.json"]).rc).toBe(0);
    expect(JSON.parse(cli("evidence", ...check).out).status).toBe("STALE");
    expect(exec(["git", "-c", "user.name=Fixture", "-c", "user.email=t@t", "commit", "-qm", "remove manifest"]).rc).toBe(0);
    expect(cli("evidence", "run", "--label", "unit", "--", "true").rc).toBe(0);
    writeFileSync(path, '{"version":"1.0.0"}');
    expect(exec(["git", "add", "package.json"]).rc).toBe(0);
    expect(JSON.parse(cli("evidence", ...check).out).status).toBe("STALE");
});

test("ignores top-level manifest order but preserves conditional export priority", () => {
    const path = join(repo, "package.json");
    const conditions = {import: "./esm.js", default: "./default.js"};
    writeFileSync(path, JSON.stringify({name: "fx", exports: conditions, private: true}));
    expect(exec(["git", "-c", "user.name=Fixture", "-c", "user.email=t@t", "commit", "-qm", "exports", "--", "package.json"]).rc).toBe(0);
    expect(cli("evidence", "run", "--label", "unit", "--", "true").rc).toBe(0);
    const check = ["check", "--all", "--allow-paths", "package.json"];
    writeFileSync(path, JSON.stringify({private: true, name: "fx", exports: conditions, version: "1.0.1"}));
    expect(JSON.parse(cli("evidence", ...check).out).status).toBe("FRESH");
    writeFileSync(path, JSON.stringify({name: "fx", private: true, exports: {default: conditions.default, import: conditions.import}}));
    expect(JSON.parse(cli("evidence", ...check).out).status).toBe("STALE");
});

test("classifies from a subdirectory without creating the version directory", () => {
    renameSync(repo, `${repo} `);
    repo += " ";
    writeFileSync(join(repo, "VERSION"), "0.1.0\n");
    expect(exec(["git", "add", "VERSION"]).rc).toBe(0);
    expect(exec(["git", "-c", "user.name=Fixture", "-c", "user.email=t@t", "commit", "-qm", "base version"]).rc).toBe(0);
    expect(exec(["git", "update-ref", "refs/remotes/origin/main", "HEAD"]).rc).toBe(0);
    const top = repo;
    repo = join(top, "sub");
    mkdirSync(repo);
    chmodSync(top, 0o555);
    try {
        const args = ["classify", "--base", "main"];
        expect(JSON.parse(cli("version-bump", ...args).out)).toMatchObject({state: "FRESH", currentVersion: "0.1.0", pkgExists: true});
        expect(cli("version-bump", ...args, "--version-path", "absent/VERSION").rc).toBe(0);
        expect(existsSync(join(top, "absent"))).toBe(false);
    } finally {
        chmodSync(top, 0o755);
    }
});

test("reports the selected path flag and rejects invalid locks before writing", () => {
    const args = ["write", "--version", "0.1.1"];
    const invalid = cli("version-bump", ...args, "--manifest", "../package.json");
    expect(invalid.rc).toBe(2);
    expect(invalid.err).toContain("--manifest");
    for (const name of ["npm-shrinkwrap.json", "package-lock.json"]) {
        writeFileSync(join(repo, name), "null");
        const result = cli("version-bump", ...args);
        expect(result.rc).toBe(3);
        expect(result.err).toContain(`${name} must contain a nonempty JSON object`);
        expect(existsSync(join(repo, "VERSION"))).toBe(false);
        expect(JSON.parse(readFileSync(join(repo, "package.json"), "utf8")).version).toBe("0.1.0");
        rmSync(join(repo, name));
    }
});
