# Aavanto Postiz: local setup

This is [Postiz](https://github.com/gitroomhq/postiz-app) (AGPL-3.0, see `LICENSE`),
imported from upstream commit `c15b4c05d49d1b5849c47f9261315fc27d67f14d`, with one change:
LinkedIn sign-in works with a **Community Management API** app (App B), which can't hold
the OpenID Connect product.

## What we changed
- `libraries/nestjs-libraries/src/integrations/social/linkedin.provider.ts`
- `libraries/nestjs-libraries/src/integrations/social/linkedin.page.provider.ts`
  - dropped the `openid` and `profile` scopes
  - read the member's id, name and photo from `/v2/me` (allowed by `r_basicprofile`)
    instead of `/v2/userinfo` (needs `openid`)
  - removed `prompt=none` from the LinkedIn login URL
- `docker-compose.override.yaml`: builds the app from this repo instead of pulling the
  stock image, and reads the LinkedIn keys and the settings below from `.env`
- No login page on localhost (`LOCAL_AUTO_LOGIN`, on by default): opening
  http://localhost:4007 signs you straight in as one local admin, created on first
  use. It only works when the browser is at `localhost` or `127.0.0.1`; through a
  tunnel or a public address the normal login page shows.
- Only LinkedIn on the Add Channel screen (`SHOWN_PROVIDERS`, default
  `linkedin,linkedin-page`).

## 1. LinkedIn App B
Developer Portal > App B > **Auth** > Authorized redirect URLs for your app, add both:

    http://localhost:4007/integrations/social/linkedin
    http://localhost:4007/integrations/social/linkedin-page

LinkedIn's docs say redirect URLs should be HTTPS and don't say whether `http://localhost`
is accepted. If the portal refuses it, see "If localhost is refused" below.

## 2. Keys
Create a file named `.env` in this folder (it is git-ignored):

    LINKEDIN_CLIENT_ID=your App B client id
    LINKEDIN_CLIENT_SECRET=your App B client secret

Also change `JWT_SECRET` in `docker-compose.yaml` to any long random string.

## 3. Run (needs Docker Desktop, about 8 GB RAM free for the first build)

    git clone https://github.com/aavanto-india/aavanto-postiz.git
    cd aavanto-postiz
    # create .env as above
    docker compose up -d --build

The first build takes a while (it compiles the whole app). Then open
http://localhost:4007. You are signed in automatically; click **Add Channel**:
- **LinkedIn** for the founder's profile
- **LinkedIn Page** for each company page (the login user must be a page admin)

After pulling new changes: `git pull && docker compose up -d --build`.

## Optional settings (in `.env`)

    LOCAL_AUTO_LOGIN=true                  # false brings back the login page
    LOCAL_AUTO_LOGIN_EMAIL=admin@aavanto.local
    SHOWN_PROVIDERS=linkedin,linkedin-page # empty shows every network

If you already registered an account before this change, set
`LOCAL_AUTO_LOGIN_EMAIL` to that account's email so you land in it (with the
channels you connected) instead of a new empty workspace.
Logs: `docker compose logs -f postiz`. Stop: `docker compose down`.

## If localhost is refused
Run a free HTTPS tunnel to port 4007, for example:

    cloudflared tunnel --url http://localhost:4007

Put the `https://....trycloudflare.com` address it prints into `MAIN_URL`,
`FRONTEND_URL` and `NEXT_PUBLIC_BACKEND_URL` (add `/api`) in `docker-compose.yaml`,
add the two redirect URLs with that address in App B, then `docker compose up -d`.
Set `LOCAL_AUTO_LOGIN=false` first if anyone else could open the tunnel address;
auto sign-in is refused for non-localhost addresses anyway, but turning it off is
the safe default once the app is reachable from outside.
Quick tunnels change address on each start; a named Cloudflare tunnel or a subdomain
keeps it fixed.

## Limits to know
- Community Management Development tier: 500 calls per app per day, 100 per member per
  day, for up to 12 months. Apply for Standard tier for more.
- LinkedIn access tokens last 60 days; reconnect each channel when Postiz asks.
- The patch has been syntax-checked but not yet run against LinkedIn. If a connection
  fails, copy the error from `docker compose logs postiz`.
