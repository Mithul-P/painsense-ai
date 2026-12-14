"""Pick the storage backend from settings: Firestore if configured, else in-memory."""

import logging

from ..config import Settings
from .base import Repository
from .memory import MemoryRepository, load_seed_patients

log = logging.getLogger("painsense.storage")


async def create_repository(settings: Settings) -> Repository:
    seed = load_seed_patients(settings.seed_patients_path)
    if settings.firebase_credentials:
        try:
            from .firestore import FirestoreRepository

            repo = FirestoreRepository(settings.firebase_credentials, seed)
            await repo.seed_if_empty()
            log.info("Storage: Firestore")
            return repo
        except Exception as exc:
            log.error("Firestore unavailable (%s: %s); falling back to in-memory storage", type(exc).__name__, exc)
    log.info("Storage: in-memory (%d seed patients; data is lost on restart)", len(seed))
    return MemoryRepository(seed)


__all__ = ["Repository", "MemoryRepository", "create_repository"]
