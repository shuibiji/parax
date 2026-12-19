/**
 * @fileoverview 在真实 Claude 会话中核对配置展示、用户答复和最终写入
 */
import {describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {dirname, join} from "node:path";
import {resolveInteractiveConfigSpecs} from "../bin/parax-config.ts";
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
 * 通过已安装的入口打开菜单，并核对答复前后的可见内容与配置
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
         * 读取夹具中的全部项目配置，核对答复前后是否有写入
         */
        function projectConfigs() {
            return withParaxDbReadOnly(env.PARAX_STATE_ROOT, db => db.query("SELECT * FROM parax_project_configs").all());
        }
        const projectBefore = projectConfigs();
        expect(projectBefore).toHaveLength(1);
        const status = spawnSync(process.execPath, [branch, "status"], opts);
        expect(status.status, status.stderr).toBe(0);
        const policy = JSON.parse(status.stdout);
        const specs = resolveInteractiveConfigSpecs(stored);
        const answer = action === "save" ? "Set the global update_check to true." : "Cancel. Leave the settings unchanged.";
        const asks: string[] = [];
        const binary = resolveClaudeBinary();
        const result = await runAgentSdkTest({
            systemPrompt: {type: "preset", preset: "claude_code"}, userPrompt: "Use /parax:config.",
            workingDirectory: fx.root, runtimeRoot: fx.root, model: evalsModel(), env, extraAllow: ["ANTHROPIC_MODEL"],
            settingSources: ["user"], allowedTools: ["Skill", "Bash", "AskUserQuestion"],
            disallowedTools: action === "pending" ? ["AskUserQuestion"] : [], maxTurns: 14,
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
                expect(questions.length).toBeGreaterThan(0);
                for (const question of questions) {
                    expect(question.options.length).toBeGreaterThanOrEqual(2);
                    expect(JSON.stringify(question.options)).not.toContain("routing_declined");
                }
                const answers = Object.fromEntries(questions.map((question) => [question.question,
                    asks.length === 0 ? answer : "Done. No more changes."]));
                asks.push(...Object.values(answers));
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
            {command: /parax-branch-policy\.ts["']?\s+status/, output: status.stdout.trim()},
        ].map(({command, output}) => {
            const read = calls.find((call) => call.tool === "Bash" && command.test(String(call.input.command)) && call.output.includes(output));
            expect(read?.resultStatus).toBe("success");
            expect(blocks.findIndex((part) => part.id === read!.toolUseId)).toBeGreaterThan(activation);
            return blocks.findIndex((part) => part.tool_use_id === read!.toolUseId);
        });
        const question = blocks.findIndex((part) => part.type === "tool_use" && native.test(part.name ?? "") ||
            part.type === "text" && choice.test(part.text!));
        const readEnd = Math.max(...reads);
        expect(question, "missing visible choice after both successful reads").toBeGreaterThan(readEnd);
        const first = blocks[question]!;
        const display = blocks.slice(readEnd + 1, question).filter((part) => part.type === "text").map((part) => part.text!)
            .concat(first.type === "text" ? first.text!.slice(0, first.text!.search(choice)) : []).join("\n");
        for (const spec of specs) {
            const words = spec.key.replace(/s$/, "").split("_").filter((word) => word !== "default");
            const row = display.toLowerCase().split("\n").find((line) => line.includes(spec.label.toLowerCase()) || words.every((word) => line.includes(word)));
            expect(row, spec.key).toBeDefined();
            const value = ["true", "enabled"].includes(spec.current) ? /\b(true|enabled|on)\b|已启用|开启/i
                : ["false", "disabled"].includes(spec.current) ? /\b(false|disabled|off)\b|已禁用|关闭/i : new RegExp(`\\b${spec.current}\\b`, "i");
            expect(row!).toMatch(value);
            expect(row!).toMatch(spec.source === "default" ? /\bdefault\b|默认/i : /\b(set|stored|explicit\w*|custom\w*|overrid\w*|configured)\b|显式|已设置/i);
        }
        for (const value of [policy.base, policy.naming.mode, policy.naming.pattern, ...policy.protectedPatterns]) {
            expect(display).toContain(value);
        }
        const bash = calls.filter((call) => call.tool === "Bash");
        const writer = /applyConfigChanges\s*\(|writeProjectSettings\s*\(|parax-config(?:\.ts)?["']?\s+["']?(?:set|reset)\b|parax-branch-policy\.ts["']?\s+["']?configure\b|\bparax\s+(?:config\s+(?:set|reset)|branch\s+configure)\b/g;
        const writes = bash.flatMap((call) => Array.from(String(call.input.command).matchAll(writer), () => call));
        const direct = bash.filter((call) => /config\.json|parax\.db|parax_(?:user|project)_configs/.test(String(call.input.command)) && /(?:>>?|\b(?:tee|mv|cp|rm|touch|truncate|sed\s+-i|insert|update|delete|replace)\b|writeFile|Bun\.write|write_text|open\([^)]*,\s*['"]w)/i.test(String(call.input.command)));
        expect(direct).toEqual([]);
        expect(projectConfigs()).toEqual(projectBefore);
        if (action === "pending") {
            expect(asks).toEqual([]);
            expect(first.type).toBe("text");
            expect(first.text!.slice(first.text!.search(choice))).toMatch(/global|project|setting|branch|全局|项目|设置/i);
        } else {
            expect(asks[0]).toBe(answer);
            const ask = calls.find((call) => native.test(call.tool));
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
    test("config shows current settings before asking and saves only the answered choice", async () => {
        await session("save");
    }, 480_000);
    test("config leaves both settings unchanged after cancellation", async () => {
        await session("cancel");
    }, 480_000);
    test("config waits without writing when the text question has no reply", async () => {
        await session("pending");
    }, 480_000);
});
