/**
 * @fileoverview 验证多宿主探测 CLI 只读取隔离的宿主安装状态
 */
import {afterAll, describe, expect, test} from "bun:test";
import {
    chmodSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const SCRIPT = join(ROOT, "bin", "parax-platform-detect.ts");
const PACKAGE_VERSION = (JSON.parse(
    readFileSync(join(ROOT, "package.json"), "utf8"),
) as {version: string}).version;
const dirs: string[] = [];

interface Fixture {
    bin: string;
    home: string;
    root: string;
}

interface Result {
    exitCode: number;
    stdout: string;
    stderr: string;
}

/**
 * 创建平台探测隔离夹具
 * @returns 隔离夹具
 */
function fixture(): Fixture {
    const root = mkdtempSync(join(tmpdir(), "parax-platform-"));
    dirs.push(root);
    const bin = join(root, "bin");
    const home = join(root, "home");
    mkdirSync(bin);
    mkdirSync(home);
    return {bin, home, root};
}

/**
 * 安装临时宿主命令
 * @param fx 隔离夹具
 * @param name 宿主名称
 * @param body Shell 脚本正文
 */
function fakeCli(fx: Fixture, name: "claude" | "codex" | "agy", body: string): void {
    const file = join(fx.bin, name);
    writeFileSync(file, `#!/bin/sh\n${body}\n`);
    chmodSync(file, 0o755);
}

/**
 * 安装平台探测使用的 Codex 插件夹具
 * @param fx 隔离夹具
 */
function installCodexPluginFixture(fx: Fixture): void {
    const marketplaceRoot = join(
        fx.home,
        ".codex",
        "skills",
        "parax",
        "codex-marketplace",
    );
    const sourceRoot = join(marketplaceRoot, "plugins", "parax");
    const cacheRoot = join(
        fx.home,
        ".codex",
        "plugins",
        "cache",
        "parax-local",
        "parax",
        PACKAGE_VERSION,
    );
    const manifest = JSON.stringify({
        name: "parax",
        version: PACKAGE_VERSION,
        skills: "./skills/",
    }) + "\n";
    for (const root of [sourceRoot, cacheRoot]) {
        mkdirSync(join(root, ".codex-plugin"), {recursive: true});
        mkdirSync(join(root, "skills", "plan"), {recursive: true});
        writeFileSync(join(root, ".codex-plugin", "plugin.json"), manifest);
        writeFileSync(join(root, "skills", "plan", "SKILL.md"), "---\nname: plan\n---\n");
    }

    const marketplaceJson = JSON.stringify({marketplaces: [{
        name: "parax-local",
        root: marketplaceRoot,
        marketplaceSource: {sourceType: "local", source: marketplaceRoot},
    }]});
    const pluginJson = JSON.stringify({installed: [{
        pluginId: "parax@parax-local",
        name: "parax",
        marketplaceName: "parax-local",
        version: PACKAGE_VERSION,
        installed: true,
        enabled: true,
        source: {source: "local", path: sourceRoot},
        marketplaceSource: {sourceType: "local", source: marketplaceRoot},
    }]});
    fakeCli(fx, "codex", [
        "if [ \"$1\" = \"--version\" ]; then",
        "  printf 'codex-cli 1.0\\n'",
        "elif [ \"$1\" = \"plugin\" ] && [ \"$2\" = \"marketplace\" ]; then",
        `  printf '%s\\n' '${marketplaceJson}'`,
        "elif [ \"$1\" = \"plugin\" ] && [ \"$2\" = \"list\" ]; then",
        `  printf '%s\\n' '${pluginJson}'`,
        "else",
        "  exit 2",
        "fi",
    ].join("\n"));
}

/**
 * 安装平台探测使用的 Codex 扁平 Skill 夹具
 * @param fx 隔离夹具
 * @param exposedRoot 技能发现目录
 */
function installCodexSkillFixture(fx: Fixture, exposedRoot = join(fx.home, ".codex", "skills")): void {
    const runtime = join(fx.home, ".codex", "parax");
    const canonical = join(runtime, "codex-skills", "parax-plan");
    mkdirSync(canonical, {recursive: true});
    mkdirSync(exposedRoot, {recursive: true});
    writeFileSync(join(runtime, ".parax-owned.json"), JSON.stringify({
        package: "parax-skills",
        version: PACKAGE_VERSION,
        host: "codex",
        installation: {method: "release", baseUrl: "https://example.test/releases"},
    }) + "\n");
    writeFileSync(join(canonical, "SKILL.md"), "---\nname: parax-plan\n---\n");
    symlinkSync(canonical, join(exposedRoot, "parax-plan"), "dir");
    fakeCli(fx, "codex", "printf 'codex-cli 1.0\\n'");
}

/**
 * 运行平台探测命令
 * @param fx 隔离夹具
 * @param env 附加环境变量
 * @returns 命令结果
 */
function run(fx: Fixture, env: Record<string, string> = {}): Result {
    const result = Bun.spawnSync([process.execPath, SCRIPT], {
        cwd: fx.root,
        env: {HOME: fx.home, PATH: fx.bin, ...env},
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        exitCode: result.exitCode,
        stdout: result.stdout.toString(),
        stderr: result.stderr.toString(),
    };
}

/**
 * 提取平台探测数据行
 * @param stdout 命令输出
 * @returns 数据行
 */
function dataRows(stdout: string): string[] {
    return stdout.trimEnd().split("\n").slice(2);
}

afterAll(() => {
    for (const dir of dirs) {
        rmSync(dir, {recursive: true, force: true});
    }
});

describe("parax-platform-detect", () => {
    test("prints only the header when no supported host CLI is available", () => {
        const result = run(fixture());
        expect(result.exitCode).toBe(0);
        expect(result.stderr).toBe("");
        expect(result.stdout).toContain("Agent");
        expect(result.stdout).toContain("Version");
        expect(result.stdout).toContain("Skill Path");
        expect(result.stdout).toContain("parax");
        expect(dataRows(result.stdout)).toEqual([]);
    });

    test("Claude recognizes the local parax plugin and reads only the first version line", () => {
        const fx = fixture();
        fakeCli(fx, "claude", "printf 'Claude Code 5.0\\nignored\\n'");
        const manifestDir = join(fx.home, ".claude", "skills", "parax", ".claude-plugin");
        mkdirSync(manifestDir, {recursive: true});
        writeFileSync(join(manifestDir, "plugin.json"), '{"name":"parax"}\n');

        const result = run(fx);
        expect(result.exitCode).toBe(0);
        expect(result.stderr).toBe("");
        expect(dataRows(result.stdout)).toHaveLength(1);
        expect(dataRows(result.stdout)[0]).toContain("claude");
        expect(dataRows(result.stdout)[0]).toContain("Claude Code 5.0");
        expect(dataRows(result.stdout)[0]).toContain(join(fx.home, ".claude", "skills"));
        expect(dataRows(result.stdout)[0]).toMatch(/skills +INSTALLED$/);
    });

    test("Claude follows CLAUDE_CONFIG_DIR for plugin registration", () => {
        const fx = fixture();
        const configDir = join(fx.root, "claude-config");
        fakeCli(fx, "claude", "printf 'Claude Code 5.0\\n'");
        const manifestDir = join(configDir, "skills", "parax", ".claude-plugin");
        mkdirSync(manifestDir, {recursive: true});
        writeFileSync(join(manifestDir, "plugin.json"), '{"name":"parax"}\n');

        const row = dataRows(run(fx, {CLAUDE_CONFIG_DIR: configDir}).stdout)[0]!;
        expect(row).toContain(join(configDir, "skills"));
        expect(row).toMatch(/skills +INSTALLED$/);
    });

    test.each(["{", '{"name":"other"}', null])("Claude rejects an invalid plugin manifest: %j", content => {
        const fx = fixture();
        fakeCli(fx, "claude", "echo claude");
        const dir = join(fx.home, ".claude/skills/parax/.claude-plugin");
        mkdirSync(dir, {recursive: true});
        const file = join(dir, "plugin.json");
        if (content === null) {
            mkdirSync(file);
        } else {
            writeFileSync(file, content);
        }
        expect(dataRows(run(fx).stdout)[0]).toMatch(/skills +NOT INSTALLED$/);
    });

    test("shows unknown and NOT INSTALLED when Codex emits no version text", () => {
        const fx = fixture();
        fakeCli(fx, "codex", "exit 3");
        mkdirSync(join(fx.home, ".codex", "skills"), {recursive: true});
        writeFileSync(join(fx.home, ".codex", "skills", "unrelated"), "fixture");

        const rows = dataRows(run(fx).stdout);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toContain("codex");
        expect(rows[0]).toContain("unknown");
        expect(rows[0]).toContain(join(fx.home, ".codex", "skills"));
        expect(rows[0]).toContain("NOT INSTALLED");
    });

    test("Codex reports NOT INSTALLED for the legacy marketplace plugin", () => {
        const fx = fixture();
        installCodexPluginFixture(fx);

        const rows = dataRows(run(fx).stdout);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toContain("codex");
        expect(rows[0]).toContain("NOT INSTALLED");
    });

    test("Codex uses the explicit skills root before the custom configuration home", () => {
        const fx = fixture();
        const home = join(fx.root, "custom codex");
        const skills = join(home, "skills");
        installCodexSkillFixture(fx, skills);
        for (const env of [
            {CODEX_HOME: home, PARAX_SKILLS_ROOT: ""},
            {CODEX_HOME: "", PARAX_SKILLS_ROOT: skills},
            {CODEX_HOME: "relative", PARAX_SKILLS_ROOT: skills},
        ]) {
            const result = run(fx, env);
            expect(result.exitCode, result.stderr).toBe(0);
            const rows = dataRows(result.stdout);
            expect(rows[0]).toContain(skills);
            expect(rows[0]).toMatch(/skills +INSTALLED$/);
        }
    });

    test("Codex recognizes the owned runtime and prefixed global Skill", () => {
        const fx = fixture();
        installCodexSkillFixture(fx);

        const rows = dataRows(run(fx).stdout);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toContain("codex");
        expect(rows[0]).toContain(join(fx.home, ".codex", "skills"));
        expect(rows[0]).toMatch(/skills +INSTALLED$/);
    });

    test("prints one independently evaluated row for each available host", () => {
        const fx = fixture();
        fakeCli(fx, "claude", "printf 'claude-5\\n'");
        fakeCli(fx, "agy", "echo agy-1.5");
        installCodexSkillFixture(fx);

        const result = run(fx);
        expect(result.exitCode).toBe(0);
        expect(result.stderr).toBe("");
        const rows = dataRows(result.stdout);
        expect(rows).toHaveLength(3);
        expect(rows[0]).toContain("claude");
        expect(rows[0]).toContain("NOT INSTALLED");
        expect(rows[1]).toContain("codex");
        expect(rows[1]).toMatch(/skills +INSTALLED$/);
        expect(rows[2]).toContain("agy-1.5");
        expect(rows[2]).toContain(join(fx.home, ".gemini/config/plugins/parax/skills"));
        expect(rows[2]).toContain("NOT INSTALLED");
    });
});
