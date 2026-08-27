/**
 * @fileoverview 验证宿主运行时资源的声明式安装接线
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {getHostConfig} from "../hosts";
import type {HostConfig} from "../scripts/host-config.ts";

// 仓库根目录
const ROOT = join(import.meta.dir, "..");

/**
 * 检查安装逻辑与宿主运行时声明是否一致
 * @param setup Setup 源码
 * @param hosts 宿主配置
 * @returns 接线问题列表
 */
function runtimeProblems(setup: string, hosts: readonly HostConfig[]): string[] {
    const problems: string[] = [];
    if (setup.includes("CLAUDE_RUNTIME_ASSETS")) {
        problems.push("setup retains a second Claude runtime asset list");
    }
    if (!setup.includes("copyHostRuntimeAssets(host")) {
        problems.push("setup does not copy assets from the selected host config");
    }
    for (const host of hosts) {
        for (const asset of ["assets", "bin", "lib", "package.json"]) {
            if (!host.runtimeRoot.globalSymlinks.includes(asset)) {
                problems.push(`${host.name} runtime lacks ${asset}`);
            }
        }
    }
    return problems;
}

describe("declarative host runtime assets", () => {
    test("Claude and Codex setup consume their HostConfig runtime declarations", () => {
        const setup = readFileSync(join(ROOT, "setup.ts"), "utf8");
        expect(runtimeProblems(setup, [getHostConfig("claude"), getHostConfig("codex")])).toEqual([]);
    });

    test("keeps build-only Pretext source out of the durable runtime dependency copy", () => {
        const setup = readFileSync(join(ROOT, "setup.ts"), "utf8");
        const doctor = readFileSync(join(ROOT, "bin/parax-doctor.ts"), "utf8");
        expect(setup).toContain('BUILD_ONLY_RUNTIME_DEPENDENCIES = new Set(["@chenglou/pretext"])');
        expect(setup).toContain("BUILD_ONLY_RUNTIME_DEPENDENCIES.has(name)");
        const runtimeDependencies = doctor.match(/const RUNTIME_DEPENDENCIES = \[([\s\S]*?)\] as const;/)?.[1] ?? "";
        expect(runtimeDependencies).not.toContain("@chenglou/pretext");
        expect(doctor).toContain('"assets/pretext/pretext.js"');
        expect(doctor).toContain('"assets/pretext/LICENSE"');
    });

    test("the guard fails when one host loses the Pretext asset directory", () => {
        const setup = readFileSync(join(ROOT, "setup.ts"), "utf8");
        const claude = getHostConfig("claude");
        const mutated: HostConfig = {
            ...claude,
            runtimeRoot: {
                ...claude.runtimeRoot,
                globalSymlinks: claude.runtimeRoot.globalSymlinks.filter((asset) => asset !== "assets"),
            },
        };
        expect(mutated.runtimeRoot.globalSymlinks).not.toEqual(claude.runtimeRoot.globalSymlinks);
        expect(runtimeProblems(setup.replace("CLAUDE_RUNTIME_ASSETS", "REMOVED_ASSET_LIST"), [mutated]))
            .toContain("claude runtime lacks assets");
    });
});
