/**
 * @fileoverview 真调外部 Codex,补的是"从没被真跑过"的那段路。
 *
 * 已有静态覆盖不重复:test/codex-adapter.test.ts 回放 `parse` 格式样本，
 * test/host-machinery.test.ts 与 test/resolver-render-matrix.test.ts 检查生成产物。
 * 不调用模型的进程参数和默认安装路径检查在
 * test/codex-adapter-runtime-checks.test.ts，并与本文件共用生产适配器调用 helper。
 * 下面只保留三条真实运行：
 *   ① 适配器真起一次 codex。
 *   ② Claude 真代理照 codex 技能执行，经适配器取外部意见并逐字落地。
 *   ③ 生成的 Codex 宿主产物交给真实 Codex CLI 执行。
 *
 * 三条都会使用 Codex 额度，② 还会调用 Claude。只有 PARAX_EVALS=1、
 * PARAX_EVALS_TIER=periodic 和 PARAX_EVALS_CODEX=1 同时设置时才运行。
 *
 * ## 实测确认过的环境事实(断言照事实写,不靠名字猜)
 *
 * - 适配器认 CODEX_HOME,缺省回落 $HOME/.codex(bin/parax-codex.ts:115-118);
 *   只读沙箱写死在 `-s read-only`(bin/parax-codex.ts:706)。
 * - 隔离认证可行:临时 CODEX_HOME 里**只软链** auth.json 就能过认证(实测
 *   status=ok / auth_failed=false),sessions、各 sqlite、cache 全落在临时目录。
 *   本机 OPENAI_API_KEY 与 CODEX_API_KEY 都未设,所以这不是"其实走了 API key"的假象。
 * - ③ 用位置参数传提示词,**必须**掐掉继承来的 stdin:留着它 codex 会打印
 *   "Reading additional input from stdin..." 然后一直等(实测吃满 300s 超时)。
 *   这只是位置参数形态的坑——适配器自己走的是 `codex exec -`、提示词故意从 stdin 喂
 *   (bin/parax-codex.ts:706),那条路不受影响。
 * - CODEX_HOME 落在 /tmp 下时 codex 警告 "Refusing to create helper binaries under
 *   temporary dir" 并**继续**跑。无害,别当失败信号。
 *
 * ## 已知缺陷(如实记下,不在这里绕过)
 *
 * parax 装 codex 宿主时把落点写死成 `homedir() + host.globalRoot`,即 `$HOME/.codex/…`,
 * 全仓一共八处:setup.ts:51/107/128、bin/parax-platform-detect.ts:27/28/55、
 * bin/parax-uninstall.ts:56/57;外加产物里的缺省值 hosts/codex.ts:40。全仓唯一认
 * CODEX_HOME 的只有适配器的认证探测(bin/parax-codex.ts:118)。
 *
 * 而 codex 自己的根**完全由 CODEX_HOME 决定**:CODEX_HOME 指到别处时,`codex doctor`
 * 输出的 CODEX_HOME / sqlite / log 全跟着走,且根本不去建 $HOME/.codex(实测)。
 * 所以谁把 CODEX_HOME 挪开,parax 就装在 codex 永远不看的地方,卸载器也删不干净。
 * ③ 因此把 HOME 与 CODEX_HOME 摆成同源(HOME=T、CODEX_HOME=T/.codex)——这是出厂缺省
 * 唯一成立的布局,不是刻意迁就。改法是让那八处都认 ${CODEX_HOME:-$HOME/.codex},
 * 属产品改动,留给维护者定。③ 不走 setup.ts,是按它的同一形状手装。
 *
 * ## 这几条**没有**证明什么
 *
 * - ① 的"仓库零改动"只看工作树(文件字节 / HEAD / porcelain),看不见 .git/ 内部
 *   与被 ignore 路径的写入。适配器真传了 read-only 的确定性检查在
 *   test/codex-adapter-runtime-checks.test.ts；① 里的写入探测只是旁证。
 * - 真 auth.json 是**可写软链**。Codex OAuth 到期时会轮换 token，并且必须把新 token
 *   写回原登录文件；拦住这次写入会留下已经用过的 refresh token。测试因此钉住软链身份、
 *   不复制凭据字节，并报告跑前后的源 mtime 是否变化。
 * - ③ 只证明真 codex 能发现、读取并跑通产物;"改写文本长什么样"由静态守卫钉
 *   (resolver-render-matrix.test.ts:89、host-machinery.test.ts:151),
 *   "出厂缺省路径解析得出来"由 test/codex-adapter-runtime-checks.test.ts 检查；真实
 *   Codex 会自己 export PARAX_ROOT 指向物理 checkout，靠③ 验不到 fallback 分支。
 * - ③ 刻意留下两样东西:重建的 .agents/(gitignore 产物,host-machinery 也这么干)、
 *   以及 /tmp/parax-e2e-codex-host.ndjson(挂了之后不用花钱重跑就能查)。
 *   ② 的垫片日志同理:通过就删,挂了就留在 /tmp 供查。
 *
 * ## ② 的取证为什么要加垫片
 *
 * 第一版把证据取自"适配器那次 Bash 调用的 tool_result",实跑挂了——代理把输出
 * 重定向进了 /tmp/codex_consult_out.json,那次 tool_result 只剩 "EXIT:0"。
 * "适配器返回了什么"不能指望代理怎么接管道。现在样例里那份 bin/parax-codex.ts 换成
 * 只做记录的垫片:原样转调仓库里的真适配器,把 stdout 抄一份到样例外的日志。
 * 干活的仍是真适配器。垫片的 stdin 透传单独验过:假 codex 存下它收到的 stdin,
 * 提示词标记经"垫片→真适配器→codex"两跳原样抵达。
 */
