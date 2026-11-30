from __future__ import annotations

from datetime import timedelta

from fastapi.testclient import TestClient

from clipfarm.app import create_app
from clipfarm.config import AppConfig, Paths
from clipfarm.db import utcnow
from clipfarm.models import Task, TaskStatus
from clipfarm.services import locks


def test_health(client):
    r = client.get("/api/health")
    assert r.status_code == 200 and r.json()["status"] == "ok"


def test_token_required(tmp_path):
    app = create_app(AppConfig(paths=Paths(tmp_path), token="s3cret"), start_workers=False)
    with TestClient(app) as c:
        assert c.get("/api/health").status_code == 401
        assert c.get("/api/health", headers={"X-ClipFarm-Token": "wrong"}).status_code == 401
        assert c.get("/api/health", headers={"X-ClipFarm-Token": "s3cret"}).status_code == 200


def test_create_streamer_and_overview(client):
    r = client.post("/api/streamers", json={"login": "https://www.twitch.tv/Some_Streamer"})
    assert r.status_code == 201, r.text
    st = r.json()
    assert st["login"] == "some_streamer"
    assert st["display_name"] == "some_streamer"
    assert sorted(t["kind"] for t in st["tasks"]) == ["edit", "publish", "record"]
    assert st["edit_settings"]["template"] == "webcam_top"

    dup = client.post("/api/streamers", json={"login": "@SOME_STREAMER"})
    assert dup.status_code == 409

    ov = client.get("/api/overview").json()
    assert len(ov) == 1
    states = {s["kind"]: s["state"] for s in ov[0]["stages"]}
    assert states == {"record": "on", "edit": "on", "publish": "off"}
    # ключей нет → проблемы видны
    assert any("Twitch" in p for p in ov[0]["problems"])


def test_invalid_login(client):
    assert client.post("/api/streamers", json={"login": "a b"}).status_code == 422
    assert client.post("/api/streamers", json={"login": "x"}).status_code == 422


def test_update_streamer_merges_settings(client):
    sid = client.post("/api/streamers", json={"login": "foo_bar"}).json()["id"]
    r = client.patch(f"/api/streamers/{sid}", json={"record_enabled": False, "edit_settings": {"min_score": 75}})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["record_enabled"] is False
    assert body["edit_settings"]["min_score"] == 75
    assert body["edit_settings"]["template"] == "webcam_top"  # не потерялось

    bad = client.patch(f"/api/streamers/{sid}", json={"edit_settings": {"clip_min_s": 90, "clip_max_s": 30}})
    assert bad.status_code == 422

    assert client.delete(f"/api/streamers/{sid}").status_code == 204
    assert client.get(f"/api/streamers/{sid}").status_code == 404


def test_secrets_never_returned(client, memory_keyring):
    assert client.put("/api/secrets/llm_api_key", json={"value": "sk-test"}).status_code == 204
    r = client.get("/api/secrets").json()
    assert r["secrets"]["llm_api_key"] is True
    assert "sk-test" not in str(r)
    assert memory_keyring.store[("ClipFarm", "llm_api_key")] == "sk-test"
    assert client.put("/api/secrets/evil", json={"value": "x"}).status_code == 404
    assert client.delete("/api/secrets/llm_api_key").status_code == 204
    assert client.get("/api/secrets").json()["secrets"]["llm_api_key"] is False


def test_settings_roundtrip(client, tmp_path):
    s = client.get("/api/settings").json()
    assert s["disk_limit_gb"] == 200
    s["disk_limit_gb"] = 500
    s["recordings_dir"] = str(tmp_path / "rec")
    r = client.put("/api/settings", json=s)
    assert r.status_code == 200, r.text
    assert r.json()["effective_recordings_dir"] == str(tmp_path / "rec")
    assert (tmp_path / "rec").is_dir()
    s["clips_dir"] = "relative/path"
    assert client.put("/api/settings", json=s).status_code == 422


def test_logs_written(client):
    client.post("/api/streamers", json={"login": "logme"})
    client.app.state.db_log.flush()
    logs = client.get("/api/logs").json()
    assert any("logme" in l["message"] for l in logs)


def test_locks_and_supervisor_recovery(config):
    app = create_app(config, start_workers=False)
    db = app.state.db
    with TestClient(app) as c:
        sid = c.post("/api/streamers", json={"login": "locky"}).json()["id"]
    with db.session() as s:
        task_id = s.query(Task).filter_by(streamer_id=sid, kind="edit").one().id
        assert locks.acquire(s, task_id, "worker-a")
        assert not locks.acquire(s, task_id, "worker-b")  # второй поток не берёт
        assert locks.heartbeat(s, task_id, "worker-a")
        assert not locks.heartbeat(s, task_id, "worker-b")

    from clipfarm.workers.supervisor import Supervisor

    sup = Supervisor(db, stale_after_s=60)
    # имитируем зависание: heartbeat в прошлом
    with db.session() as s:
        t = s.get(Task, task_id)
        t.heartbeat_at = utcnow() - timedelta(minutes=10)
    assert sup.check_stale() == 1
    with db.session() as s:
        t = s.get(Task, task_id)
        assert t.status == TaskStatus.QUEUED and t.locked_by is None

    # «перезапуск»: running-задача с живым heartbeat всё равно сбрасывается, т.к. воркеров нет
    with db.session() as s:
        assert locks.acquire(s, task_id, "worker-a")
    assert sup.recover() == 1


def test_system_stats(client):
    r = client.get("/api/system")
    assert r.status_code == 200
    assert "processes" in r.json()
    assert client.post("/api/system/processes/1/kill").status_code == 404  # чужой PID нельзя
