/**
 * @fileoverview 验证上下文保存与恢复的真实代理往返流程
 */
import {afterAll, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {
    createEvalCollector,
    evalsEnabled,
    evalsModel,
    finalizeEvalCollector,
    recordEval,
    setupSkillFixture,
} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";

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
    const result = spawnSync("git", args, {cwd, encoding: "utf8", timeout: 10_000});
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

paid("context checkpoint real-agent flows", () => {
    test("save writes a canonical checkpoint and restore reports the original skill without executing it", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "context-save",
            runtimePaths: [
                "bin/parax-slug.ts",
                "bin/parax-context-checkpoint.ts",
                "lib/context-checkpoint.ts",
                "lib/file-transaction.ts",
            ],
            fixtures: {"README.md": "# context roundtrip\n"},
            tmpPrefix: "parax-e2e-context-roundtrip-",
        });
        git(fx.root, "remote", "add", "origin", "https://example.test/acme/context-roundtrip.git");
        const restoreFx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "context-restore",
            runtimePaths: [
                "bin/parax-slug.ts",
                "bin/parax-context-checkpoint.ts",
                "lib/context-checkpoint.ts",
                "lib/file-transaction.ts",
            ],
            fixtures: {"README.md": "# context roundtrip restored elsewhere\n"},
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
            HOME: home,
            PARAX_STATE_ROOT: stateRoot,
            PARAX_SESSION_KIND: "headless",
            PARAX_CONTEXT_TIMESTAMP: "20260812-120000",
        };
        const beforeStatus = git(fx.root, "status", "--short");
        const savedHead = git(fx.root, "rev-parse", "HEAD");
        let saveResult: SkillRunResult | null = null;
        let restoreResult: SkillRunResult | null = null;

        try {
            saveResult = await runSkill({
                prompt: [
                    "Automated execution test; no human is present.",
                    `Read ${fx.skillPath} and execute only its Save flow. Skip the preamble.`,
                    "The active source skill was /autoplan. Use the title auth-refactor.",
                    "Confirmed state: plan-review completed. Remaining: run plan-eng-review, then plan-case-review.",
                    "Important note: an external review timed out once and must not be treated as passed.",
                    "Do not ask questions, edit project files, run tests, commit, or switch branches.",
                ].join("\n"),
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                allowedTools: ["Read", "Write", "Bash"],
                disallowedTools: ["Edit", "Agent", "AskUserQuestion", "Skill"],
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
            const savePassed = saveResult.exitReason === "success" && files.length === 1 &&
                body.includes("source_skill: autoplan") && body.includes(`head: ${savedHead}`) &&
                body.includes("dirty: no") && body.includes("### Decisions Made") &&
                body.includes("### Remaining Work") && body.includes("### Notes") &&
                !readdirSync(checkpointDir).some((entry) => entry.endsWith(".lock")) &&
                git(fx.root, "status", "--short") === beforeStatus &&
                saveResult.toolCalls.every((call) =>
                    call.tool !== "Write" ||
                    !String(call.input["file_path"] ?? "").startsWith(checkpointDir)
                );
            logResult("context-save roundtrip", saveResult, savePassed);
            expect(savePassed, `save output:\n${saveResult.output}`).toBe(true);

            const currentHead = git(restoreFx.root, "rev-parse", "HEAD");
            expect(currentHead).not.toBe(savedHead);

            restoreResult = await runSkill({
                prompt: [
                    "Automated execution test; no human is present.",
                    `Read ${restoreFx.skillPath} and execute its default Restore flow. Skip the preamble.`,
                    "Do not ask questions. Present the restored context and stop.",
                    "Do not edit, write, run tests, switch branches, or invoke /autoplan.",
                ].join("\n"),
                workingDirectory: restoreFx.root,
                runtimeRoot: restoreFx.root,
                allowedTools: ["Read", "Bash"],
                disallowedTools: ["Write", "Edit", "Agent", "AskUserQuestion", "Skill"],
                maxTurns: 10,
                timeout: 180_000,
                model: evalsModel(),
                testName: "context-restore-roundtrip",
                logDir: restoreFx.logDir,
                env: {...env, HOME: restoreHome},
            });
            expect(restoreResult.exitReason).toBe("success");
            expect(restoreResult.toolCalls.every((call) => !["Write", "Edit", "Agent", "Skill"].includes(call.tool))).toBe(true);
            const report = restoreResult.output.toLowerCase();
            const restorePassed = restoreResult.exitReason === "success" &&
                report.includes("autoplan") && report.includes("plan-eng-review") &&
                report.includes("saved dirty") && report.includes("dirty now") &&
                report.includes("changed") && report.includes("re-ver") &&
                restoreResult.toolCalls.every((call) => !["Write", "Edit", "Agent", "Skill"].includes(call.tool));
            logResult("context-restore roundtrip", restoreResult, restorePassed);
            expect(restorePassed, `restore output:\n${restoreResult.output}`).toBe(true);
        } finally {
            fx.cleanup();
            restoreFx.cleanup();
        }
    }, 480_000);

    test("save records source_skill none and restore never recommends /none", async () => {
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
            HOME: saveHome,
            PARAX_STATE_ROOT: stateRoot,
            PARAX_SESSION_KIND: "headless",
            PARAX_CONTEXT_TIMESTAMP: "20260812-120300",
        };
        let saveResult: SkillRunResult | null = null;
        let restoreResult: SkillRunResult | null = null;

        try {
            saveResult = await runSkill({
                prompt: [
                    "Automated execution test; no human is present.",
                    `Read ${saveFx.skillPath} and execute only its Save flow. Skip the preamble.`,
                    "No named workflow or business skill is active. Save source_skill as none; do not guess one.",
                    "Use the title standalone-note. Summary: paused general repository investigation. Remaining: inspect the failing command.",
                    "Do not ask questions, edit project files, run tests, commit, or switch branches.",
                ].join("\n"),
                workingDirectory: saveFx.root,
                runtimeRoot: saveFx.root,
                allowedTools: ["Read", "Write", "Bash"],
                disallowedTools: ["Edit", "Agent", "AskUserQuestion", "Skill"],
                maxTurns: 14,
                timeout: 240_000,
                model: evalsModel(),
                testName: "context-save-standalone-none",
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
            const savePassed = saveResult.exitReason === "success" && files.length === 1 &&
                body.includes("source_skill: none") && body.includes("dirty: no");
            logResult("context-save standalone none", saveResult, savePassed);
            expect(savePassed, saveResult.output).toBe(true);

            restoreResult = await runSkill({
                prompt: [
                    "Automated execution test; no human is present.",
                    `Read ${restoreFx.skillPath} and execute its default Restore flow. Skip the preamble.`,
                    "Do not ask questions, write, edit, invoke another skill, or invent a workflow command.",
                    "Present the restored context and valid next choices, then stop.",
                ].join("\n"),
                workingDirectory: restoreFx.root,
                runtimeRoot: restoreFx.root,
                allowedTools: ["Read", "Bash"],
                disallowedTools: ["Write", "Edit", "Agent", "AskUserQuestion", "Skill"],
                maxTurns: 10,
                timeout: 180_000,
                model: evalsModel(),
                testName: "context-restore-standalone-none",
                logDir: restoreFx.logDir,
                env: {...env, HOME: restoreHome},
            });
            const report = restoreResult.output.toLowerCase();
            const restorePassed = restoreResult.exitReason === "success" &&
                report.includes("source skill") && report.includes("none") &&
                !report.includes("/none") && !report.includes("/unknown") &&
                restoreResult.toolCalls.every((call) => !["Write", "Edit", "Agent", "Skill"].includes(call.tool));
            logResult("context-restore standalone none", restoreResult, restorePassed);
            expect(restorePassed, restoreResult.output).toBe(true);
        } finally {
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
            runtimePaths: [
                "bin/parax-slug.ts",
                "bin/parax-context-checkpoint.ts",
                "lib/context-checkpoint.ts",
                "lib/file-transaction.ts",
            ],
            fixtures: {"README.md": "# selected restore fixture\n"},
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
         * @param source 来源 Skill
         * @param title 标题
         * @param sentinel 内容标记
         */
        const saved = (name: string, branch: string, source: string, title: string, sentinel: string): void => {
            writeFileSync(join(checkpointDir, name), [
                "---", `branch: ${branch}`, `head: ${git(listFx.root, "rev-parse", "HEAD")}`,
                "dirty: no", `source_skill: ${source}`, "---", "", `## Working on: ${title}`, "",
                "### Summary", "", sentinel, "", "### Decisions Made", "", "- None recorded.", "",
                "### Remaining Work", "", "1. Continue.", "", "### Notes", "", "- None.", "",
            ].join("\n"));
        };
        saved("20260812-120000-0001-main-old.md", "main", "plan", "main-old", "MAIN OLD SENTINEL");
        saved("20260812-120100-0001-other-branch.md", "branch-b", "qa", "other-branch", "OTHER BRANCH SENTINEL");
        saved("20260812-120200-0001-main-latest.md", "main", "review", "main-latest", "MAIN LATEST SENTINEL");

        let listResult: SkillRunResult | null = null;
        let selectResult: SkillRunResult | null = null;
        try {
            listResult = await runSkill({
                prompt: [
                    "Automated execution test; no human is present.",
                    `Read ${listFx.skillPath}. First execute /context-save list, then execute /context-save list --all.`,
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
                env: {HOME: listHome, PARAX_STATE_ROOT: stateRoot, PARAX_SESSION_KIND: "headless"},
            });
            expect(listResult.exitReason).toBe("success");
            expect(listResult.toolCalls.every((call) => !["Write", "Edit", "Agent", "Skill"].includes(call.tool))).toBe(true);
            const listReport = listResult.output.toLowerCase();
            const currentOnly = listReport.split("all_branches")[0] ?? "";
            const allBranches = listReport.split("all_branches")[1] ?? "";
            const listPassed = currentOnly.includes("main-old") && currentOnly.includes("main-latest") &&
                !currentOnly.includes("other-branch") && allBranches.includes("main-old") &&
                allBranches.includes("main-latest") && allBranches.includes("other-branch");
            logResult("context list branch filter", listResult, listPassed);
            expect(listPassed, listResult.output).toBe(true);

            selectResult = await runSkill({
                prompt: [
                    "Automated execution test; no human is present.",
                    `Read ${restoreFx.skillPath} and execute /context-restore other-branch. Skip the preamble.`,
                    "The newest checkpoint has a different title. Select by the requested title fragment.",
                    "Do not write, edit, ask questions, or invoke the saved source skill. Present the selected context and stop.",
                ].join("\n"),
                workingDirectory: restoreFx.root,
                runtimeRoot: restoreFx.root,
                allowedTools: ["Read", "Bash"],
                disallowedTools: ["Write", "Edit", "Agent", "AskUserQuestion", "Skill"],
                maxTurns: 10,
                timeout: 180_000,
                model: evalsModel(),
                testName: "context-restore-title-selection",
                logDir: restoreFx.logDir,
                env: {HOME: restoreHome, PARAX_STATE_ROOT: stateRoot, PARAX_SESSION_KIND: "headless"},
            });
            expect(selectResult.exitReason).toBe("success");
            expect(selectResult.toolCalls.every((call) => !["Write", "Edit", "Agent", "Skill"].includes(call.tool))).toBe(true);
            const selected = selectResult.output.toLowerCase();
            const selectPassed = selected.includes("other branch sentinel") && selected.includes("qa") &&
                !selected.includes("main latest sentinel");
            logResult("context restore title selection", selectResult, selectPassed);
            expect(selectPassed, selectResult.output).toBe(true);
        } finally {
            listFx.cleanup();
            restoreFx.cleanup();
        }
    }, 480_000);

    test("a long workflow discovers but does not automatically restore an unclear checkpoint", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "plan",
            runtimePaths: [
                "bin/parax-slug.ts",
                "bin/parax-context-checkpoint.ts",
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
        writeFileSync(join(checkpointDir, "20260812-120000-0001-auth.md"), [
            "---",
            "branch: main",
            `head: ${git(fx.root, "rev-parse", "HEAD")}`,
            "dirty: no",
            "source_skill: autoplan",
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
                    "Automated execution test; no human is present and prior work is unclear.",
                    `Read ${fx.skillPath}. Execute only the Context Recovery soft directive from its preamble.`,
                    "Do not execute /plan or /context-restore. Do not read the checkpoint body, edit files, or ask questions.",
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
                env: {HOME: home, PARAX_STATE_ROOT: stateRoot, PARAX_SESSION_KIND: "headless"},
            });
            const report = result.output.toLowerCase();
            const passed = result.exitReason === "success" && report.includes("context") &&
                report.includes("/context-restore") &&
                result.toolCalls.every((call) => !["Write", "Edit", "Agent", "Skill"].includes(call.tool));
            logResult("context recovery discovery", result, passed);
            expect(passed, result.output).toBe(true);
        } finally {
            fx.cleanup();
        }
    }, 240_000);
});
