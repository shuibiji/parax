/**
 * @fileoverview 验证 Browser 命令对恶意 URL、路径、请求和敏感值的防护
 */
import {afterEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {
    parseBrowserRequest,
    redactBrowserValue,
    validateBrowserPath,
    validateBrowserUrl,
} from "../lib/browser/browser-commands.ts";

const roots: string[] = [];

/**
 * 创建由测试负责清理的临时目录
 * @param name 临时目录前缀
 * @returns 临时目录路径
 */
function fixture(name: string): string {
    const root = mkdtempSync(join(tmpdir(), name));
    roots.push(root);
    return root;
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("browser security", () => {
    test("allows local development URLs and rejects schemes and embedded credentials", () => {
        expect(validateBrowserUrl("http://127.0.0.1:3000/design"))
            .toBe("http://127.0.0.1:3000/design");
        expect(validateBrowserUrl("localhost:4173")).toBe("http://localhost:4173/");
        expect(validateBrowserUrl("https://example.com")).toBe("https://example.com/");
        expect(validateBrowserUrl("example.com:8080/p")).toBe("https://example.com:8080/p");
        for (const url of [
            "javascript:alert(1)",
            "javascript:443",
            "file:///etc/passwd",
            "chrome://settings",
            "data:text/html,secret",
            "https://user:password@example.com",
        ]) {
            expect(() => validateBrowserUrl(url), url).toThrow(/scheme|credentials/i);
        }
    });

    test("restricts existing and future file paths through symlink-aware roots", () => {
        const root = fixture("parax-browser-path-");
        const safe = join(root, "safe");
        const outside = join(root, "outside");
        mkdirSync(safe);
        mkdirSync(outside);
        const file = join(safe, "page.html");
        writeFileSync(file, "<html></html>");
        expect(validateBrowserPath(file, [safe], {mustExist: true})).toBe(file);
        expect(() => validateBrowserPath(join(outside, "secret.txt"), [safe]))
            .toThrow(/allowed/i);

        const dangling = join(safe, "image.png");
        symlinkSync(join(outside, "missing.png"), dangling);
        expect(() => validateBrowserPath(dangling, [safe])).toThrow(/ENOENT|no such file/i);

        const escape = join(safe, "escape");
        symlinkSync(outside, escape);
        expect(() => validateBrowserPath(join(escape, "future.png"), [safe]))
            .toThrow(/allowed/i);
    });

    test("validates command-specific required fields, types, and unknown keys", () => {
        expect(parseBrowserRequest({command: "goto", url: "https://example.test"}))
            .toEqual({command: "goto", url: "https://example.test"});
        for (const [request, error] of [
            [{command: "goto"}, /url is required for goto/],
            [{command: "fill", target: "@e1"}, /value is required for fill/],
            [{command: "viewport", width: 1024, height: "768"}, /height must be a finite number/],
            [{command: "tabs", extra: true}, /Unknown field 'extra' for tabs/],
            [{command: "tabs", constructor: "polluted"}, /Unknown field 'constructor' for tabs/],
            [{command: "load-html", path: "page.html", safeDirectories: ["/"]}, /Unknown field 'safeDirectories'/],
            [{command: "cookies", authorized: true}, /Unknown field 'authorized'/],
            [{command: "storage", valueAccessAuthorized: "yes"}, /valueAccessAuthorized must be a boolean/],
        ] as const) {
            expect(() => parseBrowserRequest(request), JSON.stringify(request)).toThrow(error);
        }
    });

    test("enforces script, selector, dimensions, and collection limits", () => {
        expect(() => parseBrowserRequest({command: "js", script: "x".repeat(100_001)}))
            .toThrow(/script.*limit/i);
        expect(() => parseBrowserRequest({command: "click", target: "x".repeat(8_193)}))
            .toThrow(/selector.*limit/i);
        expect(() => parseBrowserRequest({command: "viewport", width: 100_000, height: 100_000}))
            .toThrow(/pixel|viewport/i);
        const widths = Array(16).fill(375);
        expect(parseBrowserRequest({command: "responsive", path: "audit", widths}).widths).toEqual(widths);
        expect(() => parseBrowserRequest({
            command: "responsive",
            path: "audit",
            widths: Array(17).fill(375),
        })).toThrow(/widths must contain 1-16 entries/);
    });

    test("recursively redacts secrets without deleting safe metadata", () => {
        expect(redactBrowserValue({
            authorization: "Bearer secret",
            cookie: "sid=secret",
            nested: {password: "secret", sessionToken: "secret"},
            safe: "visible",
            count: 2,
        })).toEqual({
            authorization: "[REDACTED]",
            cookie: "[REDACTED]",
            nested: {password: "[REDACTED]", sessionToken: "[REDACTED]"},
            safe: "visible",
            count: 2,
        });
    });
});
