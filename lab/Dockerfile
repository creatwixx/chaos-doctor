# A throwaway "device": Debian with systemd and a fake assistant service to break.
FROM node:22-bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends systemd iputils-ping procps \
 && rm -rf /var/lib/apt/lists/*
COPY assistant-bot.mjs /opt/assistant-bot/assistant-bot.mjs
COPY assistant-bot.service /etc/systemd/system/assistant-bot.service
RUN mkdir -p /etc/assistant-bot /var/lib/assistant-bot \
 && echo '{ "telegramHost": "api.telegram.org", "pollSeconds": 5 }' > /etc/assistant-bot/config.json \
 && systemctl enable assistant-bot.service
STOPSIGNAL SIGRTMIN+3
CMD ["/lib/systemd/systemd"]
