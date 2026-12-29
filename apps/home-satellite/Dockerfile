FROM node:24-slim

WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

COPY src ./src
COPY scripts ./scripts

ENV NODE_ENV=production
# The identity is written here. Mount a volume, or it is lost with the container.
ENV SATELLITE_STATE_DIR=/data
RUN mkdir /data && chown node:node /data
VOLUME ["/data"]

USER node

# 10700: Home Assistant connects in. 10701: screens on the local network connect in.
EXPOSE 10700 10701

CMD ["node", "src/index.js", "satellite"]
