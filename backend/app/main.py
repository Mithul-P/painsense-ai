"""FastAPI app. Run with:  uvicorn app.main:app --reload --port 8000  (from backend/)

On startup this picks storage (Firestore, SQLite or in-memory), switches Gemini and
ElevenLabs on if their keys are set, and logs what is on and what is in
fallback mode.
"""

import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles

from .auth import Accounts, origin_ok, patient_may, principal, router as auth_router, ward_invite_code
from .config import REPO_DIR, Settings, get_settings
from .connections import ConnectionManager
from .routes import api, ws
from .services import phrases
from .services.alerts import AlertService
from .services.explain import Explainer
from .services.voice import VoiceService
from .storage import create_repository

log = logging.getLogger("painsense")


async def _warm_prompts(voice: VoiceService) -> None:
    """Make the three bedside questions in advance, so the first phone gets them instantly."""
    for language, text in phrases.PROMPT_TEXT.items():
        await voice.prompt_audio(language, text)


def create_app(settings: Settings | None = None, *, voice_transport=None) -> FastAPI:
    settings = settings or get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        app.state.settings = settings
        app.state.accounts = Accounts(settings.data_dir / "accounts.sqlite3")
        app.state.invite_code = ward_invite_code(settings) if settings.auth_required else ""
        app.state.auth_attempts = {}
        app.state.integration_results = {}
        app.state.adaption_progress = {}
        app.state.repo = await create_repository(settings)
        app.state.manager = ConnectionManager()
        app.state.explainer = Explainer(settings.gemini_api_key, settings.gemini_model, settings.gemini_timeout_s)
        app.state.voice = VoiceService(
            api_key=settings.elevenlabs_api_key,
            voice_id=settings.elevenlabs_voice_id,
            model=settings.elevenlabs_model,
            audio_dir=settings.audio_dir,
            timeout_s=settings.elevenlabs_timeout_s,
            prompt_timeout_s=settings.prompt_timeout_s,
            transport=voice_transport,
        )
        app.state.alerts = AlertService(
            app.state.repo,
            app.state.manager,
            app.state.explainer,
            app.state.voice,
            settings.alert_budget_s,
            voice_language=settings.alert_voice,
        )
        log.info(
            "PainSense backend ready. Gemini: %s, ElevenLabs: %s, storage: %s",
            f"on ({settings.gemini_model})" if app.state.explainer.enabled else "off (template sentences)",
            f"on ({settings.elevenlabs_model})" if app.state.voice.enabled else "off (audio_url null, prompt 204)",
            getattr(app.state.repo, "storage_name", "Firestore" if app.state.repo.persistent else "in-memory"),
        )
        warm = asyncio.create_task(_warm_prompts(app.state.voice)) if app.state.voice.enabled else None
        yield
        if warm and not warm.done():
            warm.cancel()

    app = FastAPI(
        title="PainSense AI backend",
        version="1.0.0",
        description="Receives pain scores from bedside phones and pushes explained alerts to caregiver "
        "dashboards. Message formats: shared/CONTRACT.md.",
        lifespan=lifespan,
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.middleware("http")
    async def account_guard(request: Request, call_next):
        path = request.url.path
        if path.startswith("/api/") and settings.auth_required:
            if request.method not in ("GET", "HEAD", "OPTIONS") and not origin_ok(request):
                return JSONResponse({"detail": "Origin not allowed"}, status_code=403)
            public = {"/api/health", "/api/auth/login", "/api/auth/register", "/api/auth/patient/login"}
            if request.method != "OPTIONS" and path not in public:
                user = await principal(request)
                if not user:
                    return JSONResponse({"detail": "Sign in required"}, status_code=401)
                if user["role"] == "patient" and not patient_may(request.method, path):
                    return JSONResponse({"detail": "Only for nurses"}, status_code=403)
                request.state.user = user
        response = await call_next(request)
        if path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        return response

    app.include_router(auth_router)
    app.include_router(api.router)
    app.include_router(ws.router)
    if settings.serve_pages:
        _serve_pages(app)
    return app


def _serve_pages(app: FastAPI) -> None:
    """One address for everything: the dashboard at /, the phone page at /bedside/.
    Both must be built first (npm run build)."""

    @app.get("/bedside", include_in_schema=False)
    async def bedside() -> RedirectResponse:
        return RedirectResponse("/bedside/")

    app.mount("/bedside", StaticFiles(directory=REPO_DIR / "bedside" / "dist", html=True), name="bedside")
    app.mount("/", StaticFiles(directory=REPO_DIR / "dashboard" / "dist", html=True), name="dashboard")


logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
app = create_app()
