/**
 * @fileoverview 验证核心阶段产物中的 Bash 语法和可执行命令
 */
import {Database} from "bun:sqlite";
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {execFileSync} from "node:child_process";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, dirname, join} from "node:path";
import {handoffCase, publishHandoffPlan} from "./helpers/artifact-handoff.ts";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";
import {addTodo} from "../lib/artifacts/todos-artifact.ts";

// 仓库根目录与需要检查的阶段
const ROOT = join(import.meta.dir, "..");
const PHASES = ["plan", "autoplan", "plan-case-review", "implement", "review", "ship"] as const;

/**
 * 匹配需要在执行前填充的占位符
 */
const PLACEHOLDER = /<[^>\s][^>]*>|\{[a-z_]+\}|\$\{[A-Z][A-Z0-9_]*:\?[^}]*\}|\$(?:TODO_INPUT|PLAN_FILE|PLAN_TEMP|RESTORE_FILE)\b|\b(?:TYPE|KEY|COVERAGE_PCT|NEW_VERSION)\b/;

/**
 * 提取指定 Skill 的全部 Bash 代码块
 * @param skill Skill 名称
 * @param includeSections 语法检查时一并读取分段
 * @returns Bash 正文
 */
function bashBlocks(skill: string, includeSections = false): string[] {
    const directory = join(ROOT, "skills", skill);
    const files = ["SKILL.md"];
    if (includeSections) {
        files.push(...new Bun.Glob("sections/*.md").scanSync(directory));
    }
    return files.flatMap((file) => {
        const text = readFileSync(join(directory, file), "utf8");
        return [...text.matchAll(/```bash\n([\s\S]*?)```/g)].map((match) => match[1]!);
    });
}

/**
 * 识别公共前言中按启动项目名读取资料的恢复命令
 * @param block Bash 代码块正文
 * @returns 是否属于公共恢复的可执行脚本
 */
function isRecoveryCommand(block: string): boolean {
    return block.trim() === 'bun "${PARAX_ROOT}/bin/parax-context-recovery.ts" ${SLUG:+--slug "$SLUG"}';
}

// 已核对过输入和副作用的单行本地命令
const LOCAL_CLI = new Set(["skill-routing --host claude", "decision recent", "decision read-active", "todos check",
    "config get skip_eng_review", "learning search --limit 10",
    "branch-guard status", 'phase-tasks read "$TASK_FILE"', "review-log read", "review-log read || exit $?", "design system check"]);

let home = "";
let repo = UNINITIALIZED_DIR;

beforeAll(() => {
    home = mkdtempSync(join(tmpdir(), "parax-bash-home-"));
    mkdirSync(join(home, ".parax", "tmp"), {recursive: true});
    repo = mkdtempSync(join(tmpdir(), "parax-bash-repo-"));
    const env = {
        ...process.env,
        HOME: home,
        GIT_AUTHOR_NAME: "t",
        GIT_AUTHOR_EMAIL: "t@t",
        GIT_COMMITTER_NAME: "t",
        GIT_COMMITTER_EMAIL: "t@t",
    };
    execFileSync("git", ["init", "-q", "-b", "main"], {cwd: repo, env});
    addTodo(join(repo, "TODOS.md"), {
        component: "Tests",
        title: "Exercise generated command prerequisites",
        what: "Provide one canonical item while generic Bash blocks run.",
        why: "The generated read command requires a canonical backlog fixture.",
        context: "Free generated-prose command execution.",
        effort: "S",
        priority: "P3",
        sourceKey: "test:skill-bash-executable",
    });
    execFileSync("git", ["add", "--", "TODOS.md"], {cwd: repo, env});
    execFileSync("git", ["commit", "-qm", "init"], {cwd: repo, env});
});

afterAll(() => {
    for (const dir of [home, repo]) {
        rmSync(dir, {recursive: true, force: true});
    }
});

