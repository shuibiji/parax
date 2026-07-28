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
import {evalsEnabled, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {existsSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {join} from "node:path";

/** 造一行 assistant 事件,内含若干工具调用。 */
function assistantLine(calls: {id?: string; name: string; input: Record<string, unknown>}[]): string {
    return JSON.stringify({
        type: "assistant",
        message: {content: calls.map((c) => ({type: "tool_use", ...c}))},
    });
}

/** 造一行 user 事件,内含若干工具结果。 */
function toolResultLine(results: {toolUseId: string; content: unknown; isError?: boolean}[]): string {
    return JSON.stringify({
        type: "user",
        message: {content: results.map((r) => ({
            type: "tool_result",
            tool_use_id: r.toolUseId,
            content: r.content,
            ...(r.isError === undefined ? {} : {is_error: r.isError}),
        }))},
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

    test("按 tool_use_id 把后到的成功结果关联回多个调用", () => {
        const p = parseNDJSON([
            assistantLine([
                {id: "read-1", name: "Read", input: {file_path: "/a.md"}},
                {id: "bash-1", name: "Bash", input: {command: "pwd"}},
            ]),
            toolResultLine([
                {toolUseId: "bash-1", content: [{type: "text", text: "/tmp/project\n"}], isError: false},
                {toolUseId: "read-1", content: "file contents"},
            ]),
        ]);
        expect(p.toolCalls).toEqual([
            {tool: "Read", input: {file_path: "/a.md"}, resultStatus: "success", output: "file contents"},
            {tool: "Bash", input: {command: "pwd"}, resultStatus: "success", output: "/tmp/project\n"},
        ]);
    });

    test("拒绝或执行错误标成 error,并保留文本", () => {
        const p = parseNDJSON([
            assistantLine([
                {id: "write-1", name: "Write", input: {file_path: "/x"}},
                {id: "read-1", name: "Read", input: {file_path: "/secret"}},
            ]),
            toolResultLine([
                {toolUseId: "write-1", content: "Permission denied", isError: true},
                {toolUseId: "read-1", content: [{type: "text", text: "User declined this action"}], isError: true},
            ]),
        ]);
        expect(p.toolCalls).toEqual([
            {tool: "Write", input: {file_path: "/x"}, resultStatus: "error", output: "Permission denied"},
            {tool: "Read", input: {file_path: "/secret"}, resultStatus: "error", output: "User declined this action"},
        ]);
    });

    test("孤儿结果忽略,没有结果的调用明确标 missing", () => {
        const p = parseNDJSON([
            toolResultLine([{toolUseId: "orphan", content: "no matching call"}]),
            assistantLine([{id: "read-1", name: "Read", input: {file_path: "/a.md"}}]),
        ]);
        expect(p.toolCalls).toEqual([
            {tool: "Read", input: {file_path: "/a.md"}, resultStatus: "missing", output: ""},
        ]);
    });

    test("没有 result 行时 resultLine 为 null(不假装成功)", () => {
        expect(parseNDJSON([assistantLine([{name: "Read", input: {}}])]).resultLine).toBeNull();
    });
});

describe("分段读取提取", () => {
    const call = (fp: string): {tool: string; input: Record<string, unknown>; resultStatus: "success"} =>
        ({tool: "Read", input: {file_path: fp}, resultStatus: "success"});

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

    test("失败或缺结果的 Read 不算读过", () => {
        expect(extractSectionReads({toolCalls: [
            {...call("/t/skills/ship/sections/denied.md"), resultStatus: "error"},
            {...call("/t/skills/ship/sections/missing.md"), resultStatus: "missing"},
            {...call("/t/skills/ship/sections/read.md"), resultStatus: "success"},
        ]})).toEqual(["read.md"]);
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
            {tool: "Read", input: {file_path: "/home/someone/.claude/skills/ship/SKILL.md"}, resultStatus: "success"},
        ]}, "/tmp/fx");
        expect(stray.length).toBe(1);
    });

    test("只读样例内的 → 干净", () => {
        expect(readsOutsideFixture({toolCalls: [
            {tool: "Read", input: {file_path: "/tmp/fx/skills/ship/SKILL.md"}, resultStatus: "success"},
            {tool: "Read", input: {file_path: "/tmp/fx/skills/ship/sections/tests.md"}, resultStatus: "success"},
        ]}, "/tmp/fx")).toEqual([]);
    });

    test("样例外的普通文件不算(只管 skill 与分段)", () => {
        expect(readsOutsideFixture({toolCalls: [
            {tool: "Read", input: {file_path: "/etc/hosts"}, resultStatus: "success"},
        ]}, "/tmp/fx")).toEqual([]);
    });

    test("样例外 Read 被拒绝或没结果 → 不算实际读过", () => {
        expect(readsOutsideFixture({toolCalls: [
            {tool: "Read", input: {file_path: "/global/skills/ship/SKILL.md"}, resultStatus: "error"},
            {tool: "Read", input: {file_path: "/global/skills/ship/sections/tests.md"}, resultStatus: "missing"},
        ]}, "/tmp/fx")).toEqual([]);
    });

    test("同前缀的兄弟目录算样例外 —— 边界按 / 判，不是裸前缀", () => {
        // 裸 startsWith 会把 /tmp/fx-evil 当成 /tmp/fx 里面的东西，于是这条效度守卫
        // 静默失效：代理跑去读别处的 skill 也报不出来。这不是假想 —— 夹具自己的
        // 转录目录就叫 `${root}-logs`（test/helpers/e2e-fixture.ts:99），同前缀的
        // 兄弟目录是常态。
        expect(readsOutsideFixture({toolCalls: [
            {tool: "Read", input: {file_path: "/tmp/fx-evil/skills/plan/SKILL.md"}, resultStatus: "success"},
        ]}, "/tmp/fx")).toEqual(["/tmp/fx-evil/skills/plan/SKILL.md"]);

        // 真正在样例内的仍然放行
        expect(readsOutsideFixture({toolCalls: [
            {tool: "Read", input: {file_path: "/tmp/fx/skills/plan/SKILL.md"}, resultStatus: "success"},
            {tool: "Read", input: {file_path: "/tmp/fx/skills/plan/sections/a.md"}, resultStatus: "success"},
        ]}, "/tmp/fx")).toEqual([]);

        // 调用方传了带尾斜杠的根，行为不变（别让同一个根写法不同就判两样）
        expect(readsOutsideFixture({toolCalls: [
            {tool: "Read", input: {file_path: "/tmp/fx/skills/plan/SKILL.md"}, resultStatus: "success"},
        ]}, "/tmp/fx/")).toEqual([]);
    });
});

