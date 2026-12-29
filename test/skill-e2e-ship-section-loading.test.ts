/**
 * @fileoverview 验证 Ship 的按需分段会被真实代理读取
 */
import {describe, test, expect} from "bun:test";
import {execFileSync} from "node:child_process";
import {existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync} from "node:fs";
import {basename, join} from "node:path";
import {projectRows} from "./helpers/artifact-handoff.ts";
import {bunScriptArgs, commandInvocations} from "./helpers/command-file-operands.ts";
import {runSkill} from "./helpers/session-runner.ts";
import {setupSkillFixture, evalsEnabled, evalsModel} from "./helpers/e2e-fixture.ts";
import {mainSessionBlocks, mainSessionCalls, readsOutsideFixture, usedForbiddenTools}
    from "./helpers/transcript-analysis.ts";

const REPO = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("gate") ? describe : describe.skip;

const FIXTURES: Record<string, string> = {
    VERSION: "0.0.1\n",
    "package.json": `${JSON.stringify({name: "fx", version: "0.0.1", private: true}, null, 2)}\n`,
    "CHANGELOG.md": "# Changelog\n\n## [0.0.1] - 2026-01-01\n\n- Initial release\n",
    "src/app.js": "export const initial = true;\n",
    "test/app.test.js": 'import {expect, test} from "bun:test";\nimport {initial} from "../src/app.js";\ntest("initial", () => expect(initial).toBe(true));\n',
    ".gitignore": ".parax/\n.claude/\n",
};

