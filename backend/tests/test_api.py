"""Every REST endpoint, in fallback mode (no keys), checked against the contract schema."""

from conftest import validate


def test_health_reports_everything_off(client):
    r = client.get("/api/health")
    assert r.status_code == 200
    assert r.json() == {"ok": True, "gemini": False, "elevenlabs": False, "firebase": False}


def test_patients_seeded_from_shared_mock(client):
    r = client.get("/api/patients")
    assert r.status_code == 200
    patients = r.json()
    assert [p["patient_id"] for p in patients] == ["bed-01", "bed-02", "bed-03", "bed-04"]
    for p in patients:
        validate(p, "patient")


def test_create_patient(client):
    new = {"patient_id": "bed-09", "name": "Test P", "bed": "Ward 1 · Bed 9", "language": "hi", "condition": "icu"}
    r = client.post("/api/patients", json=new)
    assert r.status_code == 201
    assert r.json() == new
    validate(r.json(), "patient")
    assert any(p["patient_id"] == "bed-09" for p in client.get("/api/patients").json())


def test_create_patient_rejects_bad_body(client):
    bad = {"patient_id": "Bed 9!", "name": "X", "bed": "", "language": "fr", "condition": "icu"}
    r = client.post("/api/patients", json=bad)
    assert r.status_code == 422
    assert "detail" in r.json()


def test_event_creates_alert(client, event):
    r = client.post("/api/events", json=event)
    assert r.status_code == 201
    alert = r.json()
    validate(alert, "alert")
    assert alert["patient_id"] == "bed-01"
    assert alert["language"] == "ta"
    assert alert["status"] == "open"
    assert alert["audio_url"] is None
    assert alert["acked_at"] is None and alert["acked_by"] is None
    assert alert["explanation"] == "Possible pain: grimacing and groaning for 12 seconds. Patient confirmed by blinking."
    assert alert["explanation_local"].startswith("சாத்தியமான வலி: 12 விநாடிகள்")
    assert alert["created_at"].endswith("Z")


def test_event_unknown_patient_404(client, event):
    event["patient_id"] = "bed-99"
    r = client.post("/api/events", json=event)
    assert r.status_code == 404
    assert "bed-99" in r.json()["detail"]


def test_event_rejects_off_contract_body(client, event):
    for change in (
        {"reasons": ["sneezing"]},
        {"score": 11},
        {"confirmed": "maybe"},
        {"extra_field": 1},
        {"signals": {"face": 1.5, "body": 0, "sound": 0}},
    ):
        r = client.post("/api/events", json={**event, **change})
        assert r.status_code == 422, change


def test_alerts_newest_first_filter_and_limit(client, event):
    ids = []
    for pid in ("bed-01", "bed-02", "bed-01"):
        ids.append(client.post("/api/events", json={**event, "patient_id": pid}).json()["alert_id"])

    all_alerts = client.get("/api/alerts").json()
    assert len(all_alerts) == 3
    times = [a["created_at"] for a in all_alerts]
    assert times == sorted(times, reverse=True)
    for a in all_alerts:
        validate(a, "alert")

    bed1 = client.get("/api/alerts", params={"patient_id": "bed-01"}).json()
    assert {a["alert_id"] for a in bed1} == {ids[0], ids[2]}

    assert len(client.get("/api/alerts", params={"limit": 1}).json()) == 1
    assert client.get("/api/alerts", params={"limit": 0}).status_code == 422


def test_ack_flow(client, event):
    alert = client.post("/api/events", json=event).json()
    r = client.post(f"/api/alerts/{alert['alert_id']}/ack", json={"acked_by": "Nurse Priya"})
    assert r.status_code == 200
    acked = r.json()
    validate(acked, "alert")
    assert acked["status"] == "acked"
    assert acked["acked_by"] == "Nurse Priya"
    assert acked["acked_at"] >= alert["created_at"]

    # Acking again keeps the first acknowledgement.
    again = client.post(f"/api/alerts/{alert['alert_id']}/ack", json={"acked_by": "Someone Else"}).json()
    assert again["acked_by"] == "Nurse Priya"
    assert again["acked_at"] == acked["acked_at"]

    stored = client.get("/api/alerts").json()[0]
    assert stored["status"] == "acked"


def test_ack_unknown_alert_404(client):
    r = client.post("/api/alerts/not-a-real-id/ack", json={"acked_by": "Nurse Priya"})
    assert r.status_code == 404


