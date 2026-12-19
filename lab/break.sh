#!/bin/sh
# Breaks the lab container in one of three ways. Usage: lab/break.sh crash-loop|disk-full|dns-down
case "$1" in
  crash-loop) # a trailing comma makes the config invalid JSON
    docker exec chaos-lab sh -c 'echo "{ \"telegramHost\": \"api.telegram.org\", \"pollSeconds\": 5, }" > /etc/assistant-bot/config.json; systemctl restart assistant-bot.service' ;;
  disk-full) # fill the volume the bot writes its history to, including the last partly used block
    docker exec chaos-lab sh -c 'cd /var/lib/assistant-bot; dd if=/dev/zero of=old-media.bin bs=1M 2>/dev/null; yes | head -c 8192 >> history.log 2>/dev/null; true' ;;
  dns-down) # point the resolver at an address that never answers
    docker exec chaos-lab sh -c 'printf "nameserver 10.255.255.1\noptions timeout:1 attempts:1\n" > /etc/resolv.conf' ;;
  *) echo "usage: $0 crash-loop|disk-full|dns-down" >&2; exit 2 ;;
esac
