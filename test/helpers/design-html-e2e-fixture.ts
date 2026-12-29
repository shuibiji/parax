/**
 * @fileoverview 提供 HTML 付费场景的隔离仓库和已确认页面
 */
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, join} from "node:path";
import {expect} from "bun:test";
import {DESIGN_FIXTURE_SLUG} from "./design-plan-e2e-fixture.ts";
import {chromium, type Page} from "playwright";
import {resolveBrowserLaunchEnv} from "../../lib/browser/browser-chromium.ts";
import {setupSkillFixture, type SkillFixture} from "./e2e-fixture.ts";

const ROOT = join(import.meta.dir, "../..");

/**
 * 创建隔离的单页运行目录并保留真实认证边界
 * @param name 夹具名称
 */
export function fixture(name: string) {
    const fx = setupSkillFixture({
        repoRoot: ROOT, skillName: "design-html",
        runtimePaths: ["assets", "bin", "lib", "package.json"],
        fixtures: {".gitignore": "node_modules\n.parax/\ntmp/\n.bun/\n.cache/\n.config/\n.local/\n", "README.md": "# Operations Dashboard\nInspect the deployment queue and show its current state.\n"},
        tmpPrefix: `px-html-${name}-`,
    });
    mkdirSync(join(fx.root, "tmp"));
    symlinkSync(join(ROOT, "node_modules"), join(fx.root, "node_modules"), "dir");
    const browserTmp = mkdtempSync(join(tmpdir(), "px-browser-"));
    return {
        ...fx, browserTmp,
        /**
         * 清理设计夹具和浏览器临时目录
         */
        cleanup() {
            fx.cleanup();
            rmSync(browserTmp, {recursive: true, force: true});
        },
    };
}

/**
 * 执行隔离设计命令并读取真实 JSON 响应
 * @param fx 测试夹具
 * @param args 命令参数
 */
export function cli(fx: SkillFixture, ...args: string[]): Record<string, unknown> {
    const result = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-design.ts"), ...args], {
        cwd: fx.root,
        env: {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"),
            TMPDIR: join(fx.root, "tmp"), PARAX_PROJECT_SLUG: DESIGN_FIXTURE_SLUG},
        stdout: "pipe", stderr: "pipe",
    });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    return JSON.parse(result.stdout.toString()) as Record<string, unknown>;
}

/**
 * 提供已确认的可运行页面源码
 */
export function template(): string {
    return [
        "<!doctype html><html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width\">",
        "<title>Operations Dashboard</title><style>body{margin:0;font:16px Arial;background:#f5f7f8;color:#122}.card{box-sizing:border-box;max-width:42rem;margin:2rem auto;padding:1.25rem;width:calc(100% - 2rem);border:1px solid #9aa;border-radius:.5rem}button{min-height:44px}</style>",
        "</head><body><main class=\"card\"><h1>Operations Dashboard</h1><p id=\"copy\">Monitor deployments and inspect failures without losing context.</p>",
        "<button id=\"action\">Inspect queue</button><p id=\"state\" aria-live=\"polite\"></p></main>",
        "<!-- PARAX_PRETEXT_BUNDLE --><script>",
        "const copy=document.getElementById('copy');let prepared;",
        "function relayout(){const result=Pretext.layout(prepared,copy.clientWidth,24);copy.dataset.lineCount=String(result.lineCount);copy.dataset.height=String(result.height)}",
        "document.fonts.ready.then(()=>{prepared=Pretext.prepare(copy.textContent,'16px Arial');relayout();new ResizeObserver(()=>requestAnimationFrame(relayout)).observe(copy);new MutationObserver(()=>{prepared=Pretext.prepare(copy.textContent,'16px Arial');relayout()}).observe(copy,{childList:true,characterData:true,subtree:true});document.body.dataset.ready='true'});",
        "document.getElementById('action').addEventListener('click',()=>document.getElementById('state').textContent='Queue ready');",
        "</script></body></html>",
    ].join("\n");
}

/**
 * 透明记录本场景实际执行的设计 CLI 参数、退出码和标准输出
 * @param fx 隔离测试夹具
 */
