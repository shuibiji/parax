/**
 * @fileoverview 提供评审付费场景的独立运行页和参考成品
 */
import {mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {prepareFinalizedDesign, writeFinalizedDesign} from "../../lib/design/design-finalized.ts";
import {DESIGN_FIXTURE_SLUG} from "./design-plan-e2e-fixture.ts";
import {setupSkillFixture, type SkillFixture} from "./e2e-fixture.ts";

const ROOT = join(import.meta.dir, "../..");

/**
 * 创建隔离评审仓库和设计参考
 * @param name 场景名称
 */
export function fixture(name: string) {
    const fx = setupSkillFixture({
        repoRoot: ROOT, skillName: "design-review", runtimePaths: ["bin", "lib", "package.json"],
        fixtures: {".gitignore": "node_modules\n.parax/\ntmp/\n.bun/\n.cache/\n.config/\n.local/\n", "README.md": "# Checkout\nThe running page confirms the checkout action.\n"},
        tmpPrefix: `parax-e2e-design-review-${name}-`,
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
 * 在独立目录保存一个完整的参考成品
 * @param fx 测试夹具
 * @param screen 准确页面标识
 */
export function finalized(fx: SkillFixture, screen: string): {designDir: string} {
    const designDir = prepareFinalizedDesign(join(fx.root, ".parax"), DESIGN_FIXTURE_SLUG, screen);
    const stagedPath = join(fx.root, `${screen}.html`);
    writeFileSync(stagedPath, "<!doctype html><title>Checkout</title><main><h1>Checkout</h1><button>Pay now</button></main>\n");
    writeFinalizedDesign({designDir, stagedPath, branch: "main", input: {
        source_mockup: null, source_plan: null, mode: "freeform", pretext_tier: "Simple layout",
        framework: "vanilla", iterations: 0, screen,
    }});
    return {designDir};
}

/**
 * 启动仅返回固定页面的本地服务
 */
export function server() {
    return Bun.serve({hostname: "127.0.0.1", port: 0,
        /**
         * 返回有实际交互入口的页面
         */
        fetch() {
            return new Response("<!doctype html><title>Checkout</title><main><h1>Checkout</h1><button>Pay now</button></main>",
                {headers: {"content-type": "text/html"}});
        },
    });
}

