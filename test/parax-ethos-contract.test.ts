/**
 * @fileoverview 核对理念文档的发布清单、宿主分发和双语链接
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {getHostConfig} from "../hosts";

const ROOT = join(import.meta.dir, "..");
const PARAX_DOCUMENT = join(ROOT, "PARAX.md");
const PARAX_ZH_DOCUMENT = join(ROOT, "PARAX.zh-CN.md");

describe("ParaX philosophy contract", () => {
    test("ships the complete document through release archives and all three host runtimes", () => {
        const {files} = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
        expect(files).toEqual(expect.arrayContaining(["PARAX.md", "PARAX.zh-CN.md"]));
        expect(existsSync(PARAX_DOCUMENT)).toBe(true);
        expect(existsSync(PARAX_ZH_DOCUMENT)).toBe(true);
        for (const host of ["claude", "codex", "agy"] as const) {
            expect(getHostConfig(host).runtimeRoot.globalSymlinks, host).toContain("PARAX.md");
        }
    });

    test("links the philosophy from public discovery documents", () => {
        expect(readFileSync(join(ROOT, "README.md"), "utf8")).toContain("[PARAX.md](PARAX.md)");
        expect(readFileSync(join(ROOT, "README.zh-CN.md"), "utf8"))
            .toContain("[PARAX 中文版](PARAX.zh-CN.md)");
        expect(readFileSync(PARAX_DOCUMENT, "utf8")).toContain("[简体中文版](PARAX.zh-CN.md)");
        expect(readFileSync(PARAX_ZH_DOCUMENT, "utf8")).toContain("[English](PARAX.md)");
    });
});
