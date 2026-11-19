/**
 * @fileoverview 验证宿主配置的单项校验、全部宿主的重名校验，以及配置有错时各入口不再继续
 */
import {describe, expect, test} from "bun:test";
import {cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";

import {ALL_HOST_CONFIGS, getHostConfig} from "../hosts/index.ts";
import {validateAllConfigs, validateHostConfig, type HostConfig} from "../scripts/host-config.ts";
import {lifecycleEnvironment} from "./helpers/lifecycle-isolation.ts";

const ROOT = join(import.meta.dir, "..");

/**
 * 复制一份可以安全修改的宿主配置
 * @param name 宿主名称
 */
function hostConfig(name = "claude"): HostConfig {
    return structuredClone(getHostConfig(name));
}

/**
 * 把任意值写进配置字段，用于构造类型以外的错误输入
 * @param target 被修改的对象
 * @param field 字段名
 * @param value 新值
 */
function setField(target: object, field: string, value: unknown): void {
    (target as Record<string, unknown>)[field] = value;
}

/**
 * 列出目录下的全部文件和子目录，用来比较运行前后有没有变化
 * @param dir 要列出的目录
 * @returns 排好序的相对路径
 */
function listTree(dir: string): string[] {
    return (readdirSync(dir, {recursive: true}) as string[]).sort();
}

describe("validateHostConfig", () => {
    test("accepts both registered host configurations", () => {
        expect(validateHostConfig(hostConfig("claude"))).toEqual([]);
        expect(validateHostConfig(hostConfig("codex"))).toEqual([]);
    });

    test("rejects names that are not lowercase identifiers", () => {
        const config = hostConfig();
        config.name = "Claude";
        expect(validateHostConfig(config).join("\n")).toContain("name 'Claude'");
    });

    test("requires a display name", () => {
        const config = hostConfig();
        config.displayName = "";
        expect(validateHostConfig(config)).toContain("displayName is required");
    });

    test("rejects invalid command names and aliases", () => {
        const config = hostConfig();
        config.cliCommand = "claude;rm";
        config.cliAliases = ["ok", "Bad Alias"];
        const errors = validateHostConfig(config).join("\n");
        expect(errors).toContain("cliCommand 'claude;rm'");
        expect(errors).toContain("cliAlias 'Bad Alias'");
        expect(errors).not.toContain("cliAlias 'ok'");
    });

    test("rejects path fields with invalid characters", () => {
        const config = hostConfig();
        config.hostSubdir = ".claude dir";
        expect(validateHostConfig(config).join("\n")).toContain("hostSubdir '.claude dir' contains invalid characters");
    });

    test("rejects parent segments, dot segments, empty paths and absolute paths", () => {
        const config = hostConfig("codex");
        config.globalRoot = "../escape";
        config.hostSubdir = "/abs";
        config.install.globalSkillRoot = ".codex/./skills";
        const errors = validateHostConfig(config).join("\n");
        for (const field of ["globalRoot", "hostSubdir", "install.globalSkillRoot"]) {
            expect(errors).toContain(`${field} '`);
        }
        expect(errors).toContain("without '.'/'..' segments or a leading '/'");

        const empty = hostConfig("codex");
        empty.install.globalSkillRoot = "";
        expect(validateHostConfig(empty)).toEqual([
            "install.globalSkillRoot '' must be a non-empty relative path without '.'/'..' segments or a leading '/'",
        ]);
        expect(validateHostConfig(hostConfig("claude")).join("\n")).not.toContain("install.globalSkillRoot");
    });

    test("rejects a default model that is not a known model", () => {
        const config = hostConfig();
        setField(config, "defaultModel", "claude-unknown");
        expect(validateHostConfig(config)).toContain("defaultModel 'claude-unknown' is not a known model");
    });

    test("rejects suppressed placeholders that are not registered", () => {
        const config = hostConfig("codex");
        config.suppressedResolvers = ["REVIEW_ADVERSARIAL_STEP", "REVIEW_ADVERSARIAL_STPE", "constructor"];
        const errors = validateHostConfig(config);
        expect(errors).toContain("suppressedResolvers entry 'REVIEW_ADVERSARIAL_STPE' is not a registered placeholder");
        expect(errors).toContain("suppressedResolvers entry 'constructor' is not a registered placeholder");
        expect(errors.join("\n")).not.toContain("'REVIEW_ADVERSARIAL_STEP'");
    });

    test("keeps runtime assets inside the runtime root", () => {
        const config = hostConfig();
        config.runtimeRoot.globalSymlinks = ["bin", "../etc"];
        config.runtimeRoot.globalFiles = {"../outside": ["kept"], docs: ["/etc/passwd"]};
        const errors = validateHostConfig(config).join("\n");
        expect(errors).toContain("runtimeRoot.globalSymlinks entry '../etc'");
        expect(errors).toContain("runtimeRoot.globalFiles dir '../outside'");
        expect(errors).toContain("runtimeRoot.globalFiles file '/etc/passwd'");
        expect(errors).not.toContain("entry 'bin'");
    });

    test("rejects unknown frontmatter modes and linking strategies", () => {
        for (const strategy of ["copy", "marketplace-plugin"]) {
            const config = hostConfig();
            setField(config.frontmatter, "mode", "mixed");
            setField(config.install, "linkingStrategy", strategy);
            const errors = validateHostConfig(config);
            expect(errors).toContain("frontmatter.mode must be 'allowlist' or 'denylist'");
            expect(errors).toContain("install.linkingStrategy must be 'real-dir-symlink' or 'symlink-generated'");
        }
    });
});

describe("validateAllConfigs", () => {
    test("accepts the registered hosts together", () => {
        expect(validateAllConfigs(ALL_HOST_CONFIGS)).toEqual([]);
    });

    test("reports duplicate names, output directories and global roots", () => {
        const first = hostConfig();
        const second = hostConfig();
        second.displayName = "Second";
        const errors = validateAllConfigs([first, second]).join("\n");
        expect(errors).toContain("Duplicate name 'claude'");
        expect(errors).toContain("Duplicate hostSubdir '.claude'");
        expect(errors).toContain("Duplicate globalRoot '.parax/runtime'");

        const unnamedFirst = validateAllConfigs([{...first, name: ""}, second]).join("\n");
        expect(unnamedFirst).toContain("Duplicate hostSubdir '.claude'");
        expect(unnamedFirst).toContain("Duplicate globalRoot '.parax/runtime'");
    });

    test("prefixes single-config errors with the host name", () => {
        const config = hostConfig("codex");
        config.displayName = "";
        expect(validateAllConfigs([config])).toContain("[codex] displayName is required");
    });
});

describe("entry points with an invalid host config", () => {
    test("setup, uninstall and platform detect print every error, exit 1 and leave the installation alone", () => {
        const sandbox = mkdtempSync(join(tmpdir(), "parax-host-config-"));
        try {
            const source = join(sandbox, "source");
            for (const path of ["setup.ts", "package.json", "bin", "lib", "hosts", "scripts"]) {
                cpSync(join(ROOT, path), join(source, path), {recursive: true});
            }
            mkdirSync(join(source, "skills"));
            symlinkSync(join(ROOT, "node_modules"), join(source, "node_modules"));
            for (const [host, name] of [["claude", "Claude Code"], ["codex", "OpenAI Codex CLI"]]) {
                const file = join(source, "hosts", `${host}.ts`);
                const original = readFileSync(file, "utf8");
                expect(original).toContain(`displayName: "${name}"`);
                writeFileSync(file, original.replace(`displayName: "${name}"`, 'displayName: ""'));
            }
            const codexFile = join(source, "hosts", "codex.ts");
            const codexSource = readFileSync(codexFile, "utf8");
            expect(codexSource).toContain('globalSkillRoot: ".codex/skills"');
            writeFileSync(codexFile, codexSource.replace('globalSkillRoot: ".codex/skills"', 'globalSkillRoot: ""'));
            const env = lifecycleEnvironment(sandbox);
            const installed = [
                join(env.CLAUDE_CONFIG_DIR, "skills", "parax", "SKILL.md"),
                join(env.HOME, ".parax", "runtime", "VERSION"),
            ];
            for (const file of installed) {
                mkdirSync(dirname(file), {recursive: true});
                writeFileSync(file, "installed\n");
            }
            const before = [listTree(env.HOME), listTree(env.PARAX_STATE_ROOT)];

            for (const entry of ["setup.ts", "bin/parax-uninstall.ts", "bin/parax-platform-detect.ts"]) {
                const result = Bun.spawnSync([process.execPath, join(source, entry)], {
                    cwd: source,
                    env: {...process.env, ...env},
                    stdout: "pipe",
                    stderr: "pipe",
                });
                expect(result.exitCode, entry).toBe(1);
                expect(result.stdout.toString(), entry).toBe("");
                expect(result.stderr.toString(), entry).toBe(
                    "host-config: [claude] displayName is required\nhost-config: [codex] displayName is required\n"
                    + "host-config: [codex] install.globalSkillRoot '' must be a non-empty relative path"
                    + " without '.'/'..' segments or a leading '/'\n",
                );
                for (const file of installed) {
                    expect(readFileSync(file, "utf8"), `${entry}: ${file}`).toBe("installed\n");
                }
            }
            expect([listTree(env.HOME), listTree(env.PARAX_STATE_ROOT)]).toEqual(before);
        } finally {
            rmSync(sandbox, {recursive: true, force: true});
        }
    });
});
