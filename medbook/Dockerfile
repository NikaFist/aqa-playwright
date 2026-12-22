# Docker-образ MedBook. Сборка в два этапа:
# 1) «builder» — ставим все зависимости и собираем фронт и бэк (npm run build);
# 2) итоговый образ — только собранные файлы и зависимости для работы (меньше и безопаснее).

FROM node:24-alpine AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production DATA_DIR=/app/data
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=builder /app/dist ./dist
COPY server/openapi.yaml ./server/openapi.yaml
EXPOSE 3000 3001
CMD ["node", "dist/server/index.js"]
