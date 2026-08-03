FROM node:20-alpine AS dependencies

WORKDIR /usr/src/app
COPY package*.json ./
RUN npm ci

FROM dependencies AS tools
COPY . .

FROM tools AS build
RUN npm run build

FROM node:20-alpine AS runtime

ENV NODE_ENV=production
WORKDIR /usr/src/app

COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /usr/src/app/dist ./dist

USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]
