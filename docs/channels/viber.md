---
summary: "Viber bot support status, capabilities, and configuration"
read_when:
  - Working on Viber features or webhooks
title: "Viber"
---

# Viber (Bot API)

Status: experimental. Direct messages only; webhook required (no polling fallback).

## Plugin required

Viber ships as a plugin and is not bundled with the core install.

- Install via CLI: `openclaw plugins install @openclaw/viber`
- Or select **Viber** during onboarding and confirm the install prompt
- Details: [Plugins](/plugin)

## Quick setup (beginner)

1. Install the Viber plugin:
   - From a source checkout: `openclaw plugins install ./extensions/viber`
   - From npm (if published): `openclaw plugins install @openclaw/viber`
   - Or pick **Viber** in onboarding and confirm the install prompt
2. Set the token:
   - Env: `VIBER_AUTH_TOKEN=...`
   - Or config: `channels.viber.authToken: "..."`.
3. Set the webhook URL (required):
   - Config: `channels.viber.webhookUrl: "https://your-domain.com/viber-webhook"`
4. Restart the gateway (or finish onboarding).
5. DM access is pairing by default; approve the pairing code on first contact.

Minimal config:

```json5
{
  channels: {
    viber: {
      enabled: true,
      authToken: "your-viber-auth-token",
      webhookUrl: "https://your-domain.com/viber-webhook",
      dmPolicy: "pairing",
    },
  },
}
```

## What it is

Viber is a global messaging platform; its Bot API lets the Gateway run a bot for 1:1 conversations.
It is a good fit for support or notifications where you want deterministic routing back to Viber.

- A Viber Bot API channel owned by the Gateway.
- Deterministic routing: replies go back to Viber; the model never chooses channels.
- DMs share the agent's main session.
- Groups are not supported by the Viber Bot API.

## Important: Webhook required

Unlike some other platforms (Telegram, Zalo), Viber does **not** support long-polling.
You must configure a webhook URL that is:

1. Publicly accessible from the internet
2. Using HTTPS with a valid SSL certificate
3. Pointing to your gateway's HTTP endpoint

Options for public URLs:

- Cloud hosting with a public IP
- Reverse proxy (nginx, Caddy) with SSL
- Tunneling services (ngrok, Cloudflare Tunnel)

## Setup (fast path)

### 1) Create a bot account (Viber Admin Panel)

1. Go to **https://partners.viber.com** and sign in.
2. Navigate to "Create Bot Account" and configure your bot.
3. Copy the authentication token from the bot settings.

**Note:** Since February 2024, Viber requires a commercial agreement for production bot use.

### 2) Configure the token and webhook

Example:

```json5
{
  channels: {
    viber: {
      enabled: true,
      authToken: "your-long-viber-auth-token",
      webhookUrl: "https://your-domain.com/viber-webhook",
      dmPolicy: "pairing",
    },
  },
}
```

Env option: `VIBER_AUTH_TOKEN=...` (works for the default account only).

Multi-account support: use `channels.viber.accounts` with per-account tokens and optional `name`.

3. Restart the gateway. Viber starts when both token and webhookUrl are configured.
4. DM access defaults to pairing. Approve the code when the bot is first contacted.

## How it works (behavior)

- Inbound messages are normalized into the shared channel envelope with media placeholders.
- Replies always route back to the same Viber chat.
- Webhook-only: the gateway registers the webhook URL with Viber on startup.
- Signature verification: all webhook requests are verified using HMAC-SHA256.

## Subscriber model

Viber bots operate on a subscriber model:

- Users must message your bot first (or click a deep link) to subscribe
- Only after subscription can the bot send messages to the user
- The `conversation_started` event fires when a user opens a chat with your bot for the first time

## Limits

- Outbound text is chunked to 7000 characters (Viber API limit).
- Media downloads/uploads are capped by `channels.viber.mediaMaxMb` (default 5).
- Streaming is blocked by default due to the message limit making streaming less useful.

## Access control (DMs)

### DM access

