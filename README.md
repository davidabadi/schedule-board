# Homelab Schedule Board

A single-page board that puts every backup/sync job on one 24-hour timeline across your
resources (servers, the Tailscale link, S3), and flags any two jobs that overlap on the
same resource — so you can schedule new jobs without collisions or device/network overload.

- **Frontend:** one static `public/index.html`, no build step.
- **Backend:** `server.js` — Node.js (>= 26), standard library only, no dependencies.
- **Data:** persisted to `data/schedule.json` on the server (a mounted volume in prod).

## Deploy flow

```
git push  ->  GitHub Actions builds a Docker image  ->  pushes to GHCR
          ->  you pull the new image on Unraid
```

GitHub owns the build, so Unraid never needs the source or a `git pull` — it only ever
pulls a finished image. To pick up a new version:

```bash
docker compose pull && docker compose up -d
```

or hit **Update** on the container in the Unraid Docker tab (it appears once the Action
has published the new `:latest`).

### 1. Create the repo

Unzip this, then:

```bash
git init
git add .
git commit -m "Initial commit"
git branch -M main
git remote add origin git@github.com:OWNER/REPO.git
git push -u origin main
```

The push triggers `.github/workflows/docker-publish.yml`, which publishes
`ghcr.io/OWNER/REPO:latest`. No secrets to configure — it uses the built-in `GITHUB_TOKEN`.

### 2. Make the image pullable from Unraid

Easiest for a homelab: after the first successful Action, open the package under your
GitHub profile → **Packages** → the repo package → **Package settings** → change
visibility to **Public**. Unraid can then pull it with no credentials.

(If you'd rather keep it private, run `docker login ghcr.io` once on Unraid with a Personal
Access Token that has `read:packages`.)

### 3. Run it on Unraid

Put `docker-compose.yml` on the server (Compose Manager plugin, or copy it over), check the
`image:` line matches your repo, then bring it up. It:

- pulls the image from GHCR and serves on **:8087**,
- persists to `/mnt/user/appdata/schedule-board/data` (survives image updates).

Point your Cloudflare Tunnel at `http://<unraid-ip>:8087`.

## Bringing your current schedule over

The jobs you already entered live in the Claude preview's browser storage, not on the
server. Once: open **Backup / Restore** in the preview, **Copy** the JSON. Then open the
deployed board → **Backup / Restore** → paste → **Restore from text**. That writes it to
the server file and it persists from then on.

The pill by the clock shows **Saved** (written to the server), **Saving…**, or
**Save failed** (server unreachable). In the Claude preview it reads **Preview** because
there's no backend there.

## Local run (optional)

```bash
node server.js        # http://localhost:8080  (needs Node >= 26)
# or:  docker build -t schedule-board . && docker run -p 8087:8080 -v "$PWD/data:/app/data" schedule-board
```

## Config

| Env | Default | Purpose |
|-----|---------|---------|
| `PORT` | `8080` | Port the server listens on |
| `SCHEDULE_TOKEN` | *(unset)* | If set, every API call must send `?token=…` (or an `X-Token` header). The app forwards whatever token is in the page URL. |

Gate the public URL with **Cloudflare Access** (free Zero Trust) for real auth; the token
is just a lightweight guard so a stray hit can't wipe the file.

## Notes

- Writes are last-write-wins — fine for a single admin. If you ever edit from two devices
  at once and want it conflict-safe, that's a small ETag/version check on the PUT.
- `data/` is git-ignored; it's runtime state. Back it up with your normal appdata backup.