export function captureDesignCli(fx: SkillFixture) {
    const path = join(fx.logDir, "design-cli.jsonl");
    const preload = join(fx.root, "tmp", "design-cli-preload.ts");
    writeFileSync(path, "", {flag: "wx"});
    writeFileSync(preload, `/**
 * @fileoverview 为测试记录真实 CLI 退出而不改写标准输出
 */
import {appendFileSync} from "node:fs";
import {Console} from "node:console";
if (${JSON.stringify(["parax-design.ts", "parax-plan.ts", "parax-browser.ts", "parax-todos.ts"].map((name) => join(fx.root, "bin", name)))}.includes(process.argv[1])) {
    const args = process.argv.slice(2);
    const stdout = [];
    process.stdout.write = new Proxy(process.stdout.write, {
        /**
         * 原样写出数据并保留输出副本
         * @param target 原始写入函数
         * @param receiver 标准输出流
         * @param args 写入参数
         */
        apply(target, receiver, args) {
            const result = Reflect.apply(target, receiver, args);
            stdout.push(typeof args[0] === "string"
                ? Buffer.from(args[0], typeof args[1] === "string" ? args[1] : "utf8")
                : Buffer.from(args[0]));
            return result;
        },
    });
    console.log = new Console(process.stdout, process.stderr).log;
    /**
     * 保留实际执行结果
     * @param exitCode 进程退出码
     */
    process.once("exit", (exitCode) => {
        appendFileSync(${JSON.stringify(path)}, JSON.stringify({command: process.argv[1], args, exitCode, stdout: Buffer.concat(stdout).toString("utf8")}) + "\\n");
    });
}
`);
    /**
     * 读取本场景实际退出的 CLI 记录
     */
    function records(): Array<{command: string; args: string[]; exitCode: number; stdout: string}> {
        return readFileSync(path, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
    }
    return {
        env: {BUN_OPTIONS: `--preload=${preload}`},
        /**
         * 读取指定 CLI 进程留下的记录
         * @param command CLI 文件名
         */
        read(command = "parax-design.ts"): Array<{args: string[]; exitCode: number}> {
            return records().filter((record) => record.command === join(fx.root, "bin", command))
                .map(({args, exitCode}) => ({args, exitCode}));
        },
        /**
         * 读取成功命令实际写出的标准输出
         * @param command CLI 文件名
         */
        outputs(command = "parax-design.ts"): Array<{args: string[]; stdout: string}> {
            return records().filter((record) => record.command === join(fx.root, "bin", command) && record.exitCode === 0)
                .map(({args, stdout}) => ({args, stdout}));
        },
        /**
         * 按实际退出顺序列出成功的命令
         */
        commands(): string {
            return records().filter((record) => record.exitCode === 0)
                .map(({command, args}) => [basename(command), ...args].join(" ")).join("\n");
        },
    };
}

/**
 * 在页面副本中核对真实 Pretext API 是否成功执行
 * @param html 模型生成的独立页面
 * @param afterReady 排版就绪后在同一页面执行的检查
 */
export async function expectSimplePretextExecution(html: string, afterReady?: (page: Page) => Promise<void>): Promise<void> {
    const bundle = readFileSync(join(ROOT, "assets/pretext/pretext.js"), "utf8");
    expect(html.split(bundle)).toHaveLength(2);
    const observer = `
window.__paraxPretextCalls = {prepare: 0, layout: 0};
Pretext = new Proxy(Pretext, {
    /**
     * 观察真实 API 而不限定调用写法
     * @param target 原始导出对象
     * @param name 导出名称
     */
    get(target, name) {
        const value = Reflect.get(target, name);
        if (name !== "prepare" && name !== "layout") {
            return value;
        }
        /**
         * 执行原始 API 并累计成功调用
         * @param args API 参数
         */
        return (...args) => {
            const result = Reflect.apply(value, target, args);
            window.__paraxPretextCalls[name]++;
            return result;
        };
    }
});`;
    const executablePath = [process.env.PARAX_BROWSER_EXECUTABLE_PATH, chromium.executablePath(),
        "/usr/bin/google-chrome", "/usr/bin/chromium"].find((path) => path && existsSync(path));
    const browser = await chromium.launch({headless: true, env: resolveBrowserLaunchEnv(), executablePath});
    try {
        const page = await browser.newPage();
        const errors: string[] = [];
        page.on("pageerror", (error) => errors.push(error.message));
        await page.route(/^https?:\/\//, (route) => route.abort());
        await page.setContent(html.replace(bundle, bundle + observer));
        await page.waitForFunction("window.__paraxPretextCalls.prepare > 0 && window.__paraxPretextCalls.layout > 0",
            undefined, {timeout: 5_000});
        await afterReady?.(page);
        expect(errors).toEqual([]);
    } finally {
        await browser.close();
    }
}
