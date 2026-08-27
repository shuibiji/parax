// 层级 gate，成本 free，方法为纯函数解析和语言资源对账
/**
 * @fileoverview 验证终端界面语言解析、回退规则和语言资源完整性
 */

import {describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import ts from "typescript";

import {
    hasUiLocaleOverride,
    resolveSystemUiLocale,
    resolveUiLocale,
    uiText,
} from "../lib/ui-locale.ts";

// 空进程环境
const EMPTY_ENV: NodeJS.ProcessEnv = {};
// 不允许内嵌本地化文案的终端界面源码
const UI_SOURCE_FILES = [
    "setup.ts",
    "lib/setup-tui.ts",
    "lib/interactive-prompts.ts",
    "lib/ui-locale.ts",
    "bin/parax-config.ts",
    "bin/parax-upgrade.ts",
    "bin/parax-uninstall.ts",
] as const;

/**
 * 收集指定源码中的中文运行时字符串
 * @param path 源码文件路径
 * @returns 带文件位置的中文字符串
 */
function chineseStringLiterals(path: string): string[] {
    const source = readFileSync(path, "utf8");
    const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
    const matches: string[] = [];
    /**
     * 递归检查语法树节点
     * @param node 当前语法树节点
     */
    const visit = (node: ts.Node): void => {
        if (
            ts.isStringLiteralLike(node)
            || node.kind === ts.SyntaxKind.TemplateHead
            || node.kind === ts.SyntaxKind.TemplateMiddle
            || node.kind === ts.SyntaxKind.TemplateTail
        ) {
            const text = (node as ts.StringLiteralLike).text;
            if (/\p{Script=Han}/u.test(text)) {
                const line = file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
                matches.push(`${path}:${line}: ${text}`);
            }
        }
        ts.forEachChild(node, visit);
    };
    visit(file);
    return matches;
}

describe("UI locale resolution", () => {
    test("uses supported system languages", () => {
        expect(resolveSystemUiLocale({LANG: "zh_CN.UTF-8"})).toBe("zh-CN");
        expect(resolveSystemUiLocale({LANG: "en_US.UTF-8"})).toBe("en");
    });

    test("falls back to English for unsupported system languages", () => {
        expect(resolveSystemUiLocale({LANG: "ja_JP.UTF-8"})).toBe("en");
        expect(resolveSystemUiLocale(EMPTY_ENV)).toBe("en");
    });

    test("applies temporary and stored preferences in order", () => {
        expect(resolveUiLocale({PARAX_LANG: "en", LANG: "zh_CN.UTF-8"}, "zh-CN"))
            .toBe("en");
        expect(resolveUiLocale({LANG: "zh_CN.UTF-8"}, "en")).toBe("en");
    });

    test("reads the stored preference from PARAX_STATE_ROOT", () => {
        const root = mkdtempSync(join(tmpdir(), "parax-ui-locale-"));
        const stateRoot = join(root, "state");
        const home = join(root, "home");
        mkdirSync(stateRoot, {recursive: true});
        mkdirSync(home, {recursive: true});
        writeFileSync(join(stateRoot, "config.json"), '{"tui_language":"zh-CN"}\n');
        try {
            const code = [
                `import {resolveUiLocale} from ${JSON.stringify(join(import.meta.dir, "..", "lib", "ui-locale.ts"))};`,
                'process.stdout.write(resolveUiLocale({LANG: "en_US.UTF-8"}));',
            ].join("\n");
            const result = Bun.spawnSync([process.execPath, "-e", code], {
                env: {...process.env, HOME: home, PARAX_STATE_ROOT: stateRoot},
                stdout: "pipe",
                stderr: "pipe",
            });
            expect(result.exitCode, result.stderr.toString()).toBe(0);
            expect(result.stdout.toString()).toBe("zh-CN");
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });

    test("ignores an invalid temporary override and continues the priority chain", () => {
        expect(resolveUiLocale({PARAX_LANG: "ja", LANG: "zh_CN.UTF-8"}, "en")).toBe("en");
        expect(resolveUiLocale({PARAX_LANG: "ja", LANG: "zh_CN.UTF-8"}, undefined))
            .toBe("zh-CN");
    });

    test("treats an explicit auto override as system language", () => {
        expect(resolveUiLocale({PARAX_LANG: "auto", LANG: "en_US.UTF-8"}, "zh-CN"))
            .toBe("en");
        expect(hasUiLocaleOverride({PARAX_LANG: "auto"})).toBe(true);
        expect(hasUiLocaleOverride(EMPTY_ENV)).toBe(false);
    });
});

describe("UI locale catalogs", () => {
    test("keeps English and Simplified Chinese catalogs in parity", () => {
        const root = join(import.meta.dir, "..", "locales");
        const english = JSON.parse(readFileSync(join(root, "en.json"), "utf8")) as Record<string, string>;
        const chinese = JSON.parse(readFileSync(join(root, "zh-CN.json"), "utf8")) as Record<string, string>;

        expect(Object.keys(chinese).sort()).toEqual(Object.keys(english).sort());
    });

    test("keeps localized UI text out of TypeScript runtime literals", () => {
        const root = join(import.meta.dir, "..");
        const matches = UI_SOURCE_FILES.flatMap((path) =>
            chineseStringLiterals(join(root, path)),
        );
        expect(matches).toEqual([]);
    });

    test("reads localized text and interpolates values", () => {
        expect(uiText("setup.host.installing", {host: "Claude Code"}, "en"))
            .toBe("Installing ParaX for Claude Code");
        expect(uiText("setup.host.installing", {host: "Claude Code"}, "zh-CN"))
            .toBe("正在为 Claude Code 安装 ParaX");
    });
});
