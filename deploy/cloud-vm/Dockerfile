# HansOnHub Cloud Linux VM runtime image (waitlist-gated HansOn Cloud / HansOn Teams).
# Runs headless Chromium + the loopback-only HansOnHub daemon as an unprivileged user.
# Zero baked-in secrets, zero publicly exposed CDP or admin ports.

ARG BUN_IMAGE=oven/bun:1.5.0-slim
FROM ${BUN_IMAGE} AS bun-bin

FROM debian:bookworm-slim AS runtime

ARG HANSONHUB_UID=10001
ARG HANSONHUB_GID=10001

ENV DEBIAN_FRONTEND=noninteractive \
    HANSONHUB_HEADLESS=1 \
    HANSONHUB_HOME=/var/lib/hansonhub \
    HANSONHUB_HOST=127.0.0.1 \
    HANSONHUB_PORT=43123 \
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 \
    HOME=/var/lib/hansonhub

# Install minimal Chromium runtime dependencies + headless Chromium + CA certs.
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
       ca-certificates \
       chromium \
       curl \
       dbus \
       fonts-liberation \
       fonts-noto-color-emoji \
       libasound2 \
       libatk-bridge2.0-0 \
       libatk1.0-0 \
       libcups2 \
       libdrm2 \
       libgbm1 \
       libgtk-3-0 \
       libnspr4 \
       libnss3 \
       libpango-1.0-0 \
       libxcomposite1 \
       libxdamage1 \
       libxfixes3 \
       libxkbcommon0 \
       libxrandr2 \
       tini \
       xdg-utils \
  && rm -rf /var/lib/apt/lists/*

# Copy the Bun runtime binary without curl|bash.
COPY --from=bun-bin /usr/local/bin/bun /usr/local/bin/bun
RUN ln -sf /usr/local/bin/bun /usr/local/bin/bunx

# Create unprivileged hansonhub service user and locked-down state directories.
RUN groupadd --system --gid "${HANSONHUB_GID}" hansonhub \
  && useradd --system --uid "${HANSONHUB_UID}" --gid "${HANSONHUB_GID}" \
       --home-dir /var/lib/hansonhub --shell /usr/sbin/nologin hansonhub \
  && mkdir -p /opt/hansonhub /var/lib/hansonhub /etc/hansonhub \
  && chown -R hansonhub:hansonhub /var/lib/hansonhub /opt/hansonhub \
  && chown root:hansonhub /etc/hansonhub \
  && chmod 0700 /var/lib/hansonhub \
  && chmod 0750 /etc/hansonhub

WORKDIR /opt/hansonhub

# Copy pre-built application bundle and install externalized production runtime deps (no secrets).
COPY --chown=hansonhub:hansonhub package.json bun.lock ./
COPY --chown=hansonhub:hansonhub packages/ ./packages/
COPY --chown=hansonhub:hansonhub portal/package.json ./portal/
COPY --chown=hansonhub:hansonhub relay/package.json ./relay/
COPY --chown=hansonhub:hansonhub skills/ ./skills/
COPY --chown=hansonhub:hansonhub dist/cli.js ./dist/cli.js
COPY --chown=hansonhub:hansonhub bin/ ./bin/
RUN bun install --production --frozen-lockfile --ignore-scripts \
  && chown -R hansonhub:hansonhub /opt/hansonhub/node_modules

# Ensure Chromium resolves deterministically without downloading Playwright browsers.
ENV HANSONHUB_BROWSER_PATH=/usr/bin/chromium \
    NODE_ENV=production

USER hansonhub:hansonhub

VOLUME ["/var/lib/hansonhub"]

# Loopback-only health check; CDP and /api/* remain bound to 127.0.0.1 inside the VM.
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl --fail --silent --max-time 4 http://127.0.0.1:43123/api/health > /dev/null || exit 1

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["bun", "run", "/opt/hansonhub/dist/cli.js", "start", "--foreground", "--port", "43123"]
