# FrictionLens web app. The Playwright image ships Chromium and its system libraries.
FROM mcr.microsoft.com/playwright:v1.63.0-noble
WORKDIR /app
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 NODE_ENV=production
COPY package.json package-lock.json* ./
RUN npm ci --ignore-scripts --omit=dev || npm install --ignore-scripts --omit=dev
COPY . .
# Hugging Face Spaces and Render both pass PORT; 7860 is the Spaces default.
ENV PORT=7860 FRICTIONLENS_RUNS=/tmp/runs
EXPOSE 7860
CMD ["npx", "tsx", "src/web/server.ts"]
