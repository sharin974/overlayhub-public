# Build du panel Vue puis image Nginx (overlays et conf montés en volume)
# Versions des images : NODE_VERSION / NGINX_VERSION dans .env (passées par docker-compose.yml)
ARG NODE_VERSION=22
ARG NGINX_VERSION=1.30
FROM node:${NODE_VERSION}-slim AS panel
WORKDIR /panel
COPY panel/package.json panel/package-lock.json ./
RUN npm ci
COPY panel/ ./
RUN npm run build

FROM nginx:${NGINX_VERSION}-alpine
COPY --from=panel /panel/dist /srv/panel
# Sourcé au démarrage avant 20-envsubst-on-templates.sh ; ignoré par l'image s'il n'est pas exécutable
COPY --chmod=755 nginx/19-max-import.envsh /docker-entrypoint.d/
