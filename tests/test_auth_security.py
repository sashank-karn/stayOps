"""Regression tests for StayOps authentication, HttpOnly cookie sessions, RBAC, and agent telemetry."""
from fastapi.testclient import TestClient

from backend.app.main import app

client = TestClient(app)


def test_protected_endpoints_reject_unauthenticated():
    """Unauthenticated requests to private endpoints must return 401."""
    client.cookies.clear()
    for method, path in [
        ("GET", "/api/auth/me"),
        ("GET", "/api/users"),
        ("GET", "/api/workflows"),
        ("GET", "/api/approvals"),
        ("GET", "/api/resident/profile"),
        ("GET", "/api/notifications"),
    ]:
        resp = client.request(method, path)
        assert resp.status_code == 401, f"{method} {path} returned {resp.status_code}"


def test_httponly_cookie_session_and_logout():
    """Login sets HttpOnly cookie, /auth/me authenticates via cookie, and /auth/logout clears it."""
    client.cookies.clear()
    login_resp = client.post(
        "/api/auth/login",
        json={"email": "manager@stayops.ai", "password": "Manager@123"},
    )
    assert login_resp.status_code == 200
    assert "stayops_access_token" in client.cookies

    # Cookie-only /auth/me
    me_resp = client.get("/api/auth/me")
    assert me_resp.status_code == 200
    assert me_resp.json()["authenticated"] is True
    assert me_resp.json()["email"] == "manager@stayops.ai"

    # Logout clears cookie
    logout_resp = client.post("/api/auth/logout")
    assert logout_resp.status_code == 200
    assert logout_resp.json()["success"] is True

    # Subsequent /auth/me must fail with 401
    after_resp = client.get("/api/auth/me")
    assert after_resp.status_code == 401


def test_rbac_and_tenant_isolation():
    """Tenants cannot access admin endpoints or another resident's profile."""
    client.cookies.clear()
    login_resp = client.post(
        "/api/auth/login",
        json={"email": "resident@stayops.ai", "password": "Resident@123"},
    )
    assert login_resp.status_code == 200
    token = login_resp.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    # Cannot list all users
    assert client.get("/api/users", headers=headers).status_code == 403
    # Cannot list manager approvals
    assert client.get("/api/approvals", headers=headers).status_code == 403
    # Cannot access another user's resident profile
    assert client.get("/api/resident/profile?email=admin@stayops.ai", headers=headers).status_code == 403
    # Cannot self-escalate to admin on registration
    import time
    email = f"escalation_{int(time.time())}@stayops.ai"
    from backend.app.core.otp import create_and_send_otp
    from backend.app.db.session import SessionLocal
    db = SessionLocal()
    code, _ = create_and_send_otp(db, email)
    db.close()
    reg = client.post(
        "/api/auth/register",
        json={
            "email": email,
            "password": "Password123!",
            "full_name": "Test Escalation",
            "phone": "+919999000121",
            "role": "admin",
            "otp": code,
        },
    )
    assert reg.status_code == 200
    assert reg.json()["user"]["role"] == "property_manager"
    client.cookies.clear()


def test_agents_telemetry_structure():
    """GET /api/agents returns all 7 agents with humanized roles and live telemetry fields."""
    resp = client.get("/api/agents")
    assert resp.status_code == 200
    agents = resp.json()
    assert len(agents) == 7
    for ag in agents:
        assert "id" in ag
        assert "functional_role" in ag
        assert "responsibilities" in ag and isinstance(ag["responsibilities"], list)
        assert ag["status"] in ("ready", "working", "blocked")
        assert "completed_tasks_count" in ag
        assert "recent_tasks" in ag
