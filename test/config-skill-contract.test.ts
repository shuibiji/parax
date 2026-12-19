/**
 * @fileoverview 从两种宿主的配置入口提取命令，核对真实读写和工作树边界
 */
import {afterEach, describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {withParaxDbReadOnly} from "../lib/db";
import {resolveInteractiveConfigSpecs} from "../bin/parax-config.ts";
import {rewriteClaudeSkill} from "../setup.ts";
import {codexSkillPath} from "./helpers/generated-host-products.ts";

const ROOT = join(import.meta.dir, "..");
const roots: string[] = [];

/**
 * 找出包含指定调用的完整命令块
 * @param product 宿主生成的正文
 * @param marker 调用特征
 */
function block(product: string, marker: string): string {
    const matches = [...product.matchAll(/```bash\n([\s\S]*?)\n```/g)].filter((match) => match[1]!.includes(marker));
    expect(matches, marker).toHaveLength(1);
    return matches[0]![1]!;
}

/**
 * 准备带空格的安装目录，并记录项目命令收到的参数和输入
 * @param host 被测宿主
 */
function fixture(host: "claude" | "codex") {
    const root = mkdtempSync(join(tmpdir(), "parax config "));
    roots.push(root);
    const runtime = join(root, ".codex", "parax");
    const calls = join(root, "branch.jsonl");
    const repo = join(root, "project");
    const cwd = join(repo, "src");
    const state = join(root, ".parax");
    mkdirSync(cwd, {recursive: true});
    mkdirSync(join(runtime, "bin"), {recursive: true});
    symlinkSync(join(ROOT, "bin/parax-config.ts"), join(runtime, "bin/parax-config.ts"));
    writeFileSync(join(runtime, "bin/parax-branch-policy.ts"), `
import {appendFileSync, readFileSync} from "node:fs";
import {spawnSync} from "node:child_process";
const args = process.argv.slice(2);
const input = readFileSync(0, "utf8");
appendFileSync(${JSON.stringify(calls)}, JSON.stringify({cwd: process.cwd(), args, input}) + "\\n");
const proc = spawnSync(process.execPath, [${JSON.stringify(join(ROOT, "bin/parax-branch-policy.ts"))}, ...args], {input, stdio: ["pipe", "inherit", "inherit"]});
process.exit(proc.status ?? 1);
`);
    const product = host === "claude"
        ? rewriteClaudeSkill(readFileSync(join(ROOT, "skills/config/SKILL.md"), "utf8"), runtime)
        : readFileSync(codexSkillPath("config"), "utf8");
    // 宿主命令只用夹具提供的版本和模型清单
    writeFileSync(join(root, "agy"), '#!/bin/sh\n[ "$1" = models ] || exit 1\necho orchestrator\n', {mode: 0o755});
    writeFileSync(join(root, "codex"), '#!/bin/sh\n[ "$1" = --version ] || exit 1\necho 1.2.3\n', {mode: 0o755});
    const env = {HOME: root, TMPDIR: root, PATH: `${root}:${process.env.PATH}`, LC_ALL: "C", GIT_CEILING_DIRECTORIES: root};
    const init = spawnSync("git", ["init", "-q", "-b", "topic"], {cwd: repo, env, encoding: "utf8"});
    expect(init.status, init.stderr).toBe(0);
    const origin = spawnSync("git", ["remote", "add", "origin", join(root, "fixtures", "project.git")], {cwd: repo, env, encoding: "utf8"});
    expect(origin.status, origin.stderr).toBe(0);
    /**
     * 在指定工作目录执行正文原命令
     * @param script 正文命令
     * @param directory 调用者目录
     * @param args Shell 位置参数
     * @param patch 项目设置原文
     */
    function run(script: string, directory = cwd, args: string[] = [], patch = "") {
        return spawnSync("bash", ["-c", script, "config", ...args], {
            cwd: directory, env: {...env, PATCH: patch}, encoding: "utf8", input: "",
        });
    }
    return {root, cwd, state, calls, product, run};
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("session configuration entry", () => {
    test("both hosts render the native question, text fallback and no-write rules without a preamble", () => {
        const template = readFileSync(join(ROOT, "skills/config/SKILL.md.tmpl"), "utf8");
        expect(template.match(/\{\{[A-Z_]+\}\}/g)).toBeNull();
        expect(template).toContain("on AGY use `ask_question`");
        for (const host of ["claude", "codex"] as const) {
            const {product} = fixture(host);
            expect(product).not.toContain("## Preamble");
            expect(product).toContain(host === "claude" ? "AskUserQuestion" : "request_user_input");
            expect(product).toContain("In an interactive session, if the tool is absent or its call failed before showing the question, present the same choices in text and wait for the user's reply.");
            const stop = product.indexOf("If `PARAX_SESSION_KIND=spawned`, stop after displaying the settings.");
            expect(stop).toBeGreaterThan(-1);
            expect(product.indexOf("Otherwise, ask which setting and action")).toBeGreaterThan(stop);
            expect(product).toContain("In a spawned session, leave any missing choice pending without asking in chat or changing any settings.");
            expect(product).toMatch(/delivery is uncertain, leave it pending/i);
            expect(product).toMatch(/Cancellation, no answer, view-only, or an incomplete choice makes no change/i);
        }
    });

    test.each(["claude", "codex"] as const)(
        "%s displays read-only menu inputs and preserves global command results", (host) => {
            const fx = fixture(host);
            const menu = block(fx.product, "currentInteractiveConfigSpecs");
            const lines = block(fx.product, 'parax-config.ts" list').split("\n");
            /**
             * 在仓外执行指定的全局命令行
             * @param action 全局子命令
             * @param args 用户提供的参数
             * @param code 预期退出码
             */
            function global(action: string, args: string[] = [], code = 0) {
                const line = lines.find((value) => value.includes(`parax-config.ts" ${action} `));
                expect(line, action).toBeDefined();
                const result = fx.run(line!, fx.root, args);
                expect(result.status, result.stderr).toBe(code);
                return result;
            }
            const cold = fx.run(menu);
            expect(cold.status, cold.stderr).toBe(0);
            const specs = resolveInteractiveConfigSpecs({});
            expect(specs).toHaveLength(5);
            expect(JSON.parse(cold.stdout)).toEqual(specs);
            const listed = JSON.parse(global("list").stdout) as Array<{key: string; value: string; source: string}>;
            expect(listed).toHaveLength(6);
            expect(listed.map(({source}) => source)).toEqual(Array(6).fill("default"));
            expect(JSON.parse(global("defaults").stdout)).toEqual(listed.map(({key, value}) => ({key, value})));
            const hidden = "routing_declined";
            expect(specs.some(({key}) => key === hidden)).toBe(false);
            expect(global("get", [hidden]).stdout).toBe("false");
            expect(global("is-set", [hidden]).stdout).toBe("false");
            expect(existsSync(fx.state)).toBe(false);

            expect(global("careful-patterns", ["get", "--global"]).stdout).toBe("");
            expect(global("concurrency").stdout).toBe("4");
            expect(JSON.parse(global("show", ["--agent", "codex", "--json"]).stdout).settings).toEqual(listed);
            expect(existsSync(fx.state)).toBe(false);
            expect(global("review", ["claude", "agy"]).stdout).toBe("");
            expect(JSON.parse(global("refresh", ["claude"]).stdout)[0].agent).toBe("claude");
            expect(global("concurrency", ["5"]).stdout).toBe("");
            expect(global("concurrency").stdout).toBe("5");
            expect(global("set", ["update_check", "false"]).stdout).toBe("");
            /**
             * 读取夹具的唯一用户配置
             * @param columns 读取的配置列，默认保留整行供只读比对
             */
            function account(columns = "*") {
                return withParaxDbReadOnly(fx.state, (db) => db.query(`SELECT ${columns} FROM parax_user_configs`).get());
            }
            const original = account();
            const read = fx.run(menu);
            expect(read.status, read.stderr).toBe(0);
            expect(JSON.parse(read.stdout)).toEqual(resolveInteractiveConfigSpecs({update_check: "false"}));
            expect(account()).toEqual(original);
            const bad = `invalid 'quoted' * $(touch unexpected)`;
            expect(global("get", [bad], 1).stderr).toContain(`unknown key "${bad}"`);
            expect(global("set", [hidden, bad], 1).stderr).toContain(`illegal value "${bad}"`);
            expect(account()).toEqual(original);
            expect(existsSync(join(fx.root, "unexpected"))).toBe(false);
            expect(global("set", [hidden, "true", "ignored extra"]).stdout).toBe("");
            expect(global("get", [hidden]).stdout).toBe("true");
            expect(global("is-set", [hidden]).stdout).toBe("true");
            expect(account(`routing_declined, branch_naming_default, update_check, api_recovery_enabled,
                external_reviews, skip_eng_review, careful_patterns`)).toEqual({
                routing_declined: 1, branch_naming_default: "ask", update_check: 0, api_recovery_enabled: 1,
                external_reviews: "enabled", skip_eng_review: 0, careful_patterns: "",
            });
            expect(global("reset", [hidden]).stdout).toBe("");
            expect(global("get", [hidden]).stdout).toBe("false");
            expect(global("is-set", [hidden]).stdout).toBe("false");
        },
    );

    test.each(["claude", "codex"] as const)(
        "%s guards the project writer and returns the applied patch", (host) => {
            const fx = fixture(host);
            const configure = block(fx.product, 'parax-branch-policy.ts" configure');
            const status = block(fx.product, 'parax-branch-policy.ts" status');
            const settings = {base_branch: "trunk", protected_branches: [`release/* 'quoted' $(touch unexpected)`]};
            const patch = JSON.stringify(settings, null, 2) + "\n";
            const outside = fx.run(configure, fx.root, [], patch);
            expect(outside.status).not.toBe(0);
            expect(outside.stderr).toMatch(/not a git repository|require a Git working tree/i);
            expect(existsSync(fx.calls)).toBe(false);
            expect(existsSync(fx.state)).toBe(false);
            const cold = fx.run(status);
            expect(cold.status, cold.stderr).toBe(3);
            expect(JSON.parse(cold.stdout)).toMatchObject({current: "topic", base: null, protected: null, detached: false});
            expect(existsSync(fx.state)).toBe(false);
            const inside = fx.run(configure, fx.cwd, [], patch);
            expect(inside.status, inside.stderr).toBe(0);
            expect(readFileSync(fx.calls, "utf8").trim().split("\n").map((line) => JSON.parse(line))).toEqual([
                {cwd: fx.cwd, args: ["status"], input: ""}, {cwd: fx.cwd, args: ["configure"], input: patch},
            ]);
            const receipt = JSON.parse(inside.stdout);
            expect(receipt).toEqual({changed: true, path: join(fx.state, "parax.db"), settings: {version: 1, ...settings}});
            /**
             * 读取此次配置命令写入的项目行
             * @param columns 读取的配置列，默认保留整行供只读比对
             */
            function project(columns = "*") {
                return withParaxDbReadOnly(fx.state, (db) => db.query(`SELECT ${columns} FROM parax_project_configs`).get());
            }
            const saved = project();
            const columns = `base_branch, branch_naming_mode, branch_naming_pattern, protected_branches_json,
                careful_patterns, no_test_bootstrap`;
            const expected = {
                base_branch: "trunk", branch_naming_mode: null, branch_naming_pattern: null,
                protected_branches_json: JSON.stringify(settings.protected_branches), careful_patterns: "", no_test_bootstrap: 0,
            };
            expect(project(columns)).toEqual(expected);
            const key = process.platform === "win32" ? encodeURIComponent(fx.cwd.toLowerCase()) : fx.cwd.replaceAll("/", "_");
            const cache = join(fx.state, "slug-cache", key);
            writeFileSync(cache, "src");
            const effective = fx.run(status);
            expect(effective.status, effective.stderr).toBe(0);
            expect(JSON.parse(effective.stdout)).toMatchObject({base: "trunk", protectedPatterns: expect.arrayContaining(settings.protected_branches)});
            expect(project()).toEqual(saved);
            expect(readFileSync(cache, "utf8")).toBe("src");
            const same = fx.run(configure, fx.cwd, [], patch);
            expect(same.status, same.stderr).toBe(0);
            expect(JSON.parse(same.stdout)).toEqual({...receipt, changed: false});
            const invalid = fx.run(configure, fx.cwd, [], "{broken}");
            expect(invalid.status).toBe(2);
            expect(invalid.stderr).toContain("configure input is not valid JSON");
            const cleared = fx.run(configure, fx.cwd, [], '{"base_branch":null}');
            expect(cleared.status, cleared.stderr).toBe(0);
            const reset = JSON.parse(cleared.stdout);
            expect(reset).toEqual({changed: true, path: receipt.path, settings: {version: 1, protected_branches: settings.protected_branches}});
            expect(project(columns)).toEqual({...expected, base_branch: null});
            expect(existsSync(join(fx.cwd, "unexpected"))).toBe(false);
        },
    );
});
