/**
 * @fileoverview 验证跨轮评审去重的身份、内容和作用域合同
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {genReviewCrossDedup} from "../scripts/resolvers/gen-review-cross-dedup.ts";

// 仓库根目录与动态生成的去重规则
const ROOT = join(import.meta.dir, "..");
const output = genReviewCrossDedup();

/**
 * 提取跨轮压制条件
 * @returns 三条压制条件组成的正文
 */
function suppressBlock(): string {
    const from = output.indexOf("Suppress a finding only when ALL of these hold");
    expect(from, "Suppression condition block is missing").toBeGreaterThan(-1);
    const to = output.indexOf("Print: ", from);
    expect(to, "Suppression condition block has no ending anchor").toBeGreaterThan(from);
    return output.slice(from, to);
}

// 三处跳过记录必须使用相同字段
const SKIPPED_SOURCES = [
    "scripts/resolvers/gen-review-cross-dedup.ts",
    "skills/review/SKILL.md",
    "skills/ship/sections/pre-merge-review.md",
] as const;

/**
 * 提取跳过记录写入形状中的字段
 * @param relativePath 仓库内文件路径
 * @returns 跳过记录字段集合
 */
function skippedFields(relativePath: string): Set<string> {
    const text = readFileSync(join(ROOT, relativePath), "utf8");
    const at = text.indexOf('"action":"skipped"');
    expect(at, `${relativePath}: skipped action shape is missing`).toBeGreaterThan(-1);
    const open = text.lastIndexOf("{", at);
    const close = text.indexOf("}", at);
    expect(open, `${relativePath}: skipped object opening brace is missing`).toBeGreaterThan(-1);
    expect(close, `${relativePath}: skipped object closing brace is missing`).toBeGreaterThan(open);
    const object = text.slice(open, close);
    return new Set(
        [...object.matchAll(/\\?"(\w+)\\?"\s*:/g)].map((match) => match[1]!),
    );
}

describe("skipped record field consistency", () => {
    test("extracts a non-empty skipped record shape from every source", () => {
        for (const file of SKIPPED_SOURCES) {
            expect(skippedFields(file).size, `${file}: no skipped fields were extracted`)
                .toBeGreaterThan(2);
        }
    });

    test("keeps every load-bearing field in all three sources", () => {
        for (const file of SKIPPED_SOURCES) {
            const actual = skippedFields(file);
            for (const required of [
                "fingerprint",
                "action",
                "file",
                "file_sha",
                "confidence",
            ]) {
                expect(
                    actual.has(required),
                    `${file}: skipped shape lacks ${required}; actual: ${[...actual].join(",")}`,
                ).toBe(true);
            }
        }
    });

    test("keeps the field set identical across all three sources", () => {
        const sets = SKIPPED_SOURCES.map((file) => ({file, fields: skippedFields(file)}));
        const base = sets[0]!;
        for (const other of sets.slice(1)) {
            const missing = [...base.fields].filter((field) => !other.fields.has(field));
            const extra = [...other.fields].filter((field) => !base.fields.has(field));
            expect(missing, `${other.file} lacks fields from ${base.file}`).toEqual([]);
            expect(extra, `${other.file} adds fields beyond ${base.file}`).toEqual([]);
        }
    });
});

