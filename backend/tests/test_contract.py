"""The Pydantic models and shared/contract.schema.json must agree.

The mock files in shared/mock are valid by the schema, so they must also be
valid by our models, and re-serialising them must still pass the schema.
"""

import json

import pytest

from app.models import Alert, Patient, Tick
from conftest import MOCK_DIR, validate


def _load(name):
    return json.loads((MOCK_DIR / name).read_text(encoding="utf-8"))


@pytest.mark.parametrize(
    "file, model, definition",
    [("patients.json", Patient, "patient"), ("ticks.json", Tick, "tick"), ("alerts.json", Alert, "alert")],
)
def test_mock_data_roundtrips(file, model, definition):
    for item in _load(file):
        validate(item, definition)
        dumped = model.model_validate(item).model_dump(mode="json")
        validate(dumped, definition)
        if "ts" in item or "created_at" in item:
            key = "ts" if "ts" in item else "created_at"
            assert dumped[key] == item[key]  # timestamps keep the exact contract format


def test_models_reject_unknown_fields():
    patient = _load("patients.json")[0]
    with pytest.raises(ValueError):
        Patient.model_validate({**patient, "age": 80})
