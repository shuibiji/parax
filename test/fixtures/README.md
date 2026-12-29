# Native CLI fixtures

三家宿主的原生输出用于核对代理适配器的解析结果。`claude-exec-ok.json` 用 `session_id`、`result` 和 `usage` 记录成功答复。`agy-exec-ok.json` 用 `conversation_id`、`status`、`response` 和 `usage` 记录成功答复。

## Codex samples

抓取环境：codex-cli **0.142.4**,2026-07-03,仓库根目录。

每份 JSONL 样本都有一份同名的空标准错误文件：`codex-exec-ok.stderr.txt`、`codex-exec-xhigh.stderr.txt`、`codex-exec-resume.stderr.txt`、`codex-exec-resume-stdin.stderr.txt`、`codex-exec-error.stderr.txt`。

以下保留抓取时的命令。当前 `lib/agents/codex.ts` 的 `run` 和 `resume` 从标准输入读取提示，使用只读沙箱、`-c web_search="cached"` 和 `--json`，按请求传入模型与推理强度。首次调用通过 `-C` 指定仓库，续接时沿用进程工作目录。

### codex-exec-ok.jsonl，正常一轮(含读文件的命令执行);退出码 0
```
printf '<prompt>' | codex exec - -C "$PWD" -s read-only -c 'model_reasoning_effort="medium"' --json
```
事件序列:`thread.started`(含 thread_id)→ `turn.started` → 若干
`item.started`/`item.completed`(item.type 为 `agent_message` / `command_execution`;
同一命令先后出现两次,`item.started` 时 aggregated_output 为空，解析只应取
`item.completed`)→ `turn.completed`(含 usage:input_tokens / cached_input_tokens /
output_tokens / reasoning_output_tokens)。

### codex-exec-xhigh.jsonl，xhigh 推理档;退出码 0
同上,`model_reasoning_effort="xhigh"`。样本显示：xhigh 是合法档位;
本适配器所用配置下(0.142.4,medium 与 xhigh)均**不输出** reasoning 事件
(思考只体现在 usage 的 reasoning_output_tokens 里)。此结论限定于该版本
该配置，解析对未知 item.type 应显式忽略,不应报错。

### codex-exec-resume.jsonl，会话恢复(prompt 走命令行参数);退出码 0
```
codex exec resume <thread_id> '<prompt>' -c 'sandbox_mode="read-only"' --json
```
样本显示：resume 回到同一 thread_id 且记得前文;resume 子命令**不支持 `-C`/`-s`**
参数,工作目录靠进程 cwd,沙箱走 `-c sandbox_mode=...`。

### codex-exec-resume-stdin.jsonl，会话恢复(prompt 走 stdin);退出码 0
```
printf '<prompt>' | codex exec resume <thread_id> - -c 'sandbox_mode="read-only"' --json
```
样本显示：resume 的 prompt 可用 `-` 从 stdin 读,行为与 argv 形式一致
(同 thread_id、记得前文)。大 prompt(嵌整篇 plan)必须走此形式,
避免 OS 参数长度上限与进程列表泄露。

### codex-exec-error.jsonl，请求失败;退出码 1
非法档位名触发 400(错误原文里含服务端档位枚举:
none/minimal/low/medium/high/xhigh)。样本显示：**失败详情走 stdout 的
`error`/`turn.failed` 事件,stderr 为空**。解析失败原因必须读 JSONL,
同时核对 stderr。
