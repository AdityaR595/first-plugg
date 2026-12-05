# SkyCanvas — photo → drone light show

A full website: Node.js backend + browser frontend. **No npm install needed** (zero dependencies).

## Run it
1. Install Node.js (v16 or newer) from https://nodejs.org
2. In this folder run:  `node server.js`
   (or double-click `start-windows.bat` on Windows / run `./start-mac-linux.sh` on Mac/Linux)
3. Open **http://localhost:3000** in Chrome.

## What the backend does
| Route | Purpose |
|---|---|
| `POST /api/upload` | Receives the photo (JPG/PNG/WebP/GIF, ≤12 MB, checked by file signature) |
| `POST /api/shows` | Saves a show (photo + all settings) and returns a private share link |
| `GET /api/shows/:id` | Loads a saved show (used by `/?show=ID` links) |
| `DELETE /api/shows/:id` | Deletes a show (needs the delete token kept in your browser) |
| `GET /api/health` | Status check |

Saved data lives in `./data` (`shows.json` + `uploads/`). Shows are private (unguessable link) and expire after 30 days (`TTL_DAYS=7 node server.js` to change).
Other options: `PORT=8080`, `HOST=127.0.0.1` (only this computer can connect).

## Put it online
Any Node host works (Render, Railway, Fly.io, a VPS): upload this folder and run `node server.js`. Use a persistent disk for `./data`.

## Files
- `server.js` — backend
- `public/index.html`, `style.css`, `app.js` — frontend