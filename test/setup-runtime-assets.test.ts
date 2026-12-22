/**
 * @fileoverview 验证宿主运行时资源的声明式安装接线
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {getHostConfig} from "../hosts";
import type {HostConfig} from "../scripts/host-config.ts";

// 仓库最上层目录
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
        // 两种声明方式都算声明了运行时资源
        const declared = new Set<string>(host.runtimeRoot.globalSymlinks);
        for (const [directory, files] of Object.entries(host.runtimeRoot.globalFiles ?? {})) {
            declared.add(directory);
            for (const file of files) {
                declared.add(join(directory, file));
            }
        }
        for (const asset of ["assets", "bin", "hosts", "lib", "hooks", "package.json"]) {
            if (!declared.has(asset)) {
                problems.push(`${host.name} runtime lacks ${asset}`);
            }
        }
    }
    return problems;
}

describe("declarative host runtime assets", () => {
    test("All three hosts consume their HostConfig runtime declarations", () => {
        const setup = readFileSync(join(ROOT, "setup.ts"), "utf8");
        expect(runtimeProblems(setup, [getHostConfig("claude"), getHostConfig("codex"), getHostConfig("agy")])).toEqual([]);
    });

    test("the doctor checks the committed Pretext assets instead of a Pretext runtime dependency", () => {
        const doctor = readFileSync(join(ROOT, "bin/parax-doctor.ts"), "utf8");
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
                globalFiles: Object.fromEntries(Object.entries(claude.runtimeRoot.globalFiles ?? {})
                    .filter(([directory]) => directory !== "assets")),
            },
        };
        expect(mutated.runtimeRoot.globalSymlinks).not.toEqual(claude.runtimeRoot.globalSymlinks);
        expect(runtimeProblems(setup.replace("CLAUDE_RUNTIME_ASSETS", "REMOVED_ASSET_LIST"), [mutated]))
            .toContain("claude runtime lacks assets");
    });
});
