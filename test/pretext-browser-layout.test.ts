/**
 * @fileoverview 验证 Pretext 在四种视口宽度下的真实浏览器布局
 *
 * Tier: gate · Cost: free · Method: non-skipping real Chromium layout at all four required widths with network blocked.
 */
import {afterEach, describe, expect, test} from "bun:test";
import {existsSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {chromium} from "playwright";

import {PRETEXT_HTML_SENTINEL, writeStandalonePretextHtml} from "../lib/pretext-artifact.ts";

const ROOT = join(import.meta.dir, "..");
const roots: string[] = [];
const executablePath = [
    process.env.PARAX_TEST_BROWSER_EXECUTABLE,
    chromium.executablePath(),
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
].find((candidate): candidate is string => typeof candidate === "string" && existsSync(candidate));

/**
 * 构造带 Pretext 布局脚本的独立页面
 * @returns 页面源码
 */
function html(): string {
    return [
        "<!doctype html>",
        '<html><head><meta charset="utf-8"><style>',
        "html,body{margin:0;padding:0}",
        "#copy{box-sizing:border-box;width:calc(100vw - 64px);margin:32px;font:16px Arial,sans-serif;line-height:24px;overflow-wrap:normal;word-break:normal}",
        "</style></head><body>",
        '<div id="copy">Pretext must measure this deliberately long sentence across every required responsive viewport without loading any external script, font, stylesheet, image, or other network resource.</div>',
        PRETEXT_HTML_SENTINEL,
        "<script>",
        "const copy = document.getElementById('copy');",
        "let relayoutCount = 0;",
        "function relayout(){",
        "  const prepared = Pretext.prepareWithSegments(copy.textContent, '16px Arial');",
        "  const result = Pretext.layoutWithLines(prepared, copy.clientWidth, 24);",
        "  const lineCount = result.lines.length;",
        "  copy.dataset.lineCount = String(lineCount);",
        "  copy.dataset.height = String(lineCount * 24);",
        "  copy.dataset.layoutWidth = String(copy.clientWidth);",
        "  copy.dataset.relayoutCount = String(++relayoutCount);",
        "}",
        "document.fonts.ready.then(() => { relayout(); new ResizeObserver(() => requestAnimationFrame(relayout)).observe(copy); document.body.dataset.ready = 'true'; });",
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

describe("Pretext real browser layout", () => {
    test("lays out at 375, 768, 1024, and 1440 without network access or overflow", async () => {
        if (!executablePath) {
            throw new Error("real Chromium executable is required for the Pretext layout gate");
        }
        const root = mkdtempSync(join(tmpdir(), "parax-pretext-browser-"));
        roots.push(root);
        const template = join(root, "template.html");
        const output = join(root, "standalone.html");
        writeFileSync(template, html());
        writeStandalonePretextHtml({
            templatePath: template,
            targetPath: output,
            bundlePath: join(ROOT, "assets", "pretext", "pretext.js"),
        });

        const browser = await chromium.launch({headless: true, executablePath});
        try {
            const context = await browser.newContext({viewport: {width: 375, height: 800}});
            const page = await context.newPage();
            const network: string[] = [];
            page.on("request", (request) => {
                if (/^https?:/.test(request.url())) {
                    network.push(request.url());
                }
            });
            await page.route(/^https?:\/\//, (route) => route.abort());
            await page.setContent(await Bun.file(output).text(), {waitUntil: "load"});
            await page.waitForFunction("document.body.dataset.ready === 'true'");
            await page.waitForFunction("Number(document.getElementById('copy').dataset.relayoutCount || 0) >= 2");
            expect(await page.evaluate<boolean>("typeof Pretext === 'object'")).toBe(true);

            const widths = [375, 768, 1024, 1440];
            const results: Array<{width: number; lineCount: number; height: number; domHeight: number; overflow: boolean}> = [];
            for (const width of widths) {
                const before = Number(await page.evaluate("document.getElementById('copy').dataset.relayoutCount || 0"));
                if (page.viewportSize()?.width !== width) {
                    await page.setViewportSize({width, height: 800});
                    await page.waitForFunction(
                        `(() => {
                            const node = document.getElementById('copy');
                            return Number(node.dataset.relayoutCount || 0) > ${before}
                                && Number(node.dataset.layoutWidth) === node.clientWidth;
                        })()`,
                    );
                }
                const measured = await page.evaluate(`(() => {
                    const node = document.getElementById('copy');
                    return {
                        width: ${width},
                        lineCount: Number(node.dataset.lineCount),
                        height: Number(node.dataset.height),
                        domHeight: node.getBoundingClientRect().height,
                        overflow: node.scrollWidth > node.clientWidth,
                    };
                })()` ) as {width: number; lineCount: number; height: number; domHeight: number; overflow: boolean};
                expect(measured.lineCount).toBeGreaterThan(0);
                expect(measured.height).toBe(measured.lineCount * 24);
                expect(Math.abs(measured.domHeight - measured.height), JSON.stringify(measured)).toBeLessThanOrEqual(1);
                expect(measured.overflow).toBe(false);
                results.push(measured);
            }
            expect(results.map((result) => result.width)).toEqual(widths);
            for (let index = 1; index < results.length; index++) {
                expect(results[index]!.lineCount).toBeLessThanOrEqual(results[index - 1]!.lineCount);
            }
            expect(network).toEqual([]);
            await context.close();
        } finally {
            await browser.close();
        }
    });
});