describe("效度守卫:代理有没有用到本轮禁掉的工具", () => {
    test("禁用工具真的没被用上 → 空", () => {
        expect(usedForbiddenTools({toolCalls: [
            {tool: "Read", input: {}}, {tool: "Write", input: {}},
        ]}, ["Bash", "Agent"])).toEqual([]);
    });

    test("尝试禁用工具即报告,即使执行失败或没有结果", () => {
        expect(usedForbiddenTools({toolCalls: [
            {tool: "Bash", input: {}, resultStatus: "error"},
            {tool: "Bash", input: {}, resultStatus: "missing"},
            {tool: "Agent", input: {}, resultStatus: "error"},
        ]}, ["Bash", "Agent"])).toEqual(["Agent", "Bash"]);
    });
});

describe("付费评测分档", () => {
    const saved = {...process.env};
    const withEnv = (values: Record<string, string | undefined>, run: () => void): void => {
        for (const key of ["PARAX_EVALS", "PARAX_EVALS_TIER", "PARAX_EVALS_ALL"]) {
            delete process.env[key];
        }
        for (const [key, value] of Object.entries(values)) {
            if (value !== undefined) { process.env[key] = value; }
        }
        try { run(); } finally {
            for (const key of ["PARAX_EVALS", "PARAX_EVALS_TIER", "PARAX_EVALS_ALL"]) {
                const value = saved[key];
                if (value === undefined) { delete process.env[key]; } else { process.env[key] = value; }
            }
        }
    };

    test("默认关闭；只开 PARAX_EVALS 时跑 gate", () => {
        withEnv({}, () => expect(evalsEnabled("gate")).toBe(false));
        withEnv({PARAX_EVALS: "1"}, () => {
            expect(evalsEnabled("gate")).toBe(true);
            expect(evalsEnabled("periodic")).toBe(false);
        });
    });

    test("指定 periodic 只跑 periodic；ALL 两档都跑", () => {
        withEnv({PARAX_EVALS: "1", PARAX_EVALS_TIER: "periodic"}, () => {
            expect(evalsEnabled("gate")).toBe(false);
            expect(evalsEnabled("periodic")).toBe(true);
        });
        withEnv({PARAX_EVALS: "1", PARAX_EVALS_TIER: "periodic", PARAX_EVALS_ALL: "1"}, () => {
            expect(evalsEnabled("gate")).toBe(true);
            expect(evalsEnabled("periodic")).toBe(true);
        });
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

    test("extraAllow 按需把凭据放回来:精确名与前缀两种都认", () => {
        // 移植自参考实现的 extraAllow。默认剥掉是对的,但驱动外部服务的运行器
        // 必须能把自己那几个放回,否则那次调用必然认证失败——而"认证失败"和
        // "功能坏了"在结果里长得一样,测试就白跑了。
        const withCodex = {...base, CODEX_HOME: "/home/op/.codex", CODEX_TIMEOUT_MS: "9"};
        const out = buildHermeticEnv(withCodex, {}, undefined,
            {extraAllow: ["OPENAI_API_KEY", "CODEX_*"]});
        expect(out["OPENAI_API_KEY"], "精确名没被放回").toBe("secret");
        expect(out["CODEX_HOME"], "前缀规则没生效").toBe("/home/op/.codex");
        expect(out["CODEX_TIMEOUT_MS"]).toBe("9");
        // 放行是**按名字**的,没点名的凭据仍旧被剥掉
        expect(out["GH_TOKEN"], "extraAllow 把没点名的凭据也放行了").toBeUndefined();
        expect(out["SSH_AUTH_SOCK"]).toBeUndefined();
    });

    test("不传 extraAllow 时行为一字不变(默认仍然剥凭据)", () => {
        const withCodex = {...base, CODEX_HOME: "/home/op/.codex"};
        const out = buildHermeticEnv(withCodex, {});
        expect(out["OPENAI_API_KEY"]).toBeUndefined();
        expect(out["CODEX_HOME"]).toBeUndefined();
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

describe("转录落点:失败现场必须活过清理", () => {
    /**
     * 付费用例的 `finally` 一律调 `fx.cleanup()`,而 cleanup 是 `rmSync(root)`。
     * 转录只要落在样例根里,用例一失败证据就跟着没了 —— 想知道代理到底做了什么
     * 只能再烧一次钱重跑(autoplan 串跑首航 $2.87 就是这么白花的)。
     *
     * 所以这条钉住两件事:logDir 在样例根**之外**,且 cleanup **不**碰它。
     * 哪天有人把 logDir 挪回 `join(fx.root, ".e2e-logs")`,这条立刻红。
     */
    test("logDir 在样例根之外，cleanup 删了样例根也不动它", () => {
        const fx = setupSkillFixture({
            repoRoot: join(import.meta.dir, ".."),
            skillName: "careful",
            tmpPrefix: "parax-harness-logdir-",
        });
        try {
            // ① 落点不在样例根里 —— 前缀判定,连 `<root>/x/y` 这种深层也算在里面
            expect(fx.logDir.startsWith(`${fx.root}/`), `logDir 落在样例根内:${fx.logDir}`).toBe(false);
            expect(existsSync(fx.logDir), "logDir 没被建出来").toBe(true);

            // ② 模拟一次跑的转录落盘,然后走用例真实的清理路径
            const transcript = join(fx.logDir, "some-case.ndjson");
            writeFileSync(transcript, '{"type":"assistant"}\n');
            fx.cleanup();

            expect(existsSync(fx.root), "cleanup 没删掉样例根").toBe(false);
            expect(existsSync(transcript), "转录随样例根一起被删了 —— 失败现场保不住").toBe(true);
            expect(readFileSync(transcript, "utf8")).toBe('{"type":"assistant"}\n');
        } finally {
            rmSync(fx.root, {recursive: true, force: true});
            rmSync(fx.logDir, {recursive: true, force: true});
        }
    });
});
