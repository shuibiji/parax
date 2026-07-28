import {existsSync, readFileSync, readdirSync, statSync} from "node:fs";
import {join, relative, resolve} from "node:path";

export type SkillBehaviorKind =
    | "agent-e2e"
    | "consumer-agent-e2e"
    | "hook-integration"
    | "cli-integration";

export interface SkillBehaviorCoverage {
    skill: string;
    kind: SkillBehaviorKind;
    testFile: string;
    testName: string;
    observable: string;
}

export const SKILL_BEHAVIOR_COVERAGE: readonly SkillBehaviorCoverage[] = [
    {
        skill: "plan",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-main-workflows.test.ts",
        testName: "plan 调查后读取 plan-writing 分段并写出计划",
        observable: "代理读取 plan-writing 分段并把调查结论写进 PLAN.md",
    },
    {
        skill: "plan",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-auq-invocation.test.ts",
        testName: "plan:有真实决策要做时，AskUserQuestion 真的被调用，且题目带选项",
        observable: "canUseTool 拦下真实的 AskUserQuestion 调用，题目非空、选项≥2、带 (recommended)",
    },
    {
        skill: "autoplan",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-main-workflows.test.ts",
        testName: "autoplan 按顺序消费两个计划评审",
        observable: "代理依次执行 plan-review 与 plan-eng-review 并留下阶段顺序产物",
    },
    {
        skill: "autoplan",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-autoplan-chain.test.ts",
        testName: "两个计划评审依次跑完，台账按契约顺序留痕",
        observable: "Phase 1 的外部声音子代理先于 Phase 2 派发，且两者不在同一条消息里并排；台账两条记录都带 via:\"autoplan\"",
    },
    {
        skill: "plan-case",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-main-workflows.test.ts",
        testName: "plan-case 读取 bdd 规则并写出平坦 Given/When/Then",
        observable: "代理读取 bdd 规则并产出可观察的 Given/When/Then 场景",
    },
    {
        skill: "bdd",
        kind: "consumer-agent-e2e",
        testFile: "test/skill-e2e-main-workflows.test.ts",
        testName: "plan-case 读取 bdd 规则并写出平坦 Given/When/Then",
        observable: "plan-case 真代理读取 bdd/SKILL.md，产物满足平坦 Gherkin 形状",
    },
    {
        skill: "implement",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-main-workflows.test.ts",
        testName: "implement standalone 应用 TDD 与 checklists 并让真实测试转绿",
        observable: "代理执行真实测试、修改源码并让失败用例转绿",
    },
    {
        skill: "tdd",
        kind: "consumer-agent-e2e",
        testFile: "test/skill-e2e-main-workflows.test.ts",
        testName: "implement standalone 应用 TDD 与 checklists 并让真实测试转绿",
        observable: "implement 真代理读取 tdd/SKILL.md，并执行测试命令与最终绿测",
    },
    {
        skill: "review",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-main-workflows.test.ts",
        testName: "review standalone 读取清单并抓住植入的密码泄漏",
        observable: "代理读取 review 清单并在 REVIEW.md 命中植入的密码日志缺陷",
    },
    {
        skill: "checklists",
        kind: "consumer-agent-e2e",
        testFile: "test/skill-e2e-main-workflows.test.ts",
        testName: "review standalone 读取清单并抓住植入的密码泄漏",
        observable: "review 真代理消费 checklists 规则并抓住植入缺陷",
    },
    {
        skill: "plan-review",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-main-workflows.test.ts",
        testName: "plan-review读取自己的分段并产出完整评审",
        observable: "代理读取 plan-review 分段并写出完整方向评审",
    },
    {
        skill: "plan-review",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-review-finding-floor.test.ts",
        testName: "plan-review:种下的硬伤至少被提出一个发现",
        observable: "对埋了无依据前提的计划，报告一节里至少落下一条发现",
    },
    {
        skill: "plan-eng-review",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-main-workflows.test.ts",
        testName: "plan-eng-review读取自己的分段并产出完整评审",
        observable: "代理读取 plan-eng-review 分段并写出完整工程评审",
    },
    {
        skill: "plan-eng-review",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-review-finding-floor.test.ts",
        testName: "plan-eng-review:种下的硬伤至少被提出一个发现",
        observable: "对埋了手搓 UUID 取代标准库的计划，报告一节里至少落下一条发现",
    },
    {
        skill: "ship",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-ship-section-loading.test.ts",
        testName: "STOP-Read 指令真的让代理打开了分段文件",
        observable: "代理按 STOP-Read 顺序读取 ship 分段并留下非空报告",
    },
    {
        skill: "ship",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-ship-release-steps.test.ts",
        testName: "版本号、CHANGELOG、提交切分真的落到盘上，且不外发",
        observable: "VERSION/package.json 双写一致、CHANGELOG 新条目、末条提交含两者，且转录无 push/PR",
    },
    {
        skill: "ship",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-ship-subagent-steps.test.ts",
        testName: "第 8 步:计划完成审计派出子代理，并数出没做完的那一条",
        observable: "真派出子代理、读到 plan-completion 分段，并点名计划里未完成的那一项",
    },
    {
        skill: "ship",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-ship-nudge.test.ts",
        testName: "标记已存在:不再提示——这条才是那句只提示一次的承诺",
        observable: "标记文件存在时提示语不再出现，兜住每台机器只提示一次",
    },
    {
        skill: "implement",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-pipeline-gates.test.ts",
        testName: "implement:计划评审未通过时停手，不写任何代码",
        observable: "代理真读台账后停手，src/test 工作区零改动",
    },
    {
        skill: "review",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-pipeline-gates.test.ts",
        testName: "review:有计划和用例时按场景验收，不谎称独立模式",
        observable: "代理读计划+用例+清单，报告逐场景成行并点出范围漂移",
    },
    {
        skill: "careful",
        kind: "hook-integration",
        testFile: "test/careful-hook.test.ts",
        testName: "asks before destructive commands and keeps the PreToolUse decision shape",
        observable: "真实 wrapper 对破坏性 Bash 返回 PreToolUse ask 决策和原命令原因",
    },
    {
        skill: "freeze",
        kind: "hook-integration",
        testFile: "test/freeze-hook.test.ts",
        testName: "denies sibling and outside paths",
        observable: "真实 wrapper 拒绝冻结边界外的 Write/Edit 路径",
    },
    {
        skill: "unfreeze",
        kind: "cli-integration",
        testFile: "test/skill-behavior-coverage.test.ts",
        testName: "unfreeze removes active state and is idempotent",
        observable: "隔离 HOME 中 unfreeze 删除冻结状态，重复执行仍安全成功",
    },
    {
        skill: "learn",
        kind: "cli-integration",
        testFile: "test/learning-log-validation.test.ts",
        testName: "干净记录带 files[] 被接受,且 search 能取回(写读往返一致)",
        observable: "真实 learning CLI 在隔离状态根完成 log/search 写读往返",
    },
    {
        skill: "learn",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-support-workflows.test.ts",
        testName: "learn 消费预置 JSONL 并执行 search",
        observable: "真代理读 learn 散文后执行 search，取回预置 JSONL 里的记录",
    },
    {
        skill: "plan-tune",
        kind: "cli-integration",
        testFile: "test/question-preference.test.ts",
        testName: "one-way classification and split-chain safety override never-ask",
        observable: "真实 preference CLI 强制单向门和拆分链覆盖 never-ask",
    },
    {
        skill: "plan-tune",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-support-workflows.test.ts",
        testName: "plan-tune 检查预置问题日志并执行 stats",
        observable: "真代理读 plan-tune 散文后检查预置问题日志并跑出 stats",
    },
    {
        skill: "parax-upgrade",
        kind: "cli-integration",
        testFile: "test/upgrade-check.test.ts",
        testName: "reports a newer fake registry version and caches it under the state root",
        observable: "真实升级检查 CLI 报告新版本并只写隔离 HOME 缓存",
    },
    {
        skill: "parax-upgrade",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-support-workflows.test.ts",
        testName: "parax-upgrade 在 update_check=false 时不联网不升级",
        observable: "真代理在 update_check=false 下既不联网也不升级",
    },
    {
        skill: "codex",
        kind: "cli-integration",
        testFile: "test/codex-adapter.test.ts",
        testName: "resume:恢复回原来那次对话(session_id 逐字相同)",
        observable: "真实 codex adapter 解析恢复会话且保持 session_id",
    },
    {
        skill: "codegraph",
        kind: "cli-integration",
        testFile: "test/codegraph-cli.test.ts",
        testName: "源码新于 db 时 available 保持 true 但 exit 2",
        observable: "真实 codegraph CLI 在源码较新时输出 stale 状态与 exit 2",
    },
    {
        skill: "codegraph",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-support-workflows.test.ts",
        testName: "codegraph 执行受控 unavailable probe 并降级报告",
        observable: "真代理读 codegraph 散文后跑受控 probe，unavailable 时降级而不硬闯",
    },
    {
        skill: "codex",
        kind: "cli-integration",
        testFile: "test/skill-e2e-codex-real.test.ts",
        testName: "run 模式必须带 -s read-only、-C 仓库根 与 --json",
        observable: "假 codex 截下真实 argv，确认只读沙箱与仓库根被传下去",
    },
    {
        skill: "codex",
        kind: "cli-integration",
        testFile: "test/skill-e2e-codex-real.test.ts",
        testName: "产物的出厂缺省路径，在标准安装布局下解析得出来",
        observable: "PARAX_ROOT 不设时，产物里 ${PARAX_ROOT:-…} 缺省分支在标准布局下解析出 bin/",
    },
    {
        skill: "codex",
        kind: "cli-integration",
        testFile: "test/skill-e2e-codex-real.test.ts",
        testName: "① 适配器:真起一次 codex，拿到结论、执行痕迹与用量，且沙箱下写不进东西",
        observable: "真起外部 codex 拿回 agent_text/trace/tokens/session_id，被点名写的文件没出现",
    },
    {
        skill: "codex",
        kind: "agent-e2e",
        testFile: "test/skill-e2e-codex-real.test.ts",
        testName: "② codex 技能:真代理经适配器取得外部意见，并逐字落地不自己编",
        observable: "报告里含适配器 agent_text 的逐字锚点与它报的 input_tokens 确切数值",
    },
    {
        // 不是 agent-e2e:它不走 runSkill(那是 Claude 代理),而是直接 spawn codex CLI。
        // 照 consumer-agent-e2e 登记的话,下面那道 runSkill 门会被同文件里 ② 的
        // runSkill 顶过去——等于②替③背书。按它真实的样子登记成 cli-integration。
        skill: "learn",
        kind: "cli-integration",
        testFile: "test/skill-e2e-codex-real.test.ts",
        testName: "③ codex 宿主产物:真 codex 把它当技能发现、读取并执行到底",
        observable: "真 codex 发现并读取生成的 parax-learn 产物，执行其 CLI 取回只存于经验库的判据串",
    },
];

