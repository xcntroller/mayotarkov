FROM --platform=$BUILDPLATFORM node:24-alpine AS web
WORKDIR /work
COPY package*.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY index.html ./
COPY src ./src
COPY public ./public
COPY scripts ./scripts
COPY companion ./companion
RUN npm run build

# Install signed target-architecture packages using the build host's apk. No emulator,
# compiler, pip, package manager or Node installation is needed in the final images.
FROM --platform=$BUILDPLATFORM alpine:3.24 AS packages
ARG TARGETARCH
COPY server/runtime-root.sh /usr/local/bin/runtime-root
FROM packages AS python-root
RUN sh /usr/local/bin/runtime-root python3
FROM packages AS tls-root
RUN sh /usr/local/bin/runtime-root nginx openssl busybox

FROM scratch AS https
COPY --from=tls-root /rootfs /
COPY --chmod=0444 server/nginx.conf /etc/nginx/nginx.conf
COPY --chmod=0555 server/issue-certificates.sh /usr/local/bin/issue-certificates
USER 10002:10002
EXPOSE 8443
ENTRYPOINT ["/usr/sbin/nginx", "-e", "/dev/stderr", "-g", "daemon off;"]

FROM scratch AS journal
ENV PATH=/usr/bin:/bin PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 MAYOTARKOV_DATA=/var/lib/mayotarkov MAYOTARKOV_BIND=0.0.0.0
WORKDIR /app
COPY --from=python-root /rootfs /
COPY --from=web --chown=10001:10001 /work/dist ./dist
COPY --chown=10001:10001 server/app.py server/store.py ./server/
COPY --chown=10001:10001 companion/local_api.py companion/quest_inbox.py ./companion/
USER 10001:10001
EXPOSE 8765
ENTRYPOINT ["python", "-m", "server.app"]
