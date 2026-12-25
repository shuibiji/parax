#!/bin/sh
# @fileoverview 从发布归档安装 ParaX，Setup 成功后切换当前版本
set -eu

# 输出安装错误并退出
# @param $1 错误信息
fail() {
    printf 'Error: %s\n' "$1" >&2
    exit 1
}

# 按 PATH 顺序寻找原生命令，Bun 还需满足最低版本
# @param $1 命令名
find_native_cmd() (
    paths=$PATH:
    while [ -n "$paths" ]; do
        dir=${paths%%:*}
        paths=${paths#*:}
        cmd=${dir:-.}/$1
        [ -f "$cmd" ] && [ -x "$cmd" ] || continue
        if command -v wslpath >/dev/null 2>&1; then
            case $(wslpath -w "$cmd" 2>/dev/null) in
                [A-Za-z]:\\*) continue ;;
            esac
        fi
        if [ "$1" = bun ]; then
            "$cmd" --version | awk -F. '/^[0-9]+\.[0-9]+\.[0-9]+$/ { ok = $1+0 > 1 || ($1+0 == 1 && ($2+0 > 3 || ($2+0 == 3 && $3+0 >= 8))) } END { exit !ok }' || continue
        fi
        printf '%s\n' "$cmd"
        return 0
    done
    return 1
)

BASE=${PARAX_RELEASE_BASE_URL:-https://github.com/shuibiji/parax/releases}
VER=''
pinned=0
probe=1
# 逐个消费原始参数，把 Setup 参数按原顺序移到队尾
left=$#
while [ "$left" -gt 0 ]; do
    arg=$1
    shift
    left=$((left - 1))
    case $arg in
        --version|--base-url)
            [ "$left" -gt 0 ] || fail "$arg requires a value"
            if [ "$arg" = --version ]; then
                pinned=1
                VER=$1
            else
                BASE=$1
            fi
            shift
            left=$((left - 1)) ;;
        --help|-h)
            printf '%s\n' 'Usage: install.sh [--version X.Y.Z] [--base-url URL] [setup options]'
            exit 0 ;;
        *)
            case $arg in --host|--host=*|--repair) probe=0 ;; esac
            set -- "$@" "$arg" ;;
    esac
done
while [ "${BASE%/}" != "$BASE" ]; do
    BASE=${BASE%/}
done
if [ "$(id -u)" = 0 ] && [ -n "${SUDO_USER:-}" ] && [ "$SUDO_USER" != root ]; then
    fail 'Run this installer as your own user, without sudo.'
fi
if [ "$probe" = 1 ] && ! find_native_cmd claude >/dev/null && ! find_native_cmd codex >/dev/null && ! find_native_cmd agy >/dev/null; then
    fail 'No native Claude Code, Codex or AGY CLI found. Install one or pass --host explicitly.'
fi
INSTALL_ROOT=${PARAX_INSTALL_ROOT:-$HOME/.parax/install}
BIN_DIR=${PARAX_BIN_DIR:-$HOME/.local/bin}
case $INSTALL_ROOT in /*) ;; *) INSTALL_ROOT=$PWD/$INSTALL_ROOT ;; esac
case $BIN_DIR in /*) ;; *) BIN_DIR=$PWD/$BIN_DIR ;; esac
launcher=$BIN_DIR/parax
if [ -e "$launcher" ] || [ -L "$launcher" ]; then
    grep -Fxq '# parax-managed-launcher' "$launcher" || fail "Refusing to overwrite unmanaged $launcher"
fi

bun_dir=${BUN_INSTALL:-$HOME/.bun}/bin
if ! BUN_BIN=$(PATH="$PATH:$bun_dir" find_native_cmd bun); then
    curl -fsSL "${PARAX_BUN_INSTALL_URL:-https://bun.sh/install}" | bash
    BUN_BIN=$(PATH="$bun_dir:$PATH" find_native_cmd bun) || fail 'Bun 1.3.8 or newer is required.'
fi
case "$BUN_BIN" in /*) ;; *) BUN_BIN="$PWD/$BUN_BIN" ;; esac
if [ "$pinned" = 0 ]; then
    VER=$(curl -fsSL "$BASE/latest/download/VERSION")
else
    set -- "$@" --allow-downgrade
fi
VER=$("$BUN_BIN" -e 'const v = process.argv[1] === "0" ? process.argv[2].trim() : process.argv[2];
    if (!/^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/.test(v)) {
        process.exit(1);
    }
    console.log(v)' -- "$pinned" "$VER") || fail 'Expected a release version in X.Y.Z format.'
release=$INSTALL_ROOT/releases/$VER

# 核对归档内的包名和版本
# @param $1 版本目录
matches_package() {
    [ -f "$1/package.json" ] && "$BUN_BIN" -e 'const p = await Bun.file(process.argv[1]).json();
        process.exit(p?.name === "parax-skills" && p.version === process.argv[2] ? 0 : 1)' -- "$1/package.json" "$VER"
}
if [ -e "$release" ] || [ -L "$release" ]; then
    matches_package "$release" || fail "Release conflict at $release: expected parax-skills $VER."
else
    (
        stage=$INSTALL_ROOT/releases/.staging.$VER.$$
        mkdir -p "$INSTALL_ROOT/releases"
        archive=$(mktemp "${TMPDIR:-/tmp}/parax.XXXXXXXX")
        trap 'rm -f "$archive"; rm -rf "$stage"' EXIT
        mkdir "$stage"
        curl -fsSL "$BASE/download/v$VER/parax-$VER.tar.gz" -o "$archive"
        tar -xzf "$archive" -C "$stage"
        matches_package "$stage" || fail 'Unexpected release package name or version.'
        mv "$stage" "$release"
    )
fi
PATH="${BUN_BIN%/*}:$PATH" PARAX_INSTALL_METHOD=release PARAX_INSTALL_SOURCE="$BASE" "$BUN_BIN" "$release/setup.ts" "$@"

# 将安装时选定的路径写成启动器可直接读取的字面量
# @param $1 路径
shell_quote() {
    printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"
}
mkdir -p "$BIN_DIR"
cat >"$launcher.$$" <<LAUNCHER
#!/bin/sh
# parax-managed-launcher
export PATH=$(shell_quote "${BUN_BIN%/*}"):"\${BUN_INSTALL:-\$HOME/.bun}/bin:\$PATH" PARAX_INSTALL_ROOT=$(shell_quote "$INSTALL_ROOT") PARAX_BIN_DIR=$(shell_quote "$BIN_DIR"); IFS= read -r v <"\$PARAX_INSTALL_ROOT/current-version" || exit 1
exec bun "\$PARAX_INSTALL_ROOT/releases/\$v/bin/parax.ts" "\$@"
LAUNCHER
chmod +x "$launcher.$$"
mv -f "$launcher.$$" "$launcher"
printf '%s\n' "$VER" >"$INSTALL_ROOT/current-version.$$"
mv -f "$INSTALL_ROOT/current-version.$$" "$INSTALL_ROOT/current-version"
case :$PATH: in
    *:"$BIN_DIR":*) ;;
    *) printf 'Add %s to your PATH to run parax.\n' "$BIN_DIR" ;;
esac
