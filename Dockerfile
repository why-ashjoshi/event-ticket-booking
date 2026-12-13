FROM node:24-slim

WORKDIR /app

COPY backend/package*.json ./backend/
COPY frontend/package*.json ./frontend/

RUN npm --prefix backend ci && npm --prefix frontend ci

COPY backend ./backend
COPY frontend ./frontend

RUN npm --prefix backend run build && npm --prefix frontend run build

ENV NODE_ENV=production
ENV PORT=3000

EXPOSE 3000

CMD ["npm", "--prefix", "backend", "run", "start:full"]
