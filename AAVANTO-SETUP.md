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
- Post numbers for personal profiles (`LINKEDIN_MEMBER_POST_ANALYTICS`, on by
  default). The personal LinkedIn channel now asks LinkedIn for
  `r_member_postAnalytics` and reads impressions, members reached, reactions,
  comments and reposts from LinkedIn's Member Post Analytics API
  (`/rest/memberCreatorPostAnalytics`). Company pages keep their own statistics.
  See "Personal post analytics" below.
- One permission list for the profile and the pages. LinkedIn signs out every
  earlier login of the same person on the same app when a new login asks for a
  different list, so the profile and the pages used to sign each other out
  ("reconnect" again and again). Both now ask for exactly the same list.
- Comments on the company pages' posts (`LINKEDIN_PAGE_COMMENTS`, on by
  default): two tools on the LinkedIn Page channel, usable from the MCP
  (`triggerTool`) or an AI agent. `listComments` reads the comments on recent
  posts and says which ones the page already answered. `replyToComment` posts a
  reply as the page, and only with `approved=yes`, set once a person approved
  the exact text. See "Page comments" below.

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
    LINKEDIN_MEMBER_POST_ANALYTICS=true    # false stops asking for personal post numbers
    LINKEDIN_PAGE_COMMENTS=true            # false stops asking for the comment scopes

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

## Personal post analytics
1. Developer Portal > App B > **Auth** > OAuth 2.0 scopes: check that
   `r_member_postAnalytics` is listed. LinkedIn documents it under the
   Community Management API:
   https://learn.microsoft.com/en-us/linkedin/marketing/community-management/members/post-statistics
2. Update the app (see "Updating" below), then in Postiz open the personal
   LinkedIn channel > **Preferences** > reconnect it, so its sign-in includes the
   new scope. A profile connected earlier keeps working but shows no numbers
   until it is reconnected.
3. If LinkedIn refuses the sign-in with a scope error, App B doesn't have the
   scope yet: set `LINKEDIN_MEMBER_POST_ANALYTICS=false` in `.env`, run the
   update again, and personal posting works as before without numbers.

What LinkedIn gives: impressions, reactions, comments and reposts per day for
the profile, members reached as one total for the period, and lifetime totals
for each post (LinkedIn has no daily numbers for a single post). LinkedIn notes
that its counts of reactions, comments and reposts for the whole profile may not
match what linkedin.com shows yet.

## Other platforms (Facebook, Instagram, YouTube, Threads, X)
`SHOWN_PROVIDERS=auto` (the default) shows LinkedIn plus every platform whose
keys are set. Copy the lines for a platform from `deploy/env.example` into
`.env`, fill in both keys, and run `bash deploy/server-setup.sh`; the platform
then appears under Add Channel. No new image is needed.

| Platform | Keys in `.env` | Redirect URL to add in its developer app |
|---|---|---|
| Facebook pages | `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET` | `<public address>/integrations/social/facebook` |
| Instagram linked to a Facebook page | same Facebook keys | `<public address>/integrations/social/instagram` |
| Instagram without a Facebook page | `INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET` | `<public address>/integrations/social/instagram-standalone` |
| YouTube | `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET` | `<public address>/integrations/social/youtube` |
| Threads | `THREADS_APP_ID`, `THREADS_APP_SECRET` | `<public address>/integrations/social/threads` |
| X | `X_API_KEY`, `X_API_SECRET` | `<public address>/integrations/social/x` |

To list platforms by hand instead, set e.g.
`SHOWN_PROVIDERS=linkedin,linkedin-page,facebook,youtube`.

### What each platform needs from you

