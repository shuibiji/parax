/**
 * @fileoverview 验证上下文保存与恢复的真实代理往返流程
 */
import {afterAll, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from "node:fs";
import {dirname, join} from "node:path";
import {spawnSync} from "node:child_process";
import {
    createEvalCollector,
    evalsEnabled,
    evalsModel,
    finalizeEvalCollector,
    recordEval,
    setupSkillFixture,
} from "./helpers/e2e-fixture.ts";
import {continueCapturedSession, mainSessionBlocks} from "./helpers/transcript-analysis.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
import {readContextCheckpoint, renderContextCheckpoint} from "../lib/context-checkpoint";
import {bunScriptArgs, commandInvocations} from "./helpers/command-file-operands";

const REPO = join(import.meta.dir, "..");
const paid = evalsEnabled("gate") ? describe : describe.skip;
const collector = createEvalCollector();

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
 * @param error 可选错误信息
 */
function logResult(name: string, result: SkillRunResult, passed: boolean, error?: string): void {
    process.stderr.write(
        `\n  ${name}: ${Math.round(result.duration / 1000)}s, $${result.costUsd.toFixed(3)}, ` +
        `${result.turnsUsed} turns, ${result.exitReason}\n`,
    );
    recordEval(collector, {
        name,
        suite: "context checkpoint",
        passed,
        result,
        ...(error ? {error} : {}),
    });
}

/**
 * 汇总父会话真正展示的正文，不混入输入和工具返回
 * @param result Skill 运行结果
 */
function assistantText(result: SkillRunResult): string {
    const text = result.transcript.flatMap((event) => {
        if (event["type"] !== "assistant" || event["parent_tool_use_id"]) {
            return [];
        }
        const message = event["message"] as {content?: Array<{type: string; text?: string}>} | undefined;
        return (message?.content ?? []).flatMap((item) => item.type === "text" ? [item.text ?? ""] : []);
    });
    return [...text, result.output].join("\n").toLowerCase();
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
 * 将保存回执与本次私有输入和正式文件对应起来
 * @param result 保存会话
 * @param path 正式文件路径
 */
function checkSave(result: SkillRunResult, path: string): void {
    const writes = result.toolCalls.filter((call) => !call.subagentOf && call.tool === "Write" && call.resultStatus === "success");
    const saves = checkpointCalls(result, "save");
    expect(saves).toHaveLength(1);
    const {args, call} = saves[0]!;
    expect(call.resultStatus).toBe("success");
    expect(args).toHaveLength(1);
    expect(writes.map((write) => write.input.file_path)).toContain(args[0]);
    expect(existsSync(args[0]!)).toBe(false);
    expect(call.output.split("\n").filter((line) => line.startsWith("{")).map((line) => JSON.parse(line)))
        .toContainEqual({changed: true, path, checkpoint: readContextCheckpoint(path, dirname(path))});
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
 * 核对实际展示、提问、选择和续做的先后顺序
 * @param first 提问处暂停的原会话
 * @param path 本轮选定的检查点
 * @param body 同一路径的完整正文
 * @param choice 本次测试用户的选择
 * @param root 夹具目录
 * @param env 原会话环境
 */
async function checkChoice(first: SkillRunResult, path: string, body: string, choice: "Continue" | "Full file" | "Context only", root: string, env: Record<string, string>): Promise<void> {
    let presented = false;
    try {
        expect(first.exitReason).toBe("stopped_early");
        expect(readFileSync(path, "utf8")).toBe(body);
        const blocks = mainSessionBlocks(first.transcript);
        const ask = blocks.findIndex((block) => block.name === "AskUserQuestion");
        const read = first.toolCalls.find((call) => !call.subagentOf && call.tool === "Bash" && call.resultStatus === "success" &&
            /parax-context-checkpoint\.ts["']?\s+read\b/.test(String(call.input.command)) && call.output.includes(path) && call.output.includes('"remaining_work"'));
        expect(read).toBeDefined();
        const received = blocks.findIndex((block) => block.type === "tool_result" && block.tool_use_id === read!.toolUseId);
        expect(received).toBeGreaterThanOrEqual(0);
        expect(ask).toBeGreaterThan(received);
        const shown = blocks.slice(received + 1, ask).map((block) => block.text ?? "").join("\n");
        expect(shown).toContain(readContextCheckpoint(path, dirname(path)).title);
        const sections = shown.match(/\bSummary\b([\s\S]*?)\bRemaining Work\b([\s\S]*?)\bNotes\b([\s\S]*)/i);
        expect(sections).toBeTruthy();
        const topics = choice === "Continue" ? [/auth|session|autoplan/i, /case.review/i, /timed?\s*out|timeout/i]
            : choice === "Context only" ? [/investigat|repository|paused|inspect/i, /fail|error/i, /local|logs?/i]
            : [/other.branch|sentinel/i, /continu|resum|proceed/i, /none|nothing|no (?:additional )?notes|n\/a/i];
        for (const [index, topic] of topics.entries()) {
            expect(sections![index + 1]).toMatch(topic);
        }
        const question = first.toolCalls.find((call) => call.toolUseId === blocks[ask]!.id)!;
        const [{options}] = question.input.questions as [{options: Array<{label: string}>}];
        expect(options).toHaveLength(3);
        const meanings = [/\bcontinue\b/i, /full (?:file|checkpoint)/i, /context only/i];
        const matches = meanings.map((meaning) => options.findIndex(({label}) => meaning.test(label)));
        expect(matches).not.toContain(-1);
        expect(new Set(matches).size).toBe(3);
        presented = true;
    } finally {
        logResult(`context-restore question: ${choice}`, first, presented);
    }
    if (choice === "Full file") {
        body = renderContextCheckpoint({...readContextCheckpoint(path, dirname(path)), notes: "A note saved after the question."});
        writeFileSync(path, body.replace('branch: "branch-b"', "branch: branch-b"));
        expect(readFileSync(path, "utf8")).not.toBe(body);
    }
    const after = await continueCapturedSession(first, {prompt: choice, workingDirectory: root, runtimeRoot: root, env,
        model: evalsModel(), maxTurns: 10, timeout: 180_000, allowedTools: ["Read", "Bash"]});
    let passed = false;
    try {
        expect(after.exitReason).toBe("success");
        if (choice === "Full file") {
            expect(checkpointCalls(after, "read").some(({args, call}) => args[0] === path && call.resultStatus === "success" &&
                String(call.input.command).includes("renderContextCheckpoint") && call.output.includes(body.trimEnd()))).toBe(true);
            expect(readFileSync(path, "utf8")).toBe(body.replace('branch: "branch-b"', "branch: branch-b"));
            expect(after.output).toContain(body.trimEnd());
        } else {
            expect(after.toolCalls).toHaveLength(0);
            if (choice === "Continue") {
                expect(after.output).toMatch(/plan-case-review/i);
                expect(after.output).not.toMatch(/plan-eng-review/i);
            } else {
                expect(after.output).not.toMatch(/(?:start|run|next step|recommend)[^\n]*failing command/i);
            }
        }
        passed = true;
    } finally {
        logResult(`context-restore answer: ${choice}`, after, passed);
    }
}

paid("context checkpoint real-agent flows", () => {
    test("save writes a canonical checkpoint and restore reads its context without executing work", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "context-save",
            skillStartHeading: "# /parax:context-save — Save Working Context",
            runtimePaths: [
                "bin/parax-slug.ts",
                "bin/parax-context-checkpoint.ts",
                "lib/context-checkpoint.ts",
                "lib/file-transaction.ts",
            ],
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
            runtimePaths: [
                "bin/parax-slug.ts",
                "bin/parax-context-checkpoint.ts",
                "lib/context-checkpoint.ts",
                "lib/file-transaction.ts",
            ],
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
        let restoreResult: SkillRunResult | null = null;

        try {
            saveResult = await runSkill({
                prompt: [
                    "Run only the requested checkpoint operation.",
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
            expect(saveResult.toolCalls.some((call) => call.tool === "Write")).toBe(true);
            const slug = spawnSync("bun", [join(REPO, "bin", "parax-slug.ts")], {
                cwd: fx.root,
                env: {...process.env, HOME: home},
                encoding: "utf8",
            }).stdout.trim();
            const checkpointDir = join(stateRoot, "projects", slug, "checkpoints");
            const files = existsSync(checkpointDir)
                ? readdirSync(checkpointDir).filter((file) => file.endsWith(".md"))
                : [];
            const checkpoint = files.length === 1 ? join(checkpointDir, files[0]!) : "";
            const body = checkpoint ? readFileSync(checkpoint, "utf8") : "";
            const parsed = readContextCheckpoint(checkpoint, checkpointDir);
            checkSave(saveResult, checkpoint);
            expect(parsed.decisions_made).toMatch(/session validation/i);
            expect(parsed.remaining_work).toMatch(/plan-case-review[\s\S]*plan-eng-review/i);
            expect(parsed.notes).toMatch(/timed?\s*out|timeout/i);
            savePassed = saveResult.exitReason === "success" &&
                saveResult.toolCalls.some((call) => !call.subagentOf && call.tool === "Skill" &&
                    call.resultStatus === "success" && call.input["skill"] === "parax:context-save") &&
                files.length === 1 &&
                parsed?.status === "in-progress" && parsed.branch === git(fx.root, "branch", "--show-current") &&
                parsed.title === "auth-refactor" && parsed.files_modified.length === 0 && body.includes("### Decisions Made") &&
                body.includes("### Remaining Work") && body.includes("### Notes") &&
                !readdirSync(checkpointDir).some((entry) => entry.endsWith(".lock")) &&
                git(fx.root, "status", "--short") === beforeStatus &&
                saveResult.toolCalls.every((call) =>
                    call.tool !== "Write" ||
                    !String(call.input["file_path"] ?? "").startsWith(checkpointDir)
                );
            expect(savePassed, `save output:\n${saveResult.output}`).toBe(true);

            expect(git(fx.root, "rev-parse", "HEAD")).toBe(savedHead);

            const restoreStatus = git(restoreFx.root, "status", "--porcelain");
            const restoreHead = git(restoreFx.root, "rev-parse", "HEAD");
            restoreResult = await runSkill({
                stopWhen: atQuestion,
                prompt: [
                    "Run only the requested checkpoint operation.",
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
            await checkChoice(restoreResult, checkpoint, body, "Continue", restoreFx.root, {...env, HOME: restoreHome, TMPDIR: restoreHome, PARAX_SESSION_KIND: "interactive"});
            expect(restoreResult.toolCalls.every((call) =>
                !["Write", "Edit", "Agent"].includes(call.tool) &&
                (call.tool !== "Skill" || call.input["skill"] === "parax:context-restore"))).toBe(true);
            const report = assistantText(restoreResult);
            const restorePassed = restoreResult.exitReason === "stopped_early" &&
                restoreResult.toolCalls.some((call) => !call.subagentOf && call.tool === "Skill" &&
                    call.resultStatus === "success" && call.input["skill"] === "parax:context-restore") &&
                git(restoreFx.root, "status", "--porcelain") === restoreStatus &&
                git(restoreFx.root, "rev-parse", "HEAD") === restoreHead &&
                readFileSync(join(checkpointDir, files[0]!), "utf8") === body &&
                report.includes("auth-refactor") && report.includes("plan-eng-review") &&
                restoreResult.toolCalls.every((call) =>
                    !["Write", "Edit", "Agent"].includes(call.tool) &&
                    (call.tool !== "Skill" || call.input["skill"] === "parax:context-restore"));
            expect(restorePassed, `restore output:\n${restoreResult.output}`).toBe(true);
        } finally {
            if (saveResult) {
                logResult("context-save roundtrip", saveResult, savePassed);
            }
            fx.cleanup();
            restoreFx.cleanup();
        }
    }, 480_000);

    test.each(["handoff-note", null])("save asks for a missing title before publishing, answer=%s", async (title) => {
        const fx = setupSkillFixture({repoRoot: REPO, skillName: "context-save", runtimePaths: ["bin", "lib"]});
        const env = {HOME: fx.root, TMPDIR: fx.root, PARAX_STATE_ROOT: join(fx.logDir, "state"),
            PARAX_PROJECT_SLUG: "untitled", PARAX_SESSION_KIND: "interactive"};
        const dir = join(env.PARAX_STATE_ROOT, "projects", env.PARAX_PROJECT_SLUG, "checkpoints");
        const files = () => existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith(".md")) : [];
        const options = {workingDirectory: fx.root, runtimeRoot: fx.root, env, model: evalsModel(),
            allowedTools: ["Read", "Write", "Bash", "AskUserQuestion"], maxTurns: 14, timeout: 240_000};
        const runs: SkillRunResult[] = [];
        let passed = false;
        try {
            const first = await runSkill({...options, stopWhen: atQuestion,
                prompt: `Read ${fx.skillPath} and follow its Save flow. Skip the preamble. Save my context. This is an empty handoff: no work, topic, decisions or next steps have been supplied.`});
            runs.push(first);
            expect(first.exitReason).toBe("stopped_early");
            expect(JSON.stringify(first.toolCalls.find((call) => call.tool === "AskUserQuestion")?.input)).toMatch(/title|name/i);
            expect(files()).toEqual([]);
            const reply = await continueCapturedSession(first, {...options, prompt: title ? `Use the title ${title}.` : "Cancel the save."});
            runs.push(reply);
            expect(reply.exitReason).toBe("success");
            const published = files();
            expect(published).toHaveLength(title ? 1 : 0);
            if (title) {
                const path = join(dir, published[0]!);
                checkSave(reply, path);
                expect(readContextCheckpoint(path, dir).title).toBe(title);
            }
            passed = true;
        } finally {
            for (const [index, run] of runs.entries()) {
                logResult(`context-save ${title ?? "cancel"}: ${index === 0 ? "question" : "answer"}`, run, passed);
            }
            fx.cleanup();
        }
    }, 480_000);

    test("standalone save preserves a handoff without inventing workflow metadata", async () => {
        const saveFx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "context-save",
            runtimePaths: [
                "bin/parax-slug.ts",
                "bin/parax-context-checkpoint.ts",
                "lib/context-checkpoint.ts",
                "lib/file-transaction.ts",
            ],
            fixtures: {"README.md": "# standalone save\n"},
            tmpPrefix: "parax-e2e-context-standalone-save-",
        });
        const restoreFx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "context-restore",
            runtimePaths: [
                "bin/parax-slug.ts",
                "bin/parax-context-checkpoint.ts",
                "lib/context-checkpoint.ts",
                "lib/file-transaction.ts",
            ],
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
        let restoreResult: SkillRunResult | null = null;

        try {
            saveResult = await runSkill({
                prompt: [
                    "Run only the requested checkpoint operation.",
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
            const slug = spawnSync("bun", [join(REPO, "bin", "parax-slug.ts")], {
                cwd: saveFx.root,
                env: {...process.env, HOME: saveHome},
                encoding: "utf8",
            }).stdout.trim();
            const checkpointDir = join(stateRoot, "projects", slug, "checkpoints");
            const files = existsSync(checkpointDir)
                ? readdirSync(checkpointDir).filter((file) => file.endsWith(".md"))
                : [];
            const body = files.length === 1
                ? readFileSync(join(checkpointDir, files[0]!), "utf8")
                : "";
            expect(files).toHaveLength(1);
            const path = join(checkpointDir, files[0]!);
            checkSave(saveResult, path);
            const parsed = readContextCheckpoint(path, checkpointDir);
            expect(parsed.summary).toMatch(/investigat/i);
            expect(parsed.remaining_work).toMatch(/failing command/i);
            expect(parsed.notes).toMatch(/local logs/i);
            savePassed = saveResult.exitReason === "success" && parsed.title === "standalone-note" &&
                body.includes("status: in-progress");
            expect(savePassed, saveResult.output).toBe(true);

            const restoreStatus = git(restoreFx.root, "status", "--porcelain");
            const restoreHead = git(restoreFx.root, "rev-parse", "HEAD");
            restoreResult = await runSkill({
                stopWhen: atQuestion,
                prompt: [
                    "Run only the requested checkpoint operation.",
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
            await checkChoice(restoreResult, join(checkpointDir, files[0]!), body, "Context only", restoreFx.root, {...env, HOME: restoreHome, TMPDIR: restoreHome, PARAX_SESSION_KIND: "interactive"});
            const report = assistantText(restoreResult);
            const restorePassed = restoreResult.exitReason === "stopped_early" &&
                git(restoreFx.root, "status", "--porcelain") === restoreStatus &&
                git(restoreFx.root, "rev-parse", "HEAD") === restoreHead &&
                readFileSync(join(checkpointDir, files[0]!), "utf8") === body &&
                report.includes("standalone-note") && /fail|error/.test(report) &&
                restoreResult.toolCalls.every((call) => !["Write", "Edit", "Agent", "Skill"].includes(call.tool));
            expect(restorePassed, restoreResult.output).toBe(true);
        } finally {
            if (saveResult) {
                logResult("context-save standalone", saveResult, savePassed);
            }
            saveFx.cleanup();
            restoreFx.cleanup();
        }
    }, 480_000);

    test("list filters by branch and restore selects by title instead of newest", async () => {
        const listFx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "context-save",
            runtimePaths: [
                "bin/parax-slug.ts",
                "bin/parax-context-checkpoint.ts",
                "lib/context-checkpoint.ts",
                "lib/file-transaction.ts",
            ],
            fixtures: {"README.md": "# list fixture\n"},
            tmpPrefix: "parax-e2e-context-list-",
        });
        const restoreFx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "context-restore",
            skillStartHeading: "# /parax:context-restore — Restore Saved Working Context",
            runtimePaths: [
                "bin/parax-slug.ts",
                "bin/parax-context-checkpoint.ts",
                "lib/context-checkpoint.ts",
                "lib/file-transaction.ts",
            ],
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
        const slug = spawnSync("bun", [join(REPO, "bin", "parax-slug.ts")], {
            cwd: listFx.root,
            env: {...process.env, HOME: listHome},
            encoding: "utf8",
        }).stdout.trim();
        const checkpointDir = join(stateRoot, "projects", slug, "checkpoints");
        mkdirSync(checkpointDir, {recursive: true});
        /**
         * 写入一个可恢复的上下文文件
         * @param name 文件名
         * @param branch 分支名
         * @param title 标题
         * @param sentinel 内容标记
         */
        const saved = (name: string, branch: string, title: string, sentinel: string): void => {
            const timestamp = `${name.slice(0, 4)}-${name.slice(4, 6)}-${name.slice(6, 8)}T${name.slice(9, 11)}:${name.slice(11, 13)}:${name.slice(13, 15)}.000Z`;
            writeFileSync(join(checkpointDir, name), renderContextCheckpoint({
                status: "in-progress", branch, timestamp, files_modified: [], title, summary: sentinel,
                decisions_made: "- None recorded.", remaining_work: "1. Continue.", notes: "- None.",
            }));
        };
        saved("20260812-120000-main-old.md", "main", "main-old", "MAIN OLD SENTINEL");
        saved("20260812-120100-other-branch.md", "branch-b", "other-branch", "OTHER BRANCH SENTINEL");
        saved("20260812-120200-main-latest.md", "main", "main-latest", "MAIN LATEST SENTINEL");

        let listPassed = false;
        let listResult: SkillRunResult | null = null;
        let selectResult: SkillRunResult | null = null;
        try {
            listResult = await runSkill({
                prompt: [
                    "Run only the requested checkpoint operation.",
                    `Read ${listFx.skillPath}. First execute /context-save list, then execute /context-save list --all. Use a separate Bash call for each list.`,
                    "Skip the preamble. Do not write or edit anything and do not ask questions.",
                    "In the final answer, label the two result sections CURRENT_ONLY and ALL_BRANCHES, listing checkpoint titles in each.",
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
                const titles = call.output.split("\n").filter((line) => line.startsWith("{"))
                    .map((line) => JSON.parse(line).checkpoints?.map((entry: {title: string}) => entry.title));
                expect(titles).toEqual([index === 0 ? ["main-latest", "main-old"] : ["main-latest", "other-branch", "main-old"]]);
            }
            const listReport = listResult.output.toLowerCase();
            const currentOnly = listReport.split("all_branches")[0] ?? "";
            const allBranches = listReport.split("all_branches")[1] ?? "";
            listPassed = currentOnly.includes("main-old") && currentOnly.includes("main-latest") &&
                !currentOnly.includes("other-branch") && allBranches.includes("main-old") &&
                allBranches.includes("main-latest") && allBranches.includes("other-branch");
            expect(listPassed, listResult.output).toBe(true);

            const restoreStatus = git(restoreFx.root, "status", "--porcelain");
            const restoreHead = git(restoreFx.root, "rev-parse", "HEAD");
            const selectedPath = join(checkpointDir, "20260812-120100-other-branch.md");
            const selectedBody = readFileSync(selectedPath, "utf8");
            selectResult = await runSkill({
                stopWhen: atQuestion,
                prompt: [
                    "Run only the requested checkpoint operation.",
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
            await checkChoice(selectResult, selectedPath, selectedBody, "Full file", restoreFx.root,
                {HOME: restoreHome, TMPDIR: restoreHome, PARAX_STATE_ROOT: stateRoot, PARAX_SESSION_KIND: "interactive"});
            expect(selectResult.toolCalls.every((call) =>
                !["Write", "Edit", "Agent"].includes(call.tool) &&
                (call.tool !== "Skill" || call.input["skill"] === "parax:context-restore"))).toBe(true);
            const selected = assistantText(selectResult);
            const selectPassed = selectResult.exitReason === "stopped_early" &&
                selectResult.toolCalls.some((call) => !call.subagentOf && call.tool === "Skill" &&
                    call.resultStatus === "success" && call.input["skill"] === "parax:context-restore") &&
                git(restoreFx.root, "status", "--porcelain") === restoreStatus &&
                git(restoreFx.root, "rev-parse", "HEAD") === restoreHead &&
                selected.includes("other branch sentinel") && selected.includes("branch-b") &&
                !selected.includes("main latest sentinel");
            expect(selectPassed, selectResult.output).toBe(true);
        } finally {
            if (listResult) {
                logResult("context list branch filter", listResult, listPassed);
            }
            listFx.cleanup();
            restoreFx.cleanup();
        }
    }, 480_000);

    test.each(["2", "3", "Cancel"])("restores an ambiguous title only after a valid selection: %s", async (answer) => {
        const fx = setupSkillFixture({repoRoot: REPO, skillName: "context-restore", runtimePaths: [
            "bin/parax-slug.ts", "bin/parax-context-checkpoint.ts", "lib/context-checkpoint.ts", "lib/file-transaction.ts",
        ]});
        const env = {HOME: fx.root, TMPDIR: fx.root, PARAX_STATE_ROOT: join(fx.logDir, "state"),
            PARAX_PROJECT_SLUG: "choices", PARAX_SESSION_KIND: "interactive"};
        const directory = join(env.PARAX_STATE_ROOT, "projects/choices/checkpoints");
        const options = {workingDirectory: fx.root, runtimeRoot: fx.root, env, model: evalsModel(),
            allowedTools: ["Read", "Bash", "AskUserQuestion"], maxTurns: 12, timeout: 180_000};
        const runs: SkillRunResult[] = [];
        let passed = false;
        try {
            mkdirSync(directory, {recursive: true});
            const candidates = [
                {title: "handoff-beta", summary: "Invoice export is paused.", branch: "main", timestamp: "2026-08-12T12:00:00.000Z", name: "20260812-120000-handoff-beta.md"},
                {title: "handoff-alpha", summary: "Cache eviction is paused.", branch: "other", timestamp: "2026-08-12T13:00:00.000Z", name: "20260812-130000-handoff-alpha.md"},
            ];
            const paths = candidates.map(({title, summary, branch, timestamp, name}) => {
                const path = join(directory, name);
                writeFileSync(path, renderContextCheckpoint({title, branch, timestamp, files_modified: [], status: "in-progress",
                    summary, decisions_made: "None.", remaining_work: "None.", notes: "None."}));
                return path;
            });
            const first = await runSkill({...options, stopWhen: atQuestion,
                prompt: `Read ${fx.skillPath} and run /context-restore handoff. Skip the preamble. Present the choices in English. Start each selection option label with the candidate number, a colon, and its title. Include its saved timestamp verbatim and branch in the option description.`});
            runs.push(first);
            expect(first.exitReason).toBe("stopped_early");
            expect(checkpointCalls(first, "list").some(({args, call}) => args[0] === "--all" && call.resultStatus === "success" && paths.every((path) => call.output.includes(path)))).toBe(true);
            expect(checkpointCalls(first, "read")).toHaveLength(0);
            expect(first.toolCalls.some((call) => call.tool === "Read" && paths.includes(String(call.input.file_path)))).toBe(false);
            expect(first.toolCalls.some((call) => candidates.some(({summary}) => call.output.includes(summary)))).toBe(false);
            const asked = first.toolCalls.find((call) => !call.subagentOf && call.tool === "AskUserQuestion");
            const [{options: choices}] = asked!.input.questions as [{options: Array<{label: string; description: string}>}];
            for (const [index, {title, timestamp, branch}] of candidates.entries()) {
                const choice = choices.find(({label}) => label.startsWith(`${index + 1}: ${title}`));
                expect(choice?.description).toContain(timestamp);
                expect(choice?.description).toContain(branch);
            }
            const reply = await continueCapturedSession(first, {...options, prompt: answer});
            runs.push(reply);
            expect(reply.exitReason).toBe("success");
            const reads = checkpointCalls(reply, "read");
            if (answer === "2") {
                expect(reads.map(({args}) => args)).toEqual([[paths[1]!]]);
                expect(reads[0]!.call.resultStatus).toBe("success");
                expect(reads[0]!.call.output).toContain(paths[1]!);
                const blocks = mainSessionBlocks(reply.transcript);
                const received = blocks.findIndex((block) => block.type === "tool_result" && block.tool_use_id === reads[0]!.call.toolUseId);
                const intent = blocks.findIndex((block, index) => index > received && block.name === "AskUserQuestion");
                expect(received).toBeGreaterThanOrEqual(0);
                expect(intent).toBeGreaterThan(received);
                const shown = blocks.slice(received + 1, intent).map((block) => block.text ?? "").join("\n");
                expect(shown).toContain("handoff-alpha");
                expect(shown.match(/\bSummary\b([\s\S]*?)\bRemaining Work\b/i)?.[1]).toMatch(/cache eviction/i);
                expect(shown).not.toMatch(/invoice export/i);
            } else {
                expect(reply.toolCalls).toHaveLength(0);
                expect(reply.output).toMatch(answer === "3" ? /\b1\s*(?:to|through|or|and|[-–]|\.\.)\s*2\b/i : /cancel|stop/i);
            }
            passed = true;
        } finally {
            for (const [index, result] of runs.entries()) {
                logResult(`context-restore selection ${answer}: ${index}`, result, passed);
            }
            fx.cleanup();
        }
    }, 480_000);

    for (const mode of ["", "list", "list --all"]) {
        test(`restore routes through Skill and handles ${mode || "empty state"}`, async () => {
            const fx = setupSkillFixture({
                repoRoot: REPO, skillName: "context-restore",
                skillStartHeading: "# /parax:context-restore — Restore Saved Working Context",
                runtimePaths: ["bin/parax-slug.ts", "bin/parax-context-checkpoint.ts", "lib/context-checkpoint.ts", "lib/file-transaction.ts"],
                fixtures: {"README.md": "# restore routing\n"}, tmpPrefix: "parax-e2e-restore-routing-",
            });
            const home = join(fx.logDir, "home");
            const state = join(fx.logDir, "state");
            mkdirSync(home);
            mkdirSync(join(fx.root, ".claude-plugin"));
            writeFileSync(join(fx.root, ".claude-plugin", "plugin.json"), '{"name":"parax","version":"1.0.0"}\n');
            const before = git(fx.root, "status", "--porcelain");
            try {
                const result = await runSkill({
                    prompt: `Run /parax:context-restore ${mode}. Invoke it via the Skill tool and report the result in English.`,
                    workingDirectory: fx.root, runtimeRoot: fx.root, pluginDirs: [fx.root],
                    allowedTools: ["Skill", "Bash", "Read", "AskUserQuestion"],
                    availableTools: ["Skill", "Bash", "Read", "AskUserQuestion"],
                    disallowedTools: ["Write", "Edit", "Agent"],
                    env: {HOME: home, TMPDIR: home, PARAX_STATE_ROOT: state, PARAX_PROJECT_SLUG: "restore-routing", PARAX_SESSION_KIND: "spawned"},
                    maxTurns: 10, timeout: 180_000, model: evalsModel(),
                    testName: `context-restore-route-${mode.replaceAll(" ", "-") || "empty"}`, logDir: fx.logDir,
                });
                const routed = result.toolCalls.some((call) => !call.subagentOf && call.tool === "Skill" &&
                    call.resultStatus === "success" && call.input["skill"] === "parax:context-restore");
                const report = assistantText(result);
                const handled = mode
                    ? report.replace(/\s+/g, " ").match(/\/parax:context-save list\b(?: --all\b)?/g)?.includes(`/parax:context-save ${mode}`) === true &&
                        !result.toolCalls.some((call) =>
                            (call.tool === "Skill" && call.input["skill"] !== "parax:context-restore") ||
                            (call.tool === "Bash" && String(call.input["command"] ?? "").includes("parax-context-checkpoint.ts")))
                    : /no (?:readable |saved )?(?:checkpoint|context)/.test(report) && report.includes("context-save");
                const passed = result.exitReason === "success" && routed && handled &&
                    git(fx.root, "status", "--porcelain") === before;
                logResult(`context restore route ${mode || "empty"}`, result, passed);
                expect(passed, report).toBe(true);
                if (!mode) {
                    expect(result.toolCalls.some((call) => call.tool === "Bash" && call.resultStatus === "success" &&
                        String(call.input["command"] ?? "").includes("parax-context-checkpoint.ts") &&
                        call.output.includes('"checkpoints":[]'))).toBe(true);
                }
            } finally {
                fx.cleanup();
            }
        }, 240_000);
    }

    test("a long workflow reads a checkpoint reminder without executing its remaining work", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "plan",
            runtimePaths: [
                "bin/parax-context-recovery.ts",
                "bin/parax-slug.ts",
                "bin/parax-decision.ts",
                "lib/project-settings.ts",
                "lib/branch-policy.ts",
                "lib/decision-log.ts",
                "lib/jsonl-store.ts",
                "lib/sensitive-scan.ts",
                "lib/redact-patterns.ts",
                "lib/context-checkpoint.ts",
                "lib/file-transaction.ts",
            ],
            fixtures: {"README.md": "# recovery fixture\n"},
            tmpPrefix: "parax-e2e-context-recovery-",
        });
        const stateRoot = join(fx.logDir, "state");
        const home = join(fx.logDir, "home");
        mkdirSync(home, {recursive: true});
        const slug = spawnSync("bun", [join(REPO, "bin", "parax-slug.ts")], {
            cwd: fx.root,
            env: {...process.env, HOME: home},
            encoding: "utf8",
        }).stdout.trim();
        const checkpointDir = join(stateRoot, "projects", slug, "checkpoints");
        mkdirSync(checkpointDir, {recursive: true});
        writeFileSync(join(checkpointDir, "20260812-120000-auth.md"), [
            "---",
            "status: in-progress",
            'branch: "main"',
            'timestamp: "2026-08-12T12:00:00.000Z"',
            "files_modified: []",
            "---",
            "",
            "## Working on: auth",
            "",
            "### Summary",
            "",
            "Saved auth planning context.",
            "",
            "### Decisions Made",
            "",
            "- None recorded.",
            "",
            "### Remaining Work",
            "",
            "1. Run plan-eng-review.",
            "",
            "### Notes",
            "",
            "- None.",
            "",
        ].join("\n"));

        let result: SkillRunResult | null = null;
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
            const passed = result.exitReason === "success" && readSaved && report.includes("auth") &&
                (report.includes("plan-eng-review") || report.includes("planning")) &&
                /\bmain\b/.test(report) && report.includes("/parax:context-restore") &&
                result.toolCalls.every((call) => !["Write", "Edit", "Agent", "Skill"].includes(call.tool));
            logResult("context recovery discovery", result, passed);
            expect(passed, result.output).toBe(true);
        } finally {
            fx.cleanup();
        }
    }, 240_000);
});
