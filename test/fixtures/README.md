# codex JSONL fixtures

真实 `codex exec --json` 输出的原样存档,是适配器解析逻辑的地面真值。
codex 输出格式一旦变化,按下面的命令重抓一份,与旧文件 diff 即可看出变了什么。
重抓时请同步记录进程退出码(下方各条已注明本次实测值)。

抓取环境:codex-cli **0.142.4**,2026-07-03,仓库根目录。

## 文件清单与抓取命令

> 注:当前适配器的真实调用已含 `-c tools.web_search=true`(见 bin/parax-codex.ts 的 run/resume);
> 下方各命令是对应样本**抓取当时**的原样记录,刻意不回改。将来翻新样本时按适配器现值抓取。

### codex-exec-ok.jsonl — 正常一轮(含读文件的命令执行);退出码 0
```
printf '<prompt>' | codex exec - -C "$PWD" -s read-only -c 'model_reasoning_effort="medium"' --json
```
事件序列:`thread.started`(含 thread_id)→ `turn.started` → 若干
`item.started`/`item.completed`(item.type 为 `agent_message` / `command_execution`;
同一命令先后出现两次,`item.started` 时 aggregated_output 为空——解析只应取
`item.completed`)→ `turn.completed`(含 usage:input_tokens / cached_input_tokens /
output_tokens / reasoning_output_tokens)。

### codex-exec-xhigh.jsonl — xhigh 推理档;退出码 0
同上,`model_reasoning_effort="xhigh"`。证实:xhigh 是合法档位;
本适配器所用配置下(0.142.4,medium 与 xhigh)均**不输出** reasoning 事件
(思考只体现在 usage 的 reasoning_output_tokens 里)。此结论限定于该版本
该配置——解析对未知 item.type 应显式忽略,不应报错。

### codex-exec-resume.jsonl — 会话恢复(prompt 走命令行参数);退出码 0
```
codex exec resume <thread_id> '<prompt>' -c 'sandbox_mode="read-only"' --json
```
证实:resume 回到同一 thread_id 且记得前文;resume 子命令**不支持 `-C`/`-s`**
参数,工作目录靠进程 cwd,沙箱走 `-c sandbox_mode=...`。

### codex-exec-resume-stdin.jsonl — 会话恢复(prompt 走 stdin);退出码 0
```
printf '<prompt>' | codex exec resume <thread_id> - -c 'sandbox_mode="read-only"' --json
```
证实:resume 的 prompt 可用 `-` 从 stdin 读,行为与 argv 形式一致
(同 thread_id、记得前文)。大 prompt(嵌整篇 plan)必须走此形式,
避免 OS 参数长度上限与进程列表泄露。

### codex-exec-error.jsonl — 请求失败;退出码 1
非法档位名触发 400(错误原文里含服务端档位枚举:
none/minimal/low/medium/high/xhigh)。证实:**失败详情走 stdout 的
`error`/`turn.failed` 事件,stderr 为空**。解析失败原因必须读 JSONL,
不能只看 stderr。

## timeout-repro.ts — 超时必杀的手工验证脚本

`bun test/fixtures/timeout-repro.ts` 应打印 SIGKILL 在约 2000ms 终止装死子进程;
`bun test/fixtures/timeout-repro.ts default` 复现缺陷(SIGTERM 被忽略,进程挂住,
需 Ctrl-C)。注意:test/fixtures/ 不在 typecheck/lint/声明顺序门禁射程内
(tsconfig 与 eslint 均只含 bin/lib/scripts),此脚本是手工工具,不是门禁的一部分。
