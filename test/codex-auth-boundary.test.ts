/**
 * @fileoverview 验证 Codex auth.json 符号链接隔离与刷新观测
 */
import {afterEach, describe, expect, test} from "bun:test";
import {
    mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, unlinkSync, utimesSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {runCodexAdapter, testRoute} from "./helpers/codex-real.ts";
import {
    inspectCodexAuthBoundary,
    type CodexAuthBoundary,
} from "./helpers/autoplan-dual-voice.ts";

const roots: string[] = [];

/**
 * 创建 Codex 凭据边界夹具
 * @returns 凭据链接边界和备用凭据路径
 */
function fixture(): CodexAuthBoundary & {otherAuth: string} {
    const root = mkdtempSync(join(tmpdir(), "parax-codex-auth-boundary-"));
    roots.push(root);
    const sourceAuth = join(root, "source-auth.json");
    const otherAuth = join(root, "other-auth.json");
    const home = join(root, "isolated", ".codex");
    const linkedAuth = join(home, "auth.json");
    mkdirSync(home, {recursive: true});
    writeFileSync(sourceAuth, '{"fixture":"source"}\n');
    writeFileSync(otherAuth, '{"fixture":"other"}\n');
    const sourceAuthMtimeMs = statSync(sourceAuth).mtimeMs;
    symlinkSync(sourceAuth, linkedAuth);
    return {linkedAuth, sourceAuth, sourceAuthMtimeMs, otherAuth};
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("Codex auth boundary", () => {
    test("accepts the unchanged source behind the original symlink", () => {
        expect(inspectCodexAuthBoundary(fixture())).toBe("source-mtime-unchanged");
    });

    test("reports a source mtime change without rejecting the original symlink", () => {
        const auth = fixture();
        const changed = new Date(auth.sourceAuthMtimeMs + 10_000);
        utimesSync(auth.sourceAuth, changed, changed);
        expect(inspectCodexAuthBoundary(auth)).toBe("source-mtime-changed");
    });

    test("rejects replacement of the symlink with a regular file", () => {
        const auth = fixture();
        unlinkSync(auth.linkedAuth);
        writeFileSync(auth.linkedAuth, '{"fixture":"copy"}\n');
        expect(() => inspectCodexAuthBoundary(auth)).toThrow("no longer a symlink");
    });

    test("rejects a symlink redirected away from the original login", () => {
        const auth = fixture();
        unlinkSync(auth.linkedAuth);
        symlinkSync(auth.otherAuth, auth.linkedAuth);
        expect(() => inspectCodexAuthBoundary(auth)).toThrow("no longer targets the original login");
    });
});

describe("Codex adapter isolation", () => {
    test("preserves reasoning effort when overriding the model", () => {
        const root = mkdtempSync(join(tmpdir(), "parax-codex-route-"));
        roots.push(root);
        writeFileSync(join(root, "config.toml"), 'model = "original"\nmodel_reasoning_effort = "high"\n');
        const route = testRoute(root, "override");
        expect(Bun.TOML.parse(route.lines.join("\n"))).toEqual({model: "override", model_reasoning_effort: "high"});
    });

    test("rejects a nonzero exit even with a successful JSON response", () => {
        const root = mkdtempSync(join(tmpdir(), "parax-codex-exit-"));
        roots.push(root);
        mkdirSync(join(root, "bin"));
        writeFileSync(join(root, "bin/parax-agent.ts"),
            'console.log(JSON.stringify({status: "ok"})); console.error("adapter failed"); process.exit(7);');
        expect(() => runCodexAdapter(root, root, {PATH: process.env.PATH!}, [], "probe"))
            .toThrow(/status=7.*signal=null.*error=.*stderr=adapter failed.*stdout=\{"status":"ok"\}/s);
    });
});
