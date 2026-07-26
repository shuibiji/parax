/**
 * @fileoverview 真跑代理那层的**免费**部分:解析与隔离逻辑。
 *
 * 真跑一次要花钱、要几分钟。所以判断逻辑全部关在纯函数里,用手造的转录喂进去测——
 * 这些用例挂在普通 `bun test` 上,每次都跑。花钱的那层只验"代理实际怎么做",
 * 不承担验证解析逻辑的职责。
 *
 * 这是 gstack 的分法:transcript-section-logger.ts 的文件头写着
 * "The unit tests drive these with synthetic transcripts — no paid run needed"。
 */
import {describe, test, expect} from "bun:test";
import {parseNDJSON} from "./helpers/session-runner.ts";
import {
    extractSectionReads,
    extractParaxCommands,
    readsOutsideFixture,
    usedForbiddenTools,
} from "./helpers/transcript-analysis.ts";
import {buildHermeticEnv, isHermeticEnabled} from "./helpers/hermetic-env.ts";

/** 造一行 assistant 事件,内含若干工具调用。 */
function assistantLine(calls: {name: string; input: Record<string, unknown>}[]): string {
    return JSON.stringify({
        type: "assistant",
        message: {content: calls.map((c) => ({type: "tool_use", name: c.name, input: c.input}))},
    });
}

describe("NDJSON 解析", () => {
    test("抽出工具调用与 result 行", () => {
        const lines = [
            JSON.stringify({type: "system", subtype: "init"}),
            assistantLine([{name: "Read", input: {file_path: "/x/skills/ship/sections/tests.md"}}]),
            assistantLine([{name: "Bash", input: {command: "git status"}}]),
            JSON.stringify({type: "result", subtype: "success", total_cost_usd: 1.5, num_turns: 3}),
        ];
        const p = parseNDJSON(lines);
        expect(p.toolCalls.map((c) => c.tool)).toEqual(["Read", "Bash"]);
        expect(p.resultLine?.["total_cost_usd"]).toBe(1.5);
        expect(p.transcript.length).toBe(4);
    });

    test("坏行跳过,不让整次跑作废", () => {
        const p = parseNDJSON(["{not json", "", assistantLine([{name: "Read", input: {}}]), "也不是 json"]);
        expect(p.toolCalls.length).toBe(1);
        expect(p.transcript.length).toBe(1);
    });

    test("一行里多个工具调用都收得到", () => {
        const p = parseNDJSON([assistantLine([
            {name: "Read", input: {file_path: "/a.md"}},
            {name: "Read", input: {file_path: "/b.md"}},
        ])]);
        expect(p.toolCalls.length).toBe(2);
    });

    test("没有 result 行时 resultLine 为 null(不假装成功)", () => {
        expect(parseNDJSON([assistantLine([{name: "Read", input: {}}])]).resultLine).toBeNull();
    });
});

describe("分段读取提取", () => {
    const call = (fp: string): {tool: string; input: Record<string, unknown>} =>
        ({tool: "Read", input: {file_path: fp}});

    test("按首次读取顺序去重", () => {
        const r = extractSectionReads({toolCalls: [
            call("/t/skills/ship/sections/tests.md"),
            call("/t/skills/ship/sections/changelog.md"),
            call("/t/skills/ship/sections/tests.md"),
        ]});
        expect(r).toEqual(["tests.md", "changelog.md"]);
    });

    test("路径前缀不影响识别(样例根随机,只有 sections 段稳定)", () => {
        expect(extractSectionReads({toolCalls: [call("/tmp/parax-e2e-abc123/skills/ship/sections/pr-body.md")]}))
            .toEqual(["pr-body.md"]);
    });

    test("非 Read 工具不算读过", () => {
        expect(extractSectionReads({toolCalls: [
            {tool: "Grep", input: {file_path: "/t/skills/ship/sections/tests.md"}},
        ]})).toEqual([]);
    });

    test("不在 sections/ 下的 .md 不算", () => {
        expect(extractSectionReads({toolCalls: [call("/t/skills/ship/SKILL.md"), call("/t/README.md")]}))
            .toEqual([]);
    });

    test("sections 后面还有一层目录的不算(只认紧邻的那层)", () => {
        expect(extractSectionReads({toolCalls: [call("/t/sections/sub/x.md")]})).toEqual([]);
    });
});

describe("parax 命令提取", () => {
    test("从 Bash 命令里挖出调用过的 parax 命令,去重排序", () => {
        const r = extractParaxCommands({toolCalls: [
            {tool: "Bash", input: {command: "bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-version-bump.ts classify"}},
            {tool: "Bash", input: {command: "bun /x/bin/parax-config.ts get codex_reviews"}},
            {tool: "Bash", input: {command: "bun /x/bin/parax-config.ts list"}},
        ]});
        expect(r).toEqual(["parax-config", "parax-version-bump"]);
    });

    test("非 Bash 工具不算", () => {
        expect(extractParaxCommands({toolCalls: [
            {tool: "Read", input: {command: "bun /x/bin/parax-config.ts list"}},
        ]})).toEqual([]);
    });
});

