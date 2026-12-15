"""Pick the storage backend from settings: Firestore if configured, else SQLite, or in-memory if asked."""

import logging

from ..config import Settings
from .base import Repository
from .memory import MemoryRepository, load_seed_patients

log = logging.getLogger("painsense.storage")


async def create_repository(settings: Settings) -> Repository:
    seed = load_seed_patients(settings.seed_patients_path) if settings.demo_seed_patients else []
    if settings.firebase_credentials:
        try:
            from .firestore import FirestoreRepository

            repo = FirestoreRepository(settings.firebase_credentials, seed)
            await repo.seed_if_empty()
            log.info("Storage: Firestore")
            return repo
        except Exception as exc:
            log.error("Configured Firestore is unavailable (%s); refusing to start with a different database", type(exc).__name__)
            raise
    if settings.use_memory_storage:
        log.info("Storage: in-memory (%d seed patients)", len(seed))
        return MemoryRepository(seed)
    from .sqlite import SQLiteRepository

    log.info("Storage: SQLite")
    return SQLiteRepository(settings.data_dir / "ward.sqlite3", seed)


__all__ = ["Repository", "MemoryRepository", "create_repository"]
