# HansOnHub Cloud Linux VM Runtime Blueprint

Production-hardened deployment templates for **HansOn Cloud** and **HansOn Teams** single-tenant Linux VM nodes.

> **Availability:** Cloud Linux VM provisioning is currently **waitlist-gated**.
> Managed waitlist registration is handled through the Cloud Portal billing view
> ([UsageBillingView.tsx](../../portal/src/views/UsageBillingView.tsx)) via the
> Supabase RPCs wired in [cloud.ts](../../portal/src/adapters/cloud.ts):
> - `join_waitlist` (`planTier`: `"cloud"` | `"teams"`)
> - `leave_waitlist`
> - `get_my_waitlist_status`

## Architecture

- **Zero inbound ports:** UFW defaults to deny-all inbound (and deny-all outbound except DNS, NTP, and outbound TCP `443` for Relay WSS / HTTPS).
- **Loopback-only control plane:** The daemon binds strictly to `127.0.0.1:43123` (`GET /api/health` for local health checks). Chromium CDP stays loopback-only inside the VM.
- **Unprivileged runtime:** Runs as non-root system user `hansonhub` with `HANSONHUB_HEADLESS=1`, `NoNewPrivileges=true`, `ProtectSystem=strict`, `PrivateTmp=true`, and `MemoryMax=2G`.
- **BYO storage delivery:** Configure destinations in `/var/lib/hansonhub/destinations.json` using supported adapters (`drive`, `icloud`, `dropbox`, `local`, `s3`, `r2`, `minio`, `gcs_s3`, `webdav`, `custom_cli`). Raw credentials are forbidden in `destinations.json`; pass env-var names only via `/etc/hansonhub/cloud-vm.env` (`0640`).

## Artifacts

| File | Purpose |
| --- | --- |
| [`Dockerfile`](./Dockerfile) | Minimal Debian Bookworm image with Chromium, Bun, non-root `hansonhub` user, loopback health check, zero baked-in secrets. |
| [`hansonhub-vm.service`](./hansonhub-vm.service) | Hardened `systemd` unit with strict sandboxing and `MemoryMax=2G`. |
| [`cloud-init.yaml`](./cloud-init.yaml) | Single-tenant ephemeral/persistent VM bootstrap with UFW deny-all inbound + outbound Relay WSS/HTTPS only. |

## Quick Start

### 1. Build the container image

Ensure `dist/cli.js` and `bin/` are built before invoking Docker:

```bash
docker build -f deploy/cloud-vm/Dockerfile -t hansonhub-vm:local .
docker run --rm --network none \
  -v hansonhub-state:/var/lib/hansonhub \
  hansonhub-vm:local
```

For Relay-connected operation, attach to an egress-only network and supply environment variables at runtime via `--env-file` (never via `ENV` or `ARG`).

### 2. Provision a Linux VM with cloud-init

Pass [`cloud-init.yaml`](./cloud-init.yaml) as user-data when creating an ephemeral or persistent single-tenant VM. After provisioning:

1. Deploy the signed Bun binary to `/usr/local/bin/bun` and the HansOnHub bundle to `/opt/hansonhub/dist/cli.js`.
2. Populate `/etc/hansonhub/cloud-vm.env` (`0640 root:hansonhub`) out-of-band with Relay pairing/runtime settings and any BYO storage credential env vars.
3. If using `custom_cli` storage delivery, set `HANSONHUB_ALLOWED_DELIVERY_EXECUTABLES` to a comma-separated allowlist of absolute executable paths.
4. Start the unit: `sudo systemctl enable --now hansonhub-vm.service`.
5. Verify loopback health locally: `curl -sf http://127.0.0.1:43123/api/health`.

## Security Checklist

- [ ] No inbound firewall ports open (Relay uses outbound WSS only).
- [ ] Optional: restrict outbound `443/tcp` further to approved Relay, target origin, and BYO storage CIDRs.
- [ ] `/etc/hansonhub/cloud-vm.env` is `0640 root:hansonhub` and never stored in Git or container layers.
- [ ] `/var/lib/hansonhub/destinations.json` uses env-var references only (no raw passwords, tokens, or URL credentials).