- Default: `channels.viber.dmPolicy = "pairing"`. Unknown senders receive a pairing code; messages are ignored until approved (codes expire after 1 hour).
- Approve via:
  - `openclaw pairing list viber`
  - `openclaw pairing approve viber <CODE>`
- Pairing is the default token exchange. Details: [Pairing](/start/pairing)
- `channels.viber.allowFrom` accepts Viber user IDs.

## Webhook events

The Viber plugin handles these webhook events:

- `message`: Incoming user message (text, picture, video, file)
- `conversation_started`: User opened chat with bot for the first time
- `subscribed`: User subscribed to the bot
- `unsubscribed`: User unsubscribed from the bot
- `delivered`: Message was delivered to user
- `seen`: User saw the message
- `failed`: Message delivery failed

## Supported message types

- **Text messages**: Full support with 7000 character chunking.
- **Picture messages**: Download and process inbound images; send images via media URL.
- **Video messages**: Download and process inbound videos.
- **File messages**: Download and process inbound files.
- **Stickers**: Logged but not fully processed (no agent response).
- **Other types** (contact, URL, location): Logged but not processed.

## Capabilities

| Feature         | Status                    |
| --------------- | ------------------------- |
| Direct messages | Supported                 |
| Groups          | Not supported (API limit) |
| Media (images)  | Supported                 |
| Media (video)   | Supported                 |
| Media (files)   | Supported                 |
| Reactions       | Not supported             |
| Threads         | Not supported             |
| Polls           | Not supported             |
| Native commands | Not supported             |
| Streaming       | Blocked (7000 char limit) |

## Delivery targets (CLI/cron)

- Use a Viber user ID as the target.
- Example: `openclaw message send --channel viber --target abc123xyz --message "hi"`.
- **Note:** The user must have messaged your bot first (subscriber model).

## Troubleshooting

**Bot does not respond:**

- Check that the token is valid: `openclaw channels status --probe`
- Verify the sender is approved (pairing or allowFrom)
- Check gateway logs: `openclaw logs --follow`
- Ensure the webhook URL is publicly accessible

**Webhook not receiving events:**

- Ensure webhook URL uses HTTPS with valid SSL certificate
- Verify the gateway HTTP endpoint is reachable from the internet
- Check Viber Admin Panel for webhook status/errors
- Test webhook manually: `curl -X POST https://your-domain.com/viber-webhook`

**Cannot send messages:**

- Ensure the user has subscribed to your bot first
- Viber uses a subscriber model - users must initiate contact

## Configuration reference (Viber)

Full configuration: [Configuration](/gateway/configuration)

Provider options:

- `channels.viber.enabled`: enable/disable channel startup.
- `channels.viber.authToken`: auth token from Viber Admin Panel.
- `channels.viber.tokenFile`: read token from file path.
- `channels.viber.webhookUrl`: webhook URL (HTTPS required).
- `channels.viber.webhookPath`: webhook path on the gateway HTTP server.
- `channels.viber.dmPolicy`: `pairing | allowlist | open | disabled` (default: pairing).
- `channels.viber.allowFrom`: DM allowlist (user IDs). `open` requires `"*"`.
- `channels.viber.mediaMaxMb`: inbound/outbound media cap (MB, default 5).
- `channels.viber.proxy`: proxy URL for API requests.

Multi-account options:

- `channels.viber.accounts.<id>.authToken`: per-account token.
- `channels.viber.accounts.<id>.tokenFile`: per-account token file.
- `channels.viber.accounts.<id>.name`: display name.
- `channels.viber.accounts.<id>.enabled`: enable/disable account.
- `channels.viber.accounts.<id>.webhookUrl`: per-account webhook URL.
- `channels.viber.accounts.<id>.webhookPath`: per-account webhook path.
- `channels.viber.accounts.<id>.dmPolicy`: per-account DM policy.
- `channels.viber.accounts.<id>.allowFrom`: per-account allowlist.
- `channels.viber.accounts.<id>.proxy`: per-account proxy URL.
