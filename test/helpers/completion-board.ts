/**
 * @fileoverview 计算完成度看板的四个固定维度
 */

import {existsSync, readFileSync, readdirSync} from "node:fs";
import {join} from "node:path";
import {RESOLVER_COVERAGE} from "./resolver-coverage-registry.ts";

/**
 * 完成度维度的当前读数
 */
export interface Dimension {
    // 维度显示名称
    name: string;
    // 当前读数
    current: number;
    // 达标方向
    direction: "down" | "up";
    // 读数计算来源
    source: string;
    // 尚未完成的具体条目
    items: string[];
}

// 需要测试守卫的非生成器脚本
export const SCRIPT_GUARD_TODO = [
    "lib/registry-load.ts",
    "scripts/test-select.ts",
] as const;

// 上游付费用例密度下限
export const UPSTREAM_PAID_DENSITY = 149 / 54;

// 扫描测试引用时排除看板自身
const BOARD_OWN_FILES = ["completion-board.ts"];

/**
 * 读取测试目录中的 TypeScript 源码
 * @param root 仓库根目录
 * @returns 排除看板自身后的测试源码
 */
function testSources(root: string): string[] {
    const output: string[] = [];

    /**
     * 递归读取目录中的测试源码
     * @param directory 当前目录
     */
    const walk = (directory: string): void => {
        if (!existsSync(directory)) {
            return;
        }
        for (const entry of readdirSync(directory, {withFileTypes: true})) {
            const entryPath = join(directory, entry.name);
            if (entry.isDirectory()) {
                walk(entryPath);
            } else if (entry.name.endsWith(".ts") && !BOARD_OWN_FILES.includes(entry.name)) {
                output.push(readFileSync(entryPath, "utf8"));
            }
        }
    };

    walk(join(root, "test"));
    return output;
}

/**
 * 列出没有测试守卫的生成器
 * @returns 没有测试守卫的生成器路径
 */
export function unguardedResolvers(): string[] {
    return RESOLVER_COVERAGE
        .filter((resolver) => resolver.guards.length === 0)
        .map((resolver) => resolver.file)
        .sort();
}

/**
 * 列出尚未完成上游比对的生成器
 * @returns 上游比对状态未知的生成器路径
 */
export function upstreamUnknownResolvers(): string[] {
    return RESOLVER_COVERAGE
        .filter((resolver) => resolver.upstream === "unknown")
        .map((resolver) => resolver.file)
        .sort();
}

/**
 * 列出待办清单中仍未被测试引用的脚本
 * @param root 仓库根目录
 * @returns 仍缺少测试引用的脚本路径
 */
export function scriptsWithoutGuards(root: string): string[] {
    const sources = testSources(root);
    return SCRIPT_GUARD_TODO.filter((relativePath) => {
        const baseName = relativePath.split("/").pop()!.replace(/\.ts$/, "");
        let names = [baseName];
        try {
            const source = readFileSync(join(root, relativePath), "utf8");
            names = names.concat(
                [...source.matchAll(/export (?:async )?(?:function|const) ([A-Za-z0-9_]+)/g)]
                    .map((match) => match[1]!),
            );
        } catch {
            // 读取失败时只按文件名判断
        }
        return !sources.some((source) => names.some((name) => source.includes(name)));
    }).sort();
}

/**
 * 计算每个 Skill 对应的付费用例密度
 * @param root 仓库根目录
 * @returns 付费用例数量 Skill 数量和平均密度
 */
export function paidDensity(root: string): {cases: number; skills: number; perSkill: number} {
    const testDirectory = join(root, "test");
    let cases = 0;
    for (const file of readdirSync(testDirectory)) {
        if (!file.startsWith("skill-e2e-") || !file.endsWith(".test.ts")) {
            continue;
        }
        cases += (readFileSync(join(testDirectory, file), "utf8").match(/^\s*test\(/gm) ?? []).length;
    }
    const skillsDirectory = join(root, "skills");
    const skills = readdirSync(skillsDirectory, {withFileTypes: true})
        .filter((entry) => entry.isDirectory() && existsSync(join(skillsDirectory, entry.name, "SKILL.md")))
        .length;
    return {cases, skills, perSkill: skills ? cases / skills : 0};
}

/**
 * 计算完成度看板的四个固定维度
 * @param root 仓库根目录
 * @returns 四个完成度维度的当前读数
 */
export function board(root: string): Dimension[] {
    const unguarded = unguardedResolvers();
    const unknown = upstreamUnknownResolvers();
    const scripts = scriptsWithoutGuards(root);
    const density = paidDensity(root);
    return [
        {
            name: "Resolvers without guards",
            current: unguarded.length,
            direction: "down",
            source: "Entries with empty guards in test/helpers/resolver-coverage-registry.ts",
            items: unguarded,
        },
        {
            name: "Resolvers without an upstream comparison",
            current: unknown.length,
            direction: "down",
            source: "Entries whose upstream state is unknown in the resolver coverage registry",
            items: unknown,
        },
        {
            name: "Scripts without guards",
            current: scripts.length,
            direction: "down",
            source: "Files in SCRIPT_GUARD_TODO that remain unreferenced by tests",
            items: scripts,
        },
        {
            name: "Paid cases per Skill",
            current: Number(density.perSkill.toFixed(2)),
            direction: "up",
            source: `${density.cases} cases in test/skill-e2e-*.test.ts divided by ${density.skills} Skills`,
            items: [],
        },
    ];
}
