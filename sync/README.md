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

## Send the book to a phone (no address at all)

The Practice card has **Send to my phone**. It puts the whole book in a link and
draws it as a code. Point the phone camera at it, and the phone opens the page
with an "Add practice trades?" box. Nothing to type, no account, nothing
running. The link is copied too, for sending by message.

Use this when there is no shared address, or for the first move. It carries the
book at that moment; after that, sync keeps both devices level only if you set
an address above.

## The same sheet, no server (use this for a phone)

The book can live in the journal's Google Sheet instead, so nothing has to stay
running and the phone can reach it from anywhere:

1. Deploy `sync/journal-sheet.gs` as a Web app (the steps are at the top of that
   file), or paste the new version over the old one and deploy again so the
   `book` op and the read-back exist.
2. In the Practice card, paste that same `/exec` link into **Sync address** and
   press **Save**. No code is needed: the link is the secret.

The link is filled in for you when the Journal already uses it. The book is one
row in a tab called **Book**, overwritten on each save; the page reads it back
through the link, which is why a phone and a laptop see the same book without a
server of their own.

## Journal on the sheet

The journal in the page writes to a tab called **App entries** in the journal
sheet, and reads it back on every load, so the laptop and the phone show the same
trades. The writer is a Google Apps Script, because a static page cannot write to
a sheet on its own: `sync/journal-sheet.gs`, deployed as a Web app ("Anyone"),
pasted into the Journal's **Sheet sync link** box.

A link with `?sync=<web app link>` sets it up on a new device in one tap.
Deleting a trade in the page removes its row from that tab, and the page
remembers the deletion so reading the sheet again does not bring it back.