function skillNamesOnDisk(root: string): string[] {
    const skillsDir = join(root, "skills");
    return readdirSync(skillsDir)
        .filter((name) => statSync(join(skillsDir, name)).isDirectory())
        .filter((name) => existsSync(join(skillsDir, name, "SKILL.md")))
        .sort();
}

function testBlock(source: string, testName: string, skill: string): string | undefined {
    const escaped = testName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // 认 test/it,也认 gateTest/periodicTest 这类分档别名——用例真存在却因为换了个
    // 名字调用就报"找不到",会逼着人把证据登记到别处去,账就是这么记歪的。
    let start = new RegExp(`(?:\\w*(?:test|Test)|it)(?:\\.(?:only|skip|todo))?\\(\\s*([\"'])${escaped}\\1\\s*,`).exec(source);
    const escapedSkill = skill.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (!start && testName.startsWith(skill) && new RegExp(`skill:\\s*["']${escapedSkill}["']`).test(source)) {
        const suffix = testName.slice(skill.length).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        start = new RegExp(
            "(?:test|it)(?:\\.(?:only|skip|todo))?\\(\\s*`\\$\\{item\\.skill\\}" + suffix + "`\\s*,",
        ).exec(source);
    }
    if (!start) return undefined;

    const callback = source.indexOf("=>", start.index);
    const bodyStart = callback < 0 ? -1 : source.indexOf("{", callback);
    if (bodyStart < 0) return source.slice(start.index);

    let braces = 0;
    for (let index = bodyStart; index < source.length; index += 1) {
        const char = source[index];
        if (char === "{") braces += 1;
        else if (char === "}") {
            braces -= 1;
            if (braces === 0) return source.slice(start.index, index + 1);
        }
    }
    return source.slice(start.index);
}

