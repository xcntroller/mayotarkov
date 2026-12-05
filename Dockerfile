FROM --platform=$BUILDPLATFORM node:24-alpine AS web
WORKDIR /work
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY index.html ./
COPY src ./src
COPY public ./public
COPY scripts ./scripts
COPY companion ./companion
RUN npm run build && mkdir -p /volume/mayotarkov && chmod 700 /volume/mayotarkov

FROM python:3.13-alpine
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 MAYOTARKOV_DATA=/var/lib/mayotarkov MAYOTARKOV_BIND=0.0.0.0
WORKDIR /app
COPY --from=web --chown=10001:10001 /volume/ /var/lib/
COPY --from=web --chown=10001:10001 /work/dist ./dist
COPY --chown=10001:10001 server/app.py server/store.py ./server/
COPY --chown=10001:10001 companion/local_api.py companion/quest_inbox.py ./companion/
USER 10001:10001
EXPOSE 8765
ENTRYPOINT ["python", "-m", "server.app"]
