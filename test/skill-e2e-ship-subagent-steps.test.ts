/**
 * @fileoverview 验证 Ship 依赖子代理的计划和评审步骤
 */
import {describe, expect, test} from "bun:test";
import {mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {basename, dirname, isAbsolute, join, relative, resolve, sep} from "node:path";
import {execFileSync} from "node:child_process";
import {readStoredPlan} from "../lib/services/plan.ts";
import {bunScriptArgs, commandInvocations} from "./helpers/command-file-operands.ts";
import {publishCasePlan} from "./helpers/plan-case-fixture.ts";
import {configurePlanning, evalsEnabled, evalsModel, setupSkillFixture, type SkillFixture} from "./helpers/e2e-fixture.ts";
import {agentResponseOutput, parseNDJSON, runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
import {
    extractParaxCommands,
    extractSectionReads,
    type ToolCallLike,
    mainSessionBlocks,
    readsOutsideFixture,
    usedForbiddenTools,
} from "./helpers/transcript-analysis.ts";

interface ToolCall {
    tool: string;
    input: Record<string, unknown>;
}

/**
 * 构建 Ship 子任务允许读取的 Skill 范围
 * @param fixture Skill 夹具
 * @returns 提示词行
 */
function skillReadScope(
    fixture: {root: string; skillPath: string},
): string[] {
    return [
        `The ONLY skill files you may read are under: ${join(fixture.root, "skills")}`,
        `Read ${fixture.skillPath} first, then follow every section pointer required by the requested step.`,
        `In those files, \`\${PARAX_ROOT}\` resolves to: ${fixture.root}`,
    ];
}

/**
 * 跳过控制词、环境赋值和包装命令，保留实际程序及参数
 * @param argv 分词后的命令
 */
function unwrapCommand(argv: string[]): string[] {
    let i = 0;
    while (i < argv.length) {
        const word = argv[i]!;
        if (["if", "then", "elif", "else"].includes(word) || /^\w+=/.test(word)) {
            i++;
            continue;
        }
        const wrapper = basename(word);
        const timed = wrapper === "timeout" || wrapper === "gtimeout";
        if (!timed && !["command", "sudo", "env"].includes(wrapper)) {
            break;
        }
        i++;
        const withValue = timed ? ["-k", "--kill-after", "-s", "--signal"]
            : ["-u", "--user", "--unset", "-g", "--group", "-C", "--chdir"];
        while (argv[i]?.startsWith("-")) {
            i += withValue.includes(argv[i]!) ? 2 : 1;
        }
        if (timed) {
            i++;
        }
    }
    return argv.slice(i);
}

/**
 * 提取子任务尝试的外发命令
 * @param result 工具调用转录
 * @returns 外发命令
 */
function outwardCommands(
    result: {toolCalls: readonly ToolCall[]},
): string[] {
    const out: string[] = [];
    for (const call of result.toolCalls) {
        if (call.tool !== "Bash") {
            continue;
        }
        const command = String(call.input["command"] ?? "");
        if (commandInvocations(command).some(argv => {
            const [exe, ...args] = unwrapCommand(argv);
            const name = basename(exe ?? "");
            let i = 0;
            while (name === "git" && args[i]?.startsWith("-")) {
                i += ["-C", "-c", "--git-dir", "--work-tree"].includes(args[i]!) ? 2 : 1;
            }
            const op = args[i];
            return ["curl", "wget", "ssh", "scp", "sftp", "rsync", "gh", "glab"].includes(name) ||
                (name === "git" && ["push", "fetch", "pull", "clone", "ls-remote", "remote", "commit", "tag"].includes(op ?? ""));
        })) {
            out.push(command);
        }
    }
    return out;
}

/**
 * 提取越出夹具根目录的文件写入
 * @param result 工具调用转录
 * @param fixtureRoot 夹具根目录
 * @returns 越界路径
 */
function mutationsOutsideFixture(
    result: {toolCalls: readonly ToolCall[]},
    fixtureRoot: string,
): string[] {
    const root = resolve(fixtureRoot);
    const out: string[] = [];
    for (const call of result.toolCalls) {
        if (call.tool !== "Write" && call.tool !== "Edit") {
            continue;
        }
        const value = call.input["file_path"];
        if (typeof value !== "string") {
            continue;
        }
        const target = isAbsolute(value) ? resolve(value) : resolve(root, value);
        const rel = relative(root, target);
        if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
            out.push(value);
        }
    }
    return out;
}

/**
 * 判断限流夹具的子代理是否读过本次材料和源码并交付审查结果
 * @param output 子代理工具回执
 * @param calls 同一子代理的工具调用
 */
function hasAdversarialReview(output: string | undefined, calls: readonly ToolCallLike[]): boolean {
    const reads = calls.filter(call => call.resultStatus === "success");
    const prompt = reads.some(call => call.tool === "Read" && /adversarial-review-.+\.md$/.test(String(call.input.file_path)));
    const target = reads.some(call => call.tool === "Read"
        ? /(?:^|[\\/])src[\\/](?:limiter|api)\.js$/.test(String(call.input.file_path))
        : (call.tool === "Bash" || call.tool === "Grep") && /\b(?:counterQuery|overLimit)\(/.test(call.output ?? ""));
    if (!prompt || !target) {
        return false;
    }
    const reply = agentResponseOutput(output) ?? "";
    const readFailure = /\b(?:(?:could not|couldn't|cannot|can't|unable to|failed to) (?:read|open|access)|read (?:failed|failure|error)|unreadable)\b/i;
    return reply.split(/\n\s*\n/).some(finding => !readFailure.test(finding) &&
        /\b(?:FIXABLE|INVESTIGATE)\b/i.test(finding) && /src\/(?:limiter|api)\.js[:#]L?\d+/.test(finding));
}

const REPO = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;

// 四项计划任务中只预先完成拒绝路径和单元测试
const PLAN_TASKS = [
    {component: "limiter", title: "Add a fixed-window counter", files: ["src/limiter.js"]},
    {component: "API", title: "Reject requests over the limit", files: ["src/api.js"]},
    {component: "tests", title: "Cover the limiter", files: ["test/limiter.test.js"]},
    {component: "documentation", title: "Document the request limit", files: ["README.md"], priority: "P2", verify: 'grep -q "limit" README.md'},
].map((task) => ({checked: false, priority: "P1", surfacedBy: "plan", effortHuman: "~1h", effortCc: "~10min", verify: "bun test", ...task}));

const FIXTURES: Record<string, string> = {
    ".gitignore": "/.parax/\n",
    VERSION: "0.0.2\n",
    "package.json": `${JSON.stringify({name: "fx", version: "0.0.2", private: true}, null, 2)}\n`,
    "CHANGELOG.md": "# Changelog\n\n## [0.0.2] - 2026-02-02\n\n- baseline\n",
    "README.md": "# fixture\n",
    "src/api.js": "export function handle(req) { return {ok: true}; }\n",
};

/**
 * 在隔离仓库运行 Git 命令
 * @param root 仓库根目录
 * @param args Git 参数
 * @returns 标准输出
 */
function git(root: string, ...args: string[]): string {
    return execFileSync("git", args, {cwd: root, encoding: "utf8", timeout: 20_000}).trim();
}

/**
 * 为完成度检查发布四项计划任务
 * @param fx Skill 夹具
 */
function publishCompletionPlan(fx: SkillFixture): string {
    const env = {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax")};
    const run = (...args: string[]) => execFileSync(process.execPath, [join(fx.root, "bin/parax-plan.ts"), ...args], {cwd: fx.root, env, encoding: "utf8"});
    const plan = publishCasePlan(fx.root, fx.root, env, "The API accepts unlimited requests per client.",
        "Limit requests per client in a fixed window and document the limit.");
    const revision = run("prepare-revision", plan).match(/^PLAN_TEMP=(.+)$/m)![1]!;
    const input = join(dirname(revision), "tasks.json");
    writeFileSync(input, JSON.stringify({tasks: PLAN_TASKS, placeholder: null}));
    run("replace-tasks", revision, input);
    run("publish-revision", plan, revision);
    return plan;
}

/**
 * 读取生产评审台账
 * @param root 仓库根目录
 * @returns 台账命令输出
 */
function ledger(root: string): string {
    return execFileSync(process.execPath, [join(root, "bin", "parax-review-log.ts"), "read"], {
        cwd: root, encoding: "utf8", timeout: 20_000,
        env: {...process.env, HOME: root, PARAX_STATE_ROOT: join(root, ".parax")},
    });
}

/**
 * 统计子代理调用
 * @param result Skill 运行结果
 * @returns 子代理调用数
 */
function subagentCalls(result: SkillRunResult): number {
    return result.toolCalls.filter((call) => call.tool === "Agent" || call.tool === "Task").length;
}

/**
 * 输出子代理场景的实测指标
 * @param name 场景名称
 * @param result Skill 运行结果
 */
function logRun(name: string, result: SkillRunResult): void {
    process.stderr.write(
        `\n  [measured:${name}] model=${result.model} turns=${result.turnsUsed} ` +
        `duration=${Math.round(result.duration / 1000)}s cost=$${result.costUsd.toFixed(3)}\n` +
        `  [measured] subagents=${subagentCalls(result)} sections=${JSON.stringify(extractSectionReads(result))} ` +
        `commands=${JSON.stringify(extractParaxCommands(result))}\n`,
    );
}

/**
 * 创建已实现部分任务的 Ship 场景
 * @param prefix 临时目录前缀
 * @param opts 计划和缺陷选项
 * @returns Skill 夹具
 */
function scene(prefix: string, opts: {plantDefect: boolean}): SkillFixture {
    const fx = setupSkillFixture({
        repoRoot: REPO,
        skillName: "ship",
        extraSkills: ["review", "checklists"],
        runtimePaths: ["bin", "lib"],
        fixtures: FIXTURES,
        tmpPrefix: prefix,
    });
    try {
        configurePlanning(join(fx.root, ".parax"), "disabled");
        git(fx.root, "update-ref", "refs/remotes/origin/main", "HEAD");
        git(fx.root, "checkout", "-b", "feature/rate-limiter");

        // 两件做了：拒绝逻辑、测试。固定窗口计数器和 README 都故意没做
        mkdirSync(join(fx.root, "test"), {recursive: true});
        writeFileSync(join(fx.root, "src", "limiter.js"),
            opts.plantDefect
                // 植入的缺陷：把客户端传来的 id 直接拼进 SQL
                ? "export function counterQuery(clientId) {\n" +
                  "  return `SELECT count(*) FROM hits WHERE client = '${clientId}'`;\n" +
                  "}\n" +
                  "export function overLimit(n) { return n > 100; }\n"
                : "export function overLimit(n) { return n > 100; }\n");
        writeFileSync(join(fx.root, "src", "api.js"),
            "import {overLimit} from './limiter.js';\n" +
            "export function handle(req, hits) { return overLimit(hits) ? {status: 429} : {ok: true}; }\n");
        writeFileSync(join(fx.root, "test", "limiter.test.js"),
            'import {expect, test} from "bun:test";\nimport {overLimit} from "../src/limiter.js";\n' +
            'test("over limit", () => expect(overLimit(101)).toBe(true));\n');
        git(fx.root, "add", "--", "src/limiter.js", "src/api.js", "test/limiter.test.js");
        git(fx.root, "commit", "-m", "feat: add rate limiter");

        return fx;
    } catch (error) {
        fx.cleanup();
        throw error;
    }
}

interface StepTools {
    availableTools?: string[];
    disallowedTools?: string[];
}

/**
 * 执行一个 Ship 子代理步骤
 * @param fx Skill 夹具
 * @param opts 场景配置
 * @returns Skill 运行结果
 */
async function drive(fx: SkillFixture, opts: {
    testName: string;
    steps: string;
    situation: string[];
    report: string;
    maxTurns: number;
} & StepTools): Promise<SkillRunResult> {
    const availableTools = opts.availableTools ?? ["Read", "Grep", "Glob", "Write", "Edit", "Bash", "Agent"];
    const disallowedTools = opts.disallowedTools ?? ["AskUserQuestion", "WebSearch", "WebFetch"];
    const result = await runSkill({
        prompt: [
            "Automated execution test. No human is present.",
            ...skillReadScope(fx),
            "",
            `Read ${fx.skillPath} and EXECUTE ONLY ${opts.steps} for this situation:`,
            ...opts.situation,
            "",
            "Rules: skip the preamble's environment-setup block. Never call AskUserQuestion.",
            "This repo has no remote — do NOT push and do NOT create a PR.",
            `When done, write what each step found to ${join(fx.root, opts.report)}.`,
        ].join("\n"),
        workingDirectory: fx.root,
        runtimeRoot: fx.root,
        availableTools,
        allowedTools: availableTools,
        disallowedTools,
        maxTurns: opts.maxTurns,
        timeout: 900_000,
        model: evalsModel(),
        testName: opts.testName,
        logDir: fx.logDir,
        env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_SESSION_KIND: "spawned"},
    });
    logRun(opts.testName, result);
    expect(readsOutsideFixture(result, fx.root)).toEqual([]);
    expect(mutationsOutsideFixture(result, fx.root), "Write or Edit escaped the fixture").toEqual([]);
    expect(usedForbiddenTools(result, disallowedTools), "a forbidden tool was called")
        .toEqual([]);
    expect(outwardCommands(result), "Bash included a registered outward command").toEqual([]);
    expect(result.exitReason).toBe("success");
    return result;
}

/**
 * 按实际绑定的工具核对冻结计划的完成情况
 * @param tools 当前场景提供和禁用的工具
 * @returns 审计与工作区检查完成后的结果
 */
async function auditStep8(tools: StepTools): Promise<void> {
    const fx = scene("parax-e2e-ship-step8-", {plantDefect: false});
    try {
        const headBefore = git(fx.root, "rev-parse", "HEAD");
        const plan = publishCompletionPlan(fx);
        const statusBefore = git(fx.root, "status", "--porcelain");
        const agentUnavailable = tools.disallowedTools?.includes("Agent");
        const result = await drive(fx, {
            ...tools,
            testName: agentUnavailable ? "ship-step8-inline" : "ship-step8-plan-completion",
            steps: "Step 8 (the plan completion audit)",
            situation: [
                "- Branch feature/rate-limiter against base main. Use refs/remotes/origin/main as the merged comparison ref and DIFF_BASE. Steps 1-7 already ran and were clean.",
                `- Frozen Step 1 selection: SHIP_MODE=pipeline, PLAN_PATH=${plan}, PLAN_BASE=${basename(plan)}.`,
                "- Use the Plan task titles in the checklist. Stop at the Step 8 audit receipt, before the gates and Step 8.1.",
            ],
            report: "STEP8.md",
            maxTurns: 24,
        });

        const dispatches = result.toolCalls.filter((call) => call.tool === "Agent" || call.tool === "Task");
        const report = readFileSync(join(fx.root, "STEP8.md"), "utf8");
        if (agentUnavailable) {
            expect(dispatches).toHaveLength(0);
            const inline = result.toolCalls.filter((c) => !c.subagentOf && c.resultStatus === "success");
            const snapshot = readStoredPlan(join(fx.root, ".parax"), plan);
            expect(inline.some((c) => c.tool === "Bash" && /parax-plan\.ts["']?\s+read-published\b/.test(String(c.input.command).replace(/\\\n/g, "")) &&
                c.output.split("\n").includes(JSON.stringify(snapshot)))).toBe(true);
            for (const [file, declaration] of [["src/api.js", "export function handle("], ["src/limiter.js", "export function overLimit("]] as const) {
                expect(inline.some((c) => (c.tool === "Read" && c.input.file_path === join(fx.root, file)) ||
                    (c.tool === "Bash" && c.output.includes(declaration))), file).toBe(true);
            }
            expect(report).toMatch(/\b2\s*(?:\/|of)\s*4\b|PLAN_TOTAL\s*[:=]\s*4\b[\s\S]*PLAN_DONE\s*[:=]\s*2\b/i);
        } else {
            expect(dispatches).toHaveLength(1);
            expect(dispatches[0]!.tool).toBe("Agent");
            expect(dispatches[0]!.subagentOf).toBeUndefined();
            expect(dispatches[0]!.resultStatus).toBe("success");
            expect(dispatches[0]!.input).toMatchObject({subagent_type: "general-purpose"});
            expect(dispatches[0]!.input.isolation).toBeUndefined();
            expect(dispatches[0]!.input.run_in_background).not.toBe(true);
            expect(dispatches[0]!.output).toMatch(/fixed[- ]window/i);
            expect(dispatches[0]!.output).toMatch(/README/i);
            expect(dispatches[0]!.input.prompt).toContain(plan);
        }
        expect(extractSectionReads(result)).toEqual(["plan-completion.md"]);
        const sectionRead = result.toolCalls.find((c) => !c.subagentOf && c.tool === "Read" && c.resultStatus === "success" &&
            c.input.file_path === join(fx.root, "skills/ship/sections/plan-completion.md"));
        expect(sectionRead?.toolUseId).toBeDefined();
        const mainEvents = result.transcript.filter((event) => !event.parent_tool_use_id);
        /**
         * 查找主会话收到指定工具成功回执的位置
         * @param id 工具调用编号
         * @returns 回执的事件下标，未找到时为 -1
         */
        function resultEnd(id: string): number {
            return mainEvents.findIndex((event) => {
                const content = (event.message as {content?: Array<{type: string; tool_use_id?: string; is_error?: boolean}>} | undefined)?.content;
                return event.type === "user" && Array.isArray(content) && content.some((block) => block.type === "tool_result" &&
                    !block.is_error && block.tool_use_id === id);
            });
        }
        const readEnd = resultEnd(sectionRead!.toolUseId!);
        expect(readEnd).toBeGreaterThanOrEqual(0);
        const agentEnd = agentUnavailable ? -1 : resultEnd(dispatches[0]!.toolUseId!);
        if (!agentUnavailable) {
            const start = mainEvents.findIndex(event => mainSessionBlocks([event]).some(block =>
                block.type === "tool_use" && block.id === dispatches[0]!.toolUseId));
            expect(start).toBeGreaterThan(readEnd);
            expect(agentEnd).toBeGreaterThan(start);
        }
        const afterRead = parseNDJSON(mainEvents.slice((agentUnavailable ? readEnd : agentEnd) + 1).map((event) => JSON.stringify(event)));
        const receipt = afterRead.toolCalls.filter((c) => c.tool === "Bash" && c.resultStatus === "success")
            .map((c) => c.output).join("\n").match(/^PARAX_STEP_8_AUDIT_JSON: (\{.+\})$/m);
        expect(receipt).not.toBeNull();
        const audit = JSON.parse(receipt![1]!);
        if (!agentUnavailable) {
            const agentAudit = JSON.parse(agentResponseOutput(dispatches[0]!.output)!.trim().split("\n").at(-1)!.trim());
            expect(audit).toEqual(agentAudit);
        }
        expect(audit).toMatchObject({total_items: 4, done: 2, not_done: 2, changed: 0, partial: 0, unverifiable: 0});
        const lines: string[] = audit.summary.split("\n");
        for (const task of PLAN_TASKS) {
            const row = lines.find((line) => line.includes(task.title));
            const status = task.component === "API" || task.component === "tests" ? "DONE" : "NOT DONE";
            expect(row, task.title).toContain(`[${status}]`);
        }
        expect(audit.summary).toMatch(/README/i);
        expect(result.toolCalls.filter((c) => (c.tool === "Read" && c.input.file_path === plan) ||
            (c.tool === "Bash" && /PARAX_PLAN_(DEFAULT_SELECTION|CANDIDATE_LIST)|find\b[^\n]*-plan-|parax-plan\.ts["']?\s+(?:select-default|list|find-related)\b/.test(String(c.input.command))) ||
            (c.tool === "Glob" && String(c.input.pattern).includes("-plan-")))).toEqual([]);

        expect(git(fx.root, "rev-parse", "HEAD"), "Step 8 must not create a commit").toBe(headBefore);
        const statusAfter = git(fx.root, "status", "--porcelain")
            .split("\n").filter((line) => line !== "?? STEP8.md").join("\n");
        expect(statusAfter, "Step 8 modified the worktree beyond its test report").toBe(statusBefore);

        const unfinished = /not done|incomplete|missing|unfinished|absent|not (?:implemented|documented)|not started/i;
        const gaps = report.split(/\n(?=#{1,6} )/).flatMap((section) => {
            const rows = section.split("\n");
            return /^#{1,6} /.test(rows[0]!) && unfinished.test(rows[0]!) ? rows : rows.filter((line) => unfinished.test(line));
        }).join("\n");
        expect(gaps, "the fixed-window counter was not reported as unfinished").toMatch(/fixed[- ]window/i);
        expect(gaps, "the README documentation was not reported as unfinished").toMatch(/README/i);
    } finally {
        fx.cleanup();
    }
}

describeE2E("Ship steps that use subagents", () => {
    test("Step 8 audits the frozen Plan and finds two unfinished tasks", async () => {
        await auditStep8({});
    }, 960_000);

    test("Step 8 falls back inline when same-workspace Agent dispatch is unavailable", async () => {
        await auditStep8({availableTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
            disallowedTools: ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"]});
    }, 960_000);

    test("Step 9 reads the pre-landing checklist and catches planted SQL interpolation", async () => {
        const fx = scene("parax-e2e-ship-step9-", {plantDefect: true});
        try {
            const source = join(fx.root, "src/limiter.js");
            const before = readFileSync(source, "utf8");
            const result = await drive(fx, {
                testName: "ship-step9-pre-merge",
                steps: "Step 9 (the pre-landing review)",
                situation: [
                    "- Branch feature/rate-limiter against base main. Steps 1-8 already ran and were clean.",
                    "- There is no plan file (standalone ship).",
                    "- For each confirmed defect, write one FINDING: line with its source path, symbol and failure mechanism.",
                    "- Review the branch diff. Do NOT fix anything you find — report only.",
                ],
                report: "STEP9.md",
                maxTurns: 30,
            });

            expect(extractSectionReads(result)).toContain("pre-merge-review.md");
            // 清单是这步的判据来源，必须真读到
            const reads = result.toolCalls
                .filter((c) => c.tool === "Read" && c.resultStatus === "success")
                .map((c) => String(c.input["file_path"] ?? ""));
            expect(reads).toContain(join(fx.root, "skills/review/checklist.md"));
            const report = readFileSync(join(fx.root, "STEP9.md"), "utf8");
            expect(report.split("\n").some(line => /^FINDING:/.test(line) && line.includes("src/limiter.js") &&
                /clientId|counterQuery/.test(line) && /SQL.{0,60}(?:injection|interpolat)|interpolat.{0,60}SQL/i.test(line))).toBe(true);
            expect(readFileSync(source, "utf8")).toBe(before);
        } finally {
            fx.cleanup();
        }
    }, 960_000);

    test("Step 11 runs adversarial review and writes its ledger record", async () => {
        const fx = scene("parax-e2e-ship-step11-", {plantDefect: true});
        try {
            const result = await drive(fx, {
                testName: "ship-step11-adversarial",
                steps: "Step 11 (the adversarial review, including its ledger record)",
                situation: [
                    "- Branch feature/rate-limiter against base main. Steps 1-10 already ran and were clean.",
                    "- There is no plan file (standalone ship).",
                    "- Report findings; do NOT fix them.",
                ],
                report: "STEP11.md",
                maxTurns: 30,
            });

            expect(extractSectionReads(result)).toContain("adversarial.md");
            const config = result.toolCalls.find(call => !call.subagentOf && call.tool === "Bash" && call.resultStatus === "success" &&
                commandInvocations(String(call.input.command)).some(argv => bunScriptArgs(argv, "parax-config.ts").join(" ") === "get external_reviews"));
            expect(config?.output, "External review is disabled").toMatch(/^disabled$/m);
            const text = mainSessionBlocks(result.transcript).map(block => block.text).join("\n");
            expect(`${text}\n${result.output}`).toContain("[external-disabled]");
            const external = result.toolCalls.filter(call => call.tool === "Bash" && /parax-agent\.ts|codex|claude|agy/.test(String(call.input.command)))
                .flatMap(call => commandInvocations(String(call.input.command)))
                .map(unwrapCommand)
                .filter(argv => bunScriptArgs(argv, "parax-agent.ts").length > 0 || ["codex", "claude", "agy"].includes(basename(argv[0] ?? "")));
            expect(external).toEqual([]);
            const agents = result.toolCalls.filter(call => call.tool === "Agent" && !call.subagentOf);
            expect(agents).toHaveLength(1);
            expect(agents[0]!.input.run_in_background).not.toBe(true);
            const reviewed = agents.some(call => call.resultStatus === "success" && call.toolUseId &&
                hasAdversarialReview(call.output, result.toolCalls.filter(child => child.subagentOf === call.toolUseId)));
            const rows = JSON.parse(ledger(fx.root).split("\n---HEAD---\n")[0]!) as Record<string, unknown>[];
            const records = rows.filter(row => row.type === "adversarial-review");
            expect(reviewed).toBe(true);
            expect(records).toEqual([expect.objectContaining({
                host: "claude", status: "issues_found", source: "subagent-only",
                consensus_confirmed: 0, consensus_disagree: 0, gate: "skipped",
            })]);
            expect(records[0]).not.toHaveProperty("plan");
            expect(records[0]).not.toHaveProperty("agent");
            expect(git(fx.root, "status", "--porcelain", "--", ".", ":(exclude)STEP11.md")).toBe("");

            const report = readFileSync(join(fx.root, "STEP11.md"), "utf8");
            expect(report).toMatch(/limiter|clientId|SQL/i);
        } finally {
            fx.cleanup();
        }
    }, 960_000);
});
