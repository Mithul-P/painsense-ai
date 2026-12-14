"""WebSockets: snapshot, tick forwarding, bedside status, alert and ack broadcasts."""

import pytest
from starlette.websockets import WebSocketDisconnect

from conftest import validate


def test_snapshot_on_connect(client):
    with client.websocket_connect("/ws/dashboard") as dash:
        snap = dash.receive_json()
    validate(snap, "ws_dashboard_message")
    assert snap["type"] == "snapshot"
    assert len(snap["patients"]) == 4
    assert snap["open_alerts"] == []


def test_snapshot_lists_only_open_alerts(client, event):
    first = client.post("/api/events", json=event).json()
    second = client.post("/api/events", json={**event, "patient_id": "bed-02"}).json()
    client.post(f"/api/alerts/{first['alert_id']}/ack", json={"acked_by": "Nurse Priya"})
    with client.websocket_connect("/ws/dashboard") as dash:
        snap = dash.receive_json()
    validate(snap, "ws_dashboard_message")
    assert [a["alert_id"] for a in snap["open_alerts"]] == [second["alert_id"]]


def test_bedside_tick_reaches_dashboard(client, tick):
    with client.websocket_connect("/ws/dashboard") as dash:
        dash.receive_json()  # snapshot
        with client.websocket_connect("/ws/bedside/bed-01") as bed:
            online = dash.receive_json()
            validate(online, "ws_dashboard_message")
            assert online["type"] == "bedside_status"
            assert online["patient_id"] == "bed-01" and online["online"] is True

            bed.send_json(tick)
            got = dash.receive_json()
            assert got == tick  # forwarded unchanged
            validate(got, "ws_dashboard_message")

        offline = dash.receive_json()
        validate(offline, "ws_dashboard_message")
        assert offline["type"] == "bedside_status" and offline["online"] is False


def test_tick_reaches_every_dashboard(client, tick):
    with client.websocket_connect("/ws/dashboard") as d1, client.websocket_connect("/ws/dashboard") as d2:
        d1.receive_json()
        d2.receive_json()
        with client.websocket_connect("/ws/bedside/bed-01") as bed:
            d1.receive_json()
            d2.receive_json()
            bed.send_json(tick)
            assert d1.receive_json() == tick
            assert d2.receive_json() == tick


def test_invalid_ticks_are_ignored(client, tick):
    with client.websocket_connect("/ws/dashboard") as dash:
        dash.receive_json()
        with client.websocket_connect("/ws/bedside/bed-01") as bed:
            dash.receive_json()  # online
            bed.send_text("not json")
            bed.send_json({**tick, "score": 42})
            bed.send_json({**tick, "reasons": ["sneezing"]})
            bed.send_json({**tick, "patient_id": "bed-02"})  # wrong bed for this socket
            bed.send_json(tick)
            assert dash.receive_json() == tick  # only the valid one came through


def test_unknown_bedside_is_closed(client):
    with client.websocket_connect("/ws/bedside/bed-99") as bed:
        with pytest.raises(WebSocketDisconnect) as exc:
            bed.receive_text()
    assert exc.value.code == 4404


def test_dashboard_learns_bedsides_already_online(client):
    with client.websocket_connect("/ws/bedside/bed-02"):
        with client.websocket_connect("/ws/dashboard") as dash:
            assert dash.receive_json()["type"] == "snapshot"
            status = dash.receive_json()
            validate(status, "ws_dashboard_message")
            assert status["patient_id"] == "bed-02" and status["online"] is True


def test_second_phone_same_bed_keeps_it_online(client):
    with client.websocket_connect("/ws/dashboard") as dash:
        dash.receive_json()
        with client.websocket_connect("/ws/bedside/bed-01"):
            assert dash.receive_json()["online"] is True
            with client.websocket_connect("/ws/bedside/bed-01"):
                pass  # second phone leaves; bed-01 still has one phone, so no message
        msg = dash.receive_json()
        assert msg["type"] == "bedside_status" and msg["online"] is False


def test_event_and_ack_are_broadcast(client, event):
    with client.websocket_connect("/ws/dashboard") as dash:
        dash.receive_json()
        alert = client.post("/api/events", json=event).json()

        msg = dash.receive_json()
        validate(msg, "ws_dashboard_message")
        assert msg == {"type": "alert", "alert": alert}

        client.post(f"/api/alerts/{alert['alert_id']}/ack", json={"acked_by": "Nurse Priya"})
        ack = dash.receive_json()
        validate(ack, "ws_dashboard_message")
        assert ack["type"] == "alert_ack"
        assert ack["alert_id"] == alert["alert_id"]
        assert ack["acked_by"] == "Nurse Priya"


def test_closed_dashboard_does_not_break_broadcast(client, event):
    with client.websocket_connect("/ws/dashboard") as dash:
        dash.receive_json()
    # That dashboard is gone; a new event must still succeed.
    assert client.post("/api/events", json=event).status_code == 201
