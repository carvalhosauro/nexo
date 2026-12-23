FROM oven/bun:1.4.5-slim
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production
COPY . .
# A clone made with a strict umask has files that the user below cannot read.
RUN find . -path ./node_modules -prune -o ! -perm -o=r -exec chmod a+rX {} +
# The search model is downloaded here on first use.
RUN mkdir -p /data/models && chown -R bun:bun /data
USER bun
ENV NODE_ENV=production PORT=3000 MODEL_CACHE_DIR=/data/models
VOLUME /data/models
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s \
  CMD ["bun", "-e", "fetch('http://127.0.0.1:' + process.env.PORT + '/healthz').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["bun", "run", "src/main.ts"]
