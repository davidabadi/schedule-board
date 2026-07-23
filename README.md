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
| `DATA_DIR` | `./data` | Where `schedule.json` is stored. Defaults to `./data` (the volume mount); override to relocate it. |

Gate the public URL with **Cloudflare Access** (free Zero Trust) for real auth; the token
is just a lightweight guard so a stray hit can't wipe the file.

## Icon

The app icon is an original, flat design — three offset time-lane bars (a blue job, an
amber lane, a pink conflict) on the dark board background, echoing the timeline UI.

- **Master:** [`public/icon.svg`](public/icon.svg) (square `viewBox`, its own background).
- **Favicon:** [`public/favicon.svg`](public/favicon.svg) (identical to the master; it
  stays legible at 16px) with [`public/icon-256.png`](public/icon-256.png) as a PNG fallback.
  Both are wired into `<head>` in `public/index.html`.
- **Unraid icon:** [`public/icon-256.png`](public/icon-256.png), 256×256.

### Regenerating the PNG

The PNG is committed, not built at runtime or in CI (no dependency, no build step). To
regenerate it from the SVG, use any SVG rasteriser. The committed PNG was produced with a
one-off `@resvg/resvg-js` (installed transiently — `node_modules/` is git-ignored):

```bash
npm install --no-save @resvg/resvg-js
node -e "const fs=require('fs');const{Resvg}=require('@resvg/resvg-js');const svg=fs.readFileSync('public/icon.svg');const png=new Resvg(svg,{fitTo:{mode:'width',value:256}}).render().asPng();fs.writeFileSync('public/icon-256.png',png);"
```

(ImageMagick `magick -background none public/icon.svg -resize 256x256 public/icon-256.png`
or `rsvg-convert -w 256 -h 256 public/icon.svg -o public/icon-256.png` work too.)

### Unraid container icon

`docker-compose.yml` sets `net.unraid.docker.icon` / `net.unraid.docker.webui` labels
(read by the Unraid Docker Compose Manager, 6.10+). The label keys are current as of this
writing; PNG is used because Unraid does not render SVG icons (they fall back to a "?").

**The icon URL points at `raw.githubusercontent.com`**, so it only resolves once the repo is
public and `public/icon-256.png` has been pushed to `main`. Until then Unraid shows a blank
or fallback icon — that's expected, not a bug.

## Troubleshooting

### Saving fails: `write failed — is ./data writable?` (errno `EACCES`)

The container runs as `nobody:users` (`99:100`), but Docker creates any missing
bind-mount path — here `/mnt/user/appdata/schedule-board/data` — owned by `root:root`.
Saving does an atomic write (temp file + rename), and **creating the temp file needs write
permission on the directory**, not just the file — so a root-owned mount fails every
`PUT /api/schedule`. Fix it once on the Unraid host:

```bash
mkdir -p /mnt/user/appdata/schedule-board/data
chown -R 99:100 /mnt/user/appdata/schedule-board
```

This only needs doing once. Your data lives on the volume, so it survives image updates —
you won't have to repeat this when you pull a new `:latest`.

The server now makes this diagnosable: it probes the data dir at boot and prints the
directory, errno, and uid/gid to `docker logs` if it isn't writable, and write failures are
logged (with `err.code`) and returned to the browser instead of being swallowed.

## Notes

- Writes are last-write-wins — fine for a single admin. If you ever edit from two devices
  at once and want it conflict-safe, that's a small ETag/version check on the PUT.
- `data/` is git-ignored; it's runtime state. Back it up with your normal appdata backup.
