/**
 * @fileoverview 验证宿主配置的单项校验和全部宿主的重名校验
 */
import {describe, expect, test} from "bun:test";

import {ALL_HOST_CONFIGS, getHostConfig} from "../hosts/index.ts";
import {validateAllConfigs, validateHostConfig, type HostConfig} from "../scripts/host-config.ts";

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
        config.localSkillRoot = ".agents/./skills";
        config.hostSubdir = "/abs";
        config.install.globalSkillRoot = ".codex/../skills";
        const errors = validateHostConfig(config).join("\n");
        for (const field of ["globalRoot", "localSkillRoot", "hostSubdir", "install.globalSkillRoot"]) {
            expect(errors).toContain(`${field} '`);
        }
        expect(errors).toContain("must be a non-empty repo-relative path");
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
        const config = hostConfig();
        setField(config.frontmatter, "mode", "mixed");
        setField(config.install, "linkingStrategy", "copy");
        const errors = validateHostConfig(config);
        expect(errors).toContain("frontmatter.mode must be 'allowlist' or 'denylist'");
        expect(errors.join("\n")).toContain("install.linkingStrategy must be");
    });

    test("requires a valid plugin identity only for marketplace installs", () => {
        const missing = hostConfig();
        missing.install.linkingStrategy = "marketplace-plugin";
        expect(validateHostConfig(missing)).toContain("install.plugin is required for marketplace-plugin");

        const invalid = hostConfig();
        invalid.install.linkingStrategy = "marketplace-plugin";
        invalid.install.plugin = {name: "Bad", marketplace: "bad market"};
        const errors = validateHostConfig(invalid).join("\n");
        expect(errors).toContain("install.plugin.name 'Bad'");
        expect(errors).toContain("install.plugin.marketplace 'bad market'");

        const misplaced = hostConfig();
        misplaced.install.plugin = {name: "parax", marketplace: "local"};
        expect(validateHostConfig(misplaced)).toContain("install.plugin requires marketplace-plugin");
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
    });

    test("prefixes single-config errors with the host name", () => {
        const config = hostConfig("codex");
        config.displayName = "";
        expect(validateAllConfigs([config])).toContain("[codex] displayName is required");
    });
});
