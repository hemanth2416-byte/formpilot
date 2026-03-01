# FormPilot Server

Cloud server connecting Telegram bot to Chrome extension via WebSocket.

## Deploy to Railway

1. Push code to GitHub
2. Go to railway.app
3. New Project -> Deploy from GitHub
4. Select this repo
5. Add environment variable:
   BOT_TOKEN = your_telegram_bot_token
6. Railway gives you a URL like:
   formpilot-server.up.railway.app
7. Copy this URL

## Connect Extension

In FormPilot extension settings:
Paste the Railway URL

## Local Development

```bash
npm install
cp .env.example .env
# edit .env with your token
npm start
```
