/**
 * @fileoverview parax-slug.ts 作为模块被 import 的安全性(export deriveSlug 后钉住)。
 * review-log / learning 现在 import deriveSlug 内部自算 slug;必须确认 import 该文件
 * 不触发 CLI main()(否则每次 import 都会往 stdout 吐 slug、污染调用方输出)。
 * 靠 `if (import.meta.main)` 门:被 import 时为 false,只有直接运行才跑 main。
 */
import {describe, test, expect} from "bun:test";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

describe("parax-slug 模块导入安全", () => {
    test("import 不触发 CLI 副作用:输出只有导出名,无 main() 的 slug 输出", () => {
        const p = Bun.spawnSync(
            ["bun", "-e", 'const m = await import("./bin/parax-slug.ts"); process.stdout.write("EXPORTS:" + Object.keys(m).sort().join(","));'],
            {cwd: ROOT, stdout: "pipe", stderr: "pipe"},
        );
        expect(p.exitCode).toBe(0);
        // 若 main() 被触发,会额外 write 出真实 slug(如 skills-parax),污染这一行。
        // 输出恰为导出名 = 无副作用。
        expect(p.stdout.toString()).toBe("EXPORTS:DATA_ROOT,deriveSlug,projectDir,sanitizeBranch,slugify");
    });

    test("deriveSlug 已导出且是函数", () => {
        const p = Bun.spawnSync(
            ["bun", "-e", 'const {deriveSlug} = await import("./bin/parax-slug.ts"); process.stdout.write(typeof deriveSlug);'],
            {cwd: ROOT, stdout: "pipe", stderr: "ignore"},
        );
        expect(p.stdout.toString()).toBe("function");
    });
});