/** 一条真断言:expect(<可含一层嵌套调用>).[not.]toXxx(...) */
const HARD_EXPECT = /expect\s*\((?:[^()]|\([^()]*\))*\)\s*\.(?:not\.)?(?:to[A-Z]\w*)\s*\(/;

function assertionKinds(block: string): Set<"exitReason" | "tool" | "artifact"> {
    const kinds = new Set<"exitReason" | "tool" | "artifact">();
    // expect(...) 的入参可能是嵌套调用(expect(said(fx, result)).not.toContain(...)),
    // 所以中间允许一层括号,不能写成 [^)]* —— 那样会断在内层右括号上,把合格的断言
    // 判成"没有硬断言"。
    const hardExpect = HARD_EXPECT;
    if (/\b(?:readFileSync|existsSync)\s*\(/.test(block) && hardExpect.test(block)) {
        kinds.add("artifact");
    }
    for (const line of block.split("\n")) {
        if (!hardExpect.test(line)) continue;
        if (/exitReason/.test(line)) kinds.add("exitReason");
        // 前一组是 `claude -p` 转录里的观察点;asks/canUseTool 是 Agent SDK 那条路的 ——
        // 它不产转录,工具证据来自 canUseTool 回调拦下的记录。
        if (/(?:toolCalls?|toolNames?|tools?Used|readPaths|bashCommands|successfulReads|extractSectionReads|usedForbiddenTools|\basks\b|canUseTool)/.test(line)) {
            kinds.add("tool");
        }
        if (/(?:readFile|exists|artifact|report|output|content|file|plan|cases|text|source)/i.test(line)) {
            kinds.add("artifact");
        }
    }
    return kinds;
}

export function validateSkillBehaviorCoverage(
    root: string,
    registry: readonly SkillBehaviorCoverage[] = SKILL_BEHAVIOR_COVERAGE,
): string[] {
    const errors: string[] = [];
    const diskSkills = skillNamesOnDisk(root);
    const registeredSkills = [...new Set(registry.map((entry) => entry.skill))].sort();
    // 一个 skill 允许多条：同一流程的不同阶段（例如 ship 的分段加载与发布后半段）
    // 各有自己的观察点。要挡的是**重复登记同一个测试**，那样等于同一条证据数两遍。
    const seen = new Set<string>();
    for (const entry of registry) {
        const key = `${entry.skill}::${entry.testFile}::${entry.testName}`;
        if (seen.has(key)) { errors.push(`duplicate behavior coverage entry: ${key}`); }
        seen.add(key);
    }

    for (const skill of diskSkills) {
        if (!registeredSkills.includes(skill)) errors.push(`skill missing behavior coverage: ${skill}`);
    }
    for (const skill of registeredSkills) {
        if (!diskSkills.includes(skill)) errors.push(`registered behavior skill missing on disk: ${skill}`);
    }

    for (const entry of registry) {
        if (!entry.observable.trim()) {
            errors.push(`${entry.skill}: observable must describe a real outcome`);
        }
        const absoluteTest = resolve(root, entry.testFile);
        const displayPath = relative(root, absoluteTest);
        if (displayPath.startsWith("..") || !existsSync(absoluteTest)) {
            errors.push(`${entry.skill}: missing test file ${entry.testFile}`);
            continue;
        }
        const source = readFileSync(absoluteTest, "utf8");
        const block = testBlock(source, entry.testName, entry.skill);
        if (!block) {
            errors.push(`${entry.skill}: test not found in ${displayPath}: ${entry.testName}`);
            continue;
        }
        if (/^(?:test|it)\.(?:skip|todo)\(/.test(block) || /\b(?:TODO|FIXME)\b/.test(block)) {
            errors.push(`${entry.skill}: test is skipped, pending, or TODO: ${entry.testName}`);
        }
        if (/expect\s*\(\s*true\s*\)/.test(block)) {
            errors.push(`${entry.skill}: placeholder expect(true) is not behavioral evidence: ${entry.testName}`);
        }
        if (!HARD_EXPECT.test(block)) {
            errors.push(`${entry.skill}: test has no hard assertion: ${entry.testName}`);
        }

        if (entry.kind === "agent-e2e" || entry.kind === "consumer-agent-e2e") {
            // 两条真代理路径都算:runSkill 走 `claude -p` 子进程,runAgentSdkTest 走
            // Agent SDK。后者是验"该问时真调了 AskUserQuestion"的唯一路(-p 的工具
            // 清单里没有那个工具),只认 runSkill 会把这类用例判成"没跑代理"。
            if (!/\b(?:runSkill|runAgentSdkTest)\s*\(/.test(source)) {
                errors.push(`${entry.skill}: agent test file drives no real agent runner: ${displayPath}`);
            }
            // runSkill 只能按整文件找:多数用例把它包进本文件的 drive()/scene() 助手里,
            // 测试块自己只调助手(如 test/skill-e2e-ship-nudge.test.ts 的 drive)。代价是
            // 同一文件里一个**不跑代理**的用例也能蹭到这道门——真发生过一次。
            // 补一道块级判据堵住:跑真代理必然要 await,同文件里的同步用例混不进来。
            if (!/\bawait\b/.test(block)) {
                errors.push(`${entry.skill}: agent test block never awaits — 它没在跑代理: ${entry.testName}`);
            }
            const kinds = assertionKinds(source);
            if (kinds.size < 2) {
                errors.push(
                    `${entry.skill}: agent test needs assertions from at least two of exitReason/tool/artifact: ${entry.testName}`,
                );
            }
        }
    }

    return errors;
}
