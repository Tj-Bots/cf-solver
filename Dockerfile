FROM oven/bun:1

RUN apt-get update && apt-get install -y --fix-missing \
    wget \
    gnupg \
    ca-certificates \
    apt-transport-https \
    chromium \
    chromium-driver \
    xvfb \
    curl \
    && rm -rf /var/lib/apt/lists/*

ENV CHROME_BIN=/usr/bin/chromium
WORKDIR /app

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

COPY . .

# turnstile/iuam now run through `cf-solve` (proofofbots/cloudflare-challenge-solver):
# a no-browser, V8-sandbox based solver that passes real-world Managed Turnstile
# widgets where headless Chrome gets flagged (600010 generic bot-behavior failure).
# Pull the prebuilt release binary at build time instead of committing a 62MB blob.
RUN mkdir -p bin \
    && curl -fsSL "https://github.com/proofofbots/cloudflare-challenge-solver/releases/latest/download/cloudflare-challenge-solver-Linux-$(uname -m).tar.gz" -o /tmp/cf-solve.tar.gz \
    && tar xzf /tmp/cf-solve.tar.gz -C /tmp \
    && mv /tmp/cloudflare-challenge-solver/cf-solve bin/cf-solve \
    && chmod +x bin/cf-solve \
    && rm -rf /tmp/cf-solve.tar.gz /tmp/cloudflare-challenge-solver

EXPOSE 8742

HEALTHCHECK --interval=30s --timeout=10s --start-period=40s --retries=3 \
    CMD curl -fs "http://127.0.0.1:${PORT:-8742}/health?deep=1" || exit 1

CMD ["bun", "start"]
