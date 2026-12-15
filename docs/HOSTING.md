# Putting PainSense online

Everything runs as **one web service with one https address**:

| Address | What |
|---|---|
| `https://<name>.onrender.com/` | Nurse dashboard |
| `https://<name>.onrender.com/#/demo` | Demo page |
| `https://<name>.onrender.com/bedside/` | Phone page. The address is https, so the phone's camera works |

## On Render (free plan)

1. The code must be on GitHub, in the branch you want to show.
2. On [render.com](https://render.com), sign in with GitHub and choose **New → Blueprint**. Pick this repository and the branch. Render reads `render.yaml`.
3. Render asks for `GEMINI_API_KEY` and `ELEVENLABS_API_KEY`. Leave them empty to use the built-in sentences and the browser's voice.
4. When it is live, open it and choose **Create an account**. No invite code is needed, so anyone with the address can sign up: keep the address private.

## Good to know

- The free plan sleeps after about 15 quiet minutes, and the next visit takes up to a minute. Open the page a few minutes before you present.
- The free plan has no disk: accounts, added patients and alerts are gone after a restart or a new deploy. The four sample patients come back by themselves. For lasting data, use a plan with a disk mounted at `/app/backend/data`.
- Use made-up patients only.

## The same thing on your own computer

```powershell
npm run build --prefix bedside
npm run build --prefix dashboard
cd backend
$env:SERVE_PAGES = "true"
.venv\Scripts\python.exe -m uvicorn app.main:app --port 8000
```

Then open http://localhost:8000/ and http://localhost:8000/bedside/.