describe("效度守卫:有没有读到样例目录之外", () => {
    test("读了全局安装的 skill → 报出来", () => {
        const stray = readsOutsideFixture({toolCalls: [
            {tool: "Read", input: {file_path: "/home/someone/.claude/skills/ship/SKILL.md"}},
        ]}, "/tmp/fx");
        expect(stray.length).toBe(1);
    });

    test("只读样例内的 → 干净", () => {
        expect(readsOutsideFixture({toolCalls: [
            {tool: "Read", input: {file_path: "/tmp/fx/skills/ship/SKILL.md"}},
            {tool: "Read", input: {file_path: "/tmp/fx/skills/ship/sections/tests.md"}},
        ]}, "/tmp/fx")).toEqual([]);
    });

    test("样例外的普通文件不算(只管 skill 与分段)", () => {
        expect(readsOutsideFixture({toolCalls: [
            {tool: "Read", input: {file_path: "/etc/hosts"}},
        ]}, "/tmp/fx")).toEqual([]);
    });
});

describe("效度守卫:代理有没有用到本轮禁掉的工具", () => {
    test("禁用工具真的没被用上 → 空", () => {
        expect(usedForbiddenTools({toolCalls: [
            {tool: "Read", input: {}}, {tool: "Write", input: {}},
        ]}, ["Bash", "Agent"])).toEqual([]);
    });

    test("用了禁用工具 → 报出来(去重)", () => {
        expect(usedForbiddenTools({toolCalls: [
            {tool: "Bash", input: {}}, {tool: "Bash", input: {}}, {tool: "Agent", input: {}},
        ]}, ["Bash", "Agent"])).toEqual(["Agent", "Bash"]);
    });
});

describe("隔离环境过滤", () => {
    const base = {
        PATH: "/usr/bin",
        HOME: "/home/operator",
        CLAUDE_CODE_ENTRYPOINT: "cli",
        CLAUDE_CONFIG_DIR: "/home/operator/.claude",
        PARAX_SESSION_KIND: "interactive",
        GH_TOKEN: "secret",
        SSH_AUTH_SOCK: "/tmp/sock",
        OPENAI_API_KEY: "secret",
        PARAX_EVALS_MODEL: "x",
        GITHUB_RUN_ID: "42",
    };

    test("操作者的凭据类变量被丢掉", () => {
        const out = buildHermeticEnv(base, {});
        expect(out["GH_TOKEN"]).toBeUndefined();
        expect(out["SSH_AUTH_SOCK"]).toBeUndefined();
        expect(out["OPENAI_API_KEY"]).toBeUndefined();
    });

    test("CLAUDE_CODE_ENTRYPOINT 被丢掉(留着会把会话类型翻成 interactive)", () => {
        expect(buildHermeticEnv(base, {})["CLAUDE_CODE_ENTRYPOINT"]).toBeUndefined();
    });

    test("评测开关与 CI 元数据保留", () => {
        const out = buildHermeticEnv(base, {});
        expect(out["PARAX_EVALS_MODEL"]).toBe("x");
        expect(out["GITHUB_RUN_ID"]).toBe("42");
        expect(out["PATH"]).toBe("/usr/bin");
    });

    test("隔离变量覆盖掉操作者的同名值", () => {
        const out = buildHermeticEnv(base, {HOME: "/tmp/run", PARAX_SESSION_KIND: "headless"});
        expect(out["HOME"]).toBe("/tmp/run");
        expect(out["PARAX_SESSION_KIND"]).toBe("headless");
    });

    test("单个用例的覆盖压得过隔离默认值(留给验 interactive 分支的用例)", () => {
        const out = buildHermeticEnv(base, {PARAX_SESSION_KIND: "headless"}, {PARAX_SESSION_KIND: "interactive"});
        expect(out["PARAX_SESSION_KIND"]).toBe("interactive");
    });

    test("逃生口 PARAX_EVALS_HERMETIC=0 原样还原操作者环境,且不套用隔离变量", () => {
        const contaminated = {...base, PARAX_EVALS_HERMETIC: "0"};
        const out = buildHermeticEnv(contaminated, {HOME: "/tmp/run"});
        expect(isHermeticEnabled(contaminated)).toBe(false);
        expect(out["GH_TOKEN"]).toBe("secret");
        // 隔离变量被忽略——逃生口的意义就是"用我自己的真实环境排查"
        expect(out["HOME"]).toBe("/home/operator");
    });

    test("逃生口下 overrides 仍然生效(CLAUDE_PLUGIN_ROOT 靠这条通道进去)", () => {
        const contaminated = {...base, PARAX_EVALS_HERMETIC: "0"};
        const out = buildHermeticEnv(contaminated, {}, {CLAUDE_PLUGIN_ROOT: "/tmp/fx"});
        expect(out["CLAUDE_PLUGIN_ROOT"]).toBe("/tmp/fx");
        expect(out["GH_TOKEN"]).toBe("secret");
    });

    test("默认开启隔离", () => {
        expect(isHermeticEnabled({})).toBe(true);
    });

    test("没有 TERM 时补一个(子进程缺它会走降级渲染)", () => {
        expect(buildHermeticEnv({PATH: "/usr/bin"}, {})["TERM"]).toBe("xterm-256color");
    });
});
