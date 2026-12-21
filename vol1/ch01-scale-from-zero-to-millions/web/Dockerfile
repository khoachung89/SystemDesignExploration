# ---- build stage: bundle the React app with Vite ----
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# ---- runtime stage: static files behind nginx (our "CDN") ----
FROM nginx:1.29-alpine
COPY cdn/default.conf /etc/nginx/conf.d/default.conf
COPY cdn/40-write-config.sh /docker-entrypoint.d/40-write-config.sh
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