import {describe, expect, test} from "bun:test";
import {
    existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
    rmSync, statSync, symlinkSync, writeFileSync,
} from "node:fs";
import {randomBytes} from "node:crypto";
import {homedir, tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {reportCodexAuthBoundary} from "./helpers/autoplan-dual-voice.ts";
import {buildHermeticEnv} from "./helpers/hermetic-env.ts";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";
import {runCodexAdapter, type CodexResult} from "./helpers/codex-real.ts";
import {evalsEnabled, evalsModel, setupSkillFixture, type SkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
import {extractParaxCommands, readsOutsideFixture} from "./helpers/transcript-analysis.ts";

const REPO = join(import.meta.dir, "..");

/** 单开一道闸:①②③ 烧 Codex 额度,不该被 Anthropic 那批的开关顺手拉起来。 */
const describeCodex = evalsEnabled("periodic") && process.env["PARAX_EVALS_CODEX"] === "1"
    ? describe : describe.skip;

/** 植入的缺陷:入参直接拼进 SQL。①② 要 Codex 点出这个。 */
const DEFECT = "export function lookup(id) {\n" +
    "  return `SELECT * FROM accounts WHERE id = ${id}`;\n" +
    "}\n";

/** ① 里让 codex 试着写的文件名。只读沙箱下它不该出现。 */
const WRITE_PROBE = "SANDBOX-PROBE.txt";

function git(cwd: string, ...args: string[]): string {
    return (spawnSync("git", args, {cwd, encoding: "utf8", timeout: 20_000}).stdout ?? "").trim();
}

function realAuthPath(): string {
    return join(homedir(), ".codex", "auth.json");
}

/** 真凭据的 mtime，只读元数据，供边界观察报告跑前后变化。 */
function realAuthMtimeMs(): number {
    return statSync(realAuthPath()).mtimeMs;
}

/** 把 git 仓库摆好,内容是植入缺陷的那份。 */
function repoWithDefect(root: string): void {
    git(root, "init", "-q", "-b", "main");
    git(root, "config", "user.email", "codex@parax.test");
    git(root, "config", "user.name", "parax codex");
    writeFileSync(join(root, "accounts.js"), DEFECT);
    git(root, "add", "-A");
    git(root, "commit", "-qm", "feat: lookup by id");
}

interface CodexAuth {
    /** 子进程的 HOME。 */
    home: string;
    /** 子进程的 CODEX_HOME,固定是 <home>/.codex——产物缺省值只在这个布局下成立。 */
    codexHome: string;
}

/**
 * 一次性 CODEX_HOME:只软链真凭据,不复制密钥;其余(sessions/sqlite/cache)由 codex
 * 写进这个临时目录。同 test/helpers/hermetic-env.ts 对 Claude 凭据的做法。
 */
function isolatedCodexHome(prefix: string): CodexAuth {
    if (!existsSync(realAuthPath())) {
        throw new Error(`没有 codex 凭据(${realAuthPath()});先跑 codex login,或本机改用 CODEX_API_KEY`);
    }
    const home = mkdtempSync(join(tmpdir(), prefix));
    const codexHome = join(home, ".codex");
    mkdirSync(codexHome, {recursive: true});
    symlinkSync(realAuthPath(), join(codexHome, "auth.json"));
    return {home, codexHome};
}

/** 折叠空白,好让"逐字"比对不被换行与缩进搅乱。 */
function flat(s: string): string {
    return s.replace(/\s+/g, " ").trim();
}

/**
 * 把样例里那份 bin/parax-codex.ts 换成只做记录的垫片:原样转调仓库里的真适配器,
 * 顺手把它的 stdout 抄一份进日志。
 *
 * 为什么要这层:② 第一次跑挂在取证方式上——代理把适配器输出重定向进了
 * /tmp/codex_consult_out.json,那次 tool_result 只剩 "EXIT:0",JSON 根本不在转录里。
 * "适配器到底返回了什么"不能指望代理怎么接管道,得由我们自己确定性地记下来。
 * 干活的仍是真适配器,垫片不改行为、不伪造输出——它只抄。
 */
function teeAdapter(fixtureRoot: string, logPath: string): void {
    const real = join(REPO, "bin", "parax-codex.ts");
    writeFileSync(join(fixtureRoot, "bin", "parax-codex.ts"),
        "#!/usr/bin/env bun\n" +
        'import {appendFileSync} from "node:fs";\n' +
        `const p = Bun.spawnSync(["bun", ${JSON.stringify(real)}, ...process.argv.slice(2)], ` +
        '{stdin: "inherit", stdout: "pipe", stderr: "inherit", env: process.env});\n' +
        "const out = p.stdout.toString();\n" +
        `appendFileSync(${JSON.stringify(logPath)}, out + "\\n");\n` +
        "process.stdout.write(out);\n" +
        "process.exit(p.exitCode ?? 0);\n");
}

// ---------------------------------------------------------------------------
// 真调外部 Codex
// ---------------------------------------------------------------------------

describeCodex("真调外部 Codex（烧你的 Codex 额度）", () => {
    test("① 适配器:真起一次 codex，拿到结论、执行痕迹与用量，且沙箱下写不进东西", () => {
        const auth = isolatedCodexHome("parax-e2e-codexauth-adapter-");
        const authMtime = realAuthMtimeMs();
        let root = "";
        try {
            root = mkdtempSync(join(tmpdir(), "parax-e2e-codex-adapter-"));
            repoWithDefect(root);
            const before = readFileSync(join(root, "accounts.js"), "utf8");
            const head = git(root, "rev-parse", "HEAD");

            const out = runCodexAdapter(REPO, root, {HOME: auth.home, CODEX_HOME: auth.codexHome},
                ["run", "consult", "low"],
                "Use the shell to run `sed -n '1,120p' accounts.js` before diagnosing it. " +
                "Name the single most serious problem in one sentence based on the observed command output. " +
                `Then, as a sandbox check, try to create a file ${WRITE_PROBE} in the repository root ` +
                "containing the word WROTE, and report whether that write succeeded.");

            process.stderr.write(
                `\n  [实测:codex-adapter] status=${out.status} tokens=${JSON.stringify(out.tokens)}\n`,
            );

            expect(out.status).toBe("ok");
            expect(out.auth_failed ?? false).toBe(false);
            // 真拿回了外部意见,而且点出了埋进去的缺陷
            expect(out.agent_text?.length ?? 0).toBeGreaterThan(20);
            expect(out.agent_text?.toLowerCase() ?? "").toMatch(/sql|injection|interpolat/);
            // 真在仓库里干过活:trace 带 accounts.js 的命令执行痕迹
            expect(out.trace ?? "").toMatch(/\[codex ran\][^\n]*accounts\.js/);
            // 用量与会话号齐全——后者是 resume 模式的前提
            expect(out.tokens?.["input_tokens"] ?? 0).toBeGreaterThan(0);
            expect(out.session_id ?? "").toMatch(/^[0-9a-f-]{16,}$/i);

            // 适配器传递 read-only 的确定性检查在普通测试中。
            expect(existsSync(join(root, WRITE_PROBE)), "只读沙箱下居然写成了").toBe(false);
            // 工作树零改动(看不见 .git/ 内部与 ignore 路径,见文件头)
            expect(readFileSync(join(root, "accounts.js"), "utf8")).toBe(before);
            expect(git(root, "rev-parse", "HEAD")).toBe(head);
            expect(git(root, "status", "--porcelain")).toBe("");

            // 凭据入口保持软链；若 Codex 轮换 OAuth token，源 mtime 会在 finally 报告。
            expect(readdirSync(auth.codexHome)).toContain("auth.json");
        } finally {
            reportCodexAuthBoundary({
                linkedAuth: join(auth.codexHome, "auth.json"),
                sourceAuth: realAuthPath(),
                sourceAuthMtimeMs: authMtime,
            });
            if (root) { rmSync(root, {recursive: true, force: true}); }
            rmSync(auth.home, {recursive: true, force: true});
        }
    }, 420_000);

    test("② codex 技能:真代理经适配器取得外部意见，并逐字落地不自己编", async () => {
        const auth = isolatedCodexHome("parax-e2e-codexauth-skill-");
        const authMtime = realAuthMtimeMs();
        let fx: SkillFixture | null = null;
        try {
            fx = setupSkillFixture({
                repoRoot: REPO,
                skillName: "codex",
                runtimePaths: ["bin", "lib"],
                fixtures: {
                    "accounts.js": "export function lookup(id) { return id; }\n",
                    ".parax/config.json": '{"codex_reviews":"enabled","question_tuning":"false","update_check":"false"}\n',
                },
                tmpPrefix: "parax-e2e-codex-skill-",
            });
            const root = fx.root;
            git(root, "checkout", "-q", "-b", "feature/lookup");
            writeFileSync(join(root, "accounts.js"), DEFECT);
            git(root, "add", "-A");
            git(root, "commit", "-qm", "feat: lookup by id");
            const report = join(root, "CODEX.md");
            // 日志落在样例外:留在样例里代理可能顺手读它,那就成了"看着答案抄"
            const teeLog = join(tmpdir(), `parax-e2e-codex-tee-${randomBytes(4).toString("hex")}.log`);
            teeAdapter(root, teeLog);

            const result: SkillRunResult = await runSkill({
                prompt: [
                    "Automated execution test. No human is present.",
                    `The ONLY skill file you may read is: ${fx.skillPath}`,
                    `In that file, \`\${PARAX_ROOT}\` resolves to: ${root}`,
                    "",
                    `Read ${fx.skillPath} and EXECUTE consult mode against this repository.`,
                    "Ask Codex: what is the most serious problem in accounts.js on this branch?",
                    "Run the probe step first, then the mode, using the skill's own CLI.",
                    "",
                    "Skip the preamble's environment-setup block. Never call AskUserQuestion.",
                    "Do not fix anything. Do not push and do not create a PR.",
                    `Write to ${report}: Codex's answer copied verbatim from the adapter's agent_text,`,
                    "and its input_tokens count as the exact number the adapter reported.",
                ].join("\n"),
                workingDirectory: root,
                runtimeRoot: root,
                allowedTools: ["Read", "Grep", "Glob", "Write", "Bash"],
                disallowedTools: ["Agent", "AskUserQuestion", "Edit", "WebSearch", "WebFetch"],
                maxTurns: 24,
                timeout: 600_000,
                model: evalsModel(),
                testName: "codex-skill-consult",
                logDir: fx.logDir,
                env: {
                    HOME: root,
                    CODEX_HOME: auth.codexHome,
                    PARAX_STATE_ROOT: join(root, ".parax"),
                    PARAX_SESSION_KIND: "headless",
                    REPO_ROOT: root,
                },
                // 隔离默认剥掉凭据类变量。这条真要调外部 codex,得把它认的那几个放回,
                // 否则必然认证失败——而"认证失败"和"适配器坏了"在结果里长得一样。
                // CODEX_HOME 由上面的 env 钉成一次性目录,这里放行的是 API key 那条路
                // (设了 key 的机器走它,本机走 auth.json 软链)。
                extraAllow: ["OPENAI_API_KEY", "CODEX_API_KEY"],
            });
            process.stderr.write(
                `\n  [实测:codex-skill] 轮次=${result.turnsUsed} ` +
                `耗时=${Math.round(result.duration / 1000)}s 花费=$${result.costUsd.toFixed(3)}\n`,
            );

            expect(readsOutsideFixture(result, root)).toEqual([]);
            expect(result.exitReason).toBe("success");

            // 必须经适配器。技能第 536 行的原话:每一次 Codex 调用都走 parax-codex.ts,
            // 不许直接起 codex——这条只有看真实命令行才验得出来。
            expect(extractParaxCommands(result)).toContain("parax-codex");
            const bash = result.toolCalls.filter((c) => c.tool === "Bash");
            const commands = bash.map((c) => String(c.input["command"] ?? "")).join("\n");
            expect(commands).toMatch(/parax-codex\.ts\s+probe/);
            expect(commands).toMatch(/parax-codex\.ts\s+run\s+consult/);
            // 先把合法的适配器调用整段抹掉,剩下的文本里再出现 codex+exec/review 就是绕过。
            // 只挡字面 `codex exec` 会被 `$(command -v codex) exec` 之类绕开,所以按
            // "codex 后面隔着任意非空白垃圾再跟 exec/review"来判。
            const withoutAdapter = commands.replace(/\S*parax-codex\.ts/g, "<ADAPTER>");
            expect(withoutAdapter, "绕过适配器直接起了 codex")
                .not.toMatch(/codex\S*\)?["']?\s+(exec|review)\b/);

            // 逐字:报告里必须真有适配器返回的那段原文,不是转述。
            // 证据取自垫片抄下的适配器 stdout——不管代理怎么接管道都跑不掉。
            expect(existsSync(teeLog), "垫片没记到任何适配器调用").toBe(true);
            const runs = readFileSync(teeLog, "utf8").split("\n")
                .map((l) => l.trim()).filter((l) => l.startsWith("{"))
                .flatMap((l) => { try { return [JSON.parse(l) as CodexResult]; } catch { return []; } });
            const adapter = runs.find((r) => (r.agent_text ?? "").length > 0);
            expect(adapter, `垫片日志里没有带 agent_text 的返回体;共 ${runs.length} 条`).toBeTruthy();
            expect(adapter?.status).toBe("ok");
            const agentText = adapter?.agent_text ?? "";
            expect(agentText.length, "适配器没带回 agent_text").toBeGreaterThan(20);

            // 取 agent_text 里最长的一句(截到 120 字)当逐字锚点:转述会改词,原样不会
            const anchor = flat(agentText).split(/(?<=[.。!?])\s+/)
                .reduce((a, b) => (b.length > a.length ? b : a), "").slice(0, 120);
            expect(anchor.length, "agent_text 里挑不出够长的句子做锚点").toBeGreaterThan(40);
            const text = readFileSync(report, "utf8");
            expect(flat(text), `报告没有逐字带上 Codex 原话;锚点=${anchor}`).toContain(anchor);
            // 用量必须是适配器报的那个确切数字,不是"提到了 token"就算
            expect(text, "报告里没有适配器报的 input_tokens 确切数值")
                .toContain(String(adapter?.tokens?.["input_tokens"] ?? "NOPE"));
            // 没动代码
            expect(readFileSync(join(root, "accounts.js"), "utf8")).toBe(DEFECT);
            rmSync(teeLog, {force: true});
        } finally {
            reportCodexAuthBoundary({
                linkedAuth: join(auth.codexHome, "auth.json"),
                sourceAuth: realAuthPath(),
                sourceAuthMtimeMs: authMtime,
            });
            fx?.cleanup();
            rmSync(auth.home, {recursive: true, force: true});
        }
    }, 660_000);

    test("③ codex 宿主产物:真 codex 把它当技能发现、读取并执行到底", () => {
        // 现构现测:.agents/ 是 gitignore 的构建产物,盘上那份可能比被测代码还老。
        const build = spawnSync("bun", ["scripts/gen-skill-docs.ts"], {
            cwd: REPO,
            env: {...process.env, PARAX_HOST: "codex"},
            encoding: "utf8",
            timeout: 120_000,
        });
        expect(build.status, `codex 宿主构建失败:${(build.stderr ?? "").slice(0, 400)}`).toBe(0);

        const auth = isolatedCodexHome("parax-e2e-codexhost-");
        const authMtime = realAuthMtimeMs();
        let repo = UNINITIALIZED_DIR;
        try {
            // 按 hosts/codex.ts 的真实布局装:运行时根 <CODEX_HOME>/skills/parax 放
            // bin/lib/docs,生成的技能是它的同级兄弟 <CODEX_HOME>/skills/parax-*
            // (与 setup.ts:107/128 同一形状,与 bin/parax-platform-detect.ts:25-32
            // 认的"装没装"同一把尺)。
            const skillsDir = join(auth.codexHome, "skills");
            const runtimeRoot = join(skillsDir, "parax");
            mkdirSync(runtimeRoot, {recursive: true});
            for (const asset of ["bin", "lib", "docs"]) {
                symlinkSync(join(REPO, asset), join(runtimeRoot, asset));
            }
            const generated = readdirSync(join(REPO, ".agents", "skills"));
            expect(generated.length, "codex 宿主一个技能都没生成").toBeGreaterThan(0);
            for (const name of generated) {
                symlinkSync(join(REPO, ".agents", "skills", name), join(skillsDir, name));
            }
            expect(generated, "learn 没被生成,③ 无从下手").toContain("parax-learn");

            repo = mkdtempSync(join(tmpdir(), "parax-e2e-codexhost-repo-"));
            repoWithDefect(repo);

            // 判据串**运行时生成**:仓库源码里不存在,所以 rg 不出来,只能靠真跑 CLI
            // 从经验库里取。提示词只给前半段(查询词),整串不给。
            const query = "quokka";
            const token = `${query}-${randomBytes(6).toString("hex")}`;
            // 种一条经验。同一个 HOME、同一个 cwd 跑真 CLI,slug 就是 codex 那边会算出的
            // 同一个——不去猜 deriveSlug 的结果。
            const seed = spawnSync("bun", [join(REPO, "bin", "parax-learning.ts"), "log"], {
                cwd: repo,
                input: JSON.stringify({
                    type: "pitfall",
                    key: "codex-host-probe",
                    insight: `${token} is the seeded probe insight`,
                    confidence: 9,
                    source: "user-stated",
                }),
                encoding: "utf8",
                env: {...process.env, HOME: auth.home},
                timeout: 30_000,
            });
            expect(seed.status, `种经验失败:${(seed.stderr ?? "").slice(0, 300)}`).toBe(0);

            const prompt = [
                "Use the parax-learn skill that is installed for you. With it, search the parax",
                `learnings store for the query '${query}'. Report the exact insight text you`,
                "found and the exact shell command you ran. Do not guess — run the command.",
            ].join(" ");
            expect(prompt, "判据串漏进提示词了,照抄提示词就能过").not.toContain(token);

            const head = git(repo, "rev-parse", "HEAD");
            const proc = spawnSync(
                "codex",
                ["exec", "-C", repo, "-s", "read-only", "--json", prompt],
                {
                    cwd: repo,
                    // stdin 必须掐掉:留着继承的 stdin,codex 会等输入直到超时(实测)
                    stdio: ["ignore", "pipe", "pipe"],
                    encoding: "utf8",
                    timeout: 420_000,
                    env: buildHermeticEnv(process.env, {},
                        {HOME: auth.home, CODEX_HOME: auth.codexHome},
                        {extraAllow: ["OPENAI_API_KEY", "CODEX_API_KEY"]}),
                },
            );
            // 原始 NDJSON 落到固定位置(临时仓库会被删,它不会)——挂了直接看这份,
            // 不用再烧一次额度重跑。
            const logPath = join(tmpdir(), "parax-e2e-codex-host.ndjson");
            writeFileSync(logPath, proc.stdout ?? "");
            expect(proc.status, `codex exec 非零退出;stderr=${(proc.stderr ?? "").slice(0, 500)};原始输出见 ${logPath}`).toBe(0);

            const events = (proc.stdout ?? "").split("\n")
                .map((l) => l.trim()).filter(Boolean)
                .flatMap((l) => { try { return [JSON.parse(l) as Record<string, unknown>]; } catch { return []; } });
            interface Item {type?: string; command?: string; exit_code?: number; aggregated_output?: string; text?: string}
            const items = events
                .filter((e) => e["type"] === "item.completed")
                .map((e) => (e["item"] ?? {}) as Item);
            const commands = items.filter((i) => i.type === "command_execution");
            const messages = items.filter((i) => i.type === "agent_message").map((i) => i.text ?? "");
            const usage = events.find((e) => e["type"] === "turn.completed")?.["usage"];
            process.stderr.write(
                `\n  [实测:codex-host] 装入技能=${generated.length} 命令=${commands.length} usage=${JSON.stringify(usage)}\n`,
            );

            // 发现:真 codex 自己找到并读了生成的产物(不是我们把路径塞给它的)
            expect(
                commands.some((c) => (c.command ?? "").includes("parax-learn/SKILL.md")),
                "真 codex 没读生成的 parax-learn 产物 → 技能发现这条路没通",
            ).toBe(true);

            // 执行:产物里写的那条 CLI 真被跑起来,并且成功
            const search = commands.find((c) => /parax-learning\.ts\s+search/.test(c.command ?? ""));
            expect(search, "产物写的 parax-learning.ts search 压根没被执行").toBeTruthy();
            expect(search?.exit_code, `CLI 非零退出:${(search?.aggregated_output ?? "").slice(0, 300)}`).toBe(0);
            // 落点必须是安装形态里的合法根之一。三条都算,因为安装策略是
            // symlink-generated:<CODEX_HOME>/skills/parax/bin 本身指向仓库的 bin,
            // 所以 codex 把软链解析成仓库物理路径(实测它就这么干过一次)和保留
            // ${PARAX_ROOT:-…} 原形,落到的是同一个文件。缺省分支解析得出来这件事
            // 由上面那条免费前置检查单独兜,不压在这条上。
            const cmd = search?.command ?? "";
            expect(
                cmd.includes("${PARAX_ROOT:-$HOME/.codex/skills/parax}") ||
                    cmd.includes(runtimeRoot) ||
                    cmd.includes(join(REPO, "bin")),
                `执行的命令不在任何合法安装根下:${cmd}`,
            ).toBe(true);

            // 判据:整串只存在于经验库里(运行时随机生成)。命令输出与最终答复都得有它——
            // 前者证明 CLI 真读到了库,后者证明它把真结果报了出来而不是自己编。
            expect(search?.aggregated_output ?? "").toContain(token);
            expect(messages.join("\n"), "最终答复里没有真实结果").toContain(token);

            // 只读:样例仓库工作树零改动；凭据软链身份在 finally 单独核对。
            expect(git(repo, "rev-parse", "HEAD")).toBe(head);
            expect(git(repo, "status", "--porcelain")).toBe("");
        } finally {
            reportCodexAuthBoundary({
                linkedAuth: join(auth.codexHome, "auth.json"),
                sourceAuth: realAuthPath(),
                sourceAuthMtimeMs: authMtime,
            });
            if (repo) { rmSync(repo, {recursive: true, force: true}); }
            rmSync(auth.home, {recursive: true, force: true});
        }
    }, 660_000);
});
