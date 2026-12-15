"""WebSockets: snapshot, tick forwarding, bedside status, alert and ack broadcasts."""

import asyncio

import pytest
from starlette.websockets import WebSocketDisconnect

from app.connections import ConnectionManager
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


def test_what_the_phone_cannot_see_reaches_dashboards_and_the_snapshot(client, tick):
    blind = {**tick, "available": {"face": False, "body": True, "sound": True}}
    for sent in (blind, tick):  # with it, and from an older phone without it
        with client.websocket_connect("/ws/dashboard") as dash, client.websocket_connect("/ws/bedside/bed-01") as bed:
            dash.receive_json()  # snapshot
            dash.receive_json()  # phone online
            bed.send_json(sent)
            assert dash.receive_json() == sent
            with client.websocket_connect("/ws/dashboard") as late:
                entry = next(b for b in late.receive_json()["bedsides"] if b["patient_id"] == "bed-01")
                assert entry["last_tick"].get("available") == sent.get("available")
                assert ("available" in entry["last_tick"]) == ("available" in sent)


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


def test_snapshot_lists_every_bedside(client):
    with client.websocket_connect("/ws/dashboard") as dash:
        snap = dash.receive_json()
    assert {b["patient_id"] for b in snap["bedsides"]} == {p["patient_id"] for p in snap["patients"]}
    assert all(b["online"] is False and b["last_tick"] is None for b in snap["bedsides"])


def test_snapshot_shows_online_bedside_and_last_tick(client, tick):
    with client.websocket_connect("/ws/bedside/bed-01") as bed:
        bed.send_json(tick)
        # The bedside socket sends nothing back, so wait for the tick via a dashboard first.
        with client.websocket_connect("/ws/dashboard") as watcher:
            watcher.receive_json()
            bed.send_json(tick)
            assert watcher.receive_json() == tick
        with client.websocket_connect("/ws/dashboard") as dash:
            snap = dash.receive_json()
    validate(snap, "ws_dashboard_message")
    entry = next(b for b in snap["bedsides"] if b["patient_id"] == "bed-01")
    assert entry == {"patient_id": "bed-01", "online": True, "last_tick": tick}


def test_last_tick_survives_bedside_going_offline(client, tick):
    with client.websocket_connect("/ws/dashboard") as watcher:
        watcher.receive_json()
        with client.websocket_connect("/ws/bedside/bed-01") as bed:
            watcher.receive_json()  # online
            bed.send_json(tick)
            assert watcher.receive_json() == tick
    with client.websocket_connect("/ws/dashboard") as dash:
        snap = dash.receive_json()
    entry = next(b for b in snap["bedsides"] if b["patient_id"] == "bed-01")
    assert entry["online"] is False and entry["last_tick"] == tick


def test_new_patient_is_broadcast(client):
    patient = {"patient_id": "bed-09", "name": "Test Person", "bed": "Ward 9 · Bed 9", "language": "en", "condition": "other"}
    with client.websocket_connect("/ws/dashboard") as dash:
        dash.receive_json()
        assert client.post("/api/patients", json=patient).status_code == 201
        msg = dash.receive_json()
    validate(msg, "ws_dashboard_message")
    assert msg == {"type": "patient", "patient": patient}


def test_repeated_reasons_are_rejected(client, tick):
    with client.websocket_connect("/ws/dashboard") as dash:
        dash.receive_json()
        with client.websocket_connect("/ws/bedside/bed-01") as bed:
            dash.receive_json()  # online
            bed.send_json({**tick, "reasons": ["groaning", "groaning"]})
            bed.send_json(tick)
            assert dash.receive_json() == tick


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


def test_answer_and_outcome_are_broadcast(client, event):
    with client.websocket_connect("/ws/dashboard") as dash:
        dash.receive_json()
        alert = client.post("/api/events", json={**event, "confirmed": "pending"}).json()
        assert dash.receive_json()["type"] == "alert"

        client.post(f"/api/alerts/{alert['alert_id']}/confirmation", json={"confirmed": "yes"})
        msg = dash.receive_json()
        validate(msg, "ws_dashboard_message")
        assert msg["type"] == "alert_update" and msg["alert"]["confirmed"] == "yes"

        client.post(f"/api/alerts/{alert['alert_id']}/outcome", json={"outcome": "real_pain"})
        msg = dash.receive_json()
        validate(msg, "ws_dashboard_message")
        assert msg["type"] == "alert_update" and msg["alert"]["outcome"] == "real_pain"


async def test_messages_during_the_snapshot_arrive_after_it():
    """An alert raised while a dashboard is still getting its snapshot must not be lost."""

    class Socket:
        def __init__(self):
            self.sent = []

        async def send_json(self, data):
            await asyncio.sleep(0)
            self.sent.append(data)

    manager, ws = ConnectionManager(), Socket()
    manager.add_dashboard(ws)
    await manager.broadcast({"n": 1})
    await manager.broadcast({"n": 2})
    assert ws.sent == []  # held: the snapshot goes first
    await ws.send_json({"type": "snapshot"})
    await asyncio.gather(manager.release(ws), manager.broadcast({"n": 3}))
    await manager.broadcast({"n": 4})
    assert ws.sent == [{"type": "snapshot"}, {"n": 1}, {"n": 2}, {"n": 3}, {"n": 4}]
