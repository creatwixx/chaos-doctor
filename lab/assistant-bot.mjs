// A stand-in for a real assistant: it "polls Telegram" and appends to a history file.
// It exists only so the lab has a service that can fail in three realistic ways.
import fs from 'node:fs';
import dns from 'node:dns/promises';

const CONFIG = '/etc/assistant-bot/config.json';
let config;
try {
  config = JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
} catch (error) {
  console.error(`Invalid config ${CONFIG}: ${error.message}`);
  process.exit(1);
}
console.log(`assistant-bot started, polling ${config.telegramHost} every ${config.pollSeconds}s`);

setInterval(async () => {
  try {
    await dns.lookup(config.telegramHost);
    fs.appendFileSync('/var/lib/assistant-bot/history.log', `${new Date().toISOString()} poll ok\n`);
    console.log('poll ok, history saved');
  } catch (error) {
    console.error(`poll failed: ${error.message}`);
  }
}, config.pollSeconds * 1000);
