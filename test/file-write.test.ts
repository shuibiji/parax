/**
 * @fileoverview 验证写入 JSON 时的主目录展开和文件原子替换
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    statSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {writeJson} from "../lib/file-write.ts";

let sandbox = "";

beforeEach(() => {
    sandbox = mkdtempSync(join(tmpdir(), "parax-file-write-"));
});

afterEach(() => {
    rmSync(sandbox, {recursive: true, force: true});
});

describe("writeJson", () => {
    test("expands ~/ against the subprocess HOME when writing JSON", () => {
        const code = `
            import {writeJson} from "./lib/file-write.ts";
            writeJson("~/.parax/state.json", {id: 1});
        `;
        const result = Bun.spawnSync([process.execPath, "-e", code], {
            cwd: join(import.meta.dir, ".."),
            env: {...process.env, HOME: sandbox, PARAX_STATE_ROOT: join(sandbox, "state")},
        });
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        const path = join(sandbox, ".parax", "state.json");
        expect(existsSync(path)).toBe(true);
        expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({id: 1});
    });

    test("overwrites a single JSON value and creates its parent directory", () => {
        const file = join(sandbox, "state", "current.json");
        writeJson(file, {version: 1});
        writeJson(file, {version: 2});
        expect(readFileSync(file, "utf8")).toBe('{"version":2}\n');
    });

    test("replaces an existing JSON file instead of truncating it in place", () => {
        const file = join(sandbox, "state", "current.json");
        writeJson(file, {version: 1});
        const inodeBefore = statSync(file).ino;
        writeJson(file, {version: 2});
        expect(statSync(file).ino).not.toBe(inodeBefore);
        expect(readFileSync(file, "utf8")).toBe('{"version":2}\n');
    });

    test("rejects non-serializable top-level values without creating a file", () => {
        const file = join(sandbox, "state", "bad.json");
        let error: unknown;
        try {
            writeJson(file, undefined);
        } catch (caught) {
            error = caught;
        }
        expect(error).toBeInstanceOf(TypeError);
        expect(error).toMatchObject({message: expect.stringMatching(/^file-write:/)});
        expect(existsSync(file)).toBe(false);
    });
});
