/**
 * @fileoverview 从测试转录的命令参数和脚本文件操作中提取可静态确定的路径
 */
import ts from "typescript";

// 标准库只解析命令和 Python 语法，不执行被测脚本
const OPERANDS = String.raw`import ast
import json
import os
import re
import shlex
import subprocess
import sys

paths = []
scripts = []
commands = []


def value(node, names):
    """解析表达式中的静态值
    @param node 当前表达式
    @param names 已知变量值
    """
    if isinstance(node, ast.Constant):
        return node.value
    if isinstance(node, ast.Name):
        return names.get(node.id)
    if isinstance(node, (ast.List, ast.Tuple)):
        return [value(item, names) for item in node.elts]
    if isinstance(node, ast.BinOp):
        left, right = value(node.left, names), value(node.right, names)
        if isinstance(left, str) and isinstance(right, str):
            if isinstance(node.op, ast.Add):
                return left + right
            if isinstance(node.op, ast.Div):
                return os.path.join(left, right)
    if isinstance(node, ast.Call):
        name = ast.unparse(node.func)
        args = [value(arg, names) for arg in node.args]
        if name in ('Path', 'pathlib.Path') and args:
            return args[0]
        if name in ('os.path.join', 'os.path.abspath') and all(isinstance(arg, str) for arg in args):
            return os.path.join(*args)
    return None


def python_source(source):
    """提取 Python 文件操作参数而不执行脚本
    @param source 脚本正文
    """
    try:
        tree = ast.parse(source)
    except SyntaxError:
        return
    names = {}
    def visit(node):
        """按语句顺序检查赋值和调用
        @param node 当前节点
        """
        if isinstance(node, ast.Assign):
            for target in node.targets:
                if isinstance(target, ast.Name):
                    names[target.id] = value(node.value, names)
        if not isinstance(node, ast.Call):
            for child in ast.iter_child_nodes(node):
                visit(child)
            return
        name = ast.unparse(node.func)
        args = [value(arg, names) for arg in node.args]
        if name in ('open', 'io.open', 'os.open', 'os.listdir', 'os.scandir', 'os.stat', 'os.remove', 'os.unlink', 'os.mkdir', 'os.makedirs', 'os.chdir', 'os.rmdir', 'os.readlink', 'os.chmod', 'os.utime', 'shutil.rmtree'):
            paths.extend(arg for arg in args[:1] if isinstance(arg, str))
        if name in ('os.rename', 'os.replace', 'os.link', 'os.symlink', 'shutil.copy', 'shutil.copy2', 'shutil.copyfile', 'shutil.copytree', 'shutil.move'):
            paths.extend(arg for arg in args[:2] if isinstance(arg, str))
        if isinstance(node.func, ast.Attribute) and node.func.attr in ('read_text', 'read_bytes', 'write_text', 'write_bytes', 'open', 'unlink', 'mkdir', 'stat', 'exists', 'iterdir', 'rename', 'replace', 'symlink_to'):
            target = value(node.func.value, names)
            if isinstance(target, str):
                paths.append(target)
                if node.func.attr in ('rename', 'replace', 'symlink_to'):
                    paths.extend(arg for arg in args[:1] if isinstance(arg, str))
        if name in ('os.system', 'os.popen') and args and isinstance(args[0], str):
            shell(args[0], {})
        if name.startswith('subprocess.') and args:
            if isinstance(args[0], list):
                argv(args[0], {})
            elif isinstance(args[0], str):
                shell(args[0], {})
        for child in ast.iter_child_nodes(node):
            visit(child)
    visit(tree)


def expand(word, env):
    """展开未被引号保护的已知变量
    @param word 当前参数
    @param env 当前已知变量
    """
    return re.sub(r'(?<!\\)\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))', lambda m: env.get(m[1] or m[2], m[0]), word).replace('\0', '$')


def argv(words, env):
    """按命令参数用途提取路径
    @param words 已分开的参数
    @param env 当前语句已知变量
    """
    words = [word for word in words if isinstance(word, str)]
    exporting = bool(words and words[0] == 'export')
    if exporting:
        words.pop(0)
    while words and re.match(r'^[A-Za-z_]\w*=', words[0]):
        name, text = words.pop(0).split('=', 1)
        env[name] = expand(text, env)
    words = [expand(word, env) for word in words]
    if not words or exporting:
        return
    commands.append(words)
    command, args = os.path.basename(words[0]), words[1:]
    if words[0].startswith(('/', '../')):
        paths.append(words[0])
    if command in ('sh', 'bash', 'zsh') and '-c' in args and args.index('-c') + 1 < len(args):
        shell(args[args.index('-c') + 1], dict(env))
        return
    if command in ('python', 'python3') and '-c' in args and args.index('-c') + 1 < len(args):
        python_source(args[args.index('-c') + 1])
        return
    if command in ('bun', 'node') and any(flag in args for flag in ('-e', '--eval')):
        flag = next(flag for flag in ('-e', '--eval') if flag in args)
        if args.index(flag) + 1 < len(args):
            scripts.append(args[args.index(flag) + 1])
            return
    if command == 'printf' and args and args[0] == '%s':
        return ''.join(args[1:])
    if command == 'echo':
        return ' '.join(args)
    if command in ('printf', 'command', 'export'):
        return
    if command == 'codex':
        for index, arg in enumerate(args[:-1]):
            if arg in ('-C', '--cd', '--output-last-message', '-o'):
                paths.append(args[index + 1])
        return
    skip = False
    pattern = command in ('rg', 'grep', 'sed')
    for index, arg in enumerate(args):
        if skip:
            skip = False
            continue
        if arg in ('--brief', '--description', '--title', '--glob', '--iglob', '-g', '--exclude', '-e'):
            skip = True
            if arg == '-e':
                pattern = False
            continue
        if arg == '-f' and command in ('rg', 'grep', 'sed'):
            pattern = False
            continue
        if arg.startswith('-C/'):
            paths.append(arg[2:])
        if arg.startswith('-'):
            continue
        if pattern:
            pattern = False
            continue
        if arg.startswith(('/', '../')):
            paths.append(arg)


def shell_tokens(source, punctuation='', commenters='#'):
    """对命令分词并标记未闭合的引号或转义
    @param source 命令正文
    @param punctuation 单独分词的 Shell 操作符
    @param commenters 引入注释的字符
    """
    lexer = shlex.shlex(source, posix=True, punctuation_chars=punctuation)
    lexer.whitespace_split = True
    lexer.commenters = commenters
    tokens = []
    try:
        for token in lexer:
            tokens.append(token)
    except ValueError as error:
        if str(error) not in ('No closing quotation', 'No escaped character'):
            raise
        return tokens, False
    return tokens, True


def complete_shell_prefix(source):
    """用只解析不执行的 Bash 找出语法错误前可能已执行的完整行
    @param source 原始命令正文
    """
    lines = source.splitlines(True)
    for count in range(len(lines), 0, -1):
        prefix = ''.join(lines[:count])
        checked = subprocess.run(['bash', '--noprofile', '--norc', '-n'], input=prefix,
                                 text=True, capture_output=True, env={'PATH': os.defpath}, timeout=2)
        if checked.returncode == 0 and not checked.stderr:
            if count == len(lines):
                raise ValueError('Observed shell syntax is valid but tokenization is incomplete')
            return prefix
        if checked.returncode not in (0, 2):
            raise ValueError('Shell syntax check failed')
    return ''


def shell(source, env):
    """解析命令语句和重定向目标
    @param source 命令正文
    @param env 当前已知变量
    """
    original = source
    before = len(paths), len(scripts), len(commands)
    # 只展开会执行的命令替换，单引号内容保持为数据
    output = []
    substitutions = []
    quote = None
    word_start = True
    depth = 0
    outer_quotes = []
    index = 0
    while index < len(source):
        char = source[index]
        if char == '\\' and quote != "'" and index + 1 < len(source):
            if source[index + 1] != '\n':
                word_start = False
                if not depth:
                    output.append('\0' if source[index + 1] == '$' else source[index:index + 2])
            index += 2
            continue
        if quote is None and word_start and char == '#':
            while index < len(source) and source[index] != '\n':
                index += 1
            continue
        # 先跳过注释，再识别 heredoc，避免把后续命令当成正文
        if quote is None and source.startswith('<<', index):
            line, newline, rest = source[index:].partition('\n')
            marker = re.match(r"<<-?\s*(['\"]?)([A-Za-z_]\w*)\1", line)
            if marker:
                prefix = source[source.rfind('\n', 0, index) + 1:index]
                lines = rest.splitlines(True)
                end = next((i for i, text in enumerate(lines) if text.strip() == marker[2]), len(lines))
                body = ''.join(lines[:end])
                if re.search(r'\bpython\d*\b', prefix):
                    python_source(body)
                elif re.search(r'\b(?:bun|node)\b', prefix):
                    scripts.append(body)
                source = source[:index] + line[marker.end():] + newline + ''.join(lines[end + 1:])
                continue
        if char in ('"', "'") and (quote is None or quote == char):
            quote = None if quote == char else char
        if source.startswith('$(', index) and quote != "'":
            if not depth:
                start = index + 2
            outer_quotes.append((depth, quote))
            depth += 1
            index += 2
            quote = None
            word_start = True
            continue
        word_start = quote is None and (char.isspace() or char in ';&|()<>')
        if depth:
            if quote is None:
                depth += (char == '(') - (char == ')')
                if depth == outer_quotes[-1][0]:
                    _, quote = outer_quotes.pop()
                    word_start = False
            if not depth:
                output.append(f'\x01{len(substitutions)}\x02')
                substitutions.append(source[start:index])
        elif char == '\\' and quote is None:
            output.append('\\\\')
        else:
            output.append('\0' if char == '$' and quote == "'" else ' ; ' if char == '\n' and quote is None else char)
        index += 1
    tokens, complete = ([], False) if depth else shell_tokens(''.join(output), ';&|()<>', commenters='')
    if not complete:
        prefix = complete_shell_prefix(original)
        del paths[before[0]:]
        del scripts[before[1]:]
        del commands[before[2]:]
        if prefix:
            shell(prefix, env)
        return None
    words = []
    redirect = False
    array = None
    # 末尾换行生成的分号不应丢掉命令替换的返回值
    while tokens and tokens[-1] == ';':
        tokens.pop()
    for token in tokens:
        # 到达调用位置再解析命令替换，让它看到前面已绑定的变量
        token = re.sub(r'\x01(\d+)\x02', lambda m: shell(substitutions[int(m[1])], dict(env)) or '', token)
        if array is not None:
            if token in (')', ');', ')&&', ')||'):
                array = None
            else:
                env[array].append(expand(token, env))
        elif token == '(' and len(words) == 1 and re.fullmatch(r'[A-Za-z_]\w*\+?=', words[0]):
            assignment = words.pop()
            array = assignment.rstrip('+=') + '[@]'
            if not assignment.endswith('+=') or array not in env:
                env[array] = []
        elif token.endswith('[@]}') and token.startswith('$' + '{') and token[2:-1] in env:
            words.extend(env[token[2:-1]])
        elif token in (';', '&&', '||', '|', '&', '(', ')'):
            argv(words, env)
            words = []
        elif token in ('>', '>>', '<', '2>', '2>>'):
            redirect = True
        elif redirect:
            paths.append(expand(token, env))
            redirect = False
        else:
            words.append(token)
    return argv(words, env)


request = json.load(sys.stdin)
if 'argv' in request:
    argv(request['argv'], {})
else:
    command = request['command']
    if request.get('shellWrapped'):
        words, complete = shell_tokens(command)
        if not complete:
            command = complete_shell_prefix(command)
            words, _ = shell_tokens(command)
        if words and os.path.basename(words[0]) in ('sh', 'bash', 'zsh'):
            if len(words) != 3 or words[1] not in ('-c', '-lc'):
                raise ValueError('Unsupported observed shell wrapper')
            command = words[2]
    shell(command, {})
print(json.dumps({'paths': paths, 'scripts': scripts, 'commands': commands}))
`;