- **YouTube**: a Google Cloud project with the YouTube Data API v3 turned on,
  an OAuth consent screen (External; add yourself as a test user, or publish
  and pass Google's verification to let others connect), and an OAuth client
  of type Web application with the redirect URL above. Its Client ID and
  Client secret go in `YOUTUBE_CLIENT_ID` / `YOUTUBE_CLIENT_SECRET`.
- **Facebook pages and Instagram linked to a page**: one Meta app (Business
  type) at developers.facebook.com with Facebook Login for Business, the
  redirect URLs above, and the App ID / App secret in `FACEBOOK_APP_ID` /
  `FACEBOOK_APP_SECRET`. The Instagram account must be a professional
  (business or creator) account linked to the Facebook page. While the app is
  in development mode only people with a role on the app can connect; for
  live use Meta asks for business verification and App Review of the
  permissions Postiz requests.
- **Instagram without a Facebook page** (optional): the Instagram product
  ("API setup with Instagram login") in the same Meta app; its Instagram app ID
  and secret go in `INSTAGRAM_APP_ID` / `INSTAGRAM_APP_SECRET`.

## Instagram and Facebook auto-replies

Postiz has ManyChat-style automations built in: when a comment on an Instagram
or Facebook post contains a keyword, it can reply to the comment and send the
person a private message, with an opt-out word and a limit per person. They
are under the channel's menu once turned on.

1. Make up a long random word (`openssl rand -hex 24`) and put it in `.env` as
   `AUTOMATIONS_VERIFY_TOKEN`, with `AUTOMATIONS_WEBHOOKS_ONLY=true` for now.
   Run `bash deploy/server-setup.sh`; it prints the callback URLs.
2. In the Meta app, Webhooks: for **Instagram** use
   `<public address>/api/public/automations/instagram`, for **Page** use
   `<public address>/api/public/automations/facebook`, the same verify token,
   and the fields `comments` and `messages` (Instagram) / `feed` and
   `messages` (Page).
3. Ask Meta App Review for the permissions the auto-replies use, besides the
   ones for posting: Instagram linked to a page `instagram_manage_comments`,
   `instagram_manage_messages`, `pages_manage_metadata`; Instagram without a
   page `instagram_business_manage_comments`,
   `instagram_business_manage_messages`; Facebook pages
   `pages_manage_engagement`, `pages_messaging`, `pages_manage_metadata`.
   Meta usually also wants business verification and a screencast of the
   feature. Postiz subscribes the page or account to the webhooks itself when
   you connect it.
4. Once approved, empty `AUTOMATIONS_WEBHOOKS_ONLY`, run the setup script
   again and reconnect the Instagram/Facebook channels so they get the new
   permissions.

Meta's rules: one private reply per comment, sent within 7 days of the
comment; more messages only after the person writes back, within 24 hours.
Webhooks only arrive while Postiz is running, so this needs a server that is
always on (not one that pauses when idle).

## Moving to another server
1. Old server: `bash deploy/backup.sh --keep-stopped` (Postiz stays stopped so
   no post goes out twice). It writes `backups/postiz-<date>.tar` with `.env`,
   the Postiz and Temporal databases, Redis and uploads. It holds your keys.
2. Copy that file to the new server (e.g. `scp`).
3. New server: install Docker, `git clone` this repo, then
   `bash deploy/restore.sh /path/to/postiz-<date>.tar https://<new address>`.
4. Add the new address's redirect URLs to every developer app, open the new
   address and check the scheduled posts are there.

To back up without moving, run `bash deploy/backup.sh` (Postiz restarts after
the copy). `BACKUP_DIR=/some/disk bash deploy/backup.sh` writes elsewhere.
## Staying connected
LinkedIn keeps a login only while every new login of the same person on the
same app asks for the same permissions. The profile and both pages therefore
share one list (`linkedinAuthScopes` in `linkedin.provider.ts`). After an
update that changes the list (this one does), reconnect each LinkedIn channel
once, profile and pages, then they stay connected.

Run only one Postiz with live LinkedIn channels (the server, not also the
laptop). Two copies with the same list both stay signed in, but each copy
connected with a different version of this repo signs the other out.

LinkedIn tokens last 60 days. LinkedIn gives refresh tokens only to approved
Marketing Developer Platform partners
(https://learn.microsoft.com/en-us/linkedin/shared/authentication/programmatic-refresh-tokens),
so without one Postiz asks for a reconnect about every 60 days.

## Page comments
1. Developer Portal > App B > **Auth** > OAuth 2.0 scopes: check that
   `r_organization_social_feed` and `w_organization_social_feed` are listed
   (Comments API:
   https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/comments-api).
   If they aren't, set `LINKEDIN_PAGE_COMMENTS=false` before you reconnect, or
   LinkedIn refuses the login.
2. Update, then reconnect the profile and the pages once.
3. From the MCP: `integrationList` gives the page's id, then `triggerTool`
   with `methodName` `listComments` (optional `days`, `posts`,
   `unansweredOnly=true`). For a reply, `replyToComment` with `commentUrn`,
   `postUrn`, `text` and `approved=yes`. A reply without `approved=yes` is
   refused. Each listed post costs one call and each comment up to one more,
   counted in the 500 calls a day of the Development tier.

## Running it on a server

The server never builds the app. GitHub builds it (workflow `Aavanto image`, on
every push to `main`, about 20 to 30 minutes) and publishes
`ghcr.io/aavanto-india/aavanto-postiz:latest`; the server only downloads it.

### One-time on GitHub
1. Merge to `main`, then check the **Actions** tab until `Aavanto image` is green.
2. Open your GitHub profile > **Packages** > `aavanto-postiz` > **Package settings**
   and set visibility to **Public** (the code is already public). If you keep it
   private, run `docker login ghcr.io -u aavanto-india` on the server with a
   token that has `read:packages`.

### On the server
    cd /data            # or any folder on a disk with room
    git clone https://github.com/aavanto-india/aavanto-postiz.git
    cd aavanto-postiz
    bash deploy/server-setup.sh

The script asks for the server's public https address and your LinkedIn app's
Client ID and Secret (saved only in `.env` on the server), then starts Postiz.
Run the same script again to update after a new image is built.

### Updating
Nothing updates the server by itself. After a change is merged, wait until
`Aavanto image` is green in the **Actions** tab, then on the server:

    cd /data/aavanto-postiz
    git pull
    bash deploy/server-setup.sh

Then:
- In the LinkedIn Community Management app > **Auth**, add
  `<public address>/integrations/social/linkedin` and
  `<public address>/integrations/social/linkedin-page`.
- Open the public address and register your account. Registration closes
  after this first account.

On the server, auto sign-in is always off and only the first account can register.

### Server disk
The images and data need about 8 GB. Keep Docker's storage on the large,
persistent disk. To move it (Docker must be stopped first):

    sudo systemctl stop docker
    sudo mkdir -p /data/docker
    echo '{"data-root": "/data/docker"}' | sudo tee /etc/docker/daemon.json
    sudo systemctl start docker

### Instabox notes
- Get the public https address with `instabox port publish <machine> 4007`.
  It stays the same across restarts.
- Free machines pause after 30 minutes idle and each run is capped at a few
  hours. A visit wakes a paused machine, but a scheduled post does not, so
  posts can be missed. Reliable scheduling needs a paid plan with auto-pause
  turned off (`instabox auto-suspend` 0), or another always-on server.
- `/data` (20 GiB) is the persistent disk; put the repo and Docker storage there.