describe("suppression favors repeated reports over hidden findings", () => {
    test("extracts a substantive suppression block", () => {
        expect(suppressBlock().length).toBeGreaterThan(200);
    });

    test("requires a matching fingerprint", () => {
        expect(suppressBlock()).toMatch(/fingerprint matches a prior/);
    });

    test("requires the same file independently of the fingerprint", () => {
        // 自定义指纹可能不含路径，因此文件身份需要单独判断
        expect(suppressBlock(), "Same-file identity requirement is missing")
            .toMatch(/same file|file path .*equals|identical file/i);
    });

    test("requires unchanged file content since the prior skip", () => {
        expect(suppressBlock()).toMatch(/equals that skip's stored \\?`file_sha\\?`/);
    });

    test("requires matching plan context", () => {
        expect(suppressBlock()).toMatch(/plan\` context matches/);
    });

    test("raises the finding when identity is uncertain", () => {
        expect(output, "Uncertain finding identity has no fail-open rule")
            .toMatch(/When uncertain whether two findings\s*are the same, raise rather than suppress/);
    });
});

describe("working-tree content is the change baseline", () => {
    test("records the file content fingerprint at skip time", () => {
        expect(output, "Skipped record shape has no file_sha")
            .toMatch(/"action":"skipped"[^}]*"file_sha":/);
        expect(output, "File fingerprint calculation is missing").toMatch(/git hash-object/);
    });

    test("captures the working-tree content at the moment of the skip", () => {
        expect(output).toMatch(/at skip time, from the working tree/);
    });

    test("compares content instead of deriving a changed-file list", () => {
        expect(output, "Content fingerprint comparison is missing")
            .toMatch(/git hash-object -- "<that skip's file>"/);
        expect(output, "Suppression still derives identity from git diff")
            .not.toMatch(/git diff --name-only/);
        expect(output).toMatch(/\\?`commit\\?` is audit trail only/);
    });

    test("fails open when the current skipped file is unreadable", () => {
        const flat = output.replace(/\s+/g, " ");
        expect(flat).toContain("Every skipped entry has a strictly parsed `file_sha`");
        expect(flat).toContain("If the file is unreadable now, what the user saw cannot be compared");
        expect(flat).toContain("Fail OPEN: raise the finding rather than suppress it");
        expect(flat).toContain("Do NOT fall back to the record's `commit`");
    });

    test("explains why a commit alone is insufficient", () => {
        expect(output).toMatch(/uncommitted|working tree/i);
    });
});

describe("only skipped findings drive suppression", () => {
    test("requires fixed and auto-fixed findings to be checked again", () => {
        expect(output).toMatch(/Ignore \\?`fixed\\?` \/ \\?`auto-fixed\\?` entries/);
        expect(output).toMatch(/those findings can recur and must\s*be re-checked/);
    });

    test("uses only skipped findings for future suppression", () => {
        expect(output).toMatch(/Only \\?`skipped\\?` drives future suppression/);
    });
});

describe("generated suppression text stays synchronized", () => {
    const sites = [
        "skills/review/SKILL.md",
        "skills/ship/sections/pre-merge-review.md",
    ];

    test("embeds the exact generator output in both products", () => {
        for (const relativePath of sites) {
            expect(
                readFileSync(join(ROOT, relativePath), "utf8"),
                `${relativePath} differs from the generator output`,
            ).toContain(output);
        }
    });
});

describe("suppression scope matches the review order", () => {
    // 空白折叠只忽略散文换行，不放宽正文合同
    const flat = output.replace(/\s+/g, " ");

    test("limits suppression to the merged checklist findings", () => {
        expect(flat, "Suppression scope statement is missing")
            .toContain("Scope: the checklist findings merged above.");
    });

    test("states that suppression runs before adversarial review", () => {
        expect(flat, "Review-order limitation is missing")
            .toContain("runs before the adversarial review");
    });

    test("reports when adversarial review raises a prior skipped finding", () => {
        expect(flat, "Adversarial repeat disclosure is missing")
            .toContain("the adversarial pass re-raised it");
    });

    test("keeps adversarial review after cross-review dedup", () => {
        const document = readFileSync(join(ROOT, "skills/review/SKILL.md"), "utf8");
        const dedup = document.indexOf("### Cross-review dedup");
        const adversarial = document.indexOf("\n## Adversarial Review");
        expect(dedup, "Cross-review dedup section is missing").toBeGreaterThan(-1);
        expect(adversarial, "Adversarial Review section is missing").toBeGreaterThan(-1);
        expect(
            adversarial,
            "Adversarial Review now precedes dedup, so the generated order statement is stale",
        ).toBeGreaterThan(dedup);
    });
});
