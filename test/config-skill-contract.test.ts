/**
 * @fileoverview 从三种宿主的配置入口提取命令，核对真实读写和工作树边界
 */
import {afterEach, describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {withParaxDbReadOnly} from "../lib/db";
import {localBranches} from "../lib/safety/branch-guard.ts";
import {slugCacheKey} from "../lib/config/settings.ts";
import type {ConfigMenuSpec} from "../lib/config/menu.ts";
import {claudeRuntimePaths} from "../scripts/host-docs.ts";
import {agySkillText, codexSkillPath} from "./helpers/generated-host-products.ts";

const ROOT = join(import.meta.dir, "..");
const roots: string[] = [];

const HOSTS = ["claude", "codex", "agy"] as const;
// 预期顺序独立于运行时清单
const ITEMS = [
    ["routing_declined", "global", "set", "false", "true|false"],
    ["branch_naming_default", "global", "set", "ask", "ask|smart"],
    ["update_check", "global", "set", "true", "true|false"],
    ["api_recovery_enabled", "global", "set", "true", "true|false"],
    ["external_reviews", "global", "set", "enabled", "enabled|disabled"],
    ["skip_eng_review", "global", "set", "false", "true|false"],
    ["global.careful_patterns", "global", "careful-patterns", "0", "replace|clear"],
    ["max_concurrency", "global", "concurrency", "4", "1|2|4|8"],
    ["review codex", "routes", "review", "codex → claude: model follow, effort follow", "claude|agy|--reset"],
    ["review claude", "routes", "review", "claude → codex: model follow, effort follow", "codex|agy|--reset"],
    ["review agy", "routes", "review", "agy → codex: model follow, effort follow", "codex|claude|--reset"],
    ["base_branch", "project", "branch configure", "auto", "local|custom|auto"],
    ["branch_naming_mode", "project", "branch configure", "ask", "ask|smart|inherit"],
    ["branch_naming_pattern", "project", "branch configure", "none", "replace|clear"],
    ["protected_branches", "project", "branch configure", "[]", "names/globs|clear"],
    ["no_test_bootstrap", "project", "audit", "false", "true|false"],
    ["project.careful_patterns", "project", "careful-patterns", "0", "replace|clear"],
    ["monitor_enabled", "global", "set", "false", "true|false"],
];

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
function fixture(host: typeof HOSTS[number]) {
    const root = mkdtempSync(join(tmpdir(), "parax config "));
    roots.push(root);
    const runtime = join(root, ".parax", "runtimes", host);
    const calls = join(root, "branch.jsonl");
    const repo = join(root, "project");
    const cwd = join(repo, "src");
    const state = join(root, "state");
    mkdirSync(cwd, {recursive: true});
    mkdirSync(join(runtime, "bin"), {recursive: true});
    symlinkSync(join(ROOT, "lib"), join(runtime, "lib"), "dir");
    symlinkSync(join(ROOT, "bin/parax-config.ts"), join(runtime, "bin/parax-config.ts"));
    writeFileSync(join(runtime, "bin/parax-branch-guard.ts"), `
import {appendFileSync, readFileSync} from "node:fs";
import {spawnSync} from "node:child_process";
if (import.meta.main) {
    const args = process.argv.slice(2);
    const input = readFileSync(0, "utf8");
    appendFileSync(${JSON.stringify(calls)}, JSON.stringify({cwd: process.cwd(), args, input}) + "\\n");
    const proc = spawnSync(process.execPath, [${JSON.stringify(join(ROOT, "bin/parax-branch-guard.ts"))}, ...args], {input, stdio: ["pipe", "inherit", "inherit"]});
    process.exit(proc.status ?? 1);
}
`);
    symlinkSync(join(ROOT, "bin/parax-design.ts"), join(runtime, "bin/parax-design.ts"));
    let product;
    if (host === "claude") {
        product = claudeRuntimePaths(readFileSync(join(ROOT, "skills/config/SKILL.md"), "utf8"), runtime);
    } else if (host === "codex") {
        product = readFileSync(codexSkillPath("config"), "utf8");
    } else {
        product = agySkillText("config");
    }
    // 宿主命令只用夹具提供的版本和模型清单
    writeFileSync(join(root, "claude"), "#!/bin/sh\nexit 1\n", {mode: 0o755});
    writeFileSync(join(root, "fetch.js"), 'globalThis.fetch = async () => Response.json({data:[{id:"remote"}]});');
    writeFileSync(join(root, "bun"), `#!/bin/sh\nexec "${process.execPath}" --preload "$HOME/fetch.js" "$@"\n`, {mode: 0o755});
    writeFileSync(join(root, "agy"), '#!/bin/sh\n[ "$1" = models ] || exit 1\necho orchestrator\n', {mode: 0o755});
    writeFileSync(join(root, "codex"), '#!/bin/sh\n[ "$1" = --version ] || exit 1\necho 1.2.3\n', {mode: 0o755});
    const env = {HOME: root, PARAX_STATE_ROOT: state, SLUG: "stale", TMPDIR: root, PATH: `${root}:${process.env.PATH}`, LC_ALL: "C", GIT_CEILING_DIRECTORIES: root};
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
            cwd: directory, env: {...env, PATCH: patch, ACTION: args[0], PROJECT: args[1]}, encoding: "utf8", input: "",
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
    test("all hosts distinguish direct, single-question and display-only requests without a preamble", () => {
        const template = readFileSync(join(ROOT, "skills/config/SKILL.md.tmpl"), "utf8");
        expect(template.match(/\{\{[A-Z_]+\}\}/g)).toBeNull();
        const entries = {claude: "/parax:config", codex: "$parax-config", agy: "/parax-config"};
        for (const host of HOSTS) {
            const {product} = fixture(host);
            expect(product).not.toContain("## Preamble");
            expect(product).toContain(`# ${entries[host]}`);
            expect(product).toContain(`  [Global] 1..8, 18. monitor_enabled (default false; auto-open parax monitor for managed tasks where supported; manual use stays available)
  [Routes] 9..11
  [Project] 12..17`);
            for (const phrase of ["Full command: run directly, no popup", "exactly one unambiguous allowed action", "Never eval user text",
                "Write once, never retry", "ask exactly one native question", "AskUserQuestion (including MCP, max four options) on Claude",
                "`request_user_input` on Codex", "`ask_question` on AGY", "1/2/4/8 plus built-in Other", "no follow-up",
                "absent, over capacity, unsupported or definitely not shown, list all choices once in text and wait",
                "delivery is uncertain, wait without repeating", "No arguments: zero popups", "Show all 18 rows in this order",
                "Use each bracketed heading on its own line:", "show 1..11 and 18 normally", "cover seven keys",
                "Reply with `<number|key> <value>`", "or just `<number|key>`", "`PARAX_SESSION_KIND=spawned` or view-only sessions, display only",
                "Never write on cancellation, ambiguity, no answer, incomplete input or prohibited writes", "never infer scope",
                "preserve the other field", "never built-ins or status", "Autoplan still runs engineering review."]) {
                expect(product).toContain(phrase);
            }
        }
    });

    test("a failed local branch query reports Git's error instead of returning an empty list", () => {
        const {root} = fixture("claude");
        const git = spawnSync("git", ["for-each-ref", "--format=%(refname:lstrip=2)", "refs/heads"], {cwd: root, encoding: "utf8"});
        expect(git.status).toBe(128);
        expect(() => localBranches(root)).toThrow(git.stderr.trimEnd());
    });

    test.each([...HOSTS])(
        "%s displays read-only menu inputs and preserves global command results", (host) => {
            const fx = fixture(host);
            const menu = block(fx.product, "currentConfigMenuSpecs");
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
            const specs: ConfigMenuSpec[] = JSON.parse(cold.stdout);
            expect(specs.map(spec => [spec.number, spec.key, spec.scope, spec.action, spec.current, spec.values.join("|")]))
                .toEqual(ITEMS.map((row, index) => [index + 1, ...row]));
            expect(specs.slice(0, 6).map(spec => spec.source)).toEqual(Array(6).fill("default"));
            expect(specs.slice(11, 17).map(spec => spec.source)).toEqual(["auto", "follow global", "unset",
                "built-in (main, master, develop, developer, uat, test) + extra", "default", "built-in + global + project"]);
            const outside: ConfigMenuSpec[] = JSON.parse(fx.run(menu, fx.root).stdout);
            expect(specs[17]).toMatchObject({number: 18, key: "monitor_enabled", scope: "global", source: "default"});
            expect(outside.slice(17)).toEqual([specs[17]!]);
            expect(outside.slice(0, 11)).toEqual(specs.slice(0, 11));
            expect(outside.slice(11, 17).map(spec => spec.source)).toEqual(Array(6).fill("requires a Git working tree"));
            const listed = JSON.parse(global("list").stdout) as Array<{key: string; value: string; source: string}>;
            expect(listed).toHaveLength(7);
            expect(listed[6]).toEqual({key: "monitor_enabled", value: "false", source: "default"});
            expect(listed.map(({source}) => source)).toEqual(Array(7).fill("default"));
            expect(JSON.parse(global("defaults").stdout)).toEqual(listed.map(({key, value}) => ({key, value})));
            const routing = "routing_declined";
            expect(specs[0]?.key).toBe(routing);
            expect(global("get", [routing]).stdout).toBe("false");
            expect(global("is-set", [routing]).stdout).toBe("false");
            expect(existsSync(fx.state)).toBe(false);

            expect(global("careful-patterns", ["get", "--global"]).stdout).toBe("");
            expect(global("concurrency").stdout).toBe("4");
            expect(JSON.parse(global("show", ["--agent", "codex", "--json"]).stdout).settings).toEqual(listed);
            expect(existsSync(fx.state)).toBe(false);
            expect(global("review", ["claude", "agy"]).stdout).toBe("");
            expect(global("refresh", ["claude"], 1).stderr).toContain("No API credentials");
            expect(global("review", ["codex", "claude", "custom"], 1).stderr).toContain("config refresh claude");
            mkdirSync(join(fx.root, ".claude"), {recursive: true});
            writeFileSync(join(fx.root, ".claude/settings.json"), JSON.stringify({env: {ANTHROPIC_API_KEY: "fixture"}}));
            expect(JSON.parse(global("refresh", ["claude"]).stdout)[0]).toMatchObject({agent: "claude", models: {added: 1}});
            const shown = JSON.parse(global("show", ["--agent", "claude", "--json"]).stdout);
            expect(shown.tools[0].models).toEqual([{code: "remote", name: "remote", recommended: true, effort_fixed: 0, efforts: []}]);
            expect(global("review", ["codex", "claude", "remote", "high"], 1).stderr).toContain("Unknown effort");
            expect(global("review", ["codex", "claude", "remote"]).stdout).toBe("");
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
            specs[2] = {...specs[2]!, current: "false", source: "set"};
            specs[7] = {...specs[7]!, current: "5", source: "custom"};
            specs[8] = {...specs[8]!, current: "codex → claude: model manual remote, effort follow"};
            specs[9] = {...specs[9]!, current: "claude → agy: model follow, effort follow", source: "custom target"};
            expect(JSON.parse(read.stdout)).toEqual(specs);
            expect(account()).toEqual(original);
            const bad = `invalid 'quoted' * $(touch unexpected)`;
            expect(global("get", [bad], 1).stderr).toContain(`unknown key "${bad}"`);
            expect(global("set", [routing, bad], 1).stderr).toContain(`illegal value "${bad}"`);
            expect(account()).toEqual(original);
            expect(existsSync(join(fx.root, "unexpected"))).toBe(false);
            expect(global("set", [routing, "true", "ignored extra"]).stdout).toBe("");
            expect(global("get", [routing]).stdout).toBe("true");
            expect(global("is-set", [routing]).stdout).toBe("true");
            expect(account(`routing_declined, branch_naming_default, update_check, api_recovery_enabled,
                external_reviews, skip_eng_review, careful_patterns`)).toEqual({
                routing_declined: 1, branch_naming_default: "ask", update_check: 0, api_recovery_enabled: 1,
                external_reviews: "enabled", skip_eng_review: 0, careful_patterns: "",
            });
            expect(global("reset", [routing]).stdout).toBe("");
            expect(global("get", [routing]).stdout).toBe("false");
            expect(global("is-set", [routing]).stdout).toBe("false");
        },
    );

    test("a broken GIT_DIR reports the Git error and preserves non-project rows", () => {
        const fx = fixture("claude");
        const menu = block(fx.product, "currentConfigMenuSpecs");
        const rows: ConfigMenuSpec[] = JSON.parse(fx.run(`export GIT_DIR="$HOME/missing"\n${menu}`).stdout);
        const normal = JSON.parse(fx.run(menu).stdout);
        expect(rows.slice(0, 11)).toEqual(normal.slice(0, 11));
        expect(rows.slice(17)).toEqual([normal[17]]);
        expect(rows[17]).toMatchObject({number: 18, scope: "global", key: "monitor_enabled", source: "default"});
        expect(rows.slice(11, 17).map(item => item.source)).toEqual(Array(6).fill(`fatal: not a git repository: '${fx.root}/missing'`));
    });

    test.each([...HOSTS])("%s uses the configuration default root for bootstrap when the state root is empty", host => {
        const fx = fixture(host);
        const menu = `export PARAX_STATE_ROOT=""\n${block(fx.product, "currentConfigMenuSpecs")}`;
        const audit = `export PARAX_STATE_ROOT=""\n${block(fx.product, "parax-design.ts")}`;
        const {slug} = JSON.parse(fx.run(menu).stdout)[15];
        const result = fx.run(audit, fx.cwd, ["bootstrap-decline", slug]);
        expect(result.status, result.stderr).toBe(0);
        expect(JSON.parse(fx.run(menu).stdout)[15]).toMatchObject({slug, current: "true"});
        expect(existsSync(join(fx.root, ".parax/parax.db"))).toBe(true);
        expect(existsSync(fx.state)).toBe(false);
    });

    test.each([...HOSTS])("%s uses the menu slug for bootstrap and loads branches only on demand", (host) => {
        const fx = fixture(host);
        const menu = block(fx.product, "currentConfigMenuSpecs");
        const audit = block(fx.product, "parax-design.ts");
        const branches = block(fx.product, "localBranches");
        const slug = JSON.parse(fx.run(menu).stdout)[15].slug;
        expect(slug).toBe("fixtures-project");
        expect(fx.run(audit, fx.root, ["bootstrap-decline", slug]).status).toBe(128);
        expect(fx.run(branches, fx.root).status).toBe(128);
        expect(JSON.parse(fx.run(branches).stdout)).toEqual([]);
        expect(existsSync(fx.state)).toBe(false);
        for (const [action, current] of [["bootstrap-decline", "true"], ["bootstrap-clear", "false"]] as const) {
            const result = fx.run(audit, fx.cwd, [action, slug]);
            expect(result.status, result.stderr).toBe(0);
            expect(JSON.parse(result.stdout)).toEqual({declined: current === "true"});
            expect(JSON.parse(fx.run(menu).stdout)[15]).toMatchObject({slug, current});
        }
    });

    test.each([...HOSTS] as const)(
        "%s guards the project writer and returns the applied patch", (host) => {
            const fx = fixture(host);
            const configure = block(fx.product, 'parax-branch-guard.ts" configure');
            const status = block(fx.product, 'parax-branch-guard.ts" status');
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
            const cache = join(fx.state, "slug-cache", slugCacheKey(fx.cwd));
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
