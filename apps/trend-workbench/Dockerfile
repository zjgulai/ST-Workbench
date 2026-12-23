# 起势 · 内容趋势观星台 (apps/trend-workbench) 生产镜像。
# 运行时同源 /api/* 由 src/app/api/[...path]/route.ts 在每次请求时读取容器环境变量
# API_INTERNAL_URL 动态代理，因此无需在构建期固化后端地址（next.config.ts 无静态 rewrites）。

FROM node:22-alpine AS deps

# 允许在受限网络环境（如生产 B）切换 npm registry，默认官方源。
ARG NPM_CONFIG_REGISTRY=https://registry.npmjs.org/
ARG COREPACK_NPM_REGISTRY=https://registry.npmjs.org/
ENV NPM_CONFIG_REGISTRY=${NPM_CONFIG_REGISTRY} \
    COREPACK_NPM_REGISTRY=${COREPACK_NPM_REGISTRY}

WORKDIR /app
RUN apk add --no-cache libc6-compat \
    && corepack enable \
    && corepack prepare pnpm@9.15.4 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/package.json
COPY apps/scraper-console/package.json apps/scraper-console/package.json
COPY apps/trend-workbench/package.json apps/trend-workbench/package.json

RUN pnpm install --frozen-lockfile --filter trend-workbench...

FROM node:22-alpine AS builder

ARG NPM_CONFIG_REGISTRY=https://registry.npmjs.org/
ARG COREPACK_NPM_REGISTRY=https://registry.npmjs.org/
ENV NPM_CONFIG_REGISTRY=${NPM_CONFIG_REGISTRY} \
    COREPACK_NPM_REGISTRY=${COREPACK_NPM_REGISTRY}

WORKDIR /app
RUN apk add --no-cache libc6-compat \
    && corepack enable \
    && corepack prepare pnpm@9.15.4 --activate

ENV NEXT_TELEMETRY_DISABLED=1
# 保留 NEXT_PUBLIC_API_URL 未设置：运行时同源 /api/* 代理在每次请求时读取 API_INTERNAL_URL。

COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/apps/trend-workbench/node_modules ./apps/trend-workbench/node_modules
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/trend-workbench ./apps/trend-workbench

RUN pnpm --dir apps/trend-workbench build

FROM node:22-alpine AS runner

WORKDIR /app

ENV HOSTNAME=0.0.0.0
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3002

RUN apk add --no-cache libc6-compat \
    && addgroup -S nextjs \
    && adduser -S nextjs -G nextjs

# monorepo standalone 产物保留 apps/trend-workbench/server.js 路径。
# 入口在请求时读取 API_INTERNAL_URL（优先）或 NEXT_PUBLIC_API_URL，容器编排可直接注入。
COPY --from=builder --chown=nextjs:nextjs /app/apps/trend-workbench/.next/standalone ./
COPY --from=builder --chown=nextjs:nextjs /app/apps/trend-workbench/.next/static ./apps/trend-workbench/.next/static
# 本应用当前无 public/ 静态资源目录，待新增后再补充 COPY public 指令。

USER nextjs

EXPOSE 3002

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3002/login').then((r)=>process.exit(r.status===200?0:1)).catch(()=>process.exit(1))"

CMD ["node", "apps/trend-workbench/server.js"]