describe("generated Bash syntax", () => {
    for (const skill of PHASES) {
        test(`${skill}: every complete Bash block passes bash -n`, () => {
            const blocks = bashBlocks(skill, true);
            expect(blocks.length, `${skill} has no Bash blocks; extraction may be broken`)
                .toBeGreaterThan(0);
            const broken: string[] = [];
            for (const [index, block] of blocks.entries()) {
                if (PLACEHOLDER.test(block) && !isRecoveryCommand(block)) {
                    continue;
                }
                const result = Bun.spawnSync(["bash", "-n", "-c", block], {
                    stdout: "pipe",
                    stderr: "pipe",
                });
                if (result.exitCode !== 0) {
                    const error = new TextDecoder().decode(result.stderr).split("\n")[0];
                    broken.push(`block ${index}: ${error}`);
                }
            }
            expect(broken, `${skill} has invalid Bash blocks:\n  ${broken.join("\n  ")}`)
                .toEqual([]);
        });
    }

    test("Plan related discovery uses the strict artifact command", () => {
        const block = bashBlocks("plan").find((value) => value.includes('parax-plan.ts" find-related'));
        expect(block, "Plan related-discovery block is missing").toBeDefined();
        const command = block!.replace("<keyword1>", "$PLAN_FILE").replace("<keyword2>", "build").replace("<keyword3>", "lint");
        const result = Bun.spawnSync(["bash", "-c", command], {
            cwd: repo,
            env: {...process.env, HOME: home, PARAX_STATE_ROOT: join(home, ".parax"), PARAX_ROOT: ROOT, PLAN_FILE: ""},
        });
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        expect(JSON.parse(result.stdout.toString())).toEqual({plans: []});
    });

    test("checks a substantive set of complete blocks", () => {
        let checked = 0;
        for (const skill of PHASES) {
            checked += bashBlocks(skill, true).filter((block) => !PLACEHOLDER.test(block) || isRecoveryCommand(block)).length;
        }
        expect(checked, "placeholder matcher skipped every Bash block").toBeGreaterThanOrEqual(20);
    });
});

/**
 * 用只读命令完成 QA 检查，供评审步骤读回结果
 * @param env 隔离仓库使用的命令环境
 */
function prepareQaRun(env: Record<string, string>): void {
    const cli = join(ROOT, "bin/parax-qa-run.ts");
    const initialized = execFileSync(process.execPath, [cli, "init"], {cwd: repo, env, encoding: "utf8",
        input: JSON.stringify({owner: "qa-only", requestedTarget: "Read the backlog", scopeLabels: ["todos"], planPath: null, targetRevision: null, baselineRunId: null})});
    const {runDir, run} = JSON.parse(initialized);
    env.QA_RUN_DIR = runDir;
    const result = execFileSync(process.execPath, [cli, "record"], {cwd: repo, env, encoding: "utf8",
        input: JSON.stringify({type: "execute", spec: {id: "backlog", kind: "command", scope: "todos", required: true,
            argv: ["/bin/cat", "TODOS.md"], cwd: repo, effect: "read", expected: {exitCode: 0, stdoutIncludes: ["Exercise generated command prerequisites"]}}})});
    expect(JSON.parse(result).status).toBe("PASS");
    const report = join(runDir, "report.md");
    writeFileSync(report, ["# QA Report", "## Run Identity", run.runId, "## Requested Behavior and Scope", "Read the backlog",
        "## Scenario Coverage", "Backlog item", "## Executions", "Read TODOS.md", "## Findings", "None", "## Fixes and Regression", "None",
        "## Deferred Work", "None", "## Final Status", "PASS", ""].join("\n"));
    const finalized = execFileSync(process.execPath, [cli, "finalize"], {cwd: repo, env: {...env, QA_REPORT: report}, encoding: "utf8"});
    expect(JSON.parse(finalized)).toMatchObject({runId: run.runId, state: "finalized", overall: "PASS", report: {path: `parax-qa://${run.runId}/report`, body: readFileSync(report, "utf8")}});
}

