# UCXP MESSENGER — HP ProLiant MicroServer deployment guide

This project is built to run permanently on your own hardware. Everything the
server needs is in this workspace: the application, the realtime service, the
gateway config, and the **database itself (`db/`) as plain workspace files**.

## What runs where

```
┌────────────────────── HP ProLiant MicroServer ──────────────────────┐
│                                                                     │
│  Browser/LAN ──► :81 Caddy gateway ──► :3000 Next.js app            │
│                        └─ /?XTransformPort=3005 ──► realtime relay  │
│                                                                     │
│  ./db/  ◄── mounted into the app container (SQLite + snapshots)     │
└─────────────────────────────────────────────────────────────────────┘
```

- `db/custom.db` — the SQLite database (accounts, sessions, ciphertext…)
- `db/accounts/` — per-account restore snapshots (survive total DB wipes)
- `db/groups/`, `db/messages/` — entity mirrors
- `db/uploads/` — encrypted media chunks (created on demand)

The database is **not served by the website** — there is no public route that
reads or downloads any of it. It is a file on your server, owned by you.

## Option A — Docker (recommended)

The MicroServer (ProLiant Gen8/Gen10 or older AMD/Intel models) runs Docker
fine. On the server:

```bash
# 1. install docker (Debian/Ubuntu)
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER   # log out & back in

# 2. copy the workspace over (from the machine where you downloaded it)
rsync -a --exclude node_modules --exclude .next ucxp-workspace/ server:~/ucxp/

# 3. configure
cd ~/ucxp
cp .env.example .env
nano .env                        # DATABASE_URL, DIRECT_URL, UCXP_AT_REST_KEY, UCXP_SYNC_TOKEN

# 4. start
docker compose up -d --build
docker compose logs -f app       # watch until "Ready"
```

Open **http://<microserver-ip>:81** on any device in your LAN. Existing
accounts keep working — on boot, the durability system replays the ledger and
the `db/accounts/*.snap` snapshots, so your users, vaults and keys are intact
even if the database file were lost.

Updating later:

```bash
git pull   # or re-copy the workspace
docker compose up -d --build
```

## Option B — bare metal (no Docker)

```bash
# Debian/Ubuntu on the MicroServer
curl -fsSL https://bun.sh/install | bash     # Bun runtime
sudo apt install -y caddy

cd ~/ucxp
bun install
bunx prisma generate
bun run build                                # standalone build
cp .env.example .env && nano .env

# run (tmux/systemd recommended) — PostgreSQL is required, SQLite is gone
# DATABASE_URL = pooled connection (port 6543 on Supabase), DIRECT_URL = 5432
export DATABASE_URL='postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:6543/postgres'
export DIRECT_URL='postgresql://postgres.<ref>:<password>@db.<ref>.supabase.co:5432/postgres'
bunx prisma migrate deploy                    # once, before the first boot
bun .next/standalone/server.js &
cd mini-services/erkama-realtime && bun install && bun index.ts &
cd ~/ucxp && caddy run --config Caddyfile &
```

A minimal systemd unit (`/etc/systemd/system/ucxp.service`):

```ini
[Unit]
Description=UCXP Messenger
After=network.target
WorkingDirectory=/home/YOURUSER/ucxp
Environment=DATABASE_URL=postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:6543/postgres
Environment=DIRECT_URL=postgresql://postgres.<ref>:<password>@db.<ref>.supabase.co:5432/postgres
Environment=UCXP_AT_REST_KEY=<openssl rand -hex 32>
ExecStart=/home/YOURUSER/.bun/bin/bun .next/standalone/server.js
Restart=always

[Install]
WantedBy=multi-user.target
```

## Backups — you own the database

WAL-safe, local-only, no network:

```bash
bash scripts/backup-db.sh              # -> backups/<timestamp>/ (keeps 30)
```

To move the database to another machine, stop the app (or just run the
checkpoint first) and copy the `db/` folder. On the new machine, drop it in
place and start the app — the boot reconcile restores every account.

## Privacy hardening on the LAN

- **Do not port-forward 81/3000/3005 on your router.** The messenger is meant
  for your LAN; remote access belongs in a VPN, e.g. Tailscale/WireGuard:
  install Tailscale on the MicroServer and reach `http://<tailscale-ip>:81`
  from anywhere without exposing anything.
- Firewall (optional, if you want to limit to your subnet):
  `sudo ufw allow from 192.168.0.0/16 to any port 81 proto tcp`
- The operator token (`UCXP_SYNC_TOKEN`) gates reconcile/selftest endpoints —
  keep it secret; it never leaves the server.
- All message content is end-to-end encrypted; the server only ever stores
  ciphertext, IVs and signatures.

## MicroServer sizing notes

- The stack idles around ~350–500 MB RAM; 8 GB is plenty, 4 GB works.
- SQLite is fine on the MicroServer's drives — enable `vm.swappiness=10`
  and keep `db/` on an SSD if you have one.
- `docker compose` restart policy keeps it alive across reboots
  (`unless-stopped`).
