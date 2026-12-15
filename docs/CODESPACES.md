# Run PainSense AI in GitHub Codespaces

This is a development and hackathon demo environment, not a clinical deployment. Use synthetic patients and consenting adult volunteers only. Keep all forwarded ports private; never expose the unauthenticated demo API publicly.

## Existing Codespace

From the repository root, run:

```bash
bash scripts/codespace-setup.sh
bash scripts/codespace-run.sh
```

The setup requires Python 3.11 and a compatible Node version (the dev container selects Node 24). If the existing environment is missing them, use **Codespaces: Rebuild Container** in the VS Code command palette after saving any uncommitted work. The new dev container runs setup automatically.

Open the **Ports** tab and use **Open in Browser** for 5173 (dashboard) and 5174 (bedside). For 8000, open the forwarded URL and append /docs or /api/health. Use the external HTTPS browser tab for camera and microphone permissions, not an embedded preview. Enable sound on the dashboard.

The dashboard and bedside dev servers proxy /api and /ws to the local backend, avoiding browser cross-origin and mixed-content issues. The backend is not required to be public. If WebSockets or camera access fail, check port authentication and browser permissions, then try the local development procedure in the component READMEs.

## Test separately

```bash
(cd backend && .venv/bin/python -m pytest)
npm test --prefix bedside
npm test --prefix dashboard
npm run build --prefix bedside
npm run build --prefix dashboard
```

Use the backend simulator in a second terminal to verify live dashboard events without camera input:

```bash
cd backend
.venv/bin/python scripts/simulate.py
```

No external API keys are needed for the initial demo. Later, configure backend/.env or Codespaces secrets; never commit credentials. Browser speech and in-memory storage are fallback modes, not proof that ElevenLabs or Firebase is connected.
