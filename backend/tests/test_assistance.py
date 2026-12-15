"""Direct requests never depend on inferred discomfort or external APIs."""
from uuid import uuid4
from conftest import validate

def test_direct_request_and_acknowledgement(client):
    identifier=str(uuid4())
    body={"request_id":identifier,"patient_id":"bed-01","need":"discomfort","location":"abdomen","selection_method":"blink"}
    with client.websocket_connect("/ws/dashboard") as dash:
        dash.receive_json()
        response=client.post("/api/assistance",json=body)
        assert response.status_code==201
        assert response.json()=={"alert_id":identifier,"status":"open"}
        alert=dash.receive_json()["alert"]
        validate(alert,"alert")
        assert alert["source"]=="patient_request" and alert["need"]=="discomfort"
        assert alert["location"]=="abdomen" and alert["selection_method"]=="blink"
        assert "Abdomen" in alert["explanation"]
        assert alert["duration_s"]==0 and alert["reasons"]==[]
        assert client.post("/api/assistance",json=body).json()==response.json()
        assert len(client.get("/api/alerts").json())==1
        assert client.post("/api/assistance",json={**body,"location":"head"}).status_code==409
        assert client.post("/api/alerts/"+identifier+"/ack",json={"acked_by":"Demo caregiver"}).status_code==200
        assert dash.receive_json()["type"]=="alert_ack"
        assert client.get("/api/patients/bed-01/care-receipt",params={"alert_id":identifier}).json()["status"]=="acked"

def test_invalid_location_and_voice_allowlist(client):
    body={"request_id":str(uuid4()),"patient_id":"bed-01","need":"water","location":"head","selection_method":"touch"}
    assert client.post("/api/assistance",json=body).status_code==422
    assert client.post("/api/assistance",json={**body,"location":None}).status_code==201
    assert client.get("/api/communication/voice",params={"patient_id":"bed-01","option":"untrusted"}).status_code==422
    assert client.get("/api/communication/voice",params={"patient_id":"bed-01","option":"water"}).status_code==204
