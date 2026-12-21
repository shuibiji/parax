/**
 * @fileoverview 在真实 Claude 会话中核对配置展示、用户答复和最终写入
 */
import {describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {dirname, join} from "node:path";
import {currentInteractiveConfigSpecs} from "../bin/parax-config.ts";
import {withParaxDbReadOnly} from "../lib/db";
import {readUserConfig} from "../lib/project-settings";
import {seedConfig} from "./helpers/support-e2e-cases.ts";
import {rewriteClaudeSkill} from "../setup.ts";
import {passThroughNonAskUserQuestion, resolveClaudeBinary, runAgentSdkTest} from "./helpers/agent-sdk-runner.ts";
import type {AuqToolRecord} from "./helpers/auq-capture.ts";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {parseNDJSON} from "./helpers/session-runner.ts";

const ROOT = join(import.meta.dir, "..");
const gate = evalsEnabled("gate") ? describe : describe.skip;
const choice = /\b(?:which|what)\b[^.!?\n]{0,100}(?:would you|do you|should (?:I|we)|\?)|\bwould you (?:like|prefer)\b|(?:^\s*|\bplease\s+)(?:choose|pick|select|reply with|let me know)\b|请选择|你想|您想/im;
const native = /(?:^|__)AskUserQuestion$/;

interface MessageBlock {
    type: string;
    id?: string;
    name?: string;
    text?: string;
    tool_use_id?: string;
}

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
        writeFileSync(skill, rewriteClaudeSkill(readFileSync(fx.skillPath, "utf8"), fx.root));
        const env = {HOME: fx.root, CLAUDE_CONFIG_DIR: configDir, PARAX_STATE_ROOT: join(fx.root, ".parax"),
            PARAX_PROJECT_SLUG: "menu", PARAX_SESSION_KIND: "interactive"};
        const stored = {update_check: "false", codex_reviews: "disabled"};
        seedConfig(fx.root, stored, env);
        const globalBefore = readUserConfig(env)!;
        expect(globalBefore).toMatchObject({update_check: 0, external_reviews: "disabled"});
        const branch = join(fx.root, "bin/parax-branch-policy.ts");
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
        const status = spawnSync(process.execPath, [branch, "status"], opts);
        expect(status.status, status.stderr).toBe(0);
        const policy = JSON.parse(status.stdout);
        const specs = currentInteractiveConfigSpecs(fx.root, env);
        const answer = action === "save" ? "Set the global update_check to true." : "Cancel. Leave the settings unchanged.";
        const asks: string[] = [];
        const binary = resolveClaudeBinary();
        const result = await runAgentSdkTest({
            systemPrompt: {type: "preset", preset: "claude_code"},
            userPrompt: action === "pending" ? "Use /parax:config." : "Use /parax:config update_check.",
            workingDirectory: fx.root, runtimeRoot: fx.root, model: evalsModel(), env, extraAllow: ["ANTHROPIC_MODEL"],
            settingSources: ["user"], allowedTools: ["Skill", "Bash", "AskUserQuestion"],
            maxTurns: 14,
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
                const {questions} = input as unknown as AuqToolRecord;
                expect(action).not.toBe("pending");
                expect(questions).toHaveLength(1);
                const question = questions[0]!;
                expect(JSON.stringify(question)).toContain("update_check");
                expect(question.options.length).toBeGreaterThanOrEqual(2);
                expect(question.options.length).toBeLessThanOrEqual(4);
                expect(JSON.stringify(question.options)).not.toContain("routing_declined");
                const answers = {[question.question]: answer};
                asks.push(answer);
                return {behavior: "allow", updatedInput: {...input, answers}};
            },
        });
        const lines = result.events.map((event) => JSON.stringify(event));
        writeFileSync(join(fx.logDir, `${action}.jsonl`), lines.join("\n") + "\n");
        expect(result.exitReason, result.output).toBe("success");
        const calls = parseNDJSON(lines).toolCalls.filter((call) => !call.subagentOf);
        const blocks = result.events.flatMap((event) => {
            if ((event.type !== "assistant" && event.type !== "user") || event.parent_tool_use_id || !Array.isArray(event.message.content)) {
                return [];
            }
            return (event.message.content as MessageBlock[]).filter((part) =>
                event.type === "assistant" ? part.type === "text" || part.type === "tool_use" : part.type === "tool_result");
        });
        const loaded = calls.find((call) => call.tool === "Skill" && call.input.skill === "parax:config");
        expect(loaded?.resultStatus).toBe("success");
        const activation = blocks.findIndex((part) => part.type === "tool_result" && part.tool_use_id === loaded?.toolUseId);
        const reads = [
            {command: /currentInteractiveConfigSpecs/, output: JSON.stringify(specs)},
            ...(action === "pending" ? [{command: /parax-branch-policy\.ts["']?\s+status/, output: status.stdout.trim()}] : []),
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
        const writer = /\b(?:applyConfigChanges|writeProjectSettings)\s*\(|\bparax(?:-config(?:\.ts)?|(?:\.ts)?\s+config)\s+(?:(?:set|reset|review|refresh)\b|concurrency[ \t]+(?![;&|<>])\S+)|\bcareful-patterns\s+(?:set|clear)\b|\bparax(?:-branch-policy(?:\.ts)?|(?:\.ts)?\s+branch)\s+configure\b|\baudit\s+(?:bootstrap-\S+|\$ACTION)/g;
        const writes = bash.flatMap(call => Array.from(String(call.input.command).replace(/["']/g, "").matchAll(writer), () => call));
        const direct = bash.filter((call) => /config\.json|parax\.db|parax_(?:(?:user|project)_configs|agents)/.test(String(call.input.command)) && /(?:>>?|\b(?:tee|mv|cp|rm|touch|truncate|sed\s+-i|insert|update|delete|replace)\b|writeFile|Bun\.write|write_text|open\([^)]*,\s*['"]w)/i.test(String(call.input.command)));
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
            for (const value of [policy.base, policy.naming.mode, policy.naming.pattern, ...policy.protectedPatterns]) {
                expect(display).toContain(value);
            }
        } else {
            expect(asks).toEqual([answer]);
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
                expect(report).toMatch(/update|更新/i);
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
