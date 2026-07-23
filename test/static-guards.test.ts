/**
 * @fileoverview 静态守卫:除统一适配器 parax-codex.ts 外,任何模板/构建占位符/源码
 * 不得直接调 codex 命令行。裸调会绕过探活、解析、认证加固。扫模板源 + bin/lib/scripts
 * + hosts 的全部 .ts。
 */
import {describe, test, expect} from "bun:test";
import {readdirSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {readRepo, rawCodexExecOffenders} from "./helpers/skill-invariants";

const ROOT = join(import.meta.dir, "..");
const facts = readRepo(ROOT);

describe("codex 调用收口", () => {
    test("只有适配器可直接调 codex,其余一律裸调即违规", () => {
        const files: {path: string; content: string}[] = facts.tmplEntries.map(
            (e) => ({path: `skills/${e.skill}/SKILL.md.tmpl`, content: e.content}),
        );
        files.push(...facts.tsFiles);
        for (const f of readdirSync(join(ROOT, "hosts"), {recursive: true}) as string[]) {
            if (f.endsWith(".ts")) {
                files.push({path: `hosts/${f}`, content: readFileSync(join(ROOT, "hosts", f), "utf8")});
            }
        }
        // 校验脚本自身要引用被禁的模式名才能检查它,不是真的调用方,从扫描面剔除。
        const scanned = files.filter((f) => !f.path.endsWith("scripts/skill-check.ts"));
        expect(rawCodexExecOffenders(scanned)).toEqual([]);
    });
});

// ---- slug 自算契约守卫:防复发 ----
// parax-review-log / parax-learning 内部自算 slug,调用方一律不传。挡住两类复发:
// ① slug 参数残留(<slug>/$SLUG/${SLUG} 跟在 write/read/log/search 后);② JSON 当位置参数
// (log/write 后跟单引号内容——应走 stdin/管道)。判据锚在「工具名 + 子命令」上并容忍
// 闭合引号路径与多空白;不要求 /bin/ 前缀(否则 `"$ROOT/bin/x.ts" log` 这类漏判),
// 代价是散文里若写出同形态命令也会被抓——真调用与散文示例本就该同步更新,可接受。
// 扫源模板+生成器+已提交产物(.agents 是 gitignore 产物,由 host build 单独重建,不在此)。
function collectSlugScanFiles(): {path: string; content: string}[] {
    const out: {path: string; content: string}[] = [];
    for (const f of readdirSync(join(ROOT, "skills"), {recursive: true}) as string[]) {
        if (f.endsWith(".tmpl") || f.endsWith(".md")) {
            out.push({path: `skills/${f}`, content: readFileSync(join(ROOT, "skills", f), "utf8")});
        }
    }
    for (const f of readdirSync(join(ROOT, "scripts", "generators"), {recursive: true}) as string[]) {
        if (f.endsWith(".ts")) {
            out.push({path: `scripts/generators/${f}`, content: readFileSync(join(ROOT, "scripts", "generators", f), "utf8")});
        }
    }
    return out;
}

// 路径可能带闭合引号(`"$ROOT/bin/parax-learning.ts" log`),空白可能是多空格/制表符;
// $SLUG 后加边界,免得 $SLUG_SUFFIX 之类被误当残留。
const SLUG_RESIDUE = /parax-(?:review-log|learning)\.ts["']?\s+(?:write|read|log|search)\s+(?:<slug>|"?\$\{?SLUG\}?"?(?![A-Z_]))/;
const POSITIONAL_JSON = /parax-(?:review-log\.ts["']?\s+write|learning\.ts["']?\s+log)\s+'/;

describe("slug 自算契约守卫(防复发)", () => {
    const scan = collectSlugScanFiles();

    test("write/read/log/search 后不得残留 slug 参数(<slug>/$SLUG)", () => {
        const offenders: string[] = [];
        for (const f of scan) {
            f.content.split("\n").forEach((line, i) => {
                if (SLUG_RESIDUE.test(line)) offenders.push(`${f.path}:${i + 1}`);
            });
        }
        expect(offenders).toEqual([]);
    });

    test("log/write 的 JSON 不得作位置参数(必走 stdin/管道)", () => {
        const offenders: string[] = [];
        for (const f of scan) {
            f.content.split("\n").forEach((line, i) => {
                if (POSITIONAL_JSON.test(line)) offenders.push(`${f.path}:${i + 1}`);
            });
        }
        expect(offenders).toEqual([]);
    });
});
