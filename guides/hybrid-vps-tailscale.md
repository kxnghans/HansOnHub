# Hybrid Always-On VPS + Tailscale Exit Node

Run HansOnHub 24/7 on a small Linux VPS while routing browser traffic through your home residential IP via a Tailscale Exit Node (Apple TV, Raspberry Pi, or an always-on home desktop). Sites see your home IP and a real headed Chromium session instead of a datacenter IP.

## Prerequisites

- A Linux VPS (2 vCPU, 2-4 GB RAM) with Bun (`>=1.2.0`) and Chromium installed.
- Tailscale installed on both the VPS and a home device advertising an exit node (`tailscale up --advertise-exit-node`).

## 1. Route VPS traffic through your home exit node

On the VPS, connect to your tailnet and enable the exit node:

```bash
sudo tailscale up --exit-node=<your-home-exit-node> --exit-node-allow-lan-access=true
```

Verify the outbound IP matches your home network:

```bash
curl -s https://ifconfig.me
```

## 2. Run headed Chromium under Xvfb

Many sites block headless browsers even on residential IPs. Install `xvfb` and run HansOnHub inside a virtual display so Chromium launches headed:

```bash
sudo apt-get update && sudo apt-get install -y xvfb chromium
```

Initialize HansOnHub and enable auto-launch on your profile:

```bash
npx @hansonhub/cli@beta init --auto
```

To sign in to sites interactively the first time, forward the VPS display over SSH (`ssh -X`) or use a temporary VNC tunnel over Tailscale, sign in once in the HansOnHub Chromium profile, and close the VNC session. Cookies stay on disk inside `HANSONHUB_HOME/profiles/`.

## 3. Connect privately or via HansOn Relay

Choose one of two remote transport modes:

- **Private Tailscale Serve (zero hosted relay):**
  ```bash
  xvfb-run -a hansonhub up --tunnel tailscale
  ```
  HansOnHub registers your `*.ts.net` hostname in `allowedHosts` automatically while keeping the daemon bound to `127.0.0.1`.

- **Managed HansOn Relay (OAuth 2.1):**
  ```bash
  hansonhub login
  xvfb-run -a hansonhub up
  ```
  Then follow the [remote client guide](remote-client-setup.md) for consent and a harmless read. Prefer the scoped remote session for routine operations and reserve desktop access for initial sign-in or break-glass recovery.

## 4. Keep it running with systemd

Preview and install the user service:

```bash
hansonhub service install --dry-run
hansonhub service install
```

Enable lingering so the user service survives logout:

```bash
loginctl enable-linger "$USER"
```

[Back to User Guide](README.md)
