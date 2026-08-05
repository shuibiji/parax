/**
 * @fileoverview 生成器覆盖登记表的对账函数。
 *
 * 每个函数**返回失败清单,不做断言** —— 照 `skill-coverage-checks.ts` 的规矩。
 * 这样才能喂它一份故意弄坏的登记表、验它真的会报错;一个自己坏掉的对账函数
 * 会在一片绿里什么都不验,只有反面用例抓得到。
 *
 * 读文件失败就变成清单里的一条,不往外抛 —— 抛出去测试断在半路,
 * 后面的检查一条都不跑,报告里也看不出哪些通过了。
 */
import {existsSync, readFileSync, readdirSync} from "node:fs";
import {join} from "node:path";
import {RESOLVER_COVERAGE, type ResolverCoverage} from "./resolver-coverage-registry.ts";

/** 盘上有哪些生成器 —— 以 `scripts/resolvers/**\/gen-*.ts` 为准。 */
export function discoverResolvers(root: string): string[] {
    const out: string[] = [];
    for (const sub of ["scripts/resolvers", "scripts/resolvers/preamble"]) {
        const dir = join(root, sub);
        if (!existsSync(dir)) { continue; }
        for (const f of readdirSync(dir)) {
            if (f.startsWith("gen-") && f.endsWith(".ts")) { out.push(`${sub}/${f}`); }
        }
    }
    return out.sort();
}

/** 一个生成器文件导出的生成函数名。 */
function exportsOf(root: string, rel: string): string[] {
    try {
        const src = readFileSync(join(root, rel), "utf8");
        return [...src.matchAll(/export function ([A-Za-z0-9_]+)/g)].map((m) => m[1]!);
    } catch { return []; }
}

/** index.ts 里映射到这些函数的占位符 token。 */
function tokensOf(root: string, fns: string[]): string[] {
    let index: string;
    try { index = readFileSync(join(root, "scripts/resolvers/index.ts"), "utf8"); }
    catch { return []; }
    const out: string[] = [];
    for (const fn of fns) {
        const re = new RegExp(`^\\s*([A-Z][A-Z0-9_]*)\\s*:\\s*${fn}\\s*,`, "gm");
        for (const m of index.matchAll(re)) { out.push(m[1]!); }
    }
    return out;
}

/**
 * 登记表与盘上的双向对账 + 表内自洽。
 *
 * 双向是关键:只查一个方向,要么新生成器没人管、要么表里留着已删文件的僵尸条目,
 * 两种都会让"每个生成器都有人盯"这句话变成假的。
 *
 * `rows` 可注入,反面用例靠它喂坏样例。
 */
export function checkResolverRegistry(
    root: string,
    rows: readonly ResolverCoverage[] = RESOLVER_COVERAGE,
): string[] {
    const failures: string[] = [];
    const onDisk = new Set(discoverResolvers(root));
    const registered = new Set(rows.map((r) => r.file));

    for (const f of onDisk) {
        if (!registered.has(f)) {
            failures.push(
                `盘上有生成器但登记表里没有(等于没人盯着): ${f} —— ` +
                "去 test/helpers/resolver-coverage-registry.ts 加一条",
            );
        }
    }
    for (const f of registered) {
        if (!onDisk.has(f)) { failures.push(`登记表里有但盘上没有(僵尸条目): ${f}`); }
    }

    for (const r of rows) {
        if (!onDisk.has(r.file)) { continue; } // 僵尸条目已单独报过

        // exports 字段必须跟盘上一致 —— 过期的 exports 会让"守卫真提到它"那条检查
        // 拿一个不存在的名字去比,永远通过,于是装饰性登记就混过去了。
        const real = exportsOf(root, r.file).sort();
        const declared = [...r.exports].sort();
        if (real.join(",") !== declared.join(",")) {
            failures.push(
                `${r.file}: exports 与盘上不一致 —— 表里写 [${declared.join(", ")}],` +
                `盘上是 [${real.join(", ")}]`,
            );
        }

        if (r.guards.length === 0) {
            // 空守卫必须写清欠什么。允许空理由,豁免名单就会变成垃圾桶。
            if (!r.todo?.trim()) {
                failures.push(
                    `${r.file}: 没有守卫却也没写 todo —— ` +
                    "欠账要写明欠什么,否则下一个人无从判断该补什么",
                );
            }
            continue;
        }

        const names = [...real, ...tokensOf(root, real)];
        for (const g of r.guards) {
            if (!existsSync(join(root, g))) {
                failures.push(`${r.file}: 登记的守卫文件不在盘上: ${g}`);
                continue;
            }
            // 装饰性登记的防线:守卫文件必须真的提到这个生成器的导出名或 token。
            // 只写个文件名进表、里面一句相关断言都没有,这条会抓住。
            let src: string;
            try { src = readFileSync(join(root, g), "utf8"); }
            catch (err) {
                failures.push(`${r.file}: 守卫文件读不到 ${g}: ${(err as Error).message}`);
                continue;
            }
            if (names.some((n) => src.includes(n))) { continue; }

            // 直接引用找不到 —— 看是不是经装配器间接守的。
            // 这条路径不是放行通道:两头都要真的接得上,少一头就还是装饰性登记。
            if (!r.via) {
                failures.push(
                    `${r.file}: 守卫 ${g} 里找不到 [${names.join(", ")}] 中的任何一个 —— ` +
                    "登记是装饰性的,它并没有在守这个生成器。" +
                    "若是经装配器间接守的,填 via 字段指向那个装配器",
                );
                continue;
            }
            const viaPath = join(root, r.via);
            if (!existsSync(viaPath)) {
                failures.push(`${r.file}: via 指向的装配器不在盘上: ${r.via}`);
                continue;
            }
            let viaSrc: string;
            try { viaSrc = readFileSync(viaPath, "utf8"); }
            catch (err) {
                failures.push(`${r.file}: 装配器读不到 ${r.via}: ${(err as Error).message}`);
                continue;
            }
            // ① 装配器真的用了本生成器的导出 —— 否则这条路径根本不通
            if (!real.some((n) => viaSrc.includes(n))) {
                failures.push(
                    `${r.file}: 装配器 ${r.via} 里找不到 [${real.join(", ")}] —— ` +
                    "这条间接路径不通,登记仍是装饰性的",
                );
                continue;
            }
            // ② 守卫真的在走装配器 —— 否则它守的是别的东西
            const viaExports = exportsOf(root, r.via);
            if (!viaExports.some((n) => src.includes(n))) {
                failures.push(
                    `${r.file}: 守卫 ${g} 里找不到装配器的导出 [${viaExports.join(", ")}] —— ` +
                    "它并没有在走 via 声明的那条路径",
                );
            }
        }
    }

    return failures;
}

/** 当前还欠着守卫的生成器（供报表用，不是失败）。 */
export function resolversWithoutGuards(
    rows: readonly ResolverCoverage[] = RESOLVER_COVERAGE,
): string[] {
    return rows.filter((r) => r.guards.length === 0).map((r) => r.file).sort();
}
