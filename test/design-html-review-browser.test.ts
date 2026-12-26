/**
 * @fileoverview 验证真实浏览器执行设计页面的排版和交互检查
 */
import {expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {readImageMetadata} from "../lib/image-metadata.ts";

const ROOT = join(import.meta.dir, "..");

/**
 * 在隔离状态目录执行生产设计命令
 * @param root 测试根目录
 * @param browserTmp 浏览器专用的短临时目录
 * @param script 生产 CLI 路径
 * @param args 命令参数
 */
async function cli(root: string, browserTmp: string, script: string, ...args: string[]): Promise<Record<string, unknown>> {
    const home = join(root, "home");
    const child = Bun.spawn([process.execPath, join(ROOT, "bin", script), ...args], {
        cwd: root,
        env: {...process.env, HOME: home, PARAX_STATE_ROOT: join(home, ".parax"),
            TMPDIR: browserTmp, SLUG: "fixture", PARAX_PROJECT_SLUG: "fixture"},
        stdout: "pipe", stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([
        new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited,
    ]);
    if (exitCode !== 0) {
        throw new Error(`${script} ${args[0]} exited ${exitCode}: ${stderr}`);
    }
    return JSON.parse(stdout) as Record<string, unknown>;
}

test("real Browser measures Pretext at four widths and observes the primary action", async () => {
    const root = mkdtempSync(join(tmpdir(), "parax-html-review-browser-"));
    const browserTmp = mkdtempSync(join(tmpdir(), "px-browser-"));
    mkdirSync(join(root, "home"));
    const source = join(root, "source.html");
    const rendered = join(root, "rendered.html");
    const screenshots = join(root, "home", ".parax", "projects", "fixture", "designs", "browser-check", "screenshots");
    mkdirSync(screenshots, {recursive: true});
    writeFileSync(source, [
        '<!doctype html><html><meta name="viewport" content="width=device-width"><title>Queue review</title>',
        '<main><h1>Queue review</h1><p id="copy">Queue status is visible after loading.</p>',
        '<button id="inspect">Inspect queue</button><p id="status"></p></main>',
        '<!-- PARAX_PRETEXT_BUNDLE --><script>',
        "document.fonts.ready.then(() => { const p = document.getElementById('copy');",
        "let prepared = Pretext.prepare(p.textContent, '16px Arial');",
        "function relayout() { p.dataset.lineCount = String(Pretext.layout(prepared, p.clientWidth, 24).lineCount); p.dataset.measureWidth = String(p.clientWidth); }",
        "relayout(); new ResizeObserver(() => requestAnimationFrame(relayout)).observe(p);",
        "new MutationObserver(() => { prepared = Pretext.prepare(p.textContent, '16px Arial'); relayout(); }).observe(p, {childList:true,characterData:true,subtree:true}); });",
        "document.getElementById('inspect').onclick = () => document.getElementById('status').textContent = 'Queue ready';",
        '</script></html>',
    ].join("\n"));
    const page = Bun.serve({hostname: "127.0.0.1", port: 0,
        /**
         * 返回实际内联后的可运行页面
         */
        fetch() {
            return new Response(readFileSync(rendered), {headers: {"content-type": "text/html"}});
        },
    });
    try {
        await cli(root, browserTmp, "parax-design-html.ts", "inline", source, rendered);
        expect(readFileSync(rendered, "utf8")).toContain('data-parax-pretext="0.0.8"');
        const status = await cli(root, browserTmp, "parax-browser.ts", "status");
        expect(status.available, String(status.reason)).toBe(true);
        await cli(root, browserTmp, "parax-browser.ts", "goto", `http://127.0.0.1:${page.port}/`);
        for (const width of [375, 768, 1024, 1440]) {
            await cli(root, browserTmp, "parax-browser.ts", "viewport", String(width), "900");
            const image = join(screenshots, `${width}.png`);
            await cli(root, browserTmp, "parax-browser.ts", "screenshot", image);
            expect(existsSync(image)).toBe(true);
            expect(readImageMetadata(image)).toMatchObject({mimeType: "image/png", width, height: 900});
            const measure = await cli(root, browserTmp, "parax-browser.ts", "js", "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => { const p = document.querySelector('#copy'); resolve(JSON.stringify({lines:p.dataset.lineCount,measured:p.dataset.measureWidth,current:p.clientWidth})); })))");
            const dimensions = JSON.parse((measure.result as {value: string}).value);
            expect(Number(dimensions.lines)).toBeGreaterThan(0);
            expect(dimensions.measured).toBe(String(dimensions.current));
        }
        const changed = await cli(root, browserTmp, "parax-browser.ts", "js", "new Promise(resolve => { const p = document.querySelector('#copy'); p.textContent = Array(200).fill('Queue status updated').join(' '); requestAnimationFrame(() => requestAnimationFrame(() => resolve(Number(p.dataset.lineCount)))); })");
        expect(Number((changed.result as {value: number}).value)).toBeGreaterThan(1);
        const snapshot = await cli(root, browserTmp, "parax-browser.ts", "snapshot");
        expect(JSON.stringify(snapshot)).toContain("Inspect queue");
        await cli(root, browserTmp, "parax-browser.ts", "click", "#inspect");
        const measured = await cli(root, browserTmp, "parax-browser.ts", "js", "JSON.stringify({lineCount:document.querySelector('#copy').dataset.lineCount,ready:document.querySelector('#status').textContent,overflow:document.documentElement.scrollWidth>innerWidth})");
        const values = JSON.parse((measured.result as {value: string}).value);
        expect(Number(values.lineCount)).toBeGreaterThan(0);
        expect(values).toMatchObject({ready: "Queue ready", overflow: false});
        const messages = await cli(root, browserTmp, "parax-browser.ts", "console");
        expect((messages.result as {entries: unknown[]}).entries).toEqual([]);
        const network = await cli(root, browserTmp, "parax-browser.ts", "network");
        expect((network.result as {entries: unknown[]}).entries.length).toBeGreaterThan(0);

        await cli(root, browserTmp, "parax-browser.ts", "stop");
        const shot = join(screenshots, "restored.png");
        const previews = join(screenshots, "previews");
        for (const args of [["viewport", "375", "812"], ["screenshot", shot], ["responsive", previews]]) {
            await expect(cli(root, browserTmp, "parax-browser.ts", ...args))
                .rejects.toThrow("exited 1: No active browser daemon for this project");
        }
        expect(existsSync(shot)).toBe(false);
        expect(existsSync(previews)).toBe(false);
        await cli(root, browserTmp, "parax-browser.ts", "load-html", rendered);
        expect(JSON.stringify(await cli(root, browserTmp, "parax-browser.ts", "snapshot"))).toContain("Inspect queue");
        await cli(root, browserTmp, "parax-browser.ts", "viewport", "375", "812");
        await cli(root, browserTmp, "parax-browser.ts", "screenshot", shot);
        expect(readImageMetadata(shot)).toMatchObject({mimeType: "image/png", width: 375, height: 812});
    } finally {
        try {
            await cli(root, browserTmp, "parax-browser.ts", "stop", "--force");
        } finally {
            page.stop(true);
            rmSync(root, {recursive: true, force: true});
            rmSync(browserTmp, {recursive: true, force: true});
        }
    }
}, 120_000);
