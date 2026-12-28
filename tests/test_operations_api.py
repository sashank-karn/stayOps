"""API tests for StayOps Operations & Multi-Agent endpoints."""
import pytest
from datetime import datetime, timezone, timedelta
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.app.main import app
from backend.app.db.session import Base, get_db
from backend.app.db.seed import seed_database
from backend.app.models.tenant import Tenant


@pytest.fixture
def client_with_db():
    """Provides a TestClient with thread-safe in-memory SQLite database."""
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    session = TestingSession()
    seed_database(db=session)

    def override_get_db():
        db = TestingSession()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    test_client = TestClient(app)
    try:
        yield test_client, session
    finally:
        app.dependency_overrides.clear()
        session.close()
        Base.metadata.drop_all(bind=engine)


def _login_headers(client: TestClient, email: str = "manager@stayops.ai", password: str = "Manager@123") -> dict[str, str]:
    resp = client.post("/api/auth/login", json={"email": email, "password": password})
    assert resp.status_code == 200, resp.text
    return {"Authorization": f"Bearer {resp.json()['access_token']}"}


class TestOperationsAPI:
    def test_quick_lease_uses_selected_bed_and_requires_manager(self, client_with_db, monkeypatch):
        client, session = client_with_db
        from backend.app.models.property import Bed
        from backend.app.models.tenant import Lease
        sent = []
        monkeypatch.setattr('backend.app.api.router.send_lease_confirmation_email', lambda **kwargs: sent.append(kwargs) or {'status': 'sent'})
        beds = session.query(Bed).filter_by(status='available', is_deleted=False).limit(2).all()
        assert len(beds) == 2
        payload = {'tenant_name': 'Test Resident', 'email': 'new-resident@example.test', 'phone': '+919999000123', 'bed_id': beds[1].id, 'rent_amount': 12345, 'deposit_amount': 20000}
        assert client.post('/api/leases/quick-create', json=payload).status_code == 401
        headers = _login_headers(client)
        response = client.post('/api/leases/quick-create', json=payload, headers=headers)
        assert response.status_code == 200, response.text
        assert response.json()['bed_id'] == beds[1].id
        assert response.json()['email_status'] == 'sent'
        assert response.json()['sms_status'] == 'not_configured'
        assert len(sent) == 1 and sent[0]['to_email'] == payload['email']
        lease = session.get(Lease, response.json()['lease_id'])
        assert lease.monthly_rent == 12345
        assert lease.security_deposit == 20000
        payload.update(tenant_name='Second Resident', email='second@example.test', phone='+919999000124')
        assert client.post('/api/leases/quick-create', json=payload, headers=headers).status_code == 409
        assert session.query(Tenant).filter_by(email='second@example.test').first() is None
        assert len(sent) == 1

    def test_lease_remains_created_if_email_delivery_fails(self, client_with_db, monkeypatch):
        client, session = client_with_db
        from backend.app.models.property import Bed
        monkeypatch.setattr('backend.app.api.router.send_lease_confirmation_email', lambda **kwargs: {'status': 'failed'})
        bed = session.query(Bed).filter_by(status='available', is_deleted=False).first()
        response = client.post('/api/leases/quick-create', headers=_login_headers(client), json={
            'tenant_name': 'Test Resident', 'email': 'new-resident@example.test', 'phone': '+919999000123',
            'bed_id': bed.id, 'rent_amount': 12345, 'deposit_amount': 20000,
        })
        assert response.status_code == 200
        assert response.json()['email_status'] == 'failed'
        session.expire_all()
        assert session.get(Bed, bed.id).status == 'occupied'

    def test_dashboard_metrics_endpoint(self, client_with_db):
        client, session = client_with_db
        resp = client.get("/api/dashboard/metrics")
        assert resp.status_code == 200
        data = resp.json()
        assert "occupancy" in data
        assert "financials" in data
        assert "counts" in data
        assert data["counts"]["active_tenants"] == 4
        assert data["occupancy"]["total_beds"] == 10

    def test_list_properties_and_rooms(self, client_with_db):
        client, _ = client_with_db
        resp = client.get("/api/properties")
        assert resp.status_code == 200
        props = resp.json()
        assert len(props) == 2
        assert "StayOps TechPG" in props[0]["name"]

        resp_rooms = client.get("/api/rooms")
        assert resp_rooms.status_code == 200
        rooms = resp_rooms.json()
        assert len(rooms) >= 5

    def test_tenants_and_leads(self, client_with_db):
        client, _ = client_with_db
        resp = client.get("/api/tenants")
        assert resp.status_code == 200
        tenants = resp.json()
        assert len(tenants) == 4

        resp_leads = client.get("/api/leads")
        assert resp_leads.status_code == 200
        leads = resp_leads.json()
        assert len(leads) >= 3

        # Create new lead
        new_lead_resp = client.post(
            "/api/leads",
            json={
                "full_name": "Rishi Kapoor",
                "phone": "+919888877771",
                "budget": 14000.0,
                "preferred_location": "Bengaluru",
                "preferred_room_type": "Single",
            },
        )
        assert new_lead_resp.status_code == 200
        assert new_lead_resp.json()["status"] == "created"

    def test_maintenance_tickets_and_vendors(self, client_with_db):
        client, _ = client_with_db
        resp = client.get("/api/tickets")
        assert resp.status_code == 200
        tickets = resp.json()
        assert len(tickets) >= 1

        resp_v = client.get("/api/vendors")
        assert resp_v.status_code == 200
        vendors = resp_v.json()
        assert len(vendors) == 4

    def test_trigger_move_out_workflow_api(self, client_with_db):
        client, session = client_with_db
        headers = _login_headers(client)
        rohan = session.query(Tenant).filter_by(full_name="Rohan Mehta").first()

        resp = client.post(
            "/api/workflows/move-out",
            json={
                "tenant_id": rohan.id,
                "notice_days": 15,
                "reason": "Office transfer to Mumbai",
            },
            headers=headers,
        )
        assert resp.status_code == 200
        data = resp.json()
        assert data["tenant_name"] == "Rohan Mehta"
        assert data["workflow_id"] is not None
        assert "timeline" in data
        assert len(data["timeline"]) == 5
        assert data["rent_status"]["outstanding_balance"] == 0.0

        # Check workflow detail endpoint
        wf_resp = client.get(f"/api/workflows/{data['workflow_id']}", headers=headers)
        assert wf_resp.status_code == 200
        wf_detail = wf_resp.json()
        assert len(wf_detail["tasks"]) == 6

    def test_approval_review_flow_and_validation(self, client_with_db):
        """Test listing pending approvals and submitting review decision."""
        client, session = client_with_db
        headers = _login_headers(client)
        rohan = session.query(Tenant).filter_by(full_name="Rohan Mehta").first()

        # Trigger workflow to create a pending approval
        client.post(
            "/api/workflows/move-out",
            json={"tenant_id": rohan.id, "notice_days": 15},
            headers=headers,
        )

        approvals_resp = client.get("/api/approvals", headers=headers)
        assert approvals_resp.status_code == 200
        approvals = approvals_resp.json()
        assert len(approvals) >= 1
        approval_id = approvals[0]["id"]

        # Test invalid action validation
        bad_resp = client.post(
            f"/api/approvals/{approval_id}/review",
            json={"action": "invalid_choice", "reviewed_by": "Tester"},
            headers=headers,
        )
        assert bad_resp.status_code == 400

        # Test valid approval
        good_resp = client.post(
            f"/api/approvals/{approval_id}/review",
            json={"action": "approved", "reviewed_by": "Ops Manager", "notes": "Approved clean"},
            headers=headers,
        )
        assert good_resp.status_code == 200
        assert good_resp.json()["status"] == "approved"

    def test_move_out_invalid_tenant_returns_400(self, client_with_db):
        """Test move-out API returns 400 when tenant does not exist."""
        client, _ = client_with_db
        headers = _login_headers(client)
        resp = client.post(
            "/api/workflows/move-out",
            json={"tenant_id": "nonexistent-tenant-id", "notice_days": 15},
            headers=headers,
        )
        assert resp.status_code == 400
        assert "not found" in resp.json()["detail"].lower()

    def test_lead_inquiry_workflow_endpoint(self, client_with_db):
        """Test lead inquiry matching endpoint via API."""
        client, _ = client_with_db
        resp = client.post(
            "/api/workflows/lead-inquiry",
            json={
                "full_name": "Divya Sharma",
                "phone": "+919877700001",
                "budget": 16000.0,
                "preferred_room_type": "Single",
                "preferred_location": "Koramangala",
            },
        )
        assert resp.status_code == 200
        data = resp.json()
        assert data["workflow_type"] == "lead_inquiry"
        assert "matched_rooms" in data

    def test_visit_reschedule_api_flow(self, client_with_db):
        """Test scheduling and subsequently rescheduling a property visit via API."""
        client, session = client_with_db
        lead = session.query(Tenant).first()
        from backend.app.models.lead import Lead, PropertyVisit
        from backend.app.models.property import Property
        l = session.query(Lead).first()
        p = session.query(Property).first()
        visit = PropertyVisit(
            lead_id=l.id,
            property_id=p.id,
            scheduled_time=datetime.now(timezone.utc),
            status="scheduled",
        )
        session.add(visit)
        session.commit()
        session.refresh(visit)

        future_time = (datetime.now(timezone.utc) + timedelta(days=7)).isoformat()
        resched_resp = client.post(
            "/api/visits/reschedule",
            json={
                "visit_id": visit.id,
                "new_scheduled_time": future_time,
                "reason": "Rescheduled for weekend visit",
            },
        )
        assert resched_resp.status_code == 200
        assert resched_resp.json()["status"] == "rescheduled"

        # Test past date returns 400 Bad Request
        past_resp = client.post(
            "/api/visits/reschedule",
            json={
                "visit_id": visit.id,
                "new_scheduled_time": "2020-01-01T10:00:00Z",
                "reason": "Invalid past time",
            },
        )
        assert past_resp.status_code == 400
        assert "future" in past_resp.json()["detail"].lower()

        # Test nonexistent visit returns 404 Not Found
        missing_resp = client.post(
            "/api/visits/reschedule",
            json={
                "visit_id": "nonexistent-visit-id",
                "new_scheduled_time": "2026-10-18T15:00:00Z",
            },
        )
        assert missing_resp.status_code == 404

    def test_system_diagnostics_endpoint(self, client_with_db):
        """Test the system diagnostics endpoint returns status of all 7 agents and system state."""
        client, _ = client_with_db
        headers = _login_headers(client, "admin@stayops.ai", "Admin@123")
        resp = client.get("/api/health/diagnostics", headers=headers)
        assert resp.status_code == 200
        data = resp.json()
        assert data["status"] == "operational"
        assert data["agent_bus"]["registered_agents_count"] == 7
        assert "subsystem_resilience" in data
        assert data["system_state"]["total_inventory_beds"] > 0

    def test_financial_forecast_and_complaints_endpoints(self, client_with_db):
        """Test financial forecast, late fees, complaints and vacancy API endpoints."""
        client, session = client_with_db

        # Test financial forecast
        fc_resp = client.get("/api/financials/forecast")
        assert fc_resp.status_code == 200
        assert fc_resp.json()["contracted_monthly_revenue"] > 0

        # Test vacancy downtime loss
        vc_resp = client.get("/api/vacancy/downtime-loss?days=30")
        assert vc_resp.status_code == 200
        assert vc_resp.json()["projected_downtime_loss"] > 0

        # Test relist queue
        rq_resp = client.get("/api/vacancy/relist-queue?limit=3")
        assert rq_resp.status_code == 200
        assert len(rq_resp.json()) <= 3

        # Test complaint registration
        comp_resp = client.post(
            "/api/complaints",
            json={"description": "Emergency: short circuit sparking in corridor", "category": "Electrical"},
        )
        assert comp_resp.status_code == 200
        assert comp_resp.json()["priority"] == "P1-Urgent"

    def test_user_profile_update_endpoint(self, client_with_db):
        """Test user profile update endpoint handles name, new email, and phone properly."""
        client, session = client_with_db
        headers = _login_headers(client, "resident@stayops.ai", "Resident@123")

        # 1. Update resident profile
        update_resp = client.put(
            "/api/users/resident@stayops.ai/profile",
            json={
                "full_name": "Resident Updated Name",
                "email": "new.resident.email@stayops.ai",
                "phone": "+919999888877",
                "password": "newsecretpassword123",
            },
            headers=headers,
        )
        assert update_resp.status_code == 200
        data = update_resp.json()
        assert data["email"] == "new.resident.email@stayops.ai"
        assert data["full_name"] == "Resident Updated Name"
        assert data["phone"] == "+919999888877"

        # Verify in database
        from backend.app.models.user import User
        user = session.query(User).filter(User.email == "new.resident.email@stayops.ai").first()
        assert user is not None
        assert user.full_name == "Resident Updated Name"
        assert user.phone == "+919999888877"

        # Verify sync with Tenant table
        tenant = session.query(Tenant).filter(Tenant.email == "new.resident.email@stayops.ai").first()
        assert tenant is not None
        assert tenant.full_name == "Resident Updated Name"

        # 2. Test duplicate email collision rejection
        dup_resp = client.put(
            "/api/users/new.resident.email@stayops.ai/profile",
            json={"email": "admin@stayops.ai"},
            headers=headers,
        )
        assert dup_resp.status_code == 400
        assert "already in use" in dup_resp.json()["detail"]


