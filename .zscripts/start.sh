#!/bin/sh

set -e

# 获取脚本所在目录
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
BUILD_DIR="$SCRIPT_DIR"

# 存储所有子进程的 PID
pids=""

# 清理函数：优雅关闭所有服务
cleanup() {
    echo ""
    echo "🛑 正在关闭所有服务..."
    
    # 发送 SIGTERM 信号给所有子进程
    for pid in $pids; do
        if kill -0 "$pid" 2>/dev/null; then
            service_name=$(ps -p "$pid" -o comm= 2>/dev/null || echo "unknown")
            echo "   关闭进程 $pid ($service_name)..."
            kill -TERM "$pid" 2>/dev/null
        fi
    done
    
    # 等待所有进程退出（最多等待 5 秒）
    sleep 1
    for pid in $pids; do
        if kill -0 "$pid" 2>/dev/null; then
            # 如果还在运行，等待最多 4 秒
            timeout=4
            while [ $timeout -gt 0 ] && kill -0 "$pid" 2>/dev/null; do
                sleep 1
                timeout=$((timeout - 1))
            done
            # 如果仍然在运行，强制关闭
            if kill -0 "$pid" 2>/dev/null; then
                echo "   强制关闭进程 $pid..."
                kill -KILL "$pid" 2>/dev/null
            fi
        fi
    done
    
    echo "✅ 所有服务已关闭"
    exit 0
}

echo "🚀 开始启动所有服务..."
echo ""

# 切换到构建目录
cd "$BUILD_DIR" || exit 1

ls -lah

# Python 依赖在构建阶段安装进部署产物，不复用 Sandbox 的 /home/z/.venv。
# Next.js 及其启动的子进程都会继承这组路径。
if [ -d "/app/python-runtime/site-packages" ]; then
    export PYTHONPATH="/app/python-runtime/site-packages:/app/next-service-dist${PYTHONPATH:+:$PYTHONPATH}"
    export PATH="/app/python-runtime/site-packages/bin:$PATH"
    export PYTHONDONTWRITEBYTECODE=1
    export PYTHONUNBUFFERED=1
    echo "🐍 已启用部署包内 Python runtime: $(python --version 2>&1)"
fi

