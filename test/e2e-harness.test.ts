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
import {parseNDJSON, sandboxStartupFailure} from "./helpers/session-runner.ts";
import {
    extractSectionReads,
    extractParaxCommands,
    mainSessionCalls,
    readsOutsideFixture,
    subagentOnlyCalls,
    usedForbiddenTools,
} from "./helpers/transcript-analysis.ts";
import {buildHermeticEnv, isHermeticEnabled} from "./helpers/hermetic-env.ts";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {modelRouteMismatch} from "./helpers/model-reporting.ts";
import {existsSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {join} from "node:path";

/**
 * 造一行 assistant 事件,内含若干工具调用。
 *
 * `parentToolUseId` 有值 = 这行是**子代理**发的。真流里就是这个形状:实测
 * `claude -p --tools Read,Bash,Agent` 之下,父会话自己那次 Agent 调用
 * `parent_tool_use_id` 是 null,子代理随后那次 Bash 带着父 Agent 调用的 id。
 */
function assistantLine(
    calls: {id?: string; name: string; input: Record<string, unknown>}[],
    parentToolUseId?: string,
): string {
    return JSON.stringify({
        type: "assistant",
        ...(parentToolUseId === undefined ? {} : {parent_tool_use_id: parentToolUseId}),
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
            {tool: "Read", input: {file_path: "/a.md"}, resultStatus: "success", output: "file contents",
                toolUseId: "read-1"},
            {tool: "Bash", input: {command: "pwd"}, resultStatus: "success", output: "/tmp/project\n",
                toolUseId: "bash-1"},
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
            {tool: "Write", input: {file_path: "/x"}, resultStatus: "error", output: "Permission denied",
                toolUseId: "write-1"},
            {tool: "Read", input: {file_path: "/secret"}, resultStatus: "error",
                output: "User declined this action", toolUseId: "read-1"},
        ]);
    });

    test("孤儿结果忽略,没有结果的调用明确标 missing", () => {
        const p = parseNDJSON([
            toolResultLine([{toolUseId: "orphan", content: "no matching call"}]),
            assistantLine([{id: "read-1", name: "Read", input: {file_path: "/a.md"}}]),
        ]);
        expect(p.toolCalls).toEqual([
            {tool: "Read", input: {file_path: "/a.md"}, resultStatus: "missing", output: "",
                toolUseId: "read-1"},
        ]);
    });

    test("没有 result 行时 resultLine 为 null(不假装成功)", () => {
        expect(parseNDJSON([assistantLine([{name: "Read", input: {}}])]).resultLine).toBeNull();
    });

    test("模型归因取父会话实际返回值，不拿启动标签或子代理冒充", () => {
        const p = parseNDJSON([
            JSON.stringify({type: "system", subtype: "init", model: "fixture-model"}),
            JSON.stringify({
                type: "assistant",
                parent_tool_use_id: "agent-1",
                message: {model: "subagent-model", content: []},
            }),
            JSON.stringify({
                type: "assistant",
                parent_tool_use_id: null,
                message: {model: "parent-route-model", content: []},
            }),
        ]);
        expect(p.model).toBe("parent-route-model");
        expect(p.responseModels).toEqual(["subagent-model", "parent-route-model"]);
        expect(modelRouteMismatch(p.model, p.responseModels))
            .toBe("model_mismatch(parent=parent-route-model, responses=subagent-model,parent-route-model)");
    });

    test("matching parent and child response models keep the inherited route", () => {
        expect(modelRouteMismatch("inherited-route-model", ["inherited-route-model"])).toBeNull();
        expect(modelRouteMismatch("unknown", ["fixture-child-model"])).toBeNull();
    });

    test("API 超时的 synthetic assistant 不覆盖实际响应模型", () => {
        const apiError = JSON.stringify({
            type: "assistant",
            parent_tool_use_id: null,
            is_api_error_message: true,
            message: {
                model: "<synthetic>",
                content: [{type: "text", text: "API Error: The operation timed out."}],
            },
        });
        const actual = JSON.stringify({
            type: "assistant",
            parent_tool_use_id: null,
            message: {model: "response-route-model", content: []},
        });
        expect(parseNDJSON([actual, apiError]).model).toBe("response-route-model");
        expect(parseNDJSON([apiError]).model).toBe("unknown");
    });

    test("没有父会话 assistant 返回时模型是 unknown，不回退到请求值", () => {
        const p = parseNDJSON([
            JSON.stringify({type: "system", subtype: "init", model: "fixture-model"}),
            JSON.stringify({
                type: "assistant",
                parent_tool_use_id: "agent-1",
                message: {model: "subagent-model", content: []},
            }),
        ]);
        expect(p.model).toBe("unknown");
    });
});

