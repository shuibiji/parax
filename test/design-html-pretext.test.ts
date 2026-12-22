/**
 * @fileoverview 验证独立 HTML 产物内联仓库里提交的 Pretext 脚本
 */
import {afterEach, describe, expect, test} from "bun:test";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {
    PRETEXT_HTML_SENTINEL,
    inlinePretextHtml,
    writeStandalonePretextHtml,
} from "../lib/design/design-pretext.ts";

const ROOT = join(import.meta.dir, "..");
const BUNDLE = join(ROOT, "assets", "pretext", "pretext.js");
const roots: string[] = [];

/**
 * 构建带 Pretext 哨兵的 HTML 模板
 * @param sentinel Pretext 哨兵
 * @returns HTML 模板
 */
function template(sentinel = PRETEXT_HTML_SENTINEL): string {
    return [
        "<!doctype html>",
        '<html><head><meta charset="utf-8"></head><body>',
        '<p id="copy">A long piece of text that must wrap across multiple lines at narrow widths.</p>',
        sentinel,
        "<script>",
        "const node = document.querySelector('#copy');",
        "const prepared = Pretext.prepareWithSegments(node.textContent, getComputedStyle(node).font);",
        "const result = Pretext.layoutWithLines(prepared, node.clientWidth, 24);",
        "node.dataset.pretextLines = String(result.lineCount);",
        "node.dataset.pretextHeight = String(result.height);",
        "</script>",
        "</body></html>",
        "",
    ].join("\n");
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("standalone Pretext artifact", () => {
    test("inlines the committed bundle exactly once without a network import", () => {
        const output = inlinePretextHtml(template(), readFileSync(BUNDLE, "utf8"));
        expect(output).not.toContain(PRETEXT_HTML_SENTINEL);
        expect(output.match(/data-parax-pretext="0\.0\.8"/g)).toHaveLength(1);
        expect(output).toContain("var Pretext=");
        expect(output).toContain("Pretext.prepareWithSegments");
        expect(output).toContain("Pretext.layoutWithLines");
        expect(output).not.toMatch(/(?:esm\.sh|unpkg|jsdelivr|<script[^>]+src=)[^\n]*/i);
    });

    test("renders a template larger than eight MiB using the runtime bundle", () => {
        const root = mkdtempSync(join(tmpdir(), "parax-pretext-large-"));
        roots.push(root);
        const source = join(root, "template.html");
        const target = join(root, "output.html");
        const body = "<!doctype html><main>" + "x".repeat(8 * 1024 * 1024) + "</main>";
        const footer = "<footer>Queue</footer>";
        writeFileSync(source, body + PRETEXT_HTML_SENTINEL + footer);
        const run = Bun.spawnSync([process.execPath, join(ROOT, "bin/parax-design-html.ts"), "inline", source, target], {
            env: {...process.env, PARAX_ROOT: root}, stdout: "pipe", stderr: "pipe",
        });
        expect(run.exitCode, run.stderr.toString()).toBe(0);
        expect(readFileSync(target, "utf8")).toBe(`${body}<script data-parax-pretext="0.0.8">\n${readFileSync(BUNDLE, "utf8")}</script>${footer}`);
    });

    test("rejects a missing or duplicate marker and a bundle that would close the script", () => {
        const bundle = readFileSync(BUNDLE, "utf8");
        expect(() => inlinePretextHtml(template(""), bundle)).toThrow(/exactly one/i);
        expect(() => inlinePretextHtml(template(`${PRETEXT_HTML_SENTINEL}\n${PRETEXT_HTML_SENTINEL}`), bundle))
            .toThrow(/exactly one/i);
        expect(() => inlinePretextHtml(template(), `${bundle}\n// </script>`)).toThrow(/cannot be embedded safely/i);
    });

    test("replaces the sentinel with the committed script in the target file", () => {
        const root = mkdtempSync(join(tmpdir(), "parax-pretext-html-"));
        roots.push(root);
        const source = join(root, "template.html");
        const target = join(root, "standalone.html");
        writeFileSync(source, template());
        const result = writeStandalonePretextHtml({templatePath: source, targetPath: target, bundlePath: BUNDLE});
        expect(result).toEqual({targetPath: target, pretextVersion: "0.0.8"});
        const script = `<script data-parax-pretext="0.0.8">\n${readFileSync(BUNDLE, "utf8")}</script>`;
        expect(readFileSync(target, "utf8")).toBe(template(script));
    });
});
