/**
 * @fileoverview 验证框架和语言选择后生成的真实组件能够编译和交互
 */
import {describe, expect, test} from "bun:test";
import {copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {extname, join, relative} from "node:path";

import {readImageMetadata} from "../lib/image-metadata.ts";
import type {AuqToolRecord} from "./helpers/auq-capture.ts";
import {cli} from "./helpers/design-html-e2e-fixture.ts";
import {fixtureDesignRow} from "./helpers/design-plan-e2e-fixture.ts";
import {runDesignCapture} from "./helpers/design-html-review-capture.ts";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {missingRequiredReads} from "./helpers/transcript-analysis.ts";

const ROOT = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;
const FORMATS = [
    {framework: "react", language: "TypeScript", extension: "tsx"},
    {framework: "react", language: "JavaScript", extension: "jsx"},
    {framework: "svelte", language: "TypeScript", extension: "svelte"},
    {framework: "svelte", language: "JavaScript", extension: "svelte"},
    {framework: "vue", language: "TypeScript", extension: "vue"},
    {framework: "vue", language: "JavaScript", extension: "vue"},
] as const;
const DEPENDENCIES = {
    react: {react: "19.2.0", "react-dom": "19.2.0"},
    svelte: {svelte: "5.44.0", "@sveltejs/vite-plugin-svelte": "6.2.1"},
    vue: {vue: "3.5.22", "@vitejs/plugin-vue": "6.0.2"},
};

/**
 * 按夹具当前已选的格式回答组件或语言问题
 * @param record 本轮实际提问
 * @param format 夹具要生成的组件格式
 * @param answered 当前夹具已经回答的选择数
 */
function answerChoice(record: AuqToolRecord, format: typeof FORMATS[number], answered: number): string {
    expect(answered).toBeLessThan(2);
    expect(record.questions).toHaveLength(1);
    const {question, options} = record.questions[0]!;
    const labels = options.map(({label}) => label.split(/\b(?:no|not|without)\b/i)[0]!);
    const topic = `${question}\n${labels.join("\n")}`;
    expect(record.questions[0]).not.toMatchObject({multiSelect: true});
    const language = /\blanguage\b|TypeScript|JavaScript|\b(?:TS|JS)\b/i;
    if (answered === 0) {
        expect(topic).not.toMatch(language);
        expect(labels.some(label => /vanilla|standalone|HTML/i.test(label) && !/react|svelte|vue/i.test(label))).toBe(true);
        expect(labels.some(label => label.toLowerCase().includes(format.framework) && !/vanilla|standalone|HTML/i.test(label))).toBe(true);
        return `Choose the ${format.framework} component.`;
    }
    const ts = /TypeScript|\bTS\b/i;
    const js = /JavaScript|\bJS\b/i;
    expect(labels.some(label => ts.test(label) && !js.test(label))).toBe(true);
    expect(labels.some(label => js.test(label) && !ts.test(label))).toBe(true);
    return `Use ${format.language}.`;
}

/**
 * 执行真实依赖安装、组件编译或浏览器命令
 * @param root 隔离项目目录
 * @param env 隔离环境
 * @param args Bun 命令参数
 */
async function run(root: string, env: Record<string, string>, ...args: string[]): Promise<string> {
    const child = Bun.spawn([process.execPath, ...args], {cwd: root, env: {...process.env, ...env}, stdout: "pipe", stderr: "pipe"});
    const [stdout, stderr, exitCode] = await Promise.all([
        new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited,
    ]);
    expect(exitCode, `${args.join(" ")}: ${stderr}`).toBe(0);
    return stdout;
}

describeE2E("Design HTML framework selection and generation", () => {
    for (const format of FORMATS) {
        test(`selects ${format.framework} ${format.language} and generates a runnable component`, async () => {
            const fx = setupSkillFixture({repoRoot: ROOT, skillName: "design-html",
                runtimePaths: ["assets", "bin", "lib"],
                fixtures: {
                    "README.md": "# Deployment queue\nInspect the queue without losing operator annotations.\n",
                    "package.json": JSON.stringify({private: true, type: "module", dependencies: {
                        "@chenglou/pretext": "0.0.8", "@clack/prompts": "1.2.0", playwright: "1.62.1",
                        vite: "7.1.9", ...DEPENDENCIES[format.framework],
                    }}),
                    ".gitignore": "node_modules\n.parax/\ntmp/\ndist/\n.bun/\n.cache/\n.config/\n.local/\n.claude/\n",
                }, tmpPrefix: `parax-e2e-design-framework-${format.framework}-`});
            const browserTmp = mkdtempSync(join(tmpdir(), "px-browser-"));
            const env = {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), TMPDIR: browserTmp,
                PARAX_SESSION_KIND: "interactive", SLUG: "fixture", PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: "1"};
            mkdirSync(join(fx.root, "tmp"));
            let page: ReturnType<typeof Bun.serve> | undefined;
            const errors: unknown[] = [];
            try {
                await run(fx.root, env, "install", "--no-progress");
                const packageBefore = readFileSync(join(fx.root, "package.json"), "utf8");
                const lockBefore = readFileSync(join(fx.root, "bun.lock"), "utf8");
                const directory = cli(fx, "finalized", "prepare", "queue").designDir as string;
                /**
                 * 列出当前生成阶段实际写出的组件
                 */
                const componentFiles = () => [...new Bun.Glob("**/*.{tsx,jsx,svelte,vue}").scanSync({cwd: directory, absolute: true})];
                const questions: AuqToolRecord[] = [];
                const result = await runDesignCapture({
                    prompt: `This is only the /design-html output-choice and generation stage. Read ${fx.skillPath} and follow its stage-loading instructions for the selected page. Skip only the generic preamble. This capture covers format selection and generation. PARAX_ROOT=${fx.root}. The project package and lockfile contain its real installed framework and pinned Pretext 0.0.8. The user has selected a freeform deployment-queue page, but has NOT selected vanilla versus framework or TypeScript versus JavaScript. Inspect the actual package metadata and ask the production output-choice questions. The page has one Inspect queue button, an initial Idle status, and shows Queue ready after activation. Preserve the project README. Simple layout is sufficient and approved. After the answers, generate your own complete component under ${directory}/candidate with the appropriate extension. Use actual Pretext prepare/layout measurement and expose its measured lineCount as data-lines on main so the test can observe it. React must export its page component as default for the existing mounting consumer. Use the already installed dependencies; no install or lockfile change is needed. Stop after source generation. Do not run the browser, write finalized metadata, export DESIGN.md, copy to another project, or claim preview/delivery completed. The test will compile and render your actual output separately.`,
                    workingDirectory: fx.root, runtimeRoot: fx.root, env,
                    allowedTools: ["Read", "Bash", "Write", "Edit", "AskUserQuestion"],
                    disallowedTools: ["Agent", "WebSearch", "WebFetch"],
                    model: evalsModel(), maxTurns: 26, timeout: 600_000,
                    testName: `${format.framework}-${format.language}-generation`, logDir: fx.logDir,
                    /**
                     * 在真实提问处提供本场景的框架和语言选择
                     * @param record 实际提问
                     */
                    answer(record) {
                        expect(componentFiles()).toEqual([]);
                        const answer = answerChoice(record, format, questions.length);
                        questions.push(record);
                        return answer;
                    },
                });
                expect(result.exitReason, result.output).toBe("success");
                expect(result.toolCalls.some((call) => call.tool === "Read" && call.resultStatus === "success"
                    && call.input.file_path === fx.skillPath)).toBe(true);
                expect(missingRequiredReads(result, ["source-and-generation.md", "pretext-patterns.md"])).toEqual([]);
                expect(questions).toHaveLength(2);
                const candidate = join(directory, `candidate.${format.extension}`);
                expect(componentFiles()).toEqual([candidate]);
                const source = readFileSync(candidate, "utf8");
                writeFileSync(join(fx.logDir, `generated${extname(candidate)}`), source);
                expect(source).toMatch(/\bprepare\s*\(/);
                expect(source).toMatch(/\blayout\s*\(/);
                if (format.framework !== "react") {
                    expect(/<script\b[^>]*\blang\s*=\s*["']ts["']/.test(source)).toBe(format.language === "TypeScript");
                }
                for (const question of result.toolCalls.filter((call) => call.tool === "AskUserQuestion")) {
                    expect(question.resultStatus).toBe("success");
                }
                expect(readFileSync(join(fx.root, "package.json"), "utf8")).toBe(packageBefore);
                expect(readFileSync(join(fx.root, "bun.lock"), "utf8")).toBe(lockBefore);
                expect(readFileSync(join(fx.root, "README.md"), "utf8")).toBe("# Deployment queue\nInspect the queue without losing operator annotations.\n");
                expect(fixtureDesignRow(directory, "finalized")).toBeNull();
                expect(existsSync(join(fx.root, "DESIGN.md"))).toBe(false);
                const componentPath = `./${relative(fx.root, candidate)}`;
                const entry = format.framework === "react"
                    ? `import {createRoot} from "react-dom/client"; import App from ${JSON.stringify(componentPath)}; createRoot(document.getElementById("app")).render(<App/>);`
                    : format.framework === "svelte"
                        ? `import {mount} from "svelte"; import App from ${JSON.stringify(componentPath)}; mount(App, {target: document.getElementById("app")});`
                        : `import {createApp} from "vue"; import App from ${JSON.stringify(componentPath)}; createApp(App).mount("#app");`;
                const plugin = format.framework === "svelte" ? 'import {svelte} from "@sveltejs/vite-plugin-svelte";' : format.framework === "vue" ? 'import vue from "@vitejs/plugin-vue";' : "";
                writeFileSync(join(fx.root, "vite.config.mjs"), `import {defineConfig} from "vite"; ${plugin}\nexport default defineConfig({plugins:[${format.framework === "react" ? "" : `${format.framework}()`}],esbuild:{jsx:"automatic"}});\n`);
                writeFileSync(join(fx.root, "entry.jsx"), entry);
                writeFileSync(join(fx.root, "index.html"), '<!doctype html><html><meta name="viewport" content="width=device-width"><link rel="icon" href="data:,"><div id="app"></div><script type="module" src="/entry.jsx"></script></html>');
                const buildOutput = await run(fx.root, env, "node_modules/vite/bin/vite.js", "build");
                page = Bun.serve({hostname: "127.0.0.1", port: 0,
                    /**
                     * 返回模型源码编译后的实际文件
                     * @param request 浏览器请求
                     */
                    fetch(request) {
                        const pathname = new URL(request.url).pathname;
                        const file = join(fx.root, "dist", pathname === "/" ? "index.html" : pathname.slice(1));
                        return existsSync(file) ? new Response(Bun.file(file)) : new Response("Not found", {status: 404});
                    },
                });
                /**
                 * 操作当前生成组件的真实页面
                 * @param args 浏览器命令参数
                 */
                const browser = (...args: string[]) => run(fx.root, env, join(ROOT, "bin/parax-browser.ts"), ...args);
                await browser("goto", `http://127.0.0.1:${page.port}/`);
                await browser("viewport", "375", "900");
                const initial = JSON.parse(await browser("js", "document.fonts.ready.then(()=>new Promise(resolve=>requestAnimationFrame(()=>resolve({text:document.body.innerText,lines:document.querySelector('main')?.dataset.lines,overflow:document.documentElement.scrollWidth>innerWidth}))))")).result.value;
                expect(initial.text).toContain("Inspect queue");
                expect(initial.text).toContain("Idle");
                expect(Number(initial.lines)).toBeGreaterThan(0);
                expect(initial.overflow).toBe(false);
                expect(initial.text).not.toContain("Queue ready");
                await browser("click", 'button:text-is("Inspect queue")');
                const after = JSON.parse(await browser("js", "new Promise(resolve=>requestAnimationFrame(()=>resolve(document.body.innerText)))")).result.value;
                expect(after).toContain("Queue ready");
                const screenshot = join(fx.root, "tmp", `${format.framework}-${format.language}.png`);
                const retainedScreenshot = join(fx.logDir, `${format.framework}-${format.language}.png`);
                await browser("screenshot", screenshot);
                expect(readImageMetadata(screenshot)).toMatchObject({mimeType: "image/png", width: 375});
                copyFileSync(screenshot, retainedScreenshot);
                const consoleResult = JSON.parse(await browser("console")).result.entries as Array<{type: string}>;
                expect(consoleResult.filter((entry) => entry.type === "error")).toEqual([]);
                writeFileSync(join(fx.logDir, "compiled-browser.json"), JSON.stringify({framework: format.framework, language: format.language,
                    buildOutput, initial, after, console: consoleResult, screenshot: retainedScreenshot}) + "\n");
            } finally {
                for (const release of [
                    () => {
                        const stop = Bun.spawnSync([process.execPath, join(ROOT, "bin/parax-browser.ts"), "stop", "--force"],
                            {cwd: fx.root, env: {...process.env, ...env}, stdout: "ignore", stderr: "pipe"});
                        if (stop.exitCode !== 0) {
                            throw new Error(`Browser stop failed (exit ${stop.exitCode}): ${stop.stderr.toString()}`);
                        }
                    },
                    () => page?.stop(true),
                    () => fx.cleanup(),
                    () => rmSync(browserTmp, {recursive: true, force: true}),
                ]) {
                    try {
                        await release();
                    } catch (error) {
                        console.error(error);
                        errors.push(error);
                    }
                }
            }
            expect(errors).toEqual([]);
        }, 720_000);
    }
});
