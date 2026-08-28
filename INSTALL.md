# Render setup

## 1. Discord token
Do NOT upload `.env` to GitHub.

In Render, add this Environment Variable:

DISCORD_TOKEN = your_new_discord_bot_token

Your Discord bot token was previously exposed in the old ZIP, so revoke/regenerate it in the Discord Developer Portal before using Render.

## 2. Render service
Create **New → Web Service** and connect the GitHub repository.

Use:

- Language: Node
- Build Command: `npm install`
- Start Command: `npm start`
- Plan: Free for testing, or a paid plan for reliable 24/7 operation
- Node: `22.x` (the included `.node-version` is `22.22.0`)

You do not need to add `PORT`; the bot automatically uses Render's `PORT`.

## 3. Discord Developer Portal
Enable these privileged intents:

- Message Content Intent

The bot also needs permission to:

- View Channel
- Connect
- Speak
- Send Messages (for command replies)

## 4. Bot usage
Join a Discord voice channel and run:

`/join`

The bot joins your current voice channel and reads messages from the same text channel where `/join` was used.

Use:

`/leave`

to disconnect.

## 5. Supported TTS
- English: en-US-GuyNeural
- Indonesian: id-ID-ArdiNeural
- Filipino: fil-PH-AngeloNeural
- Khmer: km-KH-PisethNeural

## Important Render note
Render's Free plan is suitable for testing, but Free Web Services can spin down after 15 minutes without qualifying inbound traffic and Render may restart them. For dependable 24/7 bot hosting, use a paid service/worker or another host designed for always-on bots.
