"""The help board: the patient asks for something, without a score or a detected sign."""

from uuid import uuid4

from conftest import validate


def body(**change):
    return {"request_id": str(uuid4()), "patient_id": "bed-01", "need": "pain", "place": "belly", **change}


def test_request_reaches_the_nurse_once_and_the_patient_hears_back(client):
    asked = body()
    with client.websocket_connect("/ws/dashboard") as dash, client.websocket_connect("/ws/bedside/bed-01") as phone:
        assert dash.receive_json()["type"] == "snapshot"
        assert client.post("/api/requests", json=asked).status_code == 201
        message = dash.receive_json()
        while message["type"] != "alert":
            message = dash.receive_json()
        alert = message["alert"]
        validate(alert, "alert")
        assert alert["request"] == {"need": "pain", "place": "belly"}
        assert alert["explanation"] == "The patient asks for help with pain. Where it hurts: belly."
        assert "வயிறு" in alert["explanation_local"]
        assert (alert["score"], alert["reasons"], alert["audio_url"]) == (0, [], None)

        assert client.post("/api/requests", json=asked).json()["alert_id"] == asked["request_id"]
        assert len(client.get("/api/alerts").json()) == 1

        client.post(f"/api/alerts/{asked['request_id']}/ack", json={"acked_by": "Priya"})
        assert phone.receive_json()["type"] == "help_coming"
    assert client.post(f"/api/alerts/{asked['request_id']}/outcome", json={"outcome": "false_alarm"}).status_code == 409


def test_a_raised_hand_calls_the_nurse(client):
    alert = client.post("/api/requests", json=body(need="hand", place=None)).json()
    validate(alert, "alert")
    assert alert["explanation"] == "The patient raised a hand for help."


def test_wrong_requests_are_refused(client):
    assert client.post("/api/requests", json=body(need="water")).status_code == 422  # a place belongs to pain
    assert client.post("/api/requests", json=body(need="pizza", place=None)).status_code == 422
    assert client.post("/api/requests", json=body(patient_id="nobody")).status_code == 404
    assert client.post("/api/requests", json=body(need="water", place=None)).status_code == 201
