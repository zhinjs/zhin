---
title: "No Server? Where to Run Your Bot"
description: "Ways to run a bot without a cloud server: your own computer or NAS, a cheap VPS, a container platform, and which platforms do not fit"
---

# No server? Where to run your bot

A bot has to stay on to receive messages, but you don't have to buy a server: a computer that stays on is enough. This page helps you pick a place and avoid platforms that won't work.

## What it needs

- **A process that keeps running**, on Node.js 22.19 or later. Platforms that start per request and freeze afterwards do not fit.
- **A disk that survives restarts.** Accounts, conversations and Console sign-ins live in the project's `.zhin/`.
- **Exactly one copy.** Two copies signed in to the same account kick each other off.
- **At least 512MB of memory, preferably 1GB.** In our test 256MB ran out of memory at startup; 512MB handled 1,500 messages in a row, peaking at about 363MB. Plan for 1GB with many plugins or HTML-to-image rendering.

## Which one to pick

| Your situation | Choice | Cost |
| --- | --- | --- |
| A computer, NAS or Raspberry Pi that stays on | [Run it at home](#home) | Electricity |
| It must be reliable, or the platform needs a public address | [A cloud server](#vps) | Monthly |
| You know containers and don't want to manage an OS | [A container platform](#container) | By usage |

## Run it at home {#home}

On most platforms the bot connects outwards, so you need **no public IP and no port forwarding**:

| No public address needed | Public HTTPS address needed |
| --- | --- |
| QQ official (default), Telegram (default), Discord, KOOK | WeCom, WeChat Official Accounts, LINE |
| Slack (Socket Mode), DingTalk (`mode: stream`), Lark (`mode: websocket`) | Any of those platforms in Webhook mode |
| NapCat or OneBot on the same machine or LAN | |

Install the boot service in the project directory, and the bot comes back after a reboot:

```bash
# Linux
npx zhin service install --user
sudo loginctl enable-linger $USER   # start on boot even when nobody signs in
npx zhin stop                       # if you started it by hand earlier
npx zhin service start --user

# macOS: starts right after installing
npx zhin service install

# Windows: then run the commands it prints to finish the installation
npx zhin service install
```

- Turn off automatic sleep; the bot cannot reply while the computer sleeps.
- On Windows the task runs only while a user is signed in, see [Known limitations](./limitations.md#runtime).

## A cloud server {#vps}

The smallest plan with 1GB of memory and Ubuntu or Debian is enough. Install Node.js, create a project with the [quick start](../getting-started/index.md) or [move your local one over](./production.md#move-host), then follow the Linux steps above.

Do not open port 8068 to the internet. To reach the Console from outside or receive platform callbacks, set up a domain, HTTPS and a reverse proxy as in [Production](./production.md#_2-network-and-authentication).

## A container platform {#container}

Any platform that keeps a container running and offers a persistent disk is worth a try. Zhin has not been verified on each of them: use these settings, then check that data survives a restart.

| Setting | Value |
| --- | --- |
| Image | `ghcr.io/zhinjs/zhin` |
| Mount the persistent disk at | `/app` |
| Port | `8068` |
| Health check | `/pub/health` |
| Instances | Fixed at 1, with auto-sleep and autoscaling off |
| Memory | 512MB or more |
| Environment | `HTTP_TOKEN` set to a random value, used to create the Console owner |

Create the owner in the Console before sharing the address; [Creating the first owner](./production.md#first-owner) explains why. The container runs as uid 1000: if it fails with `is the volume writable by uid 1000?`, the mounted disk is not writable and has to be fixed on the platform.

Limits of some common platforms (checked December 2026; their sites are authoritative):

- **Fly.io**: a shared-CPU machine with 512MB costs about $3.69/month and a volume $0.15/GB/month, see [pricing](https://docs.fly.io/about/pricing).
- **Railway free plan**: $5 of usage a month, roughly 500MB of memory around the clock; at most 0.5GB of memory and one 0.5GB volume per service; it sleeps after a few minutes without outbound traffic, see [the free plan](https://docs.railway.com/pricing/free-plan). Memory and disk are at the minimum, so use it for trials only.
- **Render free plan**: stops after 15 minutes without traffic and loses its disk on restart, so it does not fit a bot, see [the free plan](https://render.com/docs/free).

## Platforms that do not fit

- **Vercel, Alibaba Cloud Function Compute, Tencent SCF** and other per-request platforms: the process is frozen or reclaimed after it responds ([Alibaba Cloud's explanation](https://help.aliyun.com/zh/functioncompute/processes-not-executed), Chinese), so platform connections drop, replies may never be sent and the disk does not persist.
- **Cloudflare Workers**: not a long-running Node.js process, so Zhin cannot run there.

## Next steps

- [Production deployment](./production.md): HTTPS, backups and alerts.
- [Platform adapters](../adapters/index.md): how each platform connects.
- [Memory usage](./memory.md): what to adjust when memory is tight.