/**
 * 解析命令参数以及内联 JavaScript 中明确的文件操作
 * @param request 命令正文或已分开的参数
 */
function inspectCommand(request: {command: string; shellWrapped?: boolean} | {argv: string[]}): {paths: string[]; commands: string[][]} {
    const parsed = Bun.spawnSync(["python3", "-c", OPERANDS], {
        stdin: Buffer.from(JSON.stringify(request)), stdout: "pipe", stderr: "pipe", timeout: 5000,
    });
    if (parsed.exitCode !== 0) {
        throw new Error(`Cannot parse observed command operands: exit ${parsed.exitCode}`);
    }
    const {paths, scripts, commands} = JSON.parse(parsed.stdout.toString()) as {paths: string[]; scripts: string[]; commands: string[][]};
    for (const text of scripts) {
        const source = ts.createSourceFile("observed.ts", text, ts.ScriptTarget.Latest, true);
        const names = new Map<string, unknown>();
        /**
         * 解析静态字符串和参数数组，不求值任意脚本
         * @param node 当前表达式
         */
        const value = (node: ts.Expression | undefined): unknown => {
            if (!node) {
                return undefined;
            }
            if (ts.isStringLiteralLike(node)) {
                return node.text;
            }
            if (ts.isIdentifier(node)) {
                return names.get(node.text);
            }
            if (ts.isArrayLiteralExpression(node)) {
                return node.elements.map((element) => value(element));
            }
            if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
                const left = value(node.left);
                const right = value(node.right);
                if (typeof left === "string" && typeof right === "string") {
                    return left + right;
                }
            }
            return undefined;
        };
        /**
         * 收集文件 API 参数和显式子命令
         * @param node 当前语法节点
         */
        const visit = (node: ts.Node): void => {
            if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
                names.set(node.name.text, value(node.initializer));
            }
            if (ts.isCallExpression(node)) {
                const name = node.expression.getText(source);
                const method = name.split(".").at(-1)!;
                if (["readFile", "readFileSync", "writeFile", "writeFileSync", "appendFile", "appendFileSync", "open", "openSync",
                    "readdir", "readdirSync", "stat", "statSync", "lstatSync", "mkdir", "mkdirSync", "rm", "rmSync", "unlink", "unlinkSync"].includes(method) || name === "Bun.file" || name === "Bun.write") {
                    const path = value(node.arguments[0]);
                    if (typeof path === "string") {
                        paths.push(path);
                    }
                }
                if (["rename", "renameSync", "copyFile", "copyFileSync", "link", "linkSync", "symlink", "symlinkSync"].includes(method)) {
                    for (const argument of node.arguments.slice(0, 2)) {
                        const path = value(argument);
                        if (typeof path === "string") {
                            paths.push(path);
                        }
                    }
                }
                if (["spawn", "spawnSync"].includes(method)) {
                    const args = value(node.arguments[0]);
                    if (Array.isArray(args) && args.every((arg) => typeof arg === "string")) {
                        const nested = inspectCommand({argv: args});
                        paths.push(...nested.paths);
                        commands.push(...nested.commands);
                    }
                }
                if (["exec", "execSync"].includes(method)) {
                    const command = value(node.arguments[0]);
                    if (typeof command === "string") {
                        const nested = inspectCommand({command});
                        paths.push(...nested.paths);
                        commands.push(...nested.commands);
                    }
                }
            }
            ts.forEachChild(node, visit);
        };
        visit(source);
    }
    return {paths, commands};
}

