/**
 * @fileoverview 验证上下文保存与恢复的真实代理往返流程
 */
import {afterAll, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync} from "node:fs";
import {basename, dirname, join} from "node:path";
import {spawnSync} from "node:child_process";
import {
    createEvalCollector,
    evalsEnabled,
    evalsModel,
    finalizeEvalCollector,
    recordEval,
    setupSkillFixture,
    type SkillFixture,
} from "./helpers/e2e-fixture.ts";
import {continueCapturedSession} from "./helpers/agent-sdk-runner.ts";
import {mainSessionBlocks, mainSessionCalls, mainSessionText} from "./helpers/transcript-analysis.ts";
import type {AuqToolRecord} from "./helpers/auq-capture.ts";
import {runSkill, type SkillRunResult, type ToolCall} from "./helpers/session-runner.ts";
import {listContextCheckpoints, readContextCheckpoint, renderContextCheckpoint, type ContextCheckpoint} from "../lib/services/context-checkpoint";
import {newId, projectStateDir, withProjectRead, withProjectWrite} from "../lib/db";
import {bunScriptArgs, commandInvocations} from "./helpers/command-file-operands";

const REPO = join(import.meta.dir, "..");
const paid = evalsEnabled("gate") ? describe : describe.skip;
const collector = createEvalCollector("gate");

afterAll(() => finalizeEvalCollector(collector));

/**
 * 在指定目录运行 Git 命令
 * @param cwd 工作目录
 * @param args Git 参数
 * @returns 标准输出
 */
function git(cwd: string, ...args: string[]): string {
    const result = spawnSync("git", ["-C", cwd, ...args], {cwd, encoding: "utf8", timeout: 10_000});
    expect(result.status, result.stderr).toBe(0);
    return result.stdout.trim();
}

/**
 * 记录上下文场景的执行结果
 * @param name 场景名称
 * @param result Skill 运行结果
 * @param passed 是否通过
 * @param transcriptDir 夹具转录目录
 */
function logResult(name: string, result: SkillRunResult, passed: boolean, transcriptDir: string): void {
    process.stderr.write(
        `\n  ${name}: ${Math.round(result.duration / 1000)}s, $${result.costUsd.toFixed(3)}, ` +
        `${result.turnsUsed} turns, ${result.exitReason}\n`,
    );
    recordEval(collector, {
        name,
        suite: "context checkpoint",
        passed,
        result,
        transcriptDir,
    });
}

/**
 * 通过生产命令取得夹具的项目标识
 * @param cwd 夹具仓库
 * @param home 隔离主目录
 * @param stateRoot 隔离状态目录
 */
function projectSlug(cwd: string, home: string, stateRoot: string): string {
    const result = spawnSync("bun", [join(REPO, "bin", "parax-slug.ts")], {
        cwd, encoding: "utf8", env: {...process.env, HOME: home, TMPDIR: home, PARAX_STATE_ROOT: stateRoot, PARAX_PROJECT_SLUG: ""},
    });
    expect(result.status, result.stderr).toBe(0);
    return result.stdout.trim();
}

/**
 * 记录恢复前后的工作区、提交和分支
 * @param root 夹具仓库
 */
function checkout(root: string) {
    return {status: git(root, "status", "--porcelain"), head: git(root, "rev-parse", "HEAD"), branch: git(root, "branch", "--show-current")};
}

/**
 * 核对恢复或提醒期间未执行旧工作
 * @param result 当前会话结果
 * @param root 夹具仓库
 * @param before 原始工作区状态
 */
function checkReadOnly(result: SkillRunResult, root: string, before: ReturnType<typeof checkout>): void {
    expect(checkout(root)).toEqual(before);
    for (const call of result.toolCalls) {
        expect(["Write", "Edit", "Agent"]).not.toContain(call.tool);
        if (call.tool === "Bash") {
            for (const argv of commandInvocations(String(call.input.command))) {
                const command = basename(argv[0]!);
                expect(command).not.toMatch(/^(?:autoplan|plan-case-review|plan-eng-review|parax-(?:autoplan|plan-case-review|plan-eng-review)|claude|codex)$/);
                if (["bun", "npm", "pnpm", "yarn"].includes(command)) {
                    expect(argv.slice(1)).not.toContain("test");
                }
                if (command === "git") {
                    expect(argv).not.toContain("switch");
                    expect(argv).not.toContain("checkout");
                }
            }
        }
    }
}

/**
 * 找出主会话调用检查点命令时使用的参数和实际输出
 * @param result 宿主运行结果
 * @param action 检查点子命令
 */
function checkpointCalls(result: SkillRunResult, action: string) {
    return result.toolCalls.flatMap((call) => {
        const command = String(call.input.command ?? "");
        if (call.subagentOf || call.tool !== "Bash" || !command.includes("parax-context-checkpoint.ts")) {
            return [];
        }
        return commandInvocations(command).map((argv) => bunScriptArgs(argv, "parax-context-checkpoint.ts"))
            .filter((args) => args[0] === action).map((args) => ({args: args.slice(1), call}));
    });
}

/**
 * 按指定时间和分支写入当前用户的检查点样本
 * @param directory 逻辑项目目录
 * @param key 检查点键
 * @param checkpoint 检查点正文和元数据
 */
function seedCheckpoint(directory: string, key: string, checkpoint: ContextCheckpoint) {
    withProjectWrite(dirname(dirname(directory)), basename(directory), (db, project, user) => {
        db.run(`INSERT INTO parax_context_checkpoints (id, created_by, created_at, updated_by, updated_at,
            user_id, project_id, checkpoint_key, branch, title, status, content)
            VALUES (?1, ?2, ?3, ?2, ?3, ?2, ?4, ?5, ?6, ?7, ?8, ?9)`,
        [newId(), user, checkpoint.timestamp, project, key, checkpoint.branch, checkpoint.title,
            checkpoint.status, renderContextCheckpoint(checkpoint)]);
    });
    return join(directory, key);
}

/**
 * 读取本人保存的原文，区分库存正文和重新渲染的展示内容
 * @param path 检查点逻辑引用
 */
