<img src="assets/icon.svg" width="64" height="64" alt="">

# Journaler

A private, end-to-end encrypted journal: one page per day, written in a rich-text editor that stores Markdown, synced through your own server.

## How it fits together

```
web/     React + Vite + TipTap. All encryption happens here.
server/  Node + Hono + SQLite. Stores ciphertext; never sees your password or your text.
```

**Encryption.** Your password is stretched with Argon2id in the browser and split into two keys: an *auth key* that is sent to the server to sign in, and a *wrapping key* that never leaves the browser. A random AES-256 *data key* encrypts every entry; the server stores it only wrapped by your password and, separately, by your recovery key. See [`web/src/lib/crypto.ts`](web/src/lib/crypto.ts).

What the server can see: your username, which dates have entries, when they were saved, and the number and size of your images. Entry text and image contents (even their format) are opaque to it.

**Images.** Inserted from the toolbar, pasted, or dropped into an entry. The browser resizes them (longest edge 2400 px), re-encodes them as WebP (JPEG where WebP isn't available) — which drops EXIF metadata such as GPS location — encrypts them, and uploads them to `DATA_DIR/images/`. Like text, a new picture is first stored (encrypted) on the device and then sent, so one added offline waits there, even if the app is closed, and uploads by itself once the server can be reached. Entries reference them as `![](journal-image:<id>?w=…&h=…)`. Animated GIFs become still images. Images removed from an entry stay on the server while any past version still shows them. *Settings → Storage → Find unused images* removes the rest: since the server can't read entries, the browser decrypts every day, every past version and any unsent drafts, collects every image they mention, and asks the server to delete the others by id. Images uploaded in the last week are always kept (another device may have unsent changes using them), and the server itself refuses to delete anything less than a day old. At startup the server also removes leftover files from interrupted uploads.

**Links.** The toolbar's link button turns the selected words into a link, or adds a new one. Pasting an address onto selected words, typing `[words](address)`, and typing or pasting a bare address work too. Clicking a link offers to open, edit or remove it; Ctrl/Cmd+click opens it straight away.

**Collapsing.** The arrow at the right of a heading hides everything under it, and the one beside a list item hides the lists inside it. Alt+click, or holding the arrow on a touch screen, does the same for every heading of that level, or every item at that depth of the list. Ctrl/Cmd+Alt+. works from the keyboard. It's only a view: the text isn't changed, and each device remembers its own (by position, without storing any text). Search results, the outline and typing open what they need.

**Spelling.** Hunspell (compiled to WebAssembly) runs in a Web Worker with English (US and UK), French and Spanish dictionaries loaded together: a word is accepted if any selected language knows it, so mixed-language entries check cleanly. Suggestions put accent fixes first ("manana" → "mañana", "ecole" → "école"), then every language's suggestions ranked together. Right-click an underlined word (or tap it on a phone) to fix it, add it to your personal dictionary, or ignore it. The language choice and personal dictionary are stored encrypted and sync across devices; Settings has the switches. With spell checking off, the browser's own checker is used instead.

The union has one blind spot: a typo that happens to be a real word in another selected language isn't flagged (English dictionaries accept "manana", for example). Unticking languages you don't write in reduces this.

> If you lose both your password **and** your recovery key, your journal cannot be recovered by anyone — including whoever runs the server.

**Sync and offline.** Each day is one document with a version number. Edits go through an *outbox* ([`web/src/lib/outbox.ts`](web/src/lib/outbox.ts)): they're encrypted and stored in the browser's IndexedDB first, then sent to the server, so nothing is lost when the connection drops, when you switch days, or when the page reloads. Unsent edits retry with backoff and as soon as the browser reports it's back online. Each draft records the server version it was based on; if another device saved in between, the server rejects it and the app asks which version to keep (unless both are the same). Days are cached (encrypted) on the device, so they can be read offline too. Signing out removes the local drafts and cache, after warning about anything unsent.

**Install and offline.** Journaler is a Progressive Web App: install it from the browser ("Install app" in Chrome or Edge, "Add to Home Screen" on iPhone) and it opens in its own window. A service worker ([`web/sw/service-worker.js`](web/sw/service-worker.js)) keeps the app itself, including fonts and spelling dictionaries, on the device, so it opens without a connection. On a device where you chose to stay unlocked, it opens straight into your journal offline: days already downloaded to the device can be read, pictures you've viewed are shown, and new writing waits in the outbox until you're back online. Elsewhere the password is needed, which requires the server.

**History.** Saves within 10 minutes of each other share one revision, so each revision is roughly one writing session. The History button lists them with a read-only preview, and any of them can be restored; restoring saves it as a new edit, so nothing is overwritten. Revisions survive deleting a day's text.

**Calendar.** Hovering a day shows its title: the entry's first line, so start a day with a heading to name it. Days with pictures are tinted. The server can't read either, so when the journal opens the browser downloads every day's ciphertext into the local cache (later, only days that changed) and decrypts it in memory.

**Goals.** Besides days there are goal pages per week, month and year, opened from the sidebar, for the period around the day you're on. They're entries like any other (`2026-W51`, `2026-12`, `2026` instead of a date), so encryption, sync, offline use, history, search and export work the same; the server sees which periods have goals, like it does for days. Goals are checkboxes (`- [ ]` in Markdown), counted in the sidebar. An empty goal page offers to start from the previous one: its unfinished and repeating goals, or all of them unticked. Headings come along; plain notes under a goal stay behind. On wide screens the target button shows the week's goals beside the day.

**Repeating goals and progress.** A goal that says how often, on a page for the same period ("Pull ups (3x week)", "2 times a month", "3 fois par semaine", "una vez a la semana"), gets a counter: ticked items beneath it are its sessions, and the **+** adds one for today. Its sessions aren't counted as goals of their own, and it counts as done once there are enough or it's ticked. Carrying over always brings it along, from zero and without the sessions. *Progress*, next to the sidebar's Goals title, shows the goals done per week or month and how often each repeating goal was met; goals are matched by name. It's all read from the text ([`web/src/lib/goals.ts`](web/src/lib/goals.ts)), so nothing extra is stored.

**On this day.** Under a day's date, a line lists the earlier years with an entry on the same date; opening it shows how each begins. It comes from the same decrypted copy as the calendar.

**App lock.** On a device that stays unlocked, *Settings → App lock* asks for a six-digit PIN when the app is opened, reloaded, or back after some time in the background (1 minute to 1 hour), and right away with the lock button in the sidebar. Where the device supports it, Face ID, Touch ID or the like opens it too. The device then no longer keeps the data key ready to use, only copies wrapped under the PIN (stretched with Argon2id) and under a secret that a passkey gives out after recognising you ([`web/src/lib/appLock.ts`](web/src/lib/appLock.ts)); the server isn't involved, so it works offline. After five wrong PINs only the password (or Face ID) opens it. A PIN stops someone holding your phone; someone able to copy the browser's files could try all million of them, which only the password withstands.

**Search.** The server can't search ciphertext, so search runs in the browser (Ctrl/Cmd+K, or the search box in the sidebar). It uses the same decrypted copy as the calendar, downloading only days that changed. Matching ignores case and accents ("manana" finds "mañana", "ete" finds "été"); every word must appear in the day, and "quoted phrases" must appear as written. Unsent edits are included, and offline it searches the days stored on the device. Opening a result highlights the matches in the entry. The query never leaves the device.

**Export.** The download button in the sidebar exports a day, a year, or everything, decrypted:
- *Markdown*: a `.zip` with one file per day (`2026/2026-12-14.md`, with the date in YAML front matter; goal pages are in `goals/`) and the images in `images/`, linked relatively, so it opens in any Markdown editor. A single day without images downloads as a plain `.md` file.
- *PDF*: the selected days are laid out for print, one page per day, and the browser's print dialog opens; choose "Save as PDF".

**Import from Google Docs.** The upload button in the sidebar imports a document: in Google Docs choose *File → Download → Microsoft Word (.docx)* (OpenDocument `.odt`, Markdown and plain-text files work too). The file is read in the browser ([`web/src/lib/import/`](web/src/lib/import/)): it's split into days wherever a heading or short line is a date, in English, French or Spanish ("Monday, 14 December 2026", "14 déc.", "lunes 14 de diciembre", "14/12/2026", "30/09 Wed", "2026-12-14"); headings that only name a month or year are left out, and a year written there applies to the dates below; text after the date ("14 décembre – Lyon") becomes the day's heading. The same date twice is merged. Alternatively everything can go on one chosen day. A preview lists each day before anything is written. Headings, bold, italic, lists, quotes, links and embedded images come over; other formatting (fonts, colours, tables) doesn't. Images are resized, stripped of metadata and encrypted like pasted ones. Days that already have text get the import added below a divider, or are skipped. Documents of goals are recognised too ("Dec 14 - Dec 21", "Week 51", "December Objectives", "Goals 2026"): each week, month and year becomes a goal page, section names become headings, and list items become checkboxes, ticked where the text is crossed out. A date range goes to the calendar week its middle falls in; where no year is written, the year closest to the page before it is used. Imported days go through the outbox, so an import interrupted by a lost connection finishes later.

## Development

Requires Node 24+ (the server runs TypeScript directly and uses the built-in `node:sqlite`).

```sh
npm install
npm run dev        # API on :8787, web app on http://localhost:5173
npm test           # server API tests + client crypto/end-to-end tests
npm run typecheck
```

The first account you create becomes the only one (see `REGISTRATION` below).

## Deployment

Journaler is one container: the API server, which also serves the web app. It needs a persistent volume at `/data` and HTTPS in front of it (browsers only allow the encryption APIs, the service worker and Secure cookies over HTTPS).

**On a VPS, with Docker Compose and Caddy** (automatic HTTPS certificates), using [`deploy/compose.yaml`](deploy/compose.yaml):

```sh
# Point a DNS record at the server first.
cd deploy
echo "JOURNALER_DOMAIN=journal.example.com" > .env
docker compose up -d --build
```

Open the site and create your account, then set `REGISTRATION: closed` in `compose.yaml` and run `docker compose up -d` again.

**On a server that already has a web server** (Caddy, nginx, …): use [`deploy/compose.proxy.yaml`](deploy/compose.proxy.yaml) instead. The app then only listens on `127.0.0.1:8787`; point the web server at it. The settings are described in the file.

**On a managed platform** (Fly.io, Railway, Render, …): deploy the `Dockerfile`, attach a persistent volume mounted at `/data`, and set `TRUST_PROXY=true`. The platform provides HTTPS. Run a single instance: SQLite lives on that one volume.

**Plain Docker:**

```sh
docker build -t journaler .
docker run -d -p 8787:8787 -v journaler-data:/data -e TRUST_PROXY=true journaler
```

| Variable         | Default                     | Meaning |
| ---------------- | --------------------------- | ------- |
| `PORT`           | `8787`                      | Listen port |
| `DATA_DIR`       | `./data` (`/data` in Docker) | SQLite database and encrypted images |
| `REGISTRATION`   | `first`                     | `first`: only while no account exists · `open` · `closed` |
| `SECURE_COOKIES` | `true` in production        | Must stay `true` when served over HTTPS |
| `TRUST_PROXY`    | `false`                     | Use `X-Forwarded-For` for rate limiting behind a proxy |
| `SESSION_DAYS`   | `30`                        | Session lifetime (slides while in use) |

`GET /api/health` answers `{"ok":true}` when the server and database are up; the image's `HEALTHCHECK` uses it.

**Backups.** Everything in `DATA_DIR` is already encrypted. For a consistent copy while the server runs:

```sh
docker compose exec journaler node src/backup.ts /data/backups/2026-12-15   # Compose
node src/backup.ts /path/to/empty-folder                                    # from server/, without Docker
```

It copies the database with SQLite's online backup and the `images/` folder. Copy the result off the server (e.g. `docker compose cp journaler:/data/backups ./backups`). To restore, point `DATA_DIR` at a backup folder.

[`deploy/backup.sh`](deploy/backup.sh) does this daily from cron, checks each copy's database, and keeps the 14 newest plus the last of each of 12 months. On another machine, its `pull` command fetches those copies, so losing the server's disk doesn't lose the journal:

```sh
0 4 * * * $HOME/journaler/app/deploy/backup.sh make $HOME/journaler/data $HOME/journaler/backups >> $HOME/journaler/backup.log 2>&1   # server's crontab
backup.sh pull user@server:journaler/backups ~/Backups/journaler                                                                   # elsewhere
```

The script notes when each of these last worked, and the app shows a warning when the last good copy is over 3 days old, or the other machine hasn't fetched any for 7 (it learns that at the next nightly copy). *Settings → Storage* shows both times.

**Updates.** Rebuild and restart the container (`docker compose up -d --build`). Open tabs and installed apps download the new version in the background and offer a "Reload" button.

## Roadmap

1. ~~Project setup, sign-in and encryption~~
2. ~~Editor, daily pages, calendar and outline~~
3. ~~Images (encrypted on upload, location metadata stripped)~~
4. ~~Spell checking in English, French and Spanish at once, with a personal dictionary~~
5. ~~Offline editing queue and revision history UI~~
6. ~~Search and export (Markdown / PDF)~~
7. ~~Installable app (PWA) and deployment polish~~
8. ~~Import from Google Docs~~
9. ~~Storage cleanup for images no longer used by any entry or revision~~
10. ~~On this day, and an app lock with PIN and Face ID~~
