# Debate Coach (version 0.1)

AI help for TikTok debaters. Works in a web browser on a computer, tablet or phone.

## What it does
- **Live**: tap Start, put the device next to your streaming phone. It listens, and every 15 seconds (you can pick 10 to 30) it shows 3 short comebacks with Copy buttons. You can also type what the opponent said.
- **Fact check**: one tap checks what the opponent just said. It searches the web and gives a verdict (True, Misleading, False…) with a line you can say and the sources.
- **Prep**: type a topic and your side (and optionally paste a past opponent's words). You get an opening, your best points, their likely attacks with answers, and trap questions.

## AI models
- Live comebacks: Claude Haiku 5.5 (fast and cheap).
- Fact checks and prep: Claude Sonnet 5.5, with web search for fact checks.
- Listening: with a `DEEPGRAM_API_KEY`, it uses Deepgram (nova-3) and tells speakers apart. You tap "That's me" once, then comebacks only answer the other side. Without it, the browser's built-in speech to text is used (no speaker labels; Chrome and Safari only).

## Settings (on the hosting site, never in the code)
- `ANTHROPIC_API_KEY`: your key from console.anthropic.com. Without it the app runs in **demo mode** with sample answers.
- `DEEPGRAM_API_KEY` (optional): from console.deepgram.com. Turns on speaker-aware listening. It stays on the server; the browser only gets a 60-second token.
- `APP_ACCESS_CODE` (optional): a password testers type in the app, so strangers can't spend your credit.

## Running it on a computer (for developers)
```
npm install
cp .env.example .env.local   # then fill in the key
npm run dev                   # opens on http://localhost:3000
```

## Not in this version yet
Accounts and sign-in, Stripe payments and the Free / Mid / Premium limits, saved debate history, reviewing a video clip by link.