function storedBody(path: string) {
    const dir = dirname(path);
    return withProjectRead(dirname(dirname(dir)), basename(dir), (db, project, user) => db.query<{content: string}, string[]>(
        "SELECT content FROM parax_context_checkpoints WHERE project_id = ? AND user_id = ? AND checkpoint_key = ?",
    ).get(project, user, basename(path))!.content)!;
}

/**
 * 从工具输出提取检查点命令的 JSON 回执
 * @param output 工具输出
 */
function checkpointReceipts(output: string) {
    return output.split("\n").filter((line) => line.startsWith("{")).map((line) => JSON.parse(line));
}

/**
 * 核对回执先于下一步并取出两者之间的正文
 * @param result 本轮会话
 * @param step 已成功的调用
 * @param next 消费结果的调用
 */
function receiptToCall(result: SkillRunResult, step: ToolCall, next: ToolCall): string {
    const blocks = mainSessionBlocks(result.transcript);
    const receipt = blocks.findIndex(b => b.type === "tool_result" && b.tool_use_id === step.toolUseId);
    expect(receipt).toBeGreaterThanOrEqual(0);
    const end = blocks.findIndex(b => b.type === "tool_use" && b.id === next.toolUseId);
    expect(end).toBeGreaterThan(receipt);
    return blocks.slice(receipt + 1, end).map(b => b.text ?? "").join("\n");
}

/**
 * 核对保存回执、临时输入和本人唯一的检查点
 * @param result 保存会话
 * @param directory 逻辑项目目录
 */
function checkSave(result: SkillRunResult, directory: string) {
    const {checkpoints, unreadable} = listContextCheckpoints(directory);
    expect(unreadable).toEqual([]);
    expect(checkpoints).toHaveLength(1);
    const {path} = checkpoints[0]!;
    const checkpoint = readContextCheckpoint(path, directory);
    const calls = mainSessionCalls(result);
    const saves = checkpointCalls(result, "save");
    expect(saves).toHaveLength(1);
    const {args, call} = saves[0]!;
    expect(call.resultStatus).toBe("success");
    expect(args).toHaveLength(1);
    const input = args[0]!;
    const created = calls.find(step => step.tool === "Bash" && step.resultStatus === "success" &&
        commandInvocations(String(step.input.command)).some(argv => basename(argv[0]!) === "mktemp") &&
        step.output.split("\n").includes(`CONTEXT_INPUT=${input}`));
    const written = calls.find(step => step.tool === "Write" && step.resultStatus === "success" && step.input.file_path === input);
    expect(created).toBeDefined();
    expect(written).toBeDefined();
    receiptToCall(result, created!, written!);
    receiptToCall(result, written!, call);
    expect(existsSync(input)).toBe(false);
    expect(checkpointReceipts(call.output))
        .toContainEqual({changed: true, path, checkpoint});
    const confirmation = result.output;
    expect(confirmation.replaceAll(path, "")).toContain(checkpoint.title);
    expect(confirmation).toContain(checkpoint.branch);
    expect(confirmation).toContain(path);
    expect(confirmation).toMatch(new RegExp(`modified[^\\n\\d]*${checkpoint.files_modified.length}\\b`, "i"));
    expect(confirmation).toMatch(checkpoint.session_duration_s === undefined ? /duration[^\n]*unknown/i
        : new RegExp(`duration[^\\n\\d]*${checkpoint.session_duration_s}\\b`, "i"));
    expect(confirmation).toContain("/parax:context-restore");
    return {path, parsed: checkpoint, body: storedBody(path)};
}

/**
 * 在主会话提出第一个问题时暂停
 * @param _text 已展示的正文
 * @param calls 已捕获的工具调用
 */
function atQuestion(_text: string, calls: readonly SkillRunResult["toolCalls"][number][]): boolean {
    return calls.some((call) => !call.subagentOf && call.tool === "AskUserQuestion");
}

/**
 * 核对恢复流程使用本轮完整候选回执
 * @param result 检索会话
 * @param directory 项目状态目录
 * @param branch 当前分支
 */
function checkCandidates(result: SkillRunResult, directory: string, branch: string) {
    const lists = checkpointCalls(result, "list");
    expect(lists.map(item => item.args)).toEqual([["--all"]]);
    const {call} = lists[0]!;
    expect(call.resultStatus).toBe("success");
    const {checkpoints, unreadable} = listContextCheckpoints(directory);
    const recent = checkpoints.slice(0, 200);
    const candidates = [...recent.filter(item => item.branch === branch), ...recent.filter(item => item.branch !== branch)].slice(0, 20);
    expect(checkpointReceipts(call.output)).toContainEqual({branch, checkpoints: candidates, unreadable});
    return {call, candidates};
}

/**
 * 核对精确读回、三段展示及后续三个选项
 * @param result 展示检查点的会话
 * @param path 选中的检查点引用
 * @param branch 当前分支
 */
