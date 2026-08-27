// Tier: gate · Cost: free · Method: production preamble assembly, real artifact parsers, and JSONL round trips
/**
 * @fileoverview 验证固定英文产物结构与用户语义语言互不混淆
 */
import {describe, expect, test} from "bun:test";
import {mkdtempSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {
    DESIGN_SYSTEM_HEADINGS,
    parseDesignSystem,
} from "../lib/design-system-artifact.ts";
import {appendJsonl, readJsonl} from "../lib/jsonl-store.ts";
import {
    addTodo,
    TODO_OPTIONAL_FIELDS,
    TODO_REQUIRED_FIELDS,
} from "../lib/todos-artifact.ts";
import {genPreamble} from "../scripts/resolvers/gen-preamble.ts";

// 汉字范围用于识别固定结构标签
const HAN = /[㐀-鿿]/u;
// 仓库根目录用于读取固定模板
const ROOT = join(import.meta.dir, "..");

/**
 * 生成包含中文语义内容的规范设计系统产物
 * @returns 固定英文结构与中文正文组成的 Markdown
 */
function designSystem(): string {
    const sections = DESIGN_SYSTEM_HEADINGS.flatMap((heading) => {
        if (heading === "Decisions Log") {
            return [
                `## ${heading}`,
                "",
                "| Date | Decision | Rationale |",
                "|---|---|---|",
                "| 2026-08-26 | 保留用户语言 | 用户要求中文内容原样记录 |",
            ];
        }
        return [`## ${heading}`, "", `${heading} 的用户语义内容`];
    });
    return ["# Design System — 示例项目", "", ...sections, ""].join("\n");
}

describe("artifact language contract", () => {
    test("injects the distinction into both preamble tiers", () => {
        for (const tier of [1, 2] as const) {
            const preamble = genPreamble(
                tier,
                "${PARAX_ROOT}",
                "${PARAX_ROOT}/bin/",
                "review",
                "claude",
                "claude",
            ).replace(/\s+/g, " ");
            expect(preamble).toContain("## Artifact Language");
            expect(preamble).toContain("Keep schema-defined artifact structure in English");
            expect(preamble).toContain("Write generated semantic content in the user's language");
            expect(preamble).toContain(
                "preserve that text unless the user explicitly requests translation or rewriting",
            );
            expect(preamble).toContain(
                "Dynamic headings may use the user's language when the heading itself is semantic content",
            );
        }
    });

    test("keeps registered machine labels in English", () => {
        const labels = [
            ...DESIGN_SYSTEM_HEADINGS,
            ...TODO_REQUIRED_FIELDS,
            ...TODO_OPTIONAL_FIELDS,
            "TODOS",
            "Completed",
            "Fixed",
        ];
        expect(labels.filter((label) => HAN.test(label))).toEqual([]);
    });

    test("covers artifact-producing Skills that do not load the shared preamble", () => {
        const bdd = readFileSync(join(ROOT, "skills", "bdd", "SKILL.md.tmpl"), "utf8")
            .replace(/\s+/g, " ");
        const contextSave = readFileSync(
            join(ROOT, "skills", "context-save", "SKILL.md.tmpl"),
            "utf8",
        ).replace(/\s+/g, " ");
        expect(bdd).toContain(
            "Keep the fixed report heading and Given/When/Then keywords in English",
        );
        expect(bdd).toContain("Write scenario titles and semantic steps in the user's language");
        expect(contextSave).toContain(
            "Keep the frontmatter keys and fixed headings below in English",
        );
        expect(contextSave).toContain("Write the title and semantic body in the user's language");
    });

    test("accepts Chinese semantic content but rejects a translated fixed heading", () => {
        const parsed = parseDesignSystem(designSystem());
        expect(parsed.project).toBe("示例项目");
        expect(parsed.sections.get("Product Context")).toContain("用户语义内容");
        expect(() => parseDesignSystem(designSystem().replace("## Typography", "## 字体")))
            .toThrow("Typography");
    });

    test("preserves Chinese TODO content under fixed English labels", () => {
        const root = mkdtempSync(join(tmpdir(), "parax-artifact-language-"));
        const target = join(root, "TODOS.md");
        try {
            addTodo(target, {
                component: "支付模块",
                title: "支持批量退款",
                what: "允许用户一次退款多个订单",
                why: "减少重复操作",
                context: "用户明确要求保留中文计划内容",
                effort: "M",
                priority: "P1",
                sourceKey: "plan:refund:batch",
            });
            const content = readFileSync(target, "utf8");
            expect(content).toContain("# TODOS");
            expect(content).toContain("## Completed");
            expect(content).toContain("## 支付模块");
            expect(content).toContain("### 支持批量退款");
            expect(content).toContain("**What:** 允许用户一次退款多个订单");
            expect(content).not.toContain("**内容:**");
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });

    test("preserves Chinese JSONL values under fixed English keys", () => {
        const root = mkdtempSync(join(tmpdir(), "parax-artifact-jsonl-"));
        const target = join(root, "records.jsonl");
        try {
            appendJsonl(target, {
                type: "plan",
                status: "open",
                summary: "支持批量退款",
            });
            const [record] = readJsonl(target) as Array<Record<string, unknown>>;
            expect(Object.keys(record!).sort()).toEqual(["status", "summary", "type"]);
            expect(record).toEqual({
                type: "plan",
                status: "open",
                summary: "支持批量退款",
            });
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });
});
