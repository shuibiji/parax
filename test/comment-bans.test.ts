/**
 * @fileoverview 注释三禁:bin/lib/scripts 的 .ts 注释不得有外部项目引用、历史/修复
 * 痕迹、规格编号;模板 .tmpl 正文只禁前两类(规格编号是模板的合法教学内容)。
 */
import {describe, test, expect} from "bun:test";
import {readdirSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {readRepo, commentBanHits, COMMENT_BANS} from "./helpers/skill-invariants";

const ROOT = join(import.meta.dir, "..");
const facts = readRepo(ROOT);

describe("注释三禁", () => {
    test("bin/lib/scripts 的 .ts 注释无违禁 token", () => {
        const offenders: string[] = [];
        for (const {path, content} of facts.tsFiles) {
            if (path === "scripts/skill-check.ts") {
                continue; // 校验脚本自身要引用禁令样例,不自扫
            }
            const hits = commentBanHits(content);
            if (hits.length) {
                offenders.push(`${path}(${hits.length})`);
            }
        }
        expect(offenders).toEqual([]);
    });

    test("Markdown 星号不算块注释，真正的块注释正文仍受检查", () => {
        const templateLiteral = [
            "const text = `",
            "**Phase 1 outputs:**",
            "`;",
        ].join("\n");
        expect(commentBanHits(templateLiteral)).toEqual([]);
        expect(commentBanHits(["/*", " * Phase 1", " */"].join("\n")))
            .toEqual(["* Phase 1"]);
    });

    test("模板 .tmpl 正文无外部引用 / 历史痕迹", () => {
        const TMPL_BANS = COMMENT_BANS.slice(0, 2);
        const skillsDir = join(ROOT, "skills");
        const offenders: string[] = [];
        for (const f of readdirSync(skillsDir, {recursive: true}) as string[]) {
            if (!f.endsWith(".tmpl")) {
                continue;
            }
            const raw = readFileSync(join(skillsDir, f), "utf8");
            // 去 frontmatter 和围栏块,剩下的是模板正文
            const body = raw.replace(/^---[\s\S]*?---\n/m, "").replace(/```[\s\S]*?```/g, "");
            for (const line of body.split("\n")) {
                if (TMPL_BANS.some((re) => re.test(line))) {
                    offenders.push(`skills/${f}`);
                    break;
                }
            }
        }
        expect(offenders).toEqual([]);
    });
});
