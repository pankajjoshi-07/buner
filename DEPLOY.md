# Separated Frontend & Backend Deployment Guide

Project ko 2 alag standalone folders me split kar diya gaya hai:

- `backend/` — Pure Node.js API, Proxy (`/api/resolvers/proxy`, HLS/DASH rewriting), aur saare 12 resolvers (`backend/resolvers/`).
- `frontend/` — Pure static HTML/CSS/JS UI (Vercel, Netlify, Cloudflare Pages, GitHub Pages, ya kisi bhi static host ke liye ready).

---

## Step 1: Backend Deploy Karein (`backend/` folder)

Deploy target: **Render / Railway / Fly.io / VPS / Docker**

- **Root Directory**: `backend`
- **Build Command**: *(empty — zero external npm packages needed)*
- **Start Command**: `node server.js` (ya `npm start`)
- **Environment Variables**:
  - `PORT` = `3000` (Render/Railway automatically inject kar dete hain)
  - `HOST` = `0.0.0.0`
  - `CORS_ORIGIN` = `*` *(ya apna deployed frontend domain e.g. `https://your-app.vercel.app`)*

Docker se deploy karna ho to `backend/Dockerfile` directly ready hai:
```bash
docker build -t burner-backend ./backend
docker run -p 3000:3000 burner-backend
```

Deploy hone ke baad backend URL verify karein:
`https://<your-backend-url>/api/health` -> `{"status":"ok", ...}`

---

## Step 2: Frontend Me Backend URL Set Karein (`frontend/config.js`)

`frontend/config.js` kholkar line 5 par apna deployed backend URL daalein:
```js
var DEFAULT_API_BASE_URL = 'https://<your-backend-url>';
```
*(Bina trailing `/` ke. Quick testing ke liye `?api=https://...` query parameter bhi use kar sakte hain.)*

---

## Step 3: Frontend Deploy Karein (`frontend/` folder)

Deploy target: **Vercel / Netlify / Cloudflare Pages / GitHub Pages**

- **Root Directory**: `frontend`
- **Framework Preset**: Other / Static
- **Build Command**: *(none)*
- **Output Directory**: `.` (root of `frontend/`)
