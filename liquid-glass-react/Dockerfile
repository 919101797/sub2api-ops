FROM node:24-bookworm-slim AS dependencies
ENV STORYBOOK_DISABLE_TELEMETRY=1
WORKDIR /storybook
COPY package*.json ./
RUN npm ci --no-audit --no-fund && chown node:node /storybook node_modules

FROM dependencies AS development
COPY --chown=node:node . .
USER node
RUN npm run styles
EXPOSE 6006
CMD ["./node_modules/.bin/storybook","dev","--ci","--host","0.0.0.0","--port","6006","--exact-port"]

FROM development AS test
RUN npm run check
CMD ["npm", "test"]

FROM test AS build
RUN npm run build:storybook

FROM nginx:alpine AS preview
COPY nginx.conf /etc/nginx/nginx.conf
COPY --from=build /storybook/storybook-static /srv/glass
USER nginx
EXPOSE 8080
ENTRYPOINT ["nginx","-g","daemon off;"]
