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
            const hits = commentBanHits(content);
            if (hits.length) {
                offenders.push(`${path}(${hits.length})`);
            }
        }
        expect(offenders).toEqual([]);
    });

    test("detects real comments without scanning strings, templates or regular expressions", () => {
        const templateLiteral = [
            'const url = "https://example.org/Phase 1";',
            'const pattern = /[/*]Phase 1/;',
            "const text = `// Phase 1 /*",
            "**Phase 1 outputs:**",
            "`;",
        ].join("\n");
        expect(commentBanHits(templateLiteral)).toEqual([]);
        expect(commentBanHits('const path = "https://example.org"; /* Phase 2 */ const label = "Phase 3"; // Phase 4'))
            .toEqual(["/* Phase 2 */", "// Phase 4"]);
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
            const body = raw.replace(/^---\n[\s\S]*?\n---\n/, "")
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
