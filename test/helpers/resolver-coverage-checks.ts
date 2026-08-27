/**
 * @fileoverview 对账生成器覆盖登记表与实际文件和守卫
 */
import {existsSync, readFileSync, readdirSync} from "node:fs";
import {join} from "node:path";
import {RESOLVER_COVERAGE, type ResolverCoverage} from "./resolver-coverage-registry.ts";

/**
 * 发现仓库中的生成器文件
 * @param root 仓库根目录
 * @returns 排序后的生成器相对路径
 */
export function discoverResolvers(root: string): string[] {
    const out: string[] = [];
    for (const sub of ["scripts/resolvers", "scripts/resolvers/preamble"]) {
        const dir = join(root, sub);
        if (!existsSync(dir)) {
            continue;
        }
        for (const file of readdirSync(dir)) {
            if (file.startsWith("gen-") && file.endsWith(".ts")) {
                out.push(`${sub}/${file}`);
            }
        }
    }
    return out.sort();
}

/**
 * 读取生成器文件导出的函数名
 * @param root 仓库根目录
 * @param rel 生成器相对路径
 * @returns 导出函数名列表
 */
function exportsOf(root: string, rel: string): string[] {
    try {
        const source = readFileSync(join(root, rel), "utf8");
        return [...source.matchAll(/export function ([A-Za-z0-9_]+)/g)]
            .map((match) => match[1]!);
    } catch {
        return [];
    }
}

/**
 * 查找装配器映射到生成函数的占位符
 * @param root 仓库根目录
 * @param functions 生成函数名列表
 * @returns 占位符列表
 */
function tokensOf(root: string, functions: string[]): string[] {
    let index: string;
    try {
        index = readFileSync(join(root, "scripts/resolvers/index.ts"), "utf8");
    } catch {
        return [];
    }
    const out: string[] = [];
    for (const fn of functions) {
        const pattern = new RegExp(`^\\s*([A-Z][A-Z0-9_]*)\\s*:\\s*${fn}\\s*,`, "gm");
        for (const match of index.matchAll(pattern)) {
            out.push(match[1]!);
        }
    }
    return out;
}

/**
 * 校验生成器登记表与文件、导出和守卫是否一致
 * @param root 仓库根目录
 * @param rows 待校验的覆盖登记
 * @returns 校验失败列表
 *
 * 双向对账同时识别未登记的生成器和已经失效的登记。可注入登记表用于反面测试
 */
export function checkResolverRegistry(
    root: string,
    rows: readonly ResolverCoverage[] = RESOLVER_COVERAGE,
): string[] {
    const failures: string[] = [];
    const onDisk = new Set(discoverResolvers(root));
    const registered = new Set(rows.map((row) => row.file));

    for (const file of onDisk) {
        if (!registered.has(file)) {
            failures.push(
                `resolver exists on disk but is not registered: ${file}; ` +
                "add it to test/helpers/resolver-coverage-registry.ts",
            );
        }
    }
    for (const file of registered) {
        if (!onDisk.has(file)) {
            failures.push(`registered resolver is missing from disk: ${file}`);
        }
    }

    for (const row of rows) {
        if (!onDisk.has(row.file)) {
            continue;
        }

        // 导出登记必须与当前文件一致
        const real = exportsOf(root, row.file).sort();
        const declared = [...row.exports].sort();
        if (real.join(",") !== declared.join(",")) {
            failures.push(
                `${row.file}: registered exports [${declared.join(", ")}] ` +
                `do not match disk exports [${real.join(", ")}]`,
            );
        }

        if (row.guards.length === 0) {
            if (!row.todo?.trim()) {
                failures.push(
                    `${row.file}: resolver has no guard and no concrete todo explaining the gap`,
                );
            }
            continue;
        }

        const names = [...real, ...tokensOf(root, real)];
        for (const guard of row.guards) {
            if (!existsSync(join(root, guard))) {
                failures.push(`${row.file}: registered guard file is missing: ${guard}`);
                continue;
            }

            // 守卫必须直接引用生成器导出或占位符
            let source: string;
            try {
                source = readFileSync(join(root, guard), "utf8");
            } catch (error) {
                failures.push(
                    `${row.file}: cannot read guard ${guard}: ${(error as Error).message}`,
                );
                continue;
            }
            if (names.some((name) => source.includes(name))) {
                continue;
            }

            // 间接守卫必须同时连接生成器、装配器和守卫
            if (!row.via) {
                failures.push(
                    `${row.file}: guard ${guard} references none of [${names.join(", ")}]; ` +
                    "declare the real assembler in via when coverage is indirect",
                );
                continue;
            }
            const viaPath = join(root, row.via);
            if (!existsSync(viaPath)) {
                failures.push(`${row.file}: via assembler is missing: ${row.via}`);
                continue;
            }
            let viaSource: string;
            try {
                viaSource = readFileSync(viaPath, "utf8");
            } catch (error) {
                failures.push(
                    `${row.file}: cannot read via assembler ${row.via}: ${(error as Error).message}`,
                );
                continue;
            }
            if (!real.some((name) => viaSource.includes(name))) {
                failures.push(
                    `${row.file}: via assembler ${row.via} references none of ` +
                    `[${real.join(", ")}]`,
                );
                continue;
            }
            const viaExports = exportsOf(root, row.via);
            if (!viaExports.some((name) => source.includes(name))) {
                failures.push(
                    `${row.file}: guard ${guard} references none of via exports ` +
                    `[${viaExports.join(", ")}]`,
                );
            }
        }
    }

    return failures;
}

/**
 * 列出尚未配置守卫的生成器
 * @param rows 生成器覆盖登记
 * @returns 没有守卫的生成器路径
 */
export function resolversWithoutGuards(
    rows: readonly ResolverCoverage[] = RESOLVER_COVERAGE,
): string[] {
    return rows
        .filter((row) => row.guards.length === 0)
        .map((row) => row.file)
        .sort();
}
