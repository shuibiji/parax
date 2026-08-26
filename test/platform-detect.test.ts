/**
 * @fileoverview 多宿主探测 CLI 的隔离黑盒测试。PATH 只含临时 sh/宿主夹具，HOME
 * 只含临时安装树，因而不会读取当前机器实际安装的 Claude/Codex。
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

function fixture(): Fixture {
    const root = mkdtempSync(join(tmpdir(), "parax-platform-"));
    dirs.push(root);
    const bin = join(root, "bin");
    const home = join(root, "home");
    mkdirSync(bin);
    mkdirSync(home);
    symlinkSync("/bin/sh", join(bin, "sh"));
    return {bin, home, root};
}

function fakeCli(fx: Fixture, name: "claude" | "codex", body: string): void {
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

function dataRows(stdout: string): string[] {
    return stdout.trimEnd().split("\n").slice(2);
}

afterAll(() => {
    for (const dir of dirs) {
        rmSync(dir, {recursive: true, force: true});
    }
});

describe("parax-platform-detect", () => {
    test("没有宿主 CLI 时只输出表头并正常退出", () => {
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
        expect(dataRows(result.stdout)[0]).toContain("INSTALLED");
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
        expect(row).toContain("INSTALLED");
    });

    test("Codex 命令存在但无版本文本时显示 unknown 和 NOT INSTALLED", () => {
        const fx = fixture();
        fakeCli(fx, "codex", "exit 3");
        mkdirSync(join(fx.home, ".codex", "skills"), {recursive: true});
        writeFileSync(join(fx.home, ".codex", "skills", "unrelated"), "fixture");

        const rows = dataRows(run(fx).stdout);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toContain("codex");
        expect(rows[0]).toContain("unknown");
        expect(rows[0]).toContain(join(
            fx.home,
            ".codex",
            "skills",
            "parax",
            "codex-marketplace",
            "plugins",
            "parax",
            "skills",
        ));
        expect(rows[0]).toContain("NOT INSTALLED");
    });

    test("Codex reports NOT INSTALLED when the registered plugin cache is stale", () => {
        const fx = fixture();
        installCodexPluginFixture(fx);
        writeFileSync(join(
            fx.home,
            ".codex",
            "plugins",
            "cache",
            "parax-local",
            "parax",
            PACKAGE_VERSION,
            "skills",
            "plan",
            "SKILL.md",
        ), "stale\n");

        const rows = dataRows(run(fx).stdout);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toContain("codex");
        expect(rows[0]).toContain("NOT INSTALLED");
    });

    test("两个宿主都在 PATH 时各输出一行并按各自安装根判断", () => {
        const fx = fixture();
        fakeCli(fx, "claude", "printf 'claude-5\\n'");
        installCodexPluginFixture(fx);

        const result = run(fx);
        expect(result.exitCode).toBe(0);
        expect(result.stderr).toBe("");
        const rows = dataRows(result.stdout);
        expect(rows).toHaveLength(2);
        expect(rows[0]).toContain("claude");
        expect(rows[0]).toContain("NOT INSTALLED");
        expect(rows[1]).toContain("codex");
        expect(rows[1]).toContain("INSTALLED");
    });
});
