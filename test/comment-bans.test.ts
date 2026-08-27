/**
 * @fileoverview 验证源码注释和模板正文不含禁用内容
 */
import {describe, expect, test} from "bun:test";
import {readdirSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {COMMENT_BANS, commentBanHits, readRepo} from "./helpers/skill-invariants";

const ROOT = join(import.meta.dir, "..");
const facts = readRepo(ROOT);

describe("comment bans", () => {
    test("TypeScript comments under bin lib and scripts contain no banned token", () => {
        const offenders: string[] = [];
        for (const {path, content} of facts.tsFiles) {
            if (path === "scripts/skill-check.ts") {
                // 校验脚本需要包含禁用样例，因此不检查自身
                continue;
            }
            const hits = commentBanHits(content);
            if (hits.length) {
                offenders.push(`${path}(${hits.length})`);
            }
        }
        expect(offenders).toEqual([]);
    });

    test("Markdown emphasis is not a block comment while real comments remain checked", () => {
        const templateLiteral = [
            "const text = `",
            "**Phase 1 outputs:**",
            "`;",
        ].join("\n");
        expect(commentBanHits(templateLiteral)).toEqual([]);
        expect(commentBanHits(["/*", " * Phase 1", " */"].join("\n")))
            .toEqual(["* Phase 1"]);
    });

    test("template prose contains no external references or change history", () => {
        const templateBans = COMMENT_BANS.slice(0, 2);
        const skillsDir = join(ROOT, "skills");
        const offenders: string[] = [];
        for (const file of readdirSync(skillsDir, {recursive: true}) as string[]) {
            if (!file.endsWith(".tmpl")) {
                continue;
            }
            const raw = readFileSync(join(skillsDir, file), "utf8");
            // 只检查去掉 frontmatter 和代码围栏后的模板正文
            const body = raw.replace(/^---[\s\S]*?---\n/m, "")
                .replace(/```[\s\S]*?```/g, "");
            for (const line of body.split("\n")) {
                if (templateBans.some((pattern) => pattern.test(line))) {
                    offenders.push(`skills/${file}`);
                    break;
                }
            }
        }
        expect(offenders).toEqual([]);
    });
});
