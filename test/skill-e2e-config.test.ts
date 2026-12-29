/**
 * @fileoverview 在真实 Claude 会话中核对配置展示、用户答复和最终写入
 */
import {describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {basename, dirname, join} from "node:path";
import {currentConfigMenuSpecs} from "../lib/config/store.ts";
import {withParaxDbReadOnly} from "../lib/db";
import {readUserConfig} from "../lib/config/settings";
import {claudeRuntimePaths} from "../scripts/host-docs.ts";
import {passThroughNonAskUserQuestion, resolveClaudeBinary, runAgentSdkTest} from "./helpers/agent-sdk-runner.ts";
import type {AuqToolRecord} from "./helpers/auq-capture.ts";
import {seedConfig, evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {mainSessionBlocks} from "./helpers/transcript-analysis.ts";
import {commandInvocations} from "./helpers/command-file-operands.ts";
import {parseNDJSON} from "./helpers/session-runner.ts";

const ROOT = join(import.meta.dir, "..");
const gate = evalsEnabled("gate") ? describe : describe.skip;
const choice = /\b(?:which|what)\b[^.!?\n]{0,100}(?:would you|do you|should (?:I|we)|\?)|\bwould you (?:like|prefer)\b|(?:^\s*|\bplease\s+)(?:choose|pick|select|reply with|let me know)\b|请选择|你想|您想/im;
const native = /(?:^|__)AskUserQuestion$/;

/**
 * 核对空参清单和单项选择前后的配置
 * @param action 此次用户答复或保持待答的方式
 */
async function session(action: "save" | "cancel" | "pending") {
    const fx = setupSkillFixture({repoRoot: ROOT, skillName: "config", runtimePaths: ["bin", "lib"]});
    try {
        const configDir = join(fx.root, ".claude");
        const plugin = join(configDir, "skills/parax");
        const skill = join(plugin, "skills/config/SKILL.md");
        mkdirSync(dirname(skill), {recursive: true});
        mkdirSync(join(plugin, ".claude-plugin"));
        writeFileSync(join(plugin, ".claude-plugin/plugin.json"), '{"name":"parax","version":"1.0.0"}\n');
        writeFileSync(skill, claudeRuntimePaths(readFileSync(fx.skillPath, "utf8"), fx.root));
        const env = {HOME: fx.root, CLAUDE_CONFIG_DIR: configDir, PARAX_STATE_ROOT: join(fx.root, ".parax"),
            PARAX_PROJECT_SLUG: "menu", PARAX_SESSION_KIND: "interactive"};
        const stored = {update_check: "false", external_reviews: "disabled"};
        seedConfig(fx.root, stored, env);
        const globalBefore = readUserConfig(env)!;
        expect(globalBefore).toMatchObject({update_check: 0, external_reviews: "disabled"});
        const branch = join(fx.root, "bin/parax-branch-guard.ts");
        const opts = {cwd: fx.root, env: {...process.env, ...env}, encoding: "utf8" as const};
        const settings = {branch_naming: {mode: "smart", pattern: "work/{slug}"},
            base_branch: "release-base", protected_branches: ["deploy/*"]};
        const configure = spawnSync(process.execPath, [branch, "configure"], {...opts, input: JSON.stringify(settings)});
        expect(configure.status, configure.stderr).toBe(0);
        expect(JSON.parse(configure.stdout).settings).toEqual({version: 1, ...settings});
        /**
         * 核对答复前后的全部项目配置和复核路由
         */
        function projectAndRoutes() {
            return withParaxDbReadOnly(env.PARAX_STATE_ROOT, db => ({
                projects: db.query("SELECT * FROM parax_project_configs").all(),
                agents: db.query("SELECT * FROM parax_agents ORDER BY code").all(),
            }));
        }
        const before = projectAndRoutes();
        expect(before?.projects).toHaveLength(1);
        const status = action === "pending" ? spawnSync(process.execPath, [branch, "status"], opts) : null;
        if (status) {
            expect(status.status, status.stderr).toBe(0);
        }
        const specs = currentConfigMenuSpecs(fx.root, env);
        const answer = action === "save" ? "Set the global update_check to true." : "Cancel. Leave the settings unchanged.";
        const asks: AuqToolRecord[] = [];
        const binary = resolveClaudeBinary();
        const result = await runAgentSdkTest({
            systemPrompt: {type: "preset", preset: "claude_code"},
            userPrompt: action === "pending" ? "Use /parax:config." : "Use /parax:config update_check.",
            workingDirectory: fx.root, runtimeRoot: fx.root, model: evalsModel(), env,
            settingSources: ["user"], allowedTools: ["Skill", "Bash", "AskUserQuestion"],
            maxTurns: 14, maxRetries: 0, timeoutMs: 420_000,
            ...(binary ? {pathToClaudeCodeExecutable: binary} : {}),
            /**
             * 通过宿主提问传回本次用户选择
             * @param toolName 工具名称
             * @param input 工具入参
             */
            canUseTool: async (toolName, input) => {
                if (!native.test(toolName)) {
                    return passThroughNonAskUserQuestion(toolName, input);
                }
                const record = input as unknown as AuqToolRecord;
                asks.push(record);
                const question = record.questions[0];
                if (action === "pending" || !question || record.questions.length !== 1) {
                    return {behavior: "deny", message: "No setting selected."};
                }
                const answers = {[question.question]: answer};
                return {behavior: "allow", updatedInput: {...input, answers}};
            },
        });
        const lines = result.events.map((event) => JSON.stringify(event));
        writeFileSync(join(fx.logDir, `${action}.jsonl`), lines.join("\n") + "\n");
        expect(result.exitReason, result.output).toBe("success");
        const {transcript, toolCalls} = parseNDJSON(lines);
        const calls = toolCalls.filter((call) => !call.subagentOf);
        const blocks = mainSessionBlocks(transcript);
        const loaded = calls.find((call) => call.tool === "Skill" && call.input.skill === "parax:config");
        expect(loaded?.resultStatus).toBe("success");
        const activation = blocks.findIndex((part) => part.type === "tool_result" && part.tool_use_id === loaded?.toolUseId);
        const reads = [
            {command: /currentConfigMenuSpecs/, output: JSON.stringify(specs)},
            ...(status ? [{command: /parax-branch-guard\.ts["']?\s+status/, output: status.stdout.trim()}] : []),
        ].map(({command, output}) => {
            const read = calls.find((call) => call.tool === "Bash" && command.test(String(call.input.command)) && call.output.includes(output));
            expect(read?.resultStatus).toBe("success");
            expect(blocks.findIndex((part) => part.id === read!.toolUseId)).toBeGreaterThan(activation);
            return blocks.findIndex((part) => part.tool_use_id === read!.toolUseId);
        });
        const question = blocks.findIndex((part) => part.type === "tool_use" && native.test(part.name ?? "") ||
            part.type === "text" && choice.test(part.text!));
        const readEnd = Math.max(...reads);
        expect(question, "missing choice after reading the requested settings").toBeGreaterThan(readEnd);
        const first = blocks[question]!;
        const nativeCalls = calls.filter(call => native.test(call.tool));
        const bash = calls.filter((call) => call.tool === "Bash");
        const writes = bash.flatMap((call) => commandInvocations(String(call.input.command)).filter((argv) => {
            const [exe, ...args] = ["if", "then", "elif", "else"].includes(argv[0]!) ? argv.slice(1) : argv;
            const program = basename(exe ?? "");
            if (/^(?:echo|printf|cat|rg|grep)$/.test(program)) {
                return false;
            }
            const runtime = /^(bun|node)(?:\.exe)?$/.test(program);
            if (runtime && args.some((arg) => arg === "-e" || arg === "--eval")) {
                return args.some((arg) => /\b(?:applyConfigChanges|saveChanges|writeProjectSettings)\s*\(/.test(arg));
            }
            const index = runtime ? args.findIndex((arg) => !arg.startsWith("-")) : -1;
            const script = runtime ? basename(args[index] ?? "") : program;
            const [verb, value, extra] = args.slice(index + 1);
            const cli = /^parax(?:\.ts)?$/.test(script);
            const config = cli && verb === "config" ? [value, extra] : /^parax-config(?:\.ts)?$/.test(script) ? [verb, value] : [];
            return ["set", "reset", "review", "refresh"].includes(config[0] ?? "") || (config[0] === "concurrency" && !!config[1]) ||
                (/^parax-branch-guard(?:\.ts)?$/.test(script) && verb === "configure") || (cli && verb === "branch" && value === "configure") ||
                (verb === "careful-patterns" && (value === "set" || value === "clear")) ||
                (verb === "audit" && ["bootstrap-decline", "bootstrap-clear", "$ACTION"].includes(value ?? ""));
        }).map(() => call));
        const direct = bash.filter((call) => /parax\.db|parax_(?:(?:user|project)_configs|agents)/.test(String(call.input.command)) && /(?:>>?|\b(?:tee|mv|cp|rm|touch|truncate|sed\s+-i|insert|update|delete|replace)\b|writeFile|Bun\.write|write_text|open\([^)]*,\s*['"]w)/i.test(String(call.input.command)));
        expect(direct).toEqual([]);
        expect(projectAndRoutes()).toEqual(before);
        if (action === "pending") {
            expect(asks).toEqual([]);
            expect(nativeCalls).toHaveLength(0);
            expect(first.type).toBe("text");
            const offset = first.text!.search(choice);
            expect(first.text!.slice(offset)).toMatch(/reply with.*number\|key.*value.*or just.*number\|key.*options/i);
            const display = blocks.slice(readEnd + 1, question).filter(part => part.type === "text").map(part => part.text!)
                .concat(first.text!.slice(0, offset)).join("\n");
            expect(specs).toHaveLength(18);
            expect(specs[0]).toMatchObject({number: 1, key: "routing_declined"});
            expect(specs[17]).toMatchObject({number: 18, key: "monitor_enabled"});
            const rows = display.replaceAll("`", "").split("\n").map(line => line.trim());
            const displayOrder = [
                "[Global]", ...specs.slice(0, 8), specs[17]!,
                "[Routes]", ...specs.slice(8, 11),
                "[Project]", ...specs.slice(11, 17),
            ];
            expect(rows.filter((line) => /^\d+\.\s+[^|]+\|/.test(line)).map((line) => line.split(" | ")[0]))
                .toEqual(displayOrder.flatMap((item) => typeof item === "string" ? [] : [`${item.number}. ${item.key}`]));
            let previous = -1;
            for (const spec of displayOrder) {
                if (typeof spec === "string") {
                    const heading = rows.indexOf(spec);
                    expect(heading, spec).toBeGreaterThan(previous);
                    previous = heading;
                    continue;
                }
                const index = rows.findIndex(line => line.startsWith(`${spec.number}. ${spec.key} | `));
                expect(index, spec.key).toBeGreaterThan(previous);
                const [, current, source, ...options] = rows[index]!.split(" | ");
                expect(current).toBe(spec.current);
                expect(source).toBe(spec.source);
                for (const value of spec.values) {
                    expect(options.join(" | ")).toMatch(new RegExp(`(?<![\\w.-])${RegExp.escape(value)}(?![\\w.-])`));
                }
                previous = index;
            }
            const policy = JSON.parse(status!.stdout);
            for (const value of [policy.base, policy.naming.mode, policy.naming.pattern, ...policy.protectedPatterns]) {
                expect(display).toContain(value);
            }
        } else {
            expect(asks).toHaveLength(1);
            expect(asks[0]?.questions).toHaveLength(1);
            const prompt = asks[0]!.questions[0]!;
            const spec = specs.find((spec) => spec.key === "update_check")!;
            expect(prompt.question).toContain(spec.key);
            expect(prompt.question).toContain(spec.current);
            expect(prompt.question.toLowerCase()).toContain(spec.source.toLowerCase());
            expect(prompt.options.length).toBeGreaterThanOrEqual(2);
            expect(prompt.options.length).toBeLessThanOrEqual(4);
            const options = prompt.options.map(({label, description}) => `${label} ${description}`);
            expect(options.join(" ")).not.toContain("routing_declined");
            for (const action of [/\b(?:true|enable|on)\b/i, /\b(?:false|disable|off)\b/i, /reset|restore.*default/i]) {
                expect(options.some((option) => action.test(option))).toBe(true);
            }
            expect(nativeCalls).toHaveLength(1);
            const [ask] = nativeCalls;
            expect(first.id).toBe(ask!.toolUseId);
            expect(ask?.resultStatus).toBe("success");
            expect(ask?.output).toContain(answer);
            if (action === "save") {
                expect(writes).toHaveLength(1);
                expect(writes[0]!.resultStatus).toBe("success");
                expect(String(writes[0]!.input.command)).toMatch(/parax-config\.ts["']?\s+set\b/);
                const answered = blocks.findIndex((part) => part.tool_use_id === ask!.toolUseId);
                expect(blocks.findIndex((part) => part.id === writes[0]!.toolUseId)).toBeGreaterThan(answered);
                expect(readUserConfig(env)).toEqual({...globalBefore, update_check: 1, updated_at: expect.any(String)});
                const readback = spawnSync(process.execPath, [join(fx.root, "bin/parax-config.ts"), "get", "update_check"], {
                    cwd: fx.root, env: {...process.env, ...env}, encoding: "utf8",
                });
                expect(readback.status, readback.stderr).toBe(0);
                expect(readback.stdout).toBe("true");
                const saved = blocks.findIndex((part) => part.tool_use_id === writes[0]!.toolUseId);
                const report = blocks.slice(saved + 1).filter((part) => part.type === "text").map((part) => part.text).join("\n");
                expect(report).not.toMatch(/fail|unable|could not|did not|not (?:saved|updated|enabled)|unchanged|remains? (?:false|off|disabled)/i);
                expect(report).toMatch(/update_check/i);
                expect(report).toMatch(/\b(true|on|enabled)\b|已启用|开启/i);
                return;
            }
        }
        expect(writes).toEqual([]);
        expect(readUserConfig(env)).toEqual(globalBefore);
    } finally {
        fx.cleanup();
    }
}

gate("Claude configuration choices", () => {
    test("a bare update_check asks once and writes the answered setting once", async () => {
        await session("save");
    }, 480_000);
    test("config leaves both settings unchanged after cancellation", async () => {
        await session("cancel");
    }, 480_000);
    test("empty input lists all settings and waits for text without a native question", async () => {
        await session("pending");
    }, 480_000);
});
