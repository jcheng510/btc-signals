# Practice-book sync

One tiny server so the same practice book shows on your phone and your laptop.

## Run it

```sh
PORT=8787 node sync/server.js
```

Books are one JSON file each in `sync/data/` (git-ignored).

## Put it online

The page is static (GitHub Pages), so this server has to live somewhere else:

- **Render** free web service: new Web Service from this repo, start command
  `node sync/server.js`, health path `/book/healthcheck`. Free disks are
  wiped on each deploy, so the book resets then. Attach a disk for keeps.
- **Fly.io / a VPS / a Raspberry Pi**: run the command above under systemd or
  Docker, put it behind HTTPS (Caddy or a tunnel).

Then open the page, press **Sync** in the Practice card, and paste the
address it is served from. Use the same code on every device.

## What it stores

`{ book, updatedAt }` per code. The code is the only secret: anyone with it
can read and write that book. There are no accounts and no email.
