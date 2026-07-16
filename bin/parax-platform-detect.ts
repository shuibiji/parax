#!/usr/bin/env bun
/**
 * @fileoverview 宿主探测:哪些 AI 编码代理装在这台机器上、parax 装没装。
 * 配置驱动:宿主定义全部来自 hosts/*.ts,这里只画表。
 * 用法: bun bin/parax-platform-detect.ts
 */
import {existsSync, readdirSync} from "node:fs";
import {join} from "node:path";
import {homedir} from "node:os";
import {spawnSync} from "node:child_process";
import {ALL_HOST_CONFIGS} from "../hosts/index.ts";
import {validateAllConfigs, type HostConfig} from "../scripts/host-config.ts";

function cliVersion(cmd: string): string | null {
    const which = spawnSync("sh", ["-c", `command -v ${cmd}`], {stdio: "ignore"});
    if (which.status !== 0) {
        return null;
    }
    const v = spawnSync(cmd, ["--version"], {encoding: "utf8", timeout: 5000});
    const line = (v.stdout || "").split("\n")[0]?.trim();
    return line || "unknown";
}

/** parax 装没装:技能父目录下有 parax/parax-* 条目才算(与卸载器同一把尺)。 */
function paraxInstalled(host: HostConfig): boolean {
    const skillsParent = host.name === "claude"
        ? join(homedir(), host.globalRoot)
        : join(homedir(), host.globalRoot, "..");
    if (!existsSync(skillsParent)) {
        return false;
    }
    return readdirSync(skillsParent).some((e) => e === "parax" || e.startsWith("parax-"));
}

function main(): void {
    // 配置的路径字段会拼进展示的 skillPath——与其他消费方一致,用前先过校验。
    const cfgErrors = validateAllConfigs(ALL_HOST_CONFIGS);
    if (cfgErrors.length > 0) {
        for (const e of cfgErrors) {
            console.error(`host-config: ${e}`);
        }
        process.exit(1);
    }
    const col = (s: string, w: number): string => s.padEnd(w);
    console.log(`${col("Agent", 10)}${col("Version", 24)}${col("Skill Path", 40)}parax`);
    console.log(`${col("-----", 10)}${col("-------", 24)}${col("----------", 40)}-----`);

    for (const host of ALL_HOST_CONFIGS) {
        const version = [host.cliCommand, ...(host.cliAliases ?? [])]
            .map(cliVersion)
            .find((v) => v !== null);
        if (version === undefined) {
            continue; // CLI 不在 PATH 上——这台机器没装这个宿主
        }
        const skillPath = join(homedir(), host.globalRoot);
        const installed = paraxInstalled(host) ? "INSTALLED" : "NOT INSTALLED";
        console.log(`${col(host.name, 10)}${col(version ?? "unknown", 24)}${col(skillPath, 40)}${installed}`);
    }
}

if (import.meta.main) {
    main();
}