describe("沙箱没起来必须当场说清楚,不许伪装成命令跑过了", () => {
    // 2026-08-09 在本机实测到的真事:`claude -p --settings <沙箱配置>` 之下,
    // **每一条** Bash 都返回下面这行,而且 tool_result 的 is_error 是 **false**——
    // 也就是说 claude 把"沙箱压根没起来"报成了一次成功的调用,命令实际没跑,输出只有这行错。
    //
    // 后果是代理连试四次 echo/pwd/true,认定 shell 坏了,然后放弃;测试于是红在
    // "父会话没派子代理"这种完全指错地方的断言上。两次花钱的跑都浪费在这上面。
    //
    // 根因不在 parax:kernel.apparmor_restrict_unprivileged_userns=1 之下,
    // claude 的 bwrap 被 AppArmor 收进 unpriv_bwrap 配置,拿不到 CAP_SYS_ADMIN。
    // 内核审计日志里是 apparmor="DENIED" ... profile="unpriv_bwrap" capname="sys_admin"。
    // 拿一个跟 parax 无关的空目录、一句 `echo HI` 直接跑 claude 也照样复现。
    const seccomp = "apply-seccomp: write /proc/self/setgroups " +
        "(nested userns is capability-restricted; caller must provide CAP_SYS_ADMIN): Permission denied";

    test("认得出这行,并把原文一起带出来", () => {
        expect(sandboxStartupFailure([
            {tool: "Read", output: "fine"},
            {tool: "Bash", output: seccomp},
        ])).toBe(seccomp);
    });

    test("正常的 Bash 输出不许被认成沙箱故障", () => {
        expect(sandboxStartupFailure([
            {tool: "Bash", output: "HI\n"},
            {tool: "Bash", output: "nothing to commit, working tree clean"},
        ])).toBeNull();
    });

    test("只看 Bash——别的工具输出里出现这串不算数", () => {
        // Read 到一份**讲**这个故障的笔记,不等于这次跑的沙箱坏了。
        expect(sandboxStartupFailure([{tool: "Read", output: seccomp}])).toBeNull();
    });

    test("没有 output 字段不炸", () => {
        expect(sandboxStartupFailure([{tool: "Bash"}])).toBeNull();
    });
});

