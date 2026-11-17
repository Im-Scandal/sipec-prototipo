# Imagen única para todos los servicios de SIPEC; cada contenedor elige su punto de entrada.
FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY shared ./shared
COPY services ./services
COPY web ./web
USER node
