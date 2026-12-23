/**
 * @fileoverview 验证四种组件文件格式经真实框架编译后能在浏览器交互
 */
import {expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {extname, join, relative, sep} from "node:path";

import {readImageMetadata} from "../lib/image-metadata.ts";

const ROOT = join(import.meta.dir, "..");
const FORMATS = [
    {framework: "react", language: "ts", extension: "tsx"},
    {framework: "react", language: "js", extension: "jsx"},
    {framework: "svelte", language: "ts", extension: "svelte"},
    {framework: "svelte", language: "js", extension: "svelte"},
    {framework: "vue", language: "ts", extension: "vue"},
    {framework: "vue", language: "js", extension: "vue"},
] as const;

/**
 * 在隔离目录运行依赖安装、编译或正式浏览器命令
 * @param cwd 临时项目目录
 * @param env 隔离环境
 * @param command 可执行程序
 * @param args 命令参数
 * @returns 标准输出
 */
async function run(cwd: string, env: Record<string, string>, command: string, ...args: string[]): Promise<string> {
    const child = Bun.spawn([command, ...args], {cwd, env, stdout: "pipe", stderr: "pipe"});
    const [stdout, stderr, exitCode] = await Promise.all([
        new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited,
    ]);
    expect(exitCode, `${command} ${args.join(" ")}: ${stderr}`).toBe(0);
    return stdout;
}

/**
 * 生成带实际排版计算和点击行为的组件夹具
 * @param framework 组件框架
 * @param language 组件脚本语言
 * @returns 组件源码
 */
function component(framework: string, language: string): string {
    const typed = language === "ts";
    if (framework === "react") {
        return `import {useState} from "react";
import {prepare, layout} from "@chenglou/pretext";
export default function App() {
    const [status, setStatus] = useState("Idle");
    const lines${typed ? ": number" : ""} = layout(prepare("Queue ready", "16px Arial"), 240, 24).lineCount;
    return <main data-lines={lines}><button id="inspect" onClick={() => setStatus("Queue ready")}>Inspect queue</button><p id="status">{status}</p></main>;
}`;
    }
    if (framework === "svelte") {
        return `<script${typed ? ' lang="ts"' : ""}>
import {prepare, layout} from "@chenglou/pretext";
let status${typed ? ": string" : ""} = $state("Idle");
const lines${typed ? ": number" : ""} = layout(prepare("Queue ready", "16px Arial"), 240, 24).lineCount;
</script>
<main data-lines={lines}><button id="inspect" onclick={() => status = "Queue ready"}>Inspect queue</button><p id="status">{status}</p></main>`;
    }
    return `<script setup${typed ? ' lang="ts"' : ""}>
import {ref} from "vue";
import {prepare, layout} from "@chenglou/pretext";
const status = ref("Idle");
const lines${typed ? ": number" : ""} = layout(prepare("Queue ready", "16px Arial"), 240, 24).lineCount;
</script>
<template><main :data-lines="lines"><button id="inspect" @click="status = 'Queue ready'">Inspect queue</button><p id="status">{{ status }}</p></main></template>`;
}

test("React TSX/JSX and Svelte/Vue TS/JS compile and render in the real Browser", async () => {
    const sandbox = mkdtempSync(join(tmpdir(), "parax-framework-browser-"));
    const root = join(sandbox, "app");
    mkdirSync(root);
    const browserTmp = mkdtempSync(join(tmpdir(), "px-browser-"));
    const home = join(sandbox, "home");
    const design = join(home, ".parax", "projects", "fixture", "designs", "queue-20260910");
    mkdirSync(design, {recursive: true});
    const env = {...process.env, HOME: home, TMPDIR: browserTmp,
        PARAX_STATE_ROOT: join(home, ".parax"), SLUG: "fixture", PARAX_PROJECT_SLUG: "fixture"} as Record<string, string>;
    writeFileSync(join(root, "package.json"), JSON.stringify({private: true, type: "module", dependencies: {
        "@chenglou/pretext": "0.0.8", react: "19.2.0", "react-dom": "19.2.0",
        svelte: "5.44.0", vue: "3.5.22", vite: "7.1.9",
        "@sveltejs/vite-plugin-svelte": "6.2.1", "@vitejs/plugin-vue": "6.0.2",
    }}));
    writeFileSync(join(root, "vite.config.mjs"), `import {defineConfig} from "vite";
import vue from "@vitejs/plugin-vue";
import {svelte} from "@sveltejs/vite-plugin-svelte";
export default defineConfig({
    plugins: [vue(), svelte()], esbuild: {jsx: "automatic"},
    resolve: {dedupe: ["@chenglou/pretext", "react", "svelte", "vue"]},
});\n`);
    const page = Bun.serve({hostname: "127.0.0.1", port: 0,
        /**
         * 返回本轮实际编译产物
         * @param request 浏览器请求
         */
        fetch(request) {
            const pathname = new URL(request.url).pathname;
            const file = join(root, "dist", pathname === "/" ? "index.html" : pathname.slice(1));
            if (!existsSync(file)) {
                return new Response("Not found", {status: 404});
            }
            return new Response(Bun.file(file), {headers: {"content-type": extname(file) === ".js"
                ? "text/javascript" : "text/html"}});
        },
    });
    try {
        await run(root, env, process.execPath, "install", "--no-progress");
        await run(root, env, process.execPath, join(ROOT, "bin/parax-browser.ts"), "status");
        for (const format of FORMATS) {
            const source = join(design, `finalized.${format.extension}`);
            writeFileSync(source, component(format.framework, format.language));
            const path = relative(root, source).split(sep).join("/");
            const entry = format.framework === "react"
                ? `import {createRoot} from "react-dom/client"; import App from "${path}"; createRoot(document.getElementById("app")).render(<App/>);`
                : format.framework === "svelte"
                    ? `import {mount} from "svelte"; import App from "${path}"; mount(App, {target: document.getElementById("app")});`
                    : `import {createApp} from "vue"; import App from "${path}"; createApp(App).mount("#app");`;
            writeFileSync(join(root, "entry.jsx"), entry);
            writeFileSync(join(root, "index.html"), '<!doctype html><html><meta name="viewport" content="width=device-width"><link rel="icon" href="data:,"><div id="app"></div><script type="module" src="/entry.jsx"></script></html>');
            await run(root, env, process.execPath, "node_modules/vite/bin/vite.js", "build");
            /**
             * 在当前隔离项目中运行正式浏览器命令
             * @param args 浏览器命令参数
             */
            const browser = (...args: string[]) => run(root, env, process.execPath,
                join(ROOT, "bin/parax-browser.ts"), ...args);
            await browser("goto", `http://127.0.0.1:${page.port}/?format=${format.framework}-${format.language}`);
            await browser("viewport", "375", "900");
            const screenshot = join(root, `${format.framework}-${format.language}.png`);
            await browser("screenshot", screenshot);
            expect(readImageMetadata(screenshot)).toMatchObject({mimeType: "image/png", width: 375});
            const before = JSON.parse(await browser("js", "new Promise(resolve => requestAnimationFrame(() => resolve(JSON.stringify({lines:document.querySelector('main')?.dataset.lines,button:document.querySelector('#inspect')?.textContent,overflow:document.documentElement.scrollWidth>innerWidth}))))")) as {result: {value: string}};
            expect(JSON.parse(before.result.value)).toMatchObject({lines: "1", button: "Inspect queue", overflow: false});
            await browser("click", "#inspect");
            const after = JSON.parse(await browser("js", "new Promise(resolve => requestAnimationFrame(() => resolve(document.querySelector('#status')?.textContent)))")) as {result: {value: string}};
            expect(after.result.value).toBe("Queue ready");
            const consoleResult = JSON.parse(await browser("console")) as {result: {entries: Array<{type: string}>}};
            expect(consoleResult.result.entries.filter((entry) => entry.type === "error")).toEqual([]);
        }
    } finally {
        Bun.spawnSync([process.execPath, join(ROOT, "bin/parax-browser.ts"), "stop", "--force"],
            {cwd: root, env, stdout: "ignore", stderr: "ignore"});
        page.stop(true);
        rmSync(sandbox, {recursive: true, force: true});
        rmSync(browserTmp, {recursive: true, force: true});
    }
}, 300_000);
