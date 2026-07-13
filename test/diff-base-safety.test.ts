/**
 * @fileoverview 分支 diff 命令的安全门禁。
 *
 * 有一个写法会静默交出空 diff:
 *   DIFF_BASE=$(merge-base A || merge-base B) && git diff "$DIFF_BASE"
 * 两个 merge-base 都失败时命令替换整体失败,`&&` 短路,git diff 根本不执行。
 * 评审拿着空 diff 一路走到 APPROVE——它什么都没看,却以为没问题。
 *
 * 这个坑已经踩过两次:第一次在 review 模板的 Step 1,修掉之后,又在新写的
 * 补漏扫查提示词里原样写了回来。它散在 5 个生成器里,靠人记住是靠不住的,
 * 所以钉成门禁:谁再写出没有 HEAD 兜底的 diff 命令,这条测试就红。
 */
import {describe, test, expect} from "bun:test";
import {readdirSync, readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const GEN_DIR = join(ROOT, "scripts/generators");
const SKILLS_DIR = join(ROOT, "skills");

/** 收集一个目录下所有文件的内容(按后缀过滤)。 */
function filesWith(dir: string, ext: string): {path: string; text: string}[] {
    const out: {path: string; text: string}[] = [];
    for (const entry of readdirSync(dir, {withFileTypes: true, recursive: true})) {
        if (!entry.isFile() || !entry.name.endsWith(ext)) {
            continue;
        }
        const p = join(entry.parentPath ?? dir, entry.name);
        out.push({path: p.replace(ROOT + "/", ""), text: readFileSync(p, "utf8")});
    }
    return out;
}

/**
 * 找出所有 `DIFF_BASE=$(...)` 命令替换,挑出里面用了 merge-base 却没有兜底的。
 *
 * 判的是语义不是长相:兜底有两种合法形状——`|| git rev-parse HEAD`(退成 HEAD,
 * 后面直接 git diff),或者 `|| echo ""`(退成空串,后面必须有 if 分支显式处理)。
 * 两个都没有,就是那个会短路成空 diff 的写法。
 *
 * 按长相硬匹配(比如要求 merge-base 紧挨着 `&& git diff`)会漏:同一个雷有好几种
 * 写法,中间可能隔着别的字符。这个门禁自己就被这么骗过一次。
 */
function unsafeDiffBases(text: string): string[] {
    const subs = text.match(/DIFF_BASE=\$\([^)]*\)/g) ?? [];
    return subs.filter((sub) => {
        if (!sub.includes("merge-base")) {
            return false;
        }
        const hasHeadFallback = sub.includes("git rev-parse HEAD");
        const hasEmptyFallback = sub.includes('echo ""');
        return !hasHeadFallback && !hasEmptyFallback;
    });
}

describe("分支 diff 命令必须有 HEAD 兜底", () => {
    test("生成器源码里没有会短路成空 diff 的写法", () => {
        const offenders = filesWith(GEN_DIR, ".ts")
            .filter((f) => unsafeDiffBases(f.text).length > 0)
            .map((f) => f.path);
        expect(offenders).toEqual([]);
    });

    test("模板 .tmpl 里没有会短路成空 diff 的写法", () => {
        const offenders = filesWith(SKILLS_DIR, ".tmpl")
            .filter((f) => unsafeDiffBases(f.text).length > 0)
            .map((f) => f.path);
        expect(offenders).toEqual([]);
    });

    test("出厂的 SKILL.md 里没有会短路成空 diff 的写法", () => {
        const offenders = filesWith(SKILLS_DIR, ".md")
            .filter((f) => unsafeDiffBases(f.text).length > 0)
            .map((f) => f.path);
        expect(offenders).toEqual([]);
    });
});