/**
 * 返回可静态确定的文件操作路径，不把普通文字当作文件访问
 * @param command 观察到的 Bash 命令
 * @param shellWrapped 是否移除宿主记录中的 Shell 包装
 */
export function commandFileOperands(command: string, shellWrapped = false): string[] {
    return [...new Set(inspectCommand({command, shellWrapped}).paths)];
}

/**
 * 返回静态命令参数候选，是否执行成功仍须核对工具结果
 * @param command 观察到的 Bash 命令
 */
export function commandInvocations(command: string): string[][] {
    return inspectCommand({command}).commands;
}

/**
 * 跳过 Bun 选项，取出指定脚本收到的参数
 * @param argv 已分词的命令
 * @param script 脚本文件名
 * @returns 匹配的脚本参数，其他命令返回空数组
 */
export function bunScriptArgs(argv: string[], script: string): string[] {
    const start = ["if", "then", "elif", "else"].includes(argv[0] ?? "") ? 1 : 0;
    if (argv[start]?.split("/").at(-1) !== "bun") {
        return [];
    }
    let index = argv.findIndex((arg, i) => i > start && !arg.startsWith("-"));
    if (argv[index] === "run") {
        index = argv.findIndex((arg, i) => i > index && !arg.startsWith("-"));
    }
    return argv[index]?.split(/[\\/]/).at(-1) === script ? argv.slice(index + 1) : [];
}