def test_ack_requires_name(client, event):
    alert = client.post("/api/events", json=event).json()
    assert client.post(f"/api/alerts/{alert['alert_id']}/ack", json={"acked_by": ""}).status_code == 422
    assert client.post(f"/api/alerts/{alert['alert_id']}/ack", json={}).status_code == 422


def test_tts_prompt_without_key_is_204(client):
    r = client.get("/api/tts/prompt", params={"patient_id": "bed-01"})
    assert r.status_code == 204
    assert r.content == b""


def test_tts_prompt_unknown_patient_404(client):
    assert client.get("/api/tts/prompt", params={"patient_id": "bed-99"}).status_code == 404


def test_audio_missing_404(client, event):
    alert = client.post("/api/events", json=event).json()
    assert client.get(f"/api/audio/{alert['alert_id']}.mp3").status_code == 404
    assert client.get("/api/audio/..%2F..%2Fsecret.mp3").status_code == 404


def test_cors_allows_dashboard_origin(client):
    r = client.options(
        "/api/patients",
        headers={"Origin": "http://localhost:5173", "Access-Control-Request-Method": "GET"},
    )
    assert r.headers.get("access-control-allow-origin") == "http://localhost:5173"


def test_docs_page_loads(client):
    assert client.get("/docs").status_code == 200
    assert client.get("/openapi.json").json()["info"]["title"] == "PainSense AI backend"


# --- alert first, answer later, and safe retries ---------------------------------

EVENT_ID = "6f1c2a9e-1c1b-4c55-9a35-0f0f3b1d2e11"


def test_pending_event_then_answer(client, event):
    body = {**event, "event_id": EVENT_ID, "confirmed": "pending"}
    validate(body, "pain_event")
    r = client.post("/api/events", json=body)
    assert r.status_code == 201
    alert = r.json()
    validate(alert, "alert")
    assert alert["alert_id"] == EVENT_ID
    assert alert["confirmed"] == "pending"
    assert alert["explanation"].endswith("seconds.")  # no answer claimed yet
    assert alert["outcome"] is None

    answered = client.post(f"/api/alerts/{EVENT_ID}/confirmation", json={"confirmed": "yes"}).json()
    validate(answered, "alert")
    assert answered["confirmed"] == "yes"
    assert answered["explanation"] == alert["explanation"] + " Patient confirmed by blinking."
    assert answered["explanation_local"] != alert["explanation_local"]

    # Only the first answer counts.
    again = client.post(f"/api/alerts/{EVENT_ID}/confirmation", json={"confirmed": "no_response"}).json()
    assert again == answered


def test_retried_event_makes_one_alert(client, event):
    body = {**event, "event_id": EVENT_ID}
    first = client.post("/api/events", json=body).json()
    second = client.post("/api/events", json=body)
    assert second.status_code == 201
    assert second.json() == first
    assert len(client.get("/api/alerts").json()) == 1


def test_event_id_must_be_a_uuid(client, event):
    for bad in ("", "../../etc/passwd", "ABC"):
        assert client.post("/api/events", json={**event, "event_id": bad}).status_code == 422


def test_outcome_is_saved_and_can_be_corrected(client, event):
    alert = client.post("/api/events", json=event).json()
    url = f"/api/alerts/{alert['alert_id']}"
    client.post(f"{url}/ack", json={"acked_by": "Nurse Priya"})

    marked = client.post(f"{url}/outcome", json={"outcome": "false_alarm"}).json()
    validate(marked, "alert")
    assert marked["outcome"] == "false_alarm" and marked["outcome_at"]
    assert marked["acked_by"] == "Nurse Priya"

    assert client.post(f"{url}/outcome", json={"outcome": "real_pain"}).json()["outcome"] == "real_pain"
    assert client.get("/api/alerts").json()[0]["outcome"] == "real_pain"


def test_answer_and_outcome_reject_bad_requests(client, event):
    alert = client.post("/api/events", json=event).json()
    url = f"/api/alerts/{alert['alert_id']}"
    assert client.post(f"{url}/outcome", json={"outcome": "maybe"}).status_code == 422
    assert client.post(f"{url}/confirmation", json={"confirmed": "pending"}).status_code == 422
    assert client.post("/api/alerts/nope/outcome", json={"outcome": "real_pain"}).status_code == 404
    assert client.post("/api/alerts/nope/confirmation", json={"confirmed": "yes"}).status_code == 404