describe("generated Bash execution", () => {
    test("manual Engineering advice respects the setting and keeps the published Plan on a read error", () => {
        const stateHome = mkdtempSync(join(home, "handoff-"));
        const state = join(stateHome, ".parax");
        const env = {...process.env, HOME: stateHome, PARAX_STATE_ROOT: state, PARAX_ROOT: ROOT};
        const plan = publishHandoffPlan(repo, stateHome, {problemStatement: "Preserve the selected item."}, [{
            checked: false, priority: "P1", component: "storage", title: "Read the selection", surfacedBy: "plan-eng-review — Selection",
            effortHuman: "~1h", effortCc: "~10min", files: ["storage.ts"], verify: "Read the selected item",
        }]);
        const reader = [join(ROOT, "bin/parax-plan.ts"), "read-published", plan];
        const snapshot = execFileSync(process.execPath, reader, {cwd: repo, env, encoding: "utf8"});
        const section = readFileSync(join(ROOT, "skills/plan/sections/plan-writing.md"), "utf8").split("## Phase 6: Handoff")[1]!;
        const blocks = [...section.matchAll(/```bash\n([\s\S]*?)```/g)].filter((match) => match[1]!.includes("get skip_eng_review"));
        expect(blocks).toHaveLength(1);
        /**
         * 核对当前设置下的工程评审建议和计划正文
         * @param value 设置值或读取异常场景
         */
        function check(value: string) {
            if (value === "unreadable") {
                const db = new Database(join(state, "parax.db"));
                try {
                    db.run("PRAGMA ignore_check_constraints = ON; UPDATE parax_user_configs SET skip_eng_review = 2");
                } finally {
                    db.close();
                }
            } else {
                execFileSync(process.execPath, [join(ROOT, "bin/parax-config.ts"), "set", "skip_eng_review", value], {cwd: repo, env});
            }
            const result = Bun.spawnSync(["bash", "-c", blocks[0]![1]!], {cwd: repo, env});
            expect(result.exitCode).toBe(0);
            expect(/engineering review/i.test(result.stdout.toString())).toBe(value === "false");
            if (value === "unreadable") {
                expect(result.stderr.toString()).toContain('invalid stored flag for "skip_eng_review"');
                expect(execFileSync(process.execPath, reader, {cwd: repo, env, encoding: "utf8"})).toBe(snapshot);
            }
        }
        check("false");
        check("true");
        check("unreadable");
    });

    describe("runs complete blocks from all six stages", () => {
        let plan: string;
        let cases: ReturnType<typeof handoffCase>;
        let env: Record<string, string>;
        beforeAll(() => {
            plan = publishHandoffPlan(repo, home, {problemStatement: "Return the saved item.", successCriteria: "The saved item is shown."}, [{
                checked: false, priority: "P1", component: "storage", title: "Read saved item", surfacedBy: "plan-eng-review — Read the saved item",
                effortHuman: "~1h", effortCc: "~10min", files: ["storage.ts"], verify: "Read the saved item",
            }]);
            cases = handoffCase(repo, plan, "### S1: Show saved item\nGiven an item is saved\nWhen it is requested\nThen the saved item is shown\n", home);
            env = {PATH: process.env.PATH!, HOME: home, TMPDIR: join(home, ".parax/tmp"), PARAX_ROOT: ROOT,
                BASE_BRANCH: "main", SLUG: basename(dirname(plan)), PLAN_FILE: plan, PLAN_PATH: plan, LABEL: "fixture", TEST_COMMAND: "test -s TODOS.md",
                CASE_REVIEW_RECORD: JSON.stringify({type: "plan-case-review", via: "autoplan", plan: basename(plan), status: "clean", unresolved: 0, issues_found: 0}),
                REVIEW_RECORD: JSON.stringify({type: "review", plan: basename(plan), status: "clean", issues_found: 0, critical: 0, informational: 0, quality_score: 10}),
            };
            execFileSync(process.execPath, [join(ROOT, "bin/parax-config.ts"), "set", "codex_reviews", "disabled"], {cwd: repo, env});
            env.TASK_FILE = execFileSync(process.execPath, [join(ROOT, "bin/parax-phase-tasks.ts"), "publish", "plan-eng-review", plan, plan], {cwd: repo, env, encoding: "utf8"}).trim().match(/^PHASE_TASKS_PUBLISHED=(.+)$/)![1]!;
            env.PLAN_SNAPSHOT = execFileSync(process.execPath, [join(ROOT, "bin/parax-plan.ts"), "read-published", plan], {cwd: repo, env, encoding: "utf8"});
        });

        // 只按生成顺序收集命令，每个命令块由独立用例执行
        const blocks = PHASES.flatMap((skill) => bashBlocks(skill).flatMap((block, index) => {
            const snapshot = /^PLAN_SNAPSHOT=\$\(bun [^\n]+\\\n  read-published "\$PLAN_FILE"\)/.test(block);
            const caseRead = block.startsWith("printf") && block.includes("const {readPlanCase}");
            const recovery = isRecoveryCommand(block);
            const local = recovery || caseRead || snapshot || block.trim() === 'bun "${PARAX_ROOT}/bin/parax-case-validate.ts" "$PLAN_FILE"';
            if (!local && PLACEHOLDER.test(block)) {
                return [];
            }
            // 公共前言会查更新，基线工具可能查远端认证，流水线探测另需外部输入
            if (block.includes("parax-preamble-start.ts") || block.includes("parax-base-branch.ts") || block.includes(".gitlab-ci.yml")) {
                return [];
            }
            return [{skill, index, block, snapshot, caseRead, recovery, local}];
        }));
        const ran: string[] = [];
        test.each(blocks)("$skill block $index", ({skill, index, block, snapshot, caseRead, recovery, local}) => {
            const name = `${skill} block ${index}`;
            env.DECISION_JSON = JSON.stringify({decision: `Keep saved items in ${skill}`, scope: "repo", source: "user"});
            const cli = /^bun "\$\{PARAX_ROOT\}\/bin\/parax-([\w-]+)\.ts" ([^\n]+)$/.exec(block.trim());
            const localCli = cli && LOCAL_CLI.has(`${cli[1]} ${cli[2]}`);
            const listPlans = block.trim() === 'bun "${PARAX_ROOT}/bin/parax-plan.ts" list || exit $?';
            const selectPlan = block.startsWith("# PARAX_PLAN_DEFAULT_SELECTION_BEGIN");
            const reviewDiff = skill === "review" && block.includes('if ! DIFF_BASE=$(git merge-base "refs/remotes/origin/$BASE_BRANCH" HEAD); then');
            const localStep = listPlans || selectPlan || reviewDiff || ["# PARAX_PLAN_CANDIDATE_LIST_BEGIN", 'parax-config.ts" get codex_reviews',
                "if DIFF_BASE=$(git merge-base", "_INPUT=$(mktemp", '"$DECISION_JSON" | bun', 'REVIEW_RECORD" | bun',
                'QA_RUN_DIR="$QA_RUN_DIR" bun', 'CHECK_ARGS=(--label'].some((marker) => block.includes(marker));
            if (!local && !localCli && !localStep) {
                throw new Error(`${name}: no reviewed execution fixture`);
            }
            if (block.startsWith('QA_RUN_DIR="$QA_RUN_DIR"') && !env.QA_RUN_DIR) {
                prepareQaRun(env);
            }
            const result = Bun.spawnSync(["bash", "-c", block], {cwd: repo, env, stdout: "pipe", stderr: "pipe"});
            ran.push(skill);
            const out = result.stdout.toString().trim();
            expect(result.exitCode, `${name}: ${result.stderr.toString().trim() || out}`).toBe(0);
            if (caseRead) {
                expect(JSON.parse(out), name).toEqual(cases);
            } else if (snapshot) {
                expect(JSON.parse(out).planPath, name).toBe(plan);
            } else if (block.includes('write') && block.includes('"$DECISION_JSON"')) {
                expect(JSON.parse(out), name).toMatchObject(JSON.parse(env.DECISION_JSON));
            } else if (block.includes("parax-case-validate.ts")) {
                expect(out, name).toContain("VALID_CASE");
            } else if (reviewDiff) {
                expect(out, name).toMatch(/^DIFF_BASE: \S+\nTRACKED: none \| UNTRACKED: none \| INVENTORY: complete$/);
            } else if (selectPlan) {
                expect(out.split("\n")[0], name).toBe(`PLAN_SELECTED=${plan}`);
            } else if (listPlans || block.includes("PARAX_PLAN_CANDIDATE_LIST_BEGIN")) {
                expect(out.split("\n"), name).toContain(`PLAN_CANDIDATE=${plan}`);
            } else if (block.includes('"$TASK_FILE"')) {
                expect(out, name).toContain("Read saved item");
            } else if (block.includes("REVIEW_RECORD")) {
                const record = JSON.parse(block.includes("CASE_REVIEW_RECORD") ? env.CASE_REVIEW_RECORD! : env.REVIEW_RECORD!);
                expect(JSON.parse(out).records, name).toContainEqual(expect.objectContaining(record));
            } else if (block.includes("_INPUT=$(mktemp")) {
                expect(existsSync(out.split("=")[1]!), name).toBe(true);
            } else if (block.startsWith('QA_RUN_DIR="$QA_RUN_DIR"')) {
                expect(JSON.parse(out), name).toMatchObject(block.includes("check-current") ? {current: true, overall: "PASS"} : {overall: "PASS"});
            } else if (block.startsWith("CHECK_ARGS=")) {
                const record = Bun.spawnSync([process.execPath, join(ROOT, "bin/parax-evidence.ts"), "check", "--label", env.LABEL!, "--expect-cmd", env.TEST_COMMAND!], {cwd: repo, env});
                expect(record.exitCode, name).toBe(0);
                expect(JSON.parse(record.stdout.toString()), name).toMatchObject({exit: 0, label: env.LABEL, status: "FRESH"});
            } else if (recovery) {
                expect(out, name).toMatch(/^Review file lines: \d+$/m);
                expect(out, name).toContain("Direction files: []");
                expect(out, name).not.toContain("Checkpoint:");
                expect(JSON.parse(out.match(/^Active decisions: (.+)$/m)![1]!)).toBeArray();
            }
        }, 180_000);

        test("executes reviewed blocks in every stage", () => {
            for (const skill of PHASES) {
                expect(ran, skill).toContain(skill);
            }
            expect(ran.length).toBeGreaterThanOrEqual(20);
        });
    });
});
