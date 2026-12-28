# Один образ на все сервисы: внутри весь код, а какой сервис запустить — решает команда в docker-compose.yml.
# (На проектах часто у каждого сервиса свой репозиторий и свой образ; у нас монорепозиторий — так проще.)
FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build
ENV NODE_ENV=production DATA_DIR=/app/data LOGS_DIR=/app/logs
# По умолчанию — gateway. Другие сервисы: command: ["node", "--import", "tsx", "services/clinic/index.ts"]
CMD ["node", "--import", "tsx", "services/gateway/index.ts"]
