"""Window-based alerts reach the ward before the patient's blink response."""
from uuid import uuid4
from conftest import validate

def test_pending_alert_and_confirmation_keep_same_id(client,event):
    identifier = str(uuid4())
    headers = {"Idempotency-Key":identifier}
    with client.websocket_connect("/ws/dashboard") as dash:
        dash.receive_json()
        pending=client.post("/api/events",json={**event,"duration_s":10,"confirmed":"pending"},headers=headers)
        assert pending.status_code==201
        alert=pending.json()
        assert alert["alert_id"]==identifier and alert["confirmed"]=="pending"
        validate(alert,"alert")
        assert dash.receive_json()["alert"]==alert
        retry=client.post("/api/events",json={**event,"duration_s":10,"confirmed":"pending"},headers=headers)
        assert retry.json()["alert_id"]==identifier
        assert len(client.get("/api/alerts").json())==1
        # Caregiver can acknowledge before the voice question finishes.
        assert client.post(f"/api/alerts/{identifier}/ack",json={"acked_by":"Demo caregiver"}).status_code==200
        assert dash.receive_json()["type"]=="alert_ack"
        updated=client.post(f"/api/events/{identifier}/confirmation",json={"confirmed":"yes"})
        assert updated.status_code==200
        assert updated.json()["confirmed"]=="yes" and updated.json()["status"]=="acked"
        assert dash.receive_json()["alert"]==updated.json()
        assert len(client.get("/api/alerts").json())==1

def test_observation_summary_reaches_caregiver(client,tick):
    tick={**tick,"assessment":{"status":"uncertain","coverage":.5,"available":{"face":False,"body":True,"sound":False}}}
    validate(tick,"tick")
    with client.websocket_connect("/ws/dashboard") as dash:
        dash.receive_json()
        with client.websocket_connect("/ws/bedside/bed-01") as bed:
            dash.receive_json()
            bed.send_json(tick)
            assert dash.receive_json()==tick
