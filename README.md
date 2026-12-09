# Debate Coach

AI help for live debaters: TikTok, YouTube, Twitch, X Spaces, Discord, podcasts or in person. Works in a web browser on a computer, tablet or phone.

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
- Accounts, usage limits and payments: added from the Vercel Marketplace (Clerk, Upstash Redis, Stripe). They fill in their own settings.
- Error alerts (optional): add Sentry from the Vercel Marketplace. It sets `NEXT_PUBLIC_SENTRY_DSN`; crashes on the server or in the browser are then emailed to the Sentry account owner. Without it, nothing is sent.
- Each signed-in user's settings (debate style, beliefs, Ask/Auto mode, pins, typed arguments, recent topics) are saved to their account in Redis (`prefs:{userId}`, list of keys in `lib/settings.ts`), so they follow the user to a new device. Debate history is already per account (`lib/debates.ts`).

## Live address
- The app lives at https://thedebate.app (www redirects there). Logins use Clerk's production instance on that domain, so sign-in only works there; preview links keep using Clerk's test instance.

## Accounts, plans and limits
- People sign up with Clerk. Everything that costs money needs an account.
- Plans and monthly limits are in `lib/plans.ts` (Free / Mid $14.99 / Premium $29). Change numbers there only.
- Fact checks and prep sheets use one from the monthly allowance each. Live time is counted one minute at a time while listening.
- Every AI call's real cost is added up per user. When a user reaches `costCeiling` for their plan (75% of the price), they're paused until the 1st, so no account can cost more than it pays.
- Payments use Stripe Checkout. The app creates the Stripe products and prices itself, and the billing page (change plan, card, cancel). No webhook is needed: the app asks Stripe for each user's plan and remembers it for an hour.
- App-wide safety net: when all users together cost `DAILY_SPEND_LIMIT` dollars in a day (UTC, default $25), AI features pause until midnight UTC. Set it in Vercel to change it.
- Free plan use is also limited per network address (2 free accounts' worth a month), so making many free accounts doesn't help.
- Testing payments: the Stripe connection starts as a sandbox. Pay with card 4242 4242 4242 4242, any future date, any CVC. No real money moves. Before taking real payments, switch Stripe to live mode in Vercel's Stripe integration.
- Total AI spend this month across all users is kept in Redis under `cost:all:YYYY-MM` (in millionths of a dollar).

## Running it on a computer (for developers)
```
npm install
cp .env.example .env.local   # then fill in the key
npm run dev                   # opens on http://localhost:3000
```

## Not in this version yet
Annual plans, top-up packs, saved debate history, reviewing a video clip by link.