# 启动 Next.js 服务器
if [ -f "./next-service-dist/server.js" ]; then
    echo "🚀 启动 Next.js 服务器..."
    cd next-service-dist/ || exit 1

    # DB + vault bootstrap (same fix as the ZCode Sites entrypoint): the
    # standalone trace does not always carry db/, and SQLite cannot create
    # its file in a missing directory. DATABASE_URL is pinned to an ABSOLUTE
    # path so a stale host env (relative file: URLs resolve against the
    # schema dir) can never wedge the boot.
    mkdir -p db data/users data/groups data/teams 2>/dev/null || true
    export DATABASE_URL="file:$(pwd)/db/custom.db"

    # ── DURABLE PERSISTENCE CONNECTOR (Postgres vault mirror) ──────────
    # The package ships .persistence.conf (Postgres URL, mode 600, NEVER
    # committed) and .vault-at-rest.key (stable seal key). Sourced here so:
    #   • sealed values survive redeploys (UCXP_AT_REST_KEY),
    #   • the pre-boot RESTORE pulls every encrypted vault object from
    #     Postgres BEFORE the app boots (accounts made on the live site
    #     survive total container wipes),
    #   • instrumentation finds the bridge script and supervises the
    #     runtime daemon (UCXP_PG_BRIDGE + UCXP_PROJECT_ROOT).
    export UCXP_PROJECT_ROOT="$(pwd)"
    export UCXP_VAULT_DIR="$(pwd)/data"
    export UCXP_DB_DIR="$(pwd)/db"
    if [ -f "./.vault-at-rest.key" ]; then
        UCXP_AT_REST_KEY="$(cat ./.vault-at-rest.key)"
        export UCXP_AT_REST_KEY
    fi
    if [ -f "./.persistence.conf" ]; then
        # set -a auto-exports every assignment sourced from the secret file —
        # a plain source only sets a shell variable, which the app never sees.
        set -a
        . ./.persistence.conf
        set +a
        chmod 600 ./.persistence.conf 2>/dev/null || true
    fi
    # Realtime sync token: presence push + instant membership revocation.
    # Exported so the Next app AND the relay child resolve the SAME value
    # even if their file-lookup roots differ in this package layout.
    for tokfile in ./db/sync/sync-token ../db/sync/sync-token; do
        if [ -f "$tokfile" ]; then
            UCXP_SYNC_TOKEN="$(cat "$tokfile")"
            export UCXP_SYNC_TOKEN
            export UCXP_REVOKE_TOKEN="$UCXP_SYNC_TOKEN"
            chmod 600 "$tokfile" 2>/dev/null || true
            break
        fi
    done
    if [ -z "$UCXP_SYNC_TOKEN" ]; then
        echo "WARN: no realtime sync token found — presence push and instant revocation stay disabled." >&2
    fi
    # ── LIVE-DATA GUARD (fail closed) ────────────────────────────────
    # Refuses to start on ephemeral SQLite, on an unreachable database, or
    # on an empty user table unless the operator sets the documented opt-in
    # (docs/DATA-SAFETY.md). Stops a deploy from silently serving a stale
    # packaged snapshot or a wiped database.
    if [ -f "./scripts/preboot-data-guard.mjs" ]; then
        if ! node ./scripts/preboot-data-guard.mjs; then
            echo "FATAL: live-data guard stopped this boot (see docs/DATA-SAFETY.md)." >&2
            exit 1
        fi
    fi
    if [ -n "$UCXP_PG_URL" ] && [ -f "./scripts/pg-vault-bridge.mjs" ]; then
        export UCXP_PG_BRIDGE="$(pwd)/scripts/pg-vault-bridge.mjs"
        echo "🗄️  Postgres vault RESTORE (pre-boot)..."
        node ./scripts/pg-vault-bridge.mjs --restore || echo "WARN: pg vault restore failed — database rows are unaffected" >&2
    elif [ -z "$UCXP_PG_URL" ]; then
        echo "WARN: UCXP_PG_URL is not set — the Postgres durability mirror is OFF." >&2
        echo "WARN: accounts will live only on this container's ephemeral disk." >&2
    fi

    # 设置环境变量
    export NODE_ENV=production
    export PORT="${PORT:-3000}"
    # Next binds to $HOSTNAME. The shell already exports the container's own
    # name, which makes it listen on that single interface and leaves Caddy's
    # localhost:3000 upstream refused — the gateway then answers 502 and the
    # platform calls the deploy failed. Pin it to every interface instead.
    export HOSTNAME=0.0.0.0
    # Boot in degraded mode instead of exiting: a dead container answers 412
    # with no diagnosis, while a live one serves the marketing pages and
    # reports exactly which variable is missing at /api/health. The app runs
    # on the embedded SQLite engine (absolute file: URL above) — a postgres
    # DATABASE_URL is no longer required and would be ignored.
    case "${DATABASE_URL:-}" in
        file:*) ;;
        *)
            echo "WARN: DATABASE_URL is missing or is not the embedded SQLite URL." >&2
            echo "WARN: starting in DEGRADED MODE — accounts and chat are unavailable." >&2
            ;;
    esac
    
    # 后台启动 Next.js。standalone 的官方运行时是 Node：Prisma 的查询引擎与
    # @prisma/adapter-pg 都按 Node 的模块解析加载。z.ai 镜像里 bun 与 node 都在，
    # 优先用 node，只有 node 缺失时才退回 bun。
    if command -v node >/dev/null 2>&1; then
        node server.js &
    else
        echo "WARN: node not found — falling back to bun for the Next server" >&2
        bun server.js &
    fi
    NEXT_PID=$!
    pids="$NEXT_PID"
    
    # 等待一小段时间检查进程是否成功启动
    sleep 1
    if ! kill -0 "$NEXT_PID" 2>/dev/null; then
        echo "❌ Next.js 服务器启动失败"
        exit 1
    else
        echo "✅ Next.js 服务器已启动 (PID: $NEXT_PID, Port: $PORT)"
    fi
    
    cd ../
else
    echo "⚠️  未找到 Next.js 服务器文件: ./next-service-dist/server.js"
fi

# 启动 mini-services
if [ -f "./mini-services-start.sh" ]; then
    echo "🚀 启动 mini-services..."
    
    # 运行启动脚本（从根目录运行，脚本内部会处理 mini-services-dist 目录）
    sh ./mini-services-start.sh &
    MINI_PID=$!
    pids="$pids $MINI_PID"
    
    # 等待一小段时间检查进程是否成功启动
    sleep 1
    if ! kill -0 "$MINI_PID" 2>/dev/null; then
        echo "⚠️  mini-services 可能启动失败，但继续运行..."
    else
        echo "✅ mini-services 已启动 (PID: $MINI_PID)"
    fi
elif [ -d "./mini-services-dist" ]; then
    echo "⚠️  未找到 mini-services 启动脚本，但目录存在"
else
    echo "ℹ️  mini-services 目录不存在，跳过"
fi

# 启动 Caddy（如果存在 Caddyfile）
echo "🚀 启动 Caddy..."

# Caddy 作为前台进程运行（主进程）
echo "✅ Caddy 已启动（前台运行）"
echo ""
echo "🎉 所有服务已启动！"
echo ""
echo "💡 按 Ctrl+C 停止所有服务"
echo ""

# Caddy 作为主进程运行
if command -v caddy >/dev/null 2>&1; then
    exec caddy run --config Caddyfile --adapter caddyfile
fi

# No gateway binary in the image: serve Next directly rather than exiting.
# A container that execs a missing binary dies instantly, and the platform
# reports that as a failed deploy with no further detail. Binding Next to the
# gateway port keeps the space answering on the port the platform probes.
echo "WARN: caddy not found — serving Next directly on port ${PORT:-3000}" >&2
wait $NEXT_PID
