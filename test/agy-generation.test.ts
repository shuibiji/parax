/**
 * @fileoverview 验证 AGY 插件成品、安装路径、分块边界和宿主调用检查
 */
import {afterEach, expect, test} from "bun:test";
import {mkdtempSync, readdirSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {getHostConfig} from "../hosts";
import {routingBlockForHost} from "../lib/platform/skill-routing-rules";
import {templateDirectories} from "../scripts/gen-llms-txt";
import {agyHooks, buildExternalSkill} from "../scripts/gen-skill-docs";

const root = join(import.meta.dir, "..");
const agy = getHostConfig("agy");
const names = templateDirectories(root);
const dirs: string[] = [];
const original = {...process.env};

afterEach(() => {
    for (const key of ["PARAX_AGY_INSTALL_RUNTIME_ROOT", "PARAX_AGY_INSTALL_SKILLS_ROOT"]) {
        if (original[key] === undefined) {
            delete process.env[key];
        } else {
            process.env[key] = original[key];
        }
    }
    for (const dir of dirs.splice(0)) {
        rmSync(dir, {recursive: true, force: true});
    }
});

/**
 * 在独立输出目录运行构建命令并保留真实诊断
 * @param host 目标宿主
 */
function build(host: string): string {
    const output = mkdtempSync(join(tmpdir(), "p208-"));
    dirs.push(output);
    const result = Bun.spawnSync([process.execPath, "scripts/gen-skill-docs.ts"], {
        cwd: root, env: {...process.env, PARAX_HOST: host, PARAX_GENERATED_ROOT: output},
    });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    return output;
}

/**
 * 核对磁盘文件的 UTF-8 字节数、行数和换行格式
 * @param path 文档路径
 */
function checkedFile(path: string): string {
    const text = readFileSync(path, "utf8");
    expect(text, path).not.toContain("\r");
    expect(text.endsWith("\n"), path).toBe(true);
    expect(text.split("\n").length - 1, path).toBeLessThanOrEqual(800);
    expect(Buffer.byteLength(text), path).toBeLessThanOrEqual(46_080);
    return text;
}

test("the complete installed AGY plugin passes strict native validation", () => {
    const runtime = join(tmpdir(), "runtime with spaces", "x".repeat(100));
    const skills = join(tmpdir(), "plugin with spaces", "skills");
    process.env.PARAX_AGY_INSTALL_RUNTIME_ROOT = runtime;
    process.env.PARAX_AGY_INSTALL_SKILLS_ROOT = skills;
    const output = build("agy");
    const plugin = join(output, agy.hostSubdir);
    const directory = join(plugin, "skills");
    expect(names).toHaveLength(29);
    expect(readdirSync(directory).sort()).toEqual(names.map((name) => `parax-${name}`).sort());
    expect(readFileSync(join(plugin, "rules/AGENTS.md"), "utf8")).toBe(`${routingBlockForHost("agy")}\n`);
    const hooks = JSON.parse(readFileSync(join(plugin, "hooks.json"), "utf8"));
    const prefix = runtime.replaceAll("\\", "/");
    const suffix = process.platform === "win32" ? ".cmd" : "";
    /**
     * 构造指向实际包装器的命令断言
     * @param hook 包装器名称
     */
    const command = (hook: string) => ({type: "command", command: `"${prefix}/hooks/agy/${hook}-hook${suffix}"`, timeout: 10});
    expect(hooks).toEqual({
        "parax-careful": {PreToolUse: [{matcher: "run_command", hooks: [command("careful")]}]},
        "parax-freeze": {PreToolUse: [{matcher: "write_file|edit_file", hooks: [command("freeze")]}]},
        "parax-question-fallback": {PostToolUse: [{matcher: "ask_question", hooks: [command("question-fallback")]}]},
        "parax-recovery": {Stop: [command("recovery")], SessionStart: [command("recovery")]},
    });
    const docs: string[] = [];
    for (const name of names) {
        const dir = join(directory, `parax-${name}`);
        const main = checkedFile(join(dir, "SKILL.md"));
        expect(main).toStartWith(`---\nname: parax-${name}\n`);
        expect(Buffer.byteLength(main.slice(main.indexOf("\n---\n") + 5))).toBeLessThanOrEqual(24_000);
        const parts = [...new Bun.Glob("references/part-*.md").scanSync(dir)].map(file => file.replaceAll("\\", "/")).sort();
        if (parts.length) {
            expect(main).toContain("in full, in order, before taking any action");
            expect([...main.matchAll(/\]\((references\/part-\d+\.md)\)/g)].map((match) => match[1])).toEqual(parts);
        }
        docs.push(main, ...parts.map((path) => checkedFile(join(dir, path))));
    }
    const complete = docs.join("\n");
    expect(complete).toContain(`${prefix}/bin/parax-agent.ts" --host agy`);
    expect(complete).toContain(`${skills.replaceAll("\\", "/")}/parax-`);
    expect(complete).toContain("/parax-codex");
    expect(complete).not.toMatch(/\$\{PARAX_(?:SKILLS_)?ROOT[}:]|\/parax:|\$parax-|\{\{/);
    expect(complete).not.toMatch(/native AskUserQuestion|mcp__[^\s`]*__AskUserQuestion|Dispatch gate/);
    const result = Bun.spawnSync(["agy", "plugin", "validate", "--strict", "--json", plugin], {cwd: root});
    expect(result.exitCode, result.stderr.toString() + result.stdout.toString()).toBe(0);
    const report = JSON.parse(result.stdout.toString());
    expect(report).toMatchObject({name: "parax", components: {hooks: 4, rules: 1, skills: 29}});
    expect(report.findings.filter(({severity}: {severity: string}) => ["error", "warning"].includes(severity))).toEqual([]);
});

/**
 * 用同一条生产渲染路径构造靠近大小上限的模板
 * @param body 待分块正文
 */
function render(body: string): string[] {
    const template = `---\nname: sample\ndescription: Boundary test.\n---\n${body}`;
    return buildExternalSkill(agy, "sample", "", root, root, template, names).files.map((file) => file.content);
}

test("Windows AGY documents and native hooks use consistent paths", () => {
    const runtime = "C:\\Para X\\runtime";
    process.env.PARAX_AGY_INSTALL_RUNTIME_ROOT = runtime;
    process.env.PARAX_AGY_INSTALL_SKILLS_ROOT = "C:\\Para X\\skills";
    const [main] = render("${PARAX_ROOT}/bin/test.ts\n${PARAX_ROOT}/skills/plan/SKILL.md\n");
    expect(main).toContain("C:/Para X/runtime/bin/test.ts\nC:/Para X/skills/parax-plan/SKILL.md");
    const hooks = agyHooks(runtime, "win32");
    expect(hooks["parax-careful"].PreToolUse[0]!.hooks[0]!.command).toBe('"C:/Para X/runtime/hooks/agy/careful-hook.cmd"');
    expect(hooks["parax-recovery"].Stop[0]!.command).toBe('"C:/Para X/runtime/hooks/agy/recovery-hook.cmd"');
});

test("measures expanded installation paths before splitting and reserves space offline", () => {
    const source = "${PARAX_ROOT}/bin/test.ts\n${PARAX_ROOT}/skills/plan/SKILL.md\n".repeat(30);
    const text = "é".repeat(10_000) + "\n" + source;
    process.env.PARAX_AGY_INSTALL_RUNTIME_ROOT = "/r";
    process.env.PARAX_AGY_INSTALL_SKILLS_ROOT = "/s";
    expect(render(text)).toHaveLength(1);
    const long = `/home/${"x".repeat(100)}`;
    process.env.PARAX_AGY_INSTALL_RUNTIME_ROOT = `${long}/runtime`;
    process.env.PARAX_AGY_INSTALL_SKILLS_ROOT = `${long}/skills`;
    const [main, ...parts] = render(text);
    expect(main).toContain("references/part-01.md");
    expect(parts.join("")).toBe(text.replaceAll("${PARAX_ROOT}/skills/plan", `${long}/skills/parax-plan`)
        .replaceAll("${PARAX_ROOT}", `${long}/runtime`));
    delete process.env.PARAX_AGY_INSTALL_RUNTIME_ROOT;
    delete process.env.PARAX_AGY_INSTALL_SKILLS_ROOT;
    expect(render("a".repeat(23_000))).toHaveLength(2);
});

test.each([
    "```bash\nrun first\n\nrun second\n```\n",
    "~~~~text\n~~~\ninside\n~~~~\n",
    "- ~~~bash\n  run first\n  run second\n  ~~~\n",
    "- > ~~~bash\n  > run first\n  > ~~~\n",
    "> A | B\n> --- | ---\n> one | two\n",
    "result=$(\n  pwd\n)\n",
    "    cat <<'END'\n    first\n\n    last\n    END\n",
    "    result=$(\n        pwd\n    )\n",
    "| A | B |\n|---|---|\n| one | two |\n",
    "bun script.ts \\\n  --flag value\n",
])("moves an intact Markdown or command block across the line limit: %s", (block) => {
    const text = "line\n".repeat(799) + block;
    const [, ...parts] = render(text.replaceAll("\n", "\r\n"));
    expect(parts).toHaveLength(2);
    expect(parts[1]).toBe(block);
    expect(parts.join("")).toBe(text);
});

test("a quoted marker inside a plain fence is literal code", () => {
    const fence = "~~~text\n> ~~~\ninside\n~~~\n";
    expect(render("line\n".repeat(798) + fence).slice(1)).toEqual(["line\n".repeat(798), fence]);
});

test("a trailing table pipe does not absorb the next paragraph separator", () => {
    const table = "A | B |\n--- | --- |\n" + "a | b |\n".repeat(798);
    expect(render(`${table}\nAfter\n`).slice(1)).toEqual([table, "\nAfter\n"]);
});

test("a preceding blank line does not inflate an exact 800-line fence", () => {
    const fence = "```bash\n" + "echo ok\n".repeat(798) + "```\n";
    const [, ...parts] = render(`Intro\n\n${fence}`);
    expect(parts).toEqual(["Intro\n\n", fence]);
});

test("keeps UTF-8 chunks intact and refuses an indivisible oversized fence", () => {
    const text = "é".repeat(22_000) + "\n" + "é".repeat(1100) + "\n";
    const [, ...parts] = render(text);
    expect(parts).toHaveLength(2);
    expect(parts.join("")).toBe(text);
    expect(() => render(`\`\`\`bash\n${text}\`\`\`\n`)).toThrow("indivisible block exceeds AGY file limits");
});

test("skill-check accepts all three native prefixes against isolated output", () => {
    const output = build("claude");
    const index = readFileSync(join(output, "llms.txt"), "utf8");
    for (const host of ["claude", "codex", "agy"]) {
        expect(index).toContain(`${getHostConfig(host).skillPrefix}<name>`);
    }
    const result = Bun.spawnSync([process.execPath, "scripts/skill-check.ts"], {
        cwd: root, env: {...process.env, PARAX_GENERATED_ROOT: output},
    });
    const log = result.stdout.toString();
    expect(result.exitCode, log + result.stderr.toString()).toBe(0);
    for (const host of ["claude", "codex", "agy"]) {
        expect(log).toContain(`[✓] ${host} `);
    }
});