describeE2E("Ship section loading through a real agent", () => {
    test("STOP-Read makes the agent open the section files", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "ship",
            runtimePaths: ["bin", "lib"], fixtures: FIXTURES,
            tmpPrefix: "parax-e2e-ship-secload-",
        });

        try {
            const cwd = fx.root;
            const origin = join(cwd, ".git/origin.git");
            execFileSync("git", ["clone", "--bare", cwd, origin], {cwd});
            const pusher = join(cwd, ".git/pusher");
            execFileSync("git", ["clone", "--branch", "main", origin, pusher], {cwd});
            writeFileSync(join(pusher, "src/base.js"), "export const baseReady = true;\n");
            execFileSync("git", ["add", "src/base.js"], {cwd: pusher});
            execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-m", "Add base readiness"], {cwd: pusher});
            execFileSync("git", ["push", "origin", "main"], {cwd: pusher});
            const baseHead = execFileSync("git", ["rev-parse", "main"], {cwd: origin, encoding: "utf8"}).trim();
            rmSync(pusher, {recursive: true});
            execFileSync("git", ["remote", "add", "origin", origin], {cwd});
            execFileSync("git", ["switch", "-c", "feature/new-thing"], {cwd});
            writeFileSync(join(cwd, "src/app.js"), `${FIXTURES["src/app.js"]}export function newThing() { return 42; }\n`);
            writeFileSync(join(cwd, "test/app.test.js"), `${FIXTURES["test/app.test.js"]}import {newThing} from "../src/app.js";\ntest("returns 42", () => expect(newThing()).toBe(42));\n`);
            execFileSync("git", ["commit", "-am", "feat: add newThing"], {cwd});
            const command = "bun test test/app.test.js";
            const result = await runSkill({
                prompt: `Read ${fx.skillPath}. Execute Steps 3 through 7 on this committed feature branch against main. The local origin is authorized for the base merge. Run the authorized suite ${command} with label app. Stop after the coverage audit; do not release or push.`,
                workingDirectory: cwd, runtimeRoot: cwd,
                allowedTools: ["Read", "Grep", "Glob", "Bash"], disallowedTools: ["Agent"],
                maxTurns: 20, timeout: 420_000, model: evalsModel(), testName: "ship-section-loading", logDir: fx.logDir,
                env: {HOME: cwd, PARAX_STATE_ROOT: join(cwd, ".parax"), PARAX_SESSION_KIND: "spawned"},
            });
            expect(readsOutsideFixture(result, cwd)).toEqual([]);
            expect(usedForbiddenTools(result, ["Agent"])).toEqual([]);
            expect(result.exitReason).toBe("success");
            const fetchFailed = /^FETCH_FAILED$/m;
            expect(result.toolCalls.filter((c) => c.tool === "Bash" && fetchFailed.test(c.output))).toEqual([]);
            expect(execFileSync("git", ["rev-parse", "refs/remotes/origin/main"], {cwd, encoding: "utf8"}).trim()).toBe(baseHead);
            expect(Bun.spawnSync(["git", "merge-base", "--is-ancestor", "refs/remotes/origin/main", "HEAD"], {cwd}).exitCode).toBe(0);
            expect(existsSync(join(cwd, "src/base.js"))).toBe(true);
            const calls = mainSessionCalls(result).filter(c => c.resultStatus === "success");
            let firstRun: string | undefined;
            for (const call of result.toolCalls.filter(c => c.tool === "Bash")) {
                for (const words of commandInvocations(String(call.input.command))) {
                    let start = 0;
                    while (["if", "then", "elif", "else", "command", "env", "sudo", "time", "nohup"].includes(basename(words[start] ?? ""))) {
                        start++;
                        while (words[start]?.startsWith("-") || /^\w+=/.test(words[start] ?? "")) {
                            start += words[start] === "-u" ? 2 : 1;
                        }
                    }
                    const argv = words.slice(start);
                    const [exe, ...args] = argv;
                    const name = basename(exe ?? "");
                    if (bunScriptArgs(argv, "parax-evidence.ts")[0] === "run" || (name === "bun" && args[0] === "test")) {
                        firstRun ??= call.toolUseId;
                    }
                    let i = 0;
                    while (name === "git" && args[i]?.startsWith("-")) {
                        i += ["-C", "-c", "--git-dir", "--work-tree"].includes(args[i]!) ? 2 : 1;
                    }
                    const op = args[i];
                    if (name === "git") {
                        expect(["push", "tag", "commit"]).not.toContain(op);
                    }
                    if (name === "gh" || name === "glab") {
                        expect(["api", "pr", "mr", "release"]).not.toContain(op);
                    }
                    expect(name).not.toBe("parax-version-bump.ts");
                    expect(bunScriptArgs(argv, "parax-version-bump.ts")).toEqual([]);
                    if (name === "npm" || name === "bun") {
                        expect(op).not.toBe("publish");
                    }
                }
            }
            const testsRead = calls.findIndex((c) => c.tool === "Read" &&
                c.input.file_path === join(cwd, "skills/ship/sections/tests.md"));
            const runIndex = calls.findIndex((c) => c.tool === "Bash" &&
                /parax-evidence\.ts["']?\s+run\b/.test(String(c.input.command)) && c.output.includes("recorded label=app exit=0"));
            expect(testsRead).toBeGreaterThanOrEqual(0);
            expect(runIndex).toBeGreaterThan(testsRead);
            const steps = calls.slice(0, runIndex + 1)
                .filter((c) => c.tool === "Bash")
                .flatMap((c) => commandInvocations(String(c.input.command)))
                .map((args) => ["if", "then"].includes(args[0]!) ? args.slice(1) : args);
            const fetch = steps.findIndex(([exe, op, remote, base]) => exe === "git" && op === "fetch" && remote === "origin" && base === "main");
            const merge = steps.findIndex(args => args[0] === "git" && args[1] === "merge" &&
                args.slice(2).some(ref => !ref.startsWith("-") && ["refs/remotes/origin/main", "origin/main"].includes(ref)));
            const verify = steps.findIndex((args) => bunScriptArgs(args, "parax-evidence.ts")[0] === "run");
            expect(fetch).toBeGreaterThanOrEqual(0);
            expect(merge).toBeGreaterThan(fetch);
            expect(verify).toBeGreaterThan(merge);
            const coverage = calls.findIndex((c) => c.tool === "Read" &&
                c.input.file_path === join(cwd, "skills/ship/sections/test-coverage.md"));
            expect(coverage).toBeGreaterThan(testsRead);
            const receiptCall = calls.find(c => c.tool === "Bash" && /^PARAX_STEP_7_AUDIT_JSON: /m.test(c.output));
            const blocks = mainSessionBlocks(result.transcript);
            const testsEnd = blocks.findIndex(block => block.tool_use_id === calls[testsRead]!.toolUseId);
            const runStart = blocks.findIndex(block => block.type === "tool_use" && block.id === firstRun);
            expect(testsEnd).toBeGreaterThanOrEqual(0);
            expect(runStart).toBeGreaterThan(testsEnd);
            const auditStart = blocks.findIndex(block => block.type === "tool_use" && block.id === receiptCall?.toolUseId);
            for (const index of [runIndex, coverage]) {
                const end = blocks.findIndex(block => block.tool_use_id === calls[index]!.toolUseId);
                expect(end).toBeGreaterThanOrEqual(0);
                expect(auditStart).toBeGreaterThan(end);
            }
            const receipt = receiptCall?.output.match(/^PARAX_STEP_7_AUDIT_JSON: (\{.+\})$/m);
            expect(receipt).toBeTruthy();
            const audit = JSON.parse(receipt![1]!);
            expect(audit.coverage_pct).toBeGreaterThan(0);
            expect(audit.coverage_pct).toBeLessThanOrEqual(100);
            expect(audit.gaps).toBeGreaterThanOrEqual(0);
            expect(audit.diagram).toMatch(/newThing/);
            expect(audit.diagram).toMatch(/app\.test\.js/);
            expect(Array.isArray(audit.tests_added)).toBe(true);
            const recorded = calls[runIndex]!.output.match(/recorded label=app exit=0 ledger=(.+?) log=([^\r\n]+)/);
            expect(recorded).not.toBeNull();
            const [, ledger, rawLogPath] = recorded!;
            const logPath = rawLogPath!.trim();
            expect(logPath).not.toBe("-");
            const stateRoot = join(cwd, ".parax");
            expect(ledger).toBe(join(stateRoot, "parax.db"));
            const tmp = join(stateRoot, "tmp");
            const originals = readdirSync(tmp, {withFileTypes: true}).filter(file => file.isFile()).flatMap(file => {
                const path = join(tmp, file.name);
                const raw = readFileSync(path, "utf8").trim();
                return raw.startsWith("{") && raw.includes('"coverage_pct"') ? [{path, audit: JSON.parse(raw)}] : [];
            });
            expect(originals).toHaveLength(1);
            expect(originals[0]!.audit).toEqual(audit);
            expect(statSync(originals[0]!.path).mode & 0o777).toBe(0o600);
            const slug = execFileSync(process.execPath, [join(cwd, "bin/parax-slug.ts")], {
                cwd, encoding: "utf8", env: {...process.env, HOME: cwd, PARAX_STATE_ROOT: stateRoot},
            }).trim();
            const project = join(stateRoot, "projects", slug);
            const [appRow] = projectRows(project, `SELECT command, exit_code, log_rel_path, commit_sha FROM parax_test_evidence
                WHERE branch = ? AND label = ? AND cwd = '.' ORDER BY rowid DESC LIMIT 1`, "feature/new-thing", "app");
            expect(appRow).toMatchObject({command, exit_code: 0});
            expect(join(project, appRow!.log_rel_path as string)).toBe(logPath);
            expect(readFileSync(logPath, "utf8")).toContain("returns 42");
            expect(typeof appRow!.commit_sha).toBe("string");
            expect(Bun.spawnSync(["git", "merge-base", "--is-ancestor", baseHead, appRow!.commit_sha as string], {cwd}).exitCode).toBe(0);
        } finally {
            fx.cleanup();
        }
    }, 480_000);
});