describe("父会话与子代理必须分得开", () => {
    // 为什么要分:`--tools` 只管父会话。实测 `claude -p --tools Read,Bash` 之下,
    // 让父会话用 Glob,它答 "NOGLOB"——工具集里真的没有。可子代理不受这份名单约束,
    // 它照样能 Glob。两边的调用都走同一条 NDJSON 流,只靠 parent_tool_use_id 区分。
    // 解析器以前把这个字段整个丢掉,于是"父会话只用了 Read/Bash/Agent"这类断言
    // 会被子代理的调用弄红——红得毫无道理,而且是**真跑一次才看得见**的红。
    const line = parseNDJSON([
        assistantLine([{id: "agent-1", name: "Agent", input: {prompt: "audit"}}]),
        assistantLine([{id: "glob-1", name: "Glob", input: {pattern: "*"}}], "agent-1"),
        assistantLine([{id: "read-1", name: "Read", input: {file_path: "/plan.md"}}], "agent-1"),
        assistantLine([{id: "bash-1", name: "Bash", input: {command: "git status"}}]),
    ]);

    test("父调用保留自己的 tool_use id，子调用才能与它关联", () => {
        expect(line.toolCalls.map((c) => [c.tool, c.toolUseId, c.subagentOf])).toEqual([
            ["Agent", "agent-1", undefined],
            ["Glob", "glob-1", "agent-1"],
            ["Read", "read-1", "agent-1"],
            ["Bash", "bash-1", undefined],
        ]);
    });

    test("mainSessionCalls 只留父会话自己发的", () => {
        expect(mainSessionCalls({toolCalls: line.toolCalls}).map((c) => c.tool)).toEqual(["Agent", "Bash"]);
    });

    test("subagentOnlyCalls 只留子代理发的", () => {
        expect(subagentOnlyCalls({toolCalls: line.toolCalls}).map((c) => c.tool)).toEqual(["Glob", "Read"]);
    });

    test("父会话的禁用工具清单不该被子代理的 Glob 打红", () => {
        const forbidden = ["Write", "Edit", "Glob", "Grep"];
        expect(usedForbiddenTools({toolCalls: line.toolCalls}, forbidden)).toEqual(["Glob"]);
        expect(usedForbiddenTools({toolCalls: mainSessionCalls({toolCalls: line.toolCalls})}, forbidden)).toEqual([]);
    });

    test("子代理写盘照样要能抓出来(散文写的是 report only)", () => {
        const withWrite = parseNDJSON([
            assistantLine([{id: "agent-1", name: "Agent", input: {}}]),
            assistantLine([{id: "w-1", name: "Write", input: {file_path: "/x"}}], "agent-1"),
        ]);
        expect(usedForbiddenTools(
            {toolCalls: subagentOnlyCalls({toolCalls: withWrite.toolCalls})},
            ["Write", "Edit"],
        )).toEqual(["Write"]);
    });

    test("tool_result 照旧按 id 关联,不受子代理标记影响", () => {
        const p = parseNDJSON([
            assistantLine([{id: "sub-bash", name: "Bash", input: {command: "ls"}}], "agent-1"),
            toolResultLine([{toolUseId: "sub-bash", content: "a.md\n"}]),
        ]);
        expect(p.toolCalls[0]?.resultStatus).toBe("success");
        expect(p.toolCalls[0]?.output).toBe("a.md\n");
        expect(p.toolCalls[0]?.subagentOf).toBe("agent-1");
    });

    test("parent_tool_use_id 是 null 或空串都算父会话,不算子代理", () => {
        const p = parseNDJSON([
            JSON.stringify({
                type: "assistant",
                parent_tool_use_id: null,
                message: {content: [{type: "tool_use", name: "Read", input: {}}]},
            }),
            JSON.stringify({
                type: "assistant",
                parent_tool_use_id: "",
                message: {content: [{type: "tool_use", name: "Bash", input: {}}]},
            }),
        ]);
        expect(p.toolCalls.map((c) => c.subagentOf)).toEqual([undefined, undefined]);
        expect(mainSessionCalls({toolCalls: p.toolCalls})).toHaveLength(2);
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
            {tool: "Bash", input: {command: "bun ${PARAX_ROOT}/bin/parax-version-bump.ts classify"}},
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
        for (const key of ["PARAX_EVALS", "PARAX_EVALS_TIER", "PARAX_EVALS_ALL", "PARAX_EVALS_MODEL"]) {
            delete process.env[key];
        }
        for (const [key, value] of Object.entries(values)) {
            if (value !== undefined) { process.env[key] = value; }
        }
        try { run(); } finally {
            for (const key of ["PARAX_EVALS", "PARAX_EVALS_TIER", "PARAX_EVALS_ALL", "PARAX_EVALS_MODEL"]) {
                const value = saved[key];
                if (value === undefined) { delete process.env[key]; } else { process.env[key] = value; }
            }
        }
    };

    test("默认关闭；只有 PARAX_EVALS=1 才开启 gate", () => {
        withEnv({}, () => expect(evalsEnabled("gate")).toBe(false));
        withEnv({PARAX_EVALS: "0"}, () => expect(evalsEnabled("gate")).toBe(false));
        withEnv({PARAX_EVALS: "false"}, () => expect(evalsEnabled("gate")).toBe(false));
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

    test("不指定模型时沿用当前 Claude Code 配置，显式值才覆盖", () => {
        withEnv({}, () => expect(evalsModel()).toBeUndefined());
        withEnv({PARAX_EVALS_MODEL: "   "}, () => expect(evalsModel()).toBeUndefined());
        withEnv({PARAX_EVALS_MODEL: " fixture-model "}, () => {
            expect(evalsModel()).toBe("fixture-model");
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

    test("逃生口下 overrides 仍然生效(PARAX_ROOT 靠这条通道进去)", () => {
        const contaminated = {...base, PARAX_EVALS_HERMETIC: "0"};
        const out = buildHermeticEnv(contaminated, {}, {PARAX_ROOT: "/tmp/fx"});
        expect(out["PARAX_ROOT"]).toBe("/tmp/fx");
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