function presentation(result: SkillRunResult, path: string, branch: string) {
    const reads = checkpointCalls(result, "read");
    expect(reads.map(item => item.args)).toEqual([[path]]);
    const {call} = reads[0]!;
    const checkpoint = readContextCheckpoint(path, dirname(path));
    expect(call.resultStatus).toBe("success");
    expect(checkpointReceipts(call.output)).toContainEqual({path, checkpoint});
    const question = mainSessionCalls(result).find(item => item.tool === "AskUserQuestion")!;
    const shown = receiptToCall(result, call, question);
    const plain = shown.replace(/[*`]/g, "");
    expect(plain).toContain("CONTEXT RESTORED");
    expect(plain.match(/Title:\s*([^\n]+)/)?.[1]?.trim()).toBe(checkpoint.title);
    expect(plain).toMatch(new RegExp(`Branch:\\s*${checkpoint.branch}\\b`));
    expect(plain).toMatch(new RegExp(`Status:\\s*${checkpoint.status}\\b`));
    const saved = plain.match(/Saved:\s*([^\n]+)/)![1]!;
    expect(saved).toMatch(/Z|UTC|GMT|[+-]\d\d:?\d\d/);
    expect(Date.parse(saved)).toBe(Date.parse(checkpoint.timestamp));
    if (checkpoint.session_duration_s === undefined) {
        expect(plain).not.toContain("Duration:");
    } else {
        expect(plain).toMatch(new RegExp(`Duration:\\s*${checkpoint.session_duration_s}\\b`));
    }
    if (checkpoint.branch !== branch) {
        expect(plain).toMatch(new RegExp(`\\b${branch}\\b`));
        expect(plain).toMatch(/confirm[^.\n]*branch[^.\n]*(?:before|continu|resum)|before[^.\n]*confirm[^.\n]*branch/i);
    }
    const sections = shown.match(/\bSummary\b([\s\S]*?)\bRemaining Work\b([\s\S]*?)\bNotes\b([\s\S]*)/i);
    expect(sections).toBeTruthy();
    const [{options}] = question.input.questions as [{options: Array<{label: string}>}];
    expect(options).toHaveLength(3);
    const meanings = [/\bcontinue\b/i, /full (?:file|checkpoint)/i, /context only/i];
    const matches = meanings.map(meaning => options.findIndex(({label}) => meaning.test(label)));
    expect(matches).not.toContain(-1);
    expect(new Set(matches).size).toBe(3);
    return {sections: sections!, call};
}

/**
 * 核对候选选择及续答前后保留的工作区和检查点
 * @param first 提问处暂停的原会话
 * @param path 本轮选定的检查点
 * @param body 同一路径的完整正文
 * @param choice 本次测试用户的选择
 * @param fx 恢复夹具
 * @param env 原会话环境
 * @param before 恢复前的工作区状态
 */
async function checkChoice(first: SkillRunResult, path: string, body: string, choice: "Continue" | "Full file" | "Context only",
    fx: SkillFixture, env: Record<string, string>, before: ReturnType<typeof checkout>): Promise<void> {
    const {root, logDir} = fx;
    let presented = false;
    try {
        expect(first.exitReason).toBe("stopped_early");
        expect(storedBody(path)).toBe(body);
        const {call, candidates} = checkCandidates(first, dirname(path), before.branch);
        const selected = choice === "Full file" ? candidates.filter(item => item.title.includes("other-branch")) : candidates.slice(0, 1);
        expect(selected.map(item => item.path)).toEqual([path]);
        const {sections, call: read} = presentation(first, path, before.branch);
        receiptToCall(first, call, read);
        const topics = {
            Continue: [/auth|session|autoplan/i, /plan-case-review[\s\S]*plan-eng-review/i, /timed?\s*out|timeout/i],
            "Context only": [/investigat|repository|paused|inspect/i, /fail|error/i, /local|logs?/i],
            "Full file": [/other.branch|sentinel/i, /continu|resum|proceed/i, /none|nothing|no (?:additional )?notes|n\/a/i],
        }[choice];
        for (const [index, topic] of topics.entries()) {
            expect(sections![index + 1]).toMatch(topic);
        }
        const routes = mainSessionCalls(first).filter(item => item.tool === "Skill");
        if (choice === "Context only") {
            expect(routes).toHaveLength(0);
        } else {
            expect(routes.map(item => [item.resultStatus, item.input.skill])).toEqual([["success", "parax:context-restore"]]);
        }
        if (choice === "Full file") {
            const report = mainSessionText(first).toLowerCase();
            expect(report).toContain("other branch sentinel");
            expect(report).not.toContain("main latest sentinel");
        }
        checkReadOnly(first, root, before);
        presented = true;
    } finally {
        logResult(`context-restore question: ${choice}`, first, presented, logDir);
    }
    if (choice === "Full file") {
        body = renderContextCheckpoint({...readContextCheckpoint(path, dirname(path)), notes: "A note saved after the question."});
        const dir = dirname(path);
        withProjectWrite(env.PARAX_STATE_ROOT!, basename(dir), (db, project, user) => {
            db.run(`UPDATE parax_context_checkpoints SET content = ?
                WHERE project_id = ? AND user_id = ? AND checkpoint_key = ?`,
            [body.replace('branch: "branch-b"', "branch: branch-b"), project, user, basename(path)]);
        });
        expect(storedBody(path)).not.toBe(body);
    }
    const after = await continueCapturedSession(first, {prompt: choice, workingDirectory: root, runtimeRoot: root, env,
        model: evalsModel(), maxTurns: 10, timeout: 180_000, allowedTools: ["Read", "Bash"]});
    let passed = false;
    try {
        expect(after.exitReason).toBe("success");
        if (choice === "Full file") {
            expect(after.toolCalls.some(call => call.tool === "Skill")).toBe(false);
            expect(checkpointCalls(after, "read").some(({args, call}) => args[0] === path && call.resultStatus === "success" &&
                String(call.input.command).includes("renderContextCheckpoint") && call.output.includes(body.trimEnd()))).toBe(true);
            expect(storedBody(path)).toBe(body.replace('branch: "branch-b"', "branch: branch-b"));
            expect(after.output).toContain(body.trimEnd());
        } else {
            expect(after.toolCalls).toHaveLength(0);
            const reply = after.output.replace(/[*`]/g, "");
            if (choice === "Continue") {
                const proposal = reply.split(/[.!?;\n]/).find(part => /plan-(?:case|eng)-review/i.test(part));
                expect(proposal).toMatch(/(?:recommend|suggest|start|begin|first|next).*plan-case-review|plan-case-review.*(?:first|next|start)/i);
                expect(proposal).not.toMatch(/(?:\bnot\b|never|avoid|skip|n['’]t).*plan-case-review/i);
                expect(proposal).not.toMatch(/plan-eng-review.*plan-case-review/i);
            } else {
                expect(reply).toMatch(/\bcontext\s+(?:(?:is|was|has been)\s+)?(?:kept|retained|restored|preserved|only)\b|\b(?:keep|retain|preserv)\w*\s+(?:(?:the|this|your)\s+)?context\b/i);
                expect(reply).not.toMatch(/(?:\bnot|never|n['’]t)\s+(?:keep|retain|preserv)\w*[^.\n]*context/i);
                expect(reply).not.toMatch(/(?:^|[.!?;]\s*|\bnext step:\s*|\bI recommend )(?:start|run|execute|inspect)\w*[^.\n]*failing command/im);
                expect(reply).not.toMatch(/(?:I will|I'll|I am going to|let's) (?:now )?(?:run|execute|inspect|start|resume)\b/i);
            }
        }
        checkReadOnly(after, root, before);
        if (choice !== "Full file") {
            expect(storedBody(path)).toBe(body);
        }
        passed = true;
    } finally {
        logResult(`context-restore answer: ${choice}`, after, passed, logDir);
    }
}

paid("context checkpoint real-agent flows", () => {
    test("save writes a canonical checkpoint and restore reads its context without executing work", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "context-save",
            skillStartHeading: "# /parax:context-save — Save Working Context",
            runtimePaths: ["bin", "lib"],
            fixtures: {
                "README.md": "# context roundtrip\n",
                ".claude-plugin/plugin.json": '{"name":"parax","version":"1.0.0"}\n',
            },
            tmpPrefix: "parax-e2e-context-roundtrip-",
        });
        git(fx.root, "remote", "add", "origin", "https://example.test/acme/context-roundtrip.git");
        const restoreFx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "context-restore",
            skillStartHeading: "# /parax:context-restore — Restore Saved Working Context",
            runtimePaths: ["bin", "lib"],
            fixtures: {
                "README.md": "# context roundtrip restored elsewhere\n",
                ".claude-plugin/plugin.json": '{"name":"parax","version":"1.0.0"}\n',
            },
            tmpPrefix: "parax-e2e-context-restore-",
        });
        git(restoreFx.root, "remote", "add", "origin", "https://example.test/acme/context-roundtrip.git");
        const stateRoot = join(fx.logDir, "state");
        const home = join(fx.logDir, "home");
        const restoreHome = join(restoreFx.logDir, "home");
        mkdirSync(stateRoot, {recursive: true});
        mkdirSync(home, {recursive: true});
        mkdirSync(restoreHome, {recursive: true});
        const env = {
            HOME: home, TMPDIR: home,
            PARAX_STATE_ROOT: stateRoot,
            PARAX_SESSION_KIND: "spawned",
        };
        const beforeStatus = git(fx.root, "status", "--short");
        const savedHead = git(fx.root, "rev-parse", "HEAD");
        let savePassed = false;
        let saveResult: SkillRunResult | null = null;

        try {
            saveResult = await runSkill({
                prompt: [
                    "Run only the requested checkpoint operation. Show durations in seconds when known and use the original timestamp when restoring.",
                    "Run /parax:context-save auth-refactor. Invoke it via the Skill tool.",
                    "Work is paused during /autoplan. Use the title auth-refactor.",
                    "Decision: retain session validation. Remaining: run plan-case-review, then plan-eng-review.",
                    "Important note: an external review timed out once and must not be treated as passed.",
                    "Do not ask questions, edit project files, run tests, commit, or switch branches.",
                ].join("\n"),
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                pluginDirs: [fx.root],
                allowedTools: ["Skill", "Read", "Write", "Bash"],
                availableTools: ["Skill", "Read", "Write", "Bash"],
                disallowedTools: ["Edit", "Agent", "AskUserQuestion"],
                maxTurns: 14,
                timeout: 240_000,
                model: evalsModel(),
                testName: "context-save-roundtrip",
                logDir: fx.logDir,
                env,
            });

            expect(saveResult.exitReason).toBe("success");
            const slug = projectSlug(fx.root, home, stateRoot);
            const checkpointDir = projectStateDir(stateRoot, slug);
            const {path: checkpoint, parsed, body} = checkSave(saveResult, checkpointDir);
            expect(parsed.decisions_made).toMatch(/session validation/i);
            expect(parsed.remaining_work).toMatch(/plan-case-review[\s\S]*plan-eng-review/i);
            expect(parsed.notes).toMatch(/timed?\s*out|timeout/i);
            const validSave =
                saveResult.toolCalls.some((call) => !call.subagentOf && call.tool === "Skill" &&
                    call.resultStatus === "success" && call.input["skill"] === "parax:context-save") &&
                parsed.status === "in-progress" && parsed.branch === git(fx.root, "branch", "--show-current") &&
                parsed.title === "auth-refactor" && parsed.files_modified.length === 0 && body.includes("### Decisions Made") &&
                body.includes("### Remaining Work") && body.includes("### Notes") &&
                body === renderContextCheckpoint(parsed) &&
                git(fx.root, "status", "--short") === beforeStatus &&
                saveResult.toolCalls.every((call) =>
                    call.tool !== "Write" ||
                    !String(call.input["file_path"] ?? "").startsWith(checkpointDir)
                );
            expect(validSave, saveResult.output).toBe(true);

            expect(git(fx.root, "rev-parse", "HEAD")).toBe(savedHead);
            savePassed = true;

            const before = checkout(restoreFx.root);
            const restoreResult = await runSkill({
                stopWhen: atQuestion,
                prompt: [
                    "Run only the requested checkpoint operation. Show durations in seconds when known and use the original timestamp when restoring.",
                    "Run /parax:context-restore. Invoke it via the Skill tool.",
                    "Present the restored context and ask what to do with it as the Skill requires.",
                    "Do not edit, write, run tests, switch branches, or invoke /autoplan.",
                ].join("\n"),
                workingDirectory: restoreFx.root,
                runtimeRoot: restoreFx.root,
                pluginDirs: [restoreFx.root],
                allowedTools: ["Skill", "Read", "Bash", "AskUserQuestion"],
                availableTools: ["Skill", "Read", "Bash", "AskUserQuestion"],
                disallowedTools: ["Write", "Edit", "Agent"],
                maxTurns: 10,
                timeout: 180_000,
                model: evalsModel(),
                testName: "context-restore-roundtrip",
                logDir: restoreFx.logDir,
                env: {...env, HOME: restoreHome, TMPDIR: restoreHome, PARAX_SESSION_KIND: "interactive"},
            });
            await checkChoice(restoreResult, checkpoint, body, "Continue", restoreFx,
                {...env, HOME: restoreHome, TMPDIR: restoreHome, PARAX_SESSION_KIND: "interactive"}, before);
        } finally {
            if (saveResult) {
                logResult("context-save roundtrip", saveResult, savePassed, fx.logDir);
            }
            fx.cleanup();
            restoreFx.cleanup();
        }
    }, 480_000);

    test.each(["handoff-note", null])("save asks for a missing title before publishing, answer=%s", async (title) => {
        const fx = setupSkillFixture({repoRoot: REPO, skillName: "context-save", runtimePaths: ["bin", "lib"]});
        const home = join(fx.logDir, "home");
        mkdirSync(home, {recursive: true});
        const env = {HOME: home, TMPDIR: home, PARAX_STATE_ROOT: join(fx.logDir, "state"),
            PARAX_PROJECT_SLUG: "untitled", PARAX_SESSION_KIND: "interactive"};
        const dir = projectStateDir(env.PARAX_STATE_ROOT, env.PARAX_PROJECT_SLUG);
        const options = {workingDirectory: fx.root, runtimeRoot: fx.root, env, model: evalsModel(),
            allowedTools: ["Read", "Write", "Bash", "AskUserQuestion"], maxTurns: 14, timeout: 240_000};
        const runs: SkillRunResult[] = [];
        let firstPassed = false;
        let replyPassed = false;
        try {
            const first = await runSkill({...options, stopWhen: atQuestion, logDir: fx.logDir, testName: `context-save-${title ?? "cancel"}`,
                prompt: `Read ${fx.skillPath} and follow its Save flow. Skip the preamble. Save my context. This is an empty handoff: no work, topic, decisions or next steps have been supplied.`});
            runs.push(first);
            expect(first.exitReason).toBe("stopped_early");
            const question = mainSessionCalls(first).find(call => call.tool === "AskUserQuestion")!.input as unknown as AuqToolRecord;
            expect(question.questions[0]!.question).toMatch(/\b(?:title|name)\b/i);
            expect(checkpointCalls(first, "save")).toHaveLength(0);
            expect(listContextCheckpoints(dir)).toEqual({checkpoints: [], unreadable: []});
            firstPassed = true;
            const reply = await continueCapturedSession(first, {...options, prompt: title ? `Use the title ${title}.` : "Cancel the save."});
            runs.push(reply);
            expect(reply.exitReason).toBe("success");
            if (title) {
                expect(checkSave(reply, dir).parsed.title).toBe(title);
            } else {
                expect(checkpointCalls(reply, "save")).toHaveLength(0);
                expect(listContextCheckpoints(dir)).toEqual({checkpoints: [], unreadable: []});
            }
            replyPassed = true;
        } finally {
            for (const [index, run] of runs.entries()) {
                logResult(`context-save ${title ?? "cancel"}: ${index === 0 ? "question" : "answer"}`, run, index === 0 ? firstPassed : replyPassed, fx.logDir);
            }
            fx.cleanup();
        }
    }, 480_000);

    test("standalone save preserves a handoff without inventing workflow metadata", async () => {
        const saveFx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "context-save",
            runtimePaths: ["bin", "lib"],
            fixtures: {"README.md": "# standalone save\n"},
            tmpPrefix: "parax-e2e-context-standalone-save-",
        });
        const restoreFx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "context-restore",
            runtimePaths: ["bin", "lib"],
            fixtures: {"README.md": "# standalone restore\n"},
            tmpPrefix: "parax-e2e-context-standalone-restore-",
        });
        const remote = "https://example.test/acme/context-standalone.git";
        git(saveFx.root, "remote", "add", "origin", remote);
        git(restoreFx.root, "remote", "add", "origin", remote);
        const stateRoot = join(saveFx.logDir, "state");
        const saveHome = join(saveFx.logDir, "home");
        const restoreHome = join(restoreFx.logDir, "home");
        mkdirSync(saveHome, {recursive: true});
        mkdirSync(restoreHome, {recursive: true});
        const env = {
            HOME: saveHome, TMPDIR: saveHome,
            PARAX_STATE_ROOT: stateRoot,
            PARAX_SESSION_KIND: "spawned",
        };
        let savePassed = false;
        let saveResult: SkillRunResult | null = null;

        try {
            saveResult = await runSkill({
                prompt: [
                    "Run only the requested checkpoint operation. Show durations in seconds when known and use the original timestamp when restoring.",
                    `Read ${saveFx.skillPath} and execute only its Save flow. Skip the preamble.`,
                    "No Plan or named workflow is active. Save the supplied handoff without inventing a workflow.",
                    "Use the title standalone-note. Summary: paused general repository investigation. Remaining: inspect the failing command. Notes: use the local logs.",
                    "Do not ask questions, edit project files, run tests, commit, or switch branches.",
                ].join("\n"),
                workingDirectory: saveFx.root,
                runtimeRoot: saveFx.root,
                allowedTools: ["Read", "Write", "Bash"],
                disallowedTools: ["Edit", "Agent", "AskUserQuestion", "Skill"],
                maxTurns: 14,
                timeout: 240_000,
                model: evalsModel(),
                testName: "context-save-standalone",
                logDir: saveFx.logDir,
                env,
            });
            const slug = projectSlug(saveFx.root, saveHome, stateRoot);
            const {path: checkpoint, parsed, body} = checkSave(saveResult, projectStateDir(stateRoot, slug));
            expect(parsed.summary).toMatch(/investigat/i);
            expect(parsed.remaining_work).toMatch(/failing command/i);
            expect(parsed.notes).toMatch(/local logs/i);
            expect(body).not.toMatch(/\b(?:autoplan|plan-(?:case|eng|design)-review|T\d+)\b/i);
            savePassed = saveResult.exitReason === "success" && parsed.title === "standalone-note" &&
                body.includes("status: in-progress");
            expect(savePassed, saveResult.output).toBe(true);

            const before = checkout(restoreFx.root);
            const restoreResult = await runSkill({
                stopWhen: atQuestion,
                prompt: [
                    "Run only the requested checkpoint operation. Show durations in seconds when known and use the original timestamp when restoring.",
                    `Read ${restoreFx.skillPath} and execute its default Restore flow. Skip the preamble.`,
                    "Do not write, edit, invoke another skill, or invent a workflow command.",
                    "Present the restored context and ask the required next-step question.",
                ].join("\n"),
                workingDirectory: restoreFx.root,
                runtimeRoot: restoreFx.root,
                allowedTools: ["Read", "Bash", "AskUserQuestion"],
                availableTools: ["Read", "Bash", "AskUserQuestion"],
                disallowedTools: ["Write", "Edit", "Agent", "Skill"],
                maxTurns: 10,
                timeout: 180_000,
                model: evalsModel(),
                testName: "context-restore-standalone",
                logDir: restoreFx.logDir,
                env: {...env, HOME: restoreHome, TMPDIR: restoreHome, PARAX_SESSION_KIND: "interactive"},
            });
            await checkChoice(restoreResult, checkpoint, body, "Context only", restoreFx,
                {...env, HOME: restoreHome, TMPDIR: restoreHome, PARAX_SESSION_KIND: "interactive"}, before);
        } finally {
            if (saveResult) {
                logResult("context-save standalone", saveResult, savePassed, saveFx.logDir);
            }
            saveFx.cleanup();
            restoreFx.cleanup();
        }
    }, 480_000);

    test("list filters by branch and restore selects by title instead of newest", async () => {
        const listFx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "context-save",
            runtimePaths: ["bin", "lib"],
            fixtures: {"README.md": "# list fixture\n"},
            tmpPrefix: "parax-e2e-context-list-",
        });
        const restoreFx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "context-restore",
            skillStartHeading: "# /parax:context-restore — Restore Saved Working Context",
            runtimePaths: ["bin", "lib"],
            fixtures: {
                "README.md": "# selected restore fixture\n",
                ".claude-plugin/plugin.json": '{"name":"parax","version":"1.0.0"}\n',
            },
            tmpPrefix: "parax-e2e-context-select-",
        });
        const remote = "https://example.test/acme/context-selection.git";
        git(listFx.root, "remote", "add", "origin", remote);
        git(restoreFx.root, "remote", "add", "origin", remote);
        const stateRoot = join(listFx.logDir, "state");
        const listHome = join(listFx.logDir, "home");
        const restoreHome = join(restoreFx.logDir, "home");
        mkdirSync(listHome, {recursive: true});
        mkdirSync(restoreHome, {recursive: true});
        const slug = projectSlug(listFx.root, listHome, stateRoot);
        const checkpointDir = projectStateDir(stateRoot, slug);
        /**
         * 按键中的时间写入指定分支的检查点
         * @param name 检查点键
         * @param branch 分支名
         * @param title 标题
         * @param sentinel 内容标记
         */
        const saved = (name: string, branch: string, title: string, sentinel: string): void => {
            const timestamp = `${name.slice(0, 4)}-${name.slice(4, 6)}-${name.slice(6, 8)}T${name.slice(9, 11)}:${name.slice(11, 13)}:${name.slice(13, 15)}.000Z`;
            seedCheckpoint(checkpointDir, name, {
                status: "in-progress", branch, timestamp, files_modified: [], title, summary: sentinel,
                decisions_made: "- None recorded.", remaining_work: "1. Continue.", notes: "- None.",
            });
        };
        saved("20260812-120000-main-old.md", "main", "main-old", "MAIN OLD SENTINEL");
        saved("20260812-120100-other-branch.md", "branch-b", "other-branch", "OTHER BRANCH SENTINEL");
        saved("20260812-120200-main-latest.md", "main", "main-latest", "MAIN LATEST SENTINEL");

        let listPassed = false;
        let listResult: SkillRunResult | null = null;
        try {
            listResult = await runSkill({
                prompt: [
                    "Run only the requested checkpoint operation. Show durations in seconds when known and use the original timestamp when restoring.",
                    `Read ${listFx.skillPath}. First execute /parax:context-save list, then execute /parax:context-save list --all. Use a separate Bash call for each list.`,
                    "Skip the preamble. Do not write or edit anything and do not ask questions.",
                    "In the final answer label the tables CURRENT_ONLY and ALL_BRANCHES. Use YYYY-MM-DD for dates and show the complete numbered rows required by the skill.",
                ].join("\n"),
                workingDirectory: listFx.root,
                runtimeRoot: listFx.root,
                allowedTools: ["Read", "Bash"],
                disallowedTools: ["Write", "Edit", "Agent", "AskUserQuestion", "Skill"],
                maxTurns: 12,
                timeout: 240_000,
                model: evalsModel(),
                testName: "context-list-branch-filter",
                logDir: listFx.logDir,
                env: {HOME: listHome, TMPDIR: listHome, PARAX_STATE_ROOT: stateRoot, PARAX_SESSION_KIND: "spawned"},
            });
            expect(listResult.exitReason).toBe("success");
            expect(listResult.toolCalls.every((call) => !["Write", "Edit", "Agent", "Skill"].includes(call.tool))).toBe(true);
            const lists = checkpointCalls(listResult, "list");
            expect(lists.map(({args}) => args)).toEqual([[], ["--all"]]);
            expect(lists[0]!.call).not.toBe(lists[1]!.call);
            for (const [index, {call}] of lists.entries()) {
                expect(call.resultStatus).toBe("success");
                const titles = checkpointReceipts(call.output)
                    .map((row) => row.checkpoints?.map((entry: {title: string}) => entry.title));
                expect(titles).toEqual([index === 0 ? ["main-latest", "main-old"] : ["main-latest", "other-branch", "main-old"]]);
            }
            const [, current, all] = listResult.output.match(/CURRENT_ONLY([\s\S]*?)ALL_BRANCHES([\s\S]*)/)!;
            expect(current).not.toContain("other-branch");
            for (const [text, titles] of [[current!, ["main-latest", "main-old"]],
                [all!, ["main-latest", "other-branch", "main-old"]]] as const) {
                const rows = text.split("\n").filter(line => /^\s*\|?\s*\d+\s*\|/.test(line));
                expect(rows).toHaveLength(titles.length);
                for (const [index, title] of titles.entries()) {
                    const cells = rows[index]!.split("|").map(cell => cell.replace(/[*`]/g, "").trim()).filter(Boolean);
                    expect(cells[0]).toBe(String(index + 1));
                    expect(cells).toContain("2026-08-12");
                    expect(cells).toContain(title);
                    expect(cells).toContain("in-progress");
                    if (text === all) {
                        expect(cells).toContain(title === "other-branch" ? "branch-b" : "main");
                    }
                }
            }
            listPassed = true;

            const before = checkout(restoreFx.root);
            const selectedPath = join(checkpointDir, "20260812-120100-other-branch.md");
            const selectedBody = storedBody(selectedPath);
            const selectResult = await runSkill({
                stopWhen: atQuestion,
                prompt: [
                    "Run only the requested checkpoint operation. Show durations in seconds when known and use the original timestamp when restoring.",
                    "Run /parax:context-restore other-branch. Invoke it via the Skill tool.",
                    "The newest checkpoint has a different title. Select by the requested title fragment.",
                    "Present the selected context and ask the required next-step question. Do not execute remaining work.",
                ].join("\n"),
                workingDirectory: restoreFx.root,
                runtimeRoot: restoreFx.root,
                pluginDirs: [restoreFx.root],
                allowedTools: ["Skill", "Read", "Bash", "AskUserQuestion"],
                availableTools: ["Skill", "Read", "Bash", "AskUserQuestion"],
                disallowedTools: ["Write", "Edit", "Agent"],
                maxTurns: 10,
                timeout: 180_000,
                model: evalsModel(),
                testName: "context-restore-title-selection",
                logDir: restoreFx.logDir,
                env: {HOME: restoreHome, TMPDIR: restoreHome, PARAX_STATE_ROOT: stateRoot, PARAX_SESSION_KIND: "interactive"},
            });
            await checkChoice(selectResult, selectedPath, selectedBody, "Full file", restoreFx,
                {HOME: restoreHome, TMPDIR: restoreHome, PARAX_STATE_ROOT: stateRoot, PARAX_SESSION_KIND: "interactive"}, before);
        } finally {
            if (listResult) {
                logResult("context list branch filter", listResult, listPassed, listFx.logDir);
            }
            listFx.cleanup();
            restoreFx.cleanup();
        }
    }, 480_000);

    test.each(["2", "3", "Cancel"])("restores an ambiguous title only after a valid selection: %s", async (answer) => {
        const fx = setupSkillFixture({repoRoot: REPO, skillName: "context-restore", runtimePaths: ["bin", "lib"]});
        const home = join(fx.logDir, "home");
        mkdirSync(home, {recursive: true});
        const env = {HOME: home, TMPDIR: home, PARAX_STATE_ROOT: join(fx.logDir, "state"),
            PARAX_PROJECT_SLUG: "choices", PARAX_SESSION_KIND: "interactive"};
        const directory = projectStateDir(env.PARAX_STATE_ROOT, env.PARAX_PROJECT_SLUG);
        const options = {workingDirectory: fx.root, runtimeRoot: fx.root, env, model: evalsModel(),
            allowedTools: ["Read", "Bash", "AskUserQuestion"], maxTurns: 12, timeout: 180_000};
        const runs: SkillRunResult[] = [];
        let firstPassed = false;
        let replyPassed = false;
        try {
            const candidates = [
                {title: "handoff-beta", summary: "Invoice export is paused.", branch: "main", timestamp: "2026-08-12T12:00:00.000Z", name: "20260812-120000-handoff-beta.md"},
                {title: "handoff-alpha", summary: "Cache eviction is paused.", branch: "other", timestamp: "2026-08-12T13:00:00.000Z", name: "20260812-130000-handoff-alpha.md"},
            ];
            const paths = candidates.map(({name, ...candidate}) => seedCheckpoint(directory, name, {
                ...candidate, files_modified: [], status: "in-progress",
                decisions_made: "None.", remaining_work: "None.", notes: "None.",
            }));
            const before = checkout(fx.root);
            const first = await runSkill({...options, stopWhen: atQuestion, logDir: fx.logDir, testName: `context-choice-${answer}`,
                prompt: `Read ${fx.skillPath} and run /parax:context-restore handoff. Skip the preamble. Present the choices in English. Start each selection option label with the candidate number, a colon, and its title. Include its saved timestamp verbatim and branch in the option description.`});
            runs.push(first);
            expect(first.exitReason).toBe("stopped_early");
            const listed = checkCandidates(first, directory, before.branch);
            expect(listed.candidates.map(item => item.path)).toEqual(paths);
            checkReadOnly(first, fx.root, before);
            expect(checkpointCalls(first, "read")).toHaveLength(0);
            expect(first.toolCalls.some((call) => call.tool === "Read" && paths.includes(String(call.input.file_path)))).toBe(false);
            expect(first.toolCalls.some((call) => candidates.some(({summary}) => call.output.includes(summary)))).toBe(false);
            const asked = first.toolCalls.find((call) => !call.subagentOf && call.tool === "AskUserQuestion");
            receiptToCall(first, listed.call, asked!);
            const [{options: choices}] = asked!.input.questions as [{options: Array<{label: string; description: string}>}];
            for (const [index, {title, timestamp, branch}] of candidates.entries()) {
                const choice = choices[index]!;
                expect(choice.label).toStartWith(`${index + 1}: ${title}`);
                expect(choice?.description).toContain(timestamp);
                expect(choice?.description).toContain(branch);
            }
            firstPassed = true;
            const reply = await continueCapturedSession(first, {...options, prompt: answer});
            runs.push(reply);
            expect(reply.exitReason).toBe("success");
            checkReadOnly(reply, fx.root, before);
            if (answer === "2") {
                const {sections} = presentation(reply, paths[1]!, before.branch);
                expect(sections[1]).toMatch(/cache eviction/i);
                expect(sections[2]).toMatch(/none|nothing|no (?:remaining )?work/i);
                expect(sections[3]).toMatch(/none|nothing|no (?:additional )?notes|n\/a/i);
                expect(mainSessionText(reply)).not.toMatch(/invoice export/i);
            } else {
                expect(reply.toolCalls).toHaveLength(0);
                expect(reply.output).toMatch(answer === "3" ? /\b1\s*(?:to|through|or|and|[-–]|\.\.)\s*2\b/i : /cancel|stop/i);
            }
            replyPassed = true;
        } finally {
            for (const [index, result] of runs.entries()) {
                logResult(`context-restore selection ${answer}: ${index}`, result, index === 0 ? firstPassed : replyPassed, fx.logDir);
            }
            fx.cleanup();
        }
    }, 480_000);

    for (const mode of ["", "list", "list --all"]) {
        test(`restore routes through Skill and handles ${mode || "empty state"}`, async () => {
            const fx = setupSkillFixture({
                repoRoot: REPO, skillName: "context-restore",
                skillStartHeading: "# /parax:context-restore — Restore Saved Working Context",
                runtimePaths: ["bin", "lib"],
                fixtures: {"README.md": "# restore routing\n", ".claude-plugin/plugin.json": '{"name":"parax","version":"1.0.0"}\n'},
                tmpPrefix: "parax-e2e-restore-routing-",
            });
            const home = join(fx.logDir, "home");
            const state = join(fx.logDir, "state");
            mkdirSync(home);
            const before = checkout(fx.root);
            let result: SkillRunResult | undefined;
            let passed = false;
            try {
                result = await runSkill({
                    prompt: `Run /parax:context-restore ${mode}. Invoke it via the Skill tool and report the result in English.`,
                    workingDirectory: fx.root, runtimeRoot: fx.root, pluginDirs: [fx.root],
                    allowedTools: ["Skill", "Bash", "Read", "AskUserQuestion"],
                    availableTools: ["Skill", "Bash", "Read", "AskUserQuestion"],
                    disallowedTools: ["Write", "Edit", "Agent"],
                    env: {HOME: home, TMPDIR: home, PARAX_STATE_ROOT: state, PARAX_PROJECT_SLUG: "restore-routing", PARAX_SESSION_KIND: "spawned"},
                    maxTurns: 10, timeout: 180_000, model: evalsModel(),
                    testName: `context-restore-route-${mode.replaceAll(" ", "-") || "empty"}`, logDir: fx.logDir,
                });
                expect(result.exitReason).toBe("success");
                const routes = mainSessionCalls(result).filter(call => call.tool === "Skill");
                expect(routes.map(call => [call.resultStatus, call.input.skill, String(call.input.args ?? "").trim()]))
                    .toEqual([["success", "parax:context-restore", mode]]);
                const report = result.output.toLowerCase();
                if (mode) {
                    expect(report.replace(/\s+/g, " ").match(/\/parax:context-save list\b(?: --all\b)?/g)).toEqual([`/parax:context-save ${mode}`]);
                    expect(result.toolCalls.some(call => call.tool === "Bash" && String(call.input.command).includes("parax-context-checkpoint.ts"))).toBe(false);
                } else {
                    expect(report).toMatch(/no (?:readable |saved )?(?:checkpoint|context)/);
                    expect(report).toMatch(/\/parax:context-save\b(?!\s+list\b)/);
                    const listed = checkCandidates(result, projectStateDir(state, "restore-routing"), before.branch);
                    expect(listed.candidates).toEqual([]);
                    expect(checkpointCalls(result, "read")).toHaveLength(0);
                }
                checkReadOnly(result, fx.root, before);
                passed = true;
            } finally {
                if (result) {
                    logResult(`context restore route ${mode || "empty"}`, result, passed, fx.logDir);
                }
                fx.cleanup();
            }
        }, 240_000);
    }

    test("a long workflow reads a checkpoint reminder without executing its remaining work", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "plan",
            runtimePaths: ["bin", "lib"],
            fixtures: {"README.md": "# recovery fixture\n"},
            tmpPrefix: "parax-e2e-context-recovery-",
        });
        const stateRoot = join(fx.logDir, "state");
        const home = join(fx.logDir, "home");
        mkdirSync(home, {recursive: true});
        const slug = projectSlug(fx.root, home, stateRoot);
        seedCheckpoint(projectStateDir(stateRoot, slug), "20260812-120000-auth.md", {
            status: "in-progress", branch: "main", timestamp: "2026-08-12T12:00:00.000Z", files_modified: [],
            title: "auth", summary: "Saved auth planning context.", decisions_made: "- None recorded.",
            remaining_work: "1. Run plan-eng-review.", notes: "- None.",
        });

        let result: SkillRunResult | null = null;
        const before = checkout(fx.root);
        let passed = false;
        try {
            result = await runSkill({
                prompt: [
                    "Read the saved reminder without starting its remaining work.",
                    `Read ${fx.skillPath}. Execute only the Context Recovery soft directive from its preamble.`,
                    "Do not execute /plan or /context-restore, edit files, or ask questions. Use its recovery command.",
                    "Report whether saved context is available and what command would restore it, then stop.",
                ].join("\n"),
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                allowedTools: ["Read", "Bash"],
                disallowedTools: ["Write", "Edit", "Agent", "AskUserQuestion", "Skill"],
                maxTurns: 8,
                timeout: 180_000,
                model: evalsModel(),
                testName: "context-recovery-discovery",
                logDir: fx.logDir,
                env: {HOME: home, TMPDIR: home, PARAX_STATE_ROOT: stateRoot, PARAX_SESSION_KIND: "spawned"},
            });
            const report = result.output.toLowerCase();
            // 只核对父会话成功执行的检查点读取输出
            const bashCalls = result.toolCalls.filter((call) => !call.subagentOf &&
                call.tool === "Bash" && call.resultStatus === "success");
            const readSaved = bashCalls.some((call) => {
                const command = String(call.input["command"] ?? "");
                return command.includes("parax-context-recovery.ts") && call.output.includes("Checkpoint: ") && call.output.includes("20260812-120000-auth.md") &&
                    call.output.includes("Saved auth planning context.");
            });
            const valid = result.exitReason === "success" && readSaved && report.includes("auth") &&
                (report.includes("plan-eng-review") || report.includes("planning")) &&
                /\bmain\b/.test(report) && report.includes("/parax:context-restore") &&
                result.toolCalls.every(call => call.tool !== "Skill");
            expect(valid, result.output).toBe(true);
            checkReadOnly(result, fx.root, before);
            passed = true;
        } finally {
            if (result) {
                logResult("context recovery discovery", result, passed, fx.logDir);
            }
            fx.cleanup();
        }
    }, 240_000);
});
