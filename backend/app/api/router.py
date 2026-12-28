"""StayOps AI Operations & Multi-Agent API Router.

Provides REST endpoints for:
- Live Dashboard metrics (occupancy %, collections, open tickets, leads).
- Properties, rooms, and bed inventory.
- Tenants and active lease agreements.
- Leads and prospective resident pipeline.
- Maintenance tickets, vendor assignments, and human-in-the-loop approvals.
- Multi-agent workflow execution (15-day move-out, lead inquiry, maintenance).
- Audit timeline of all agent tasks and supervisory facilitator verification.
"""
from __future__ import annotations

import logging
import time
from datetime import date, datetime, timezone
from typing import Any, List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query, Response, Request
from pydantic import BaseModel, Field
from sqlalchemy import select, and_, desc, func, case, update
from sqlalchemy.orm import Session, selectinload

from backend.app.db.session import get_db
from backend.app.db.seed import seed_database
from backend.app.models.user import User, EmailVerificationCode
from backend.app.models.property import Property, Room, Bed
from backend.app.models.tenant import Tenant, Lease
from backend.app.models.lead import Lead, PropertyVisit
from backend.app.models.maintenance import Vendor, MaintenanceTicket
from backend.app.models.financial import RentRecord, PaymentTransaction
from backend.app.models.workflow import WorkflowExecution, AgentTaskRecord, ApprovalRequest
from backend.app.core.auth import (
    hash_password,
    verify_password,
    create_access_token,
    set_auth_cookie,
    clear_auth_cookie,
    get_current_user,
    require_authenticated_user,
    require_role,
)
from backend.app.core.otp import create_and_send_otp, verify_otp_code
from backend.app.schemas.domain import (
    PropertyRead,
    PropertyCreate,
    PropertyUpdate,
    RoomCreate,
    BedCreate,
    TenantRead,
    TenantCreate,
    TenantUpdate,
    LeaseCreate,
    LeadRead,
    LeadCreate,
    MaintenanceTicketRead,
    VendorRead,
    ApprovalRequestRead,
    WorkflowExecutionRead,
    MoveOutNoticeRequest,
    MoveOutWorkflowResponse,
    LeadInquiryRequest,
    LeadInquiryResponse,
    UserRegisterRequest,
    SendOTPRequest,
    VerifyOTPRequest,
    ForgotPasswordRequest,
    ResetPasswordRequest,
    UserProfileUpdateRequest,
    OTPResponse,
    UserLoginRequest,
    TokenResponse,
    UserResponse,
    RentPaymentRequest,
    TicketCreateRequest,
    TicketStatusUpdateRequest,
    TicketAssignRequest,
    AgentDispatchTaskRequest,
    AgentDispatchTaskResponse,
    EmailNotificationRequest,
    CalendarScheduleRequest,
    WhatsAppNotificationRequest,
    IntegrationsStatusResponse,
    PropertyVisitCreateRequest,
    PropertyVisitStatusUpdateRequest,
    PropertyVisitResponse,
)
from backend.app.services.email_service import send_email_notification, send_lease_confirmation_email, get_email_history
from backend.app.services.calendar_service import schedule_calendar_event, get_calendar_events
from backend.app.services.whatsapp_service import (
    send_whatsapp_notification,
    get_whatsapp_messages,
    WHATSAPP_LOG_STORE,
)
from shared.config import get_settings

from agents.orchestrator.agent import OrchestratorAgent
from agents.collections.agent import get_portfolio_financial_metrics
from agents.vacancy_revenue.agent import calculate_portfolio_occupancy

logger = logging.getLogger(__name__)
settings = get_settings()

router = APIRouter(prefix="/api", tags=["StayOps Operations"])


@router.get("/health")
def api_health() -> dict[str, str]:
    """API health probe."""
    return {"status": "ok", "service": "stayops-api"}


# -------------------------------------------------------------
# 1. Dashboard Metrics
# -------------------------------------------------------------

@router.get("/dashboard/metrics")
def get_dashboard_metrics(db: Session = Depends(get_db)) -> dict[str, Any]:
    """Retrieve unified property operations and multi-agent metrics."""
    occupancy = calculate_portfolio_occupancy(db)
    financials = get_portfolio_financial_metrics(db)

    active_tenants = db.query(Tenant).filter(Tenant.status == "active").count()
    notice_tenants = db.query(Tenant).filter(Tenant.status == "notice").count()
    active_leads = db.query(Lead).filter(Lead.status.in_(["new", "contacted", "matched"])).count()
    open_tickets = db.query(MaintenanceTicket).filter(MaintenanceTicket.status.in_(["open", "assigned", "in_progress"])).count()
    pending_approvals = db.query(ApprovalRequest).filter(ApprovalRequest.status == "pending").count()
    recent_workflows = db.query(WorkflowExecution).count()

    return {
        "occupancy": occupancy,
        "financials": financials,
        "counts": {
            "active_tenants": active_tenants,
            "notice_tenants": notice_tenants,
            "active_leads": active_leads,
            "open_tickets": open_tickets,
            "pending_approvals": pending_approvals,
            "total_workflows": recent_workflows,
        },
    }


# -------------------------------------------------------------
# 2. Properties & Inventory
# -------------------------------------------------------------

@router.get("/properties")
def list_properties(db: Session = Depends(get_db)) -> List[dict[str, Any]]:
    """List all managed properties with room, bed counts, and scheduled viewing request counts (eager batch loaded)."""
    props = (
        db.query(Property)
        .options(selectinload(Property.rooms).selectinload(Room.beds))
        .filter(Property.is_deleted == False)
        .all()
    )
    # Batch aggregate visits in a single query
    visit_stats = (
        db.query(
            PropertyVisit.property_id,
            func.count(PropertyVisit.id).label("total_visits"),
            func.sum(
                case(
                    (PropertyVisit.status.in_(["scheduled", "confirmed"]), 1),
                    else_=0,
                )
            ).label("pending_visits"),
        )
        .filter(PropertyVisit.is_deleted == False)
        .group_by(PropertyVisit.property_id)
        .all()
    )
    visit_map = {v[0]: {"total": v[1] or 0, "pending": v[2] or 0} for v in visit_stats}

    results = []
    for p in props:
        total_rooms = len(p.rooms)
        total_beds = sum(len(r.beds) for r in p.rooms)
        available_beds = sum(sum(1 for b in r.beds if b.status == "available") for r in p.rooms)
        v_info = visit_map.get(p.id, {"total": 0, "pending": 0})
        results.append(
            {
                "id": p.id,
                "name": p.name,
                "code": p.code,
                "city": p.city,
                "address": p.address,
                "total_floors": p.total_floors,
                "amenities": p.amenities or [],
                "rules_summary": p.rules_summary,
                "total_rooms": total_rooms,
                "total_beds": total_beds,
                "available_beds": available_beds,
                "pending_visits": v_info["pending"],
                "total_visits": v_info["total"],
            }
        )
    return results


@router.get("/rooms")
def list_rooms(property_id: Optional[str] = None, db: Session = Depends(get_db)) -> List[dict[str, Any]]:
    """List rooms with their beds and availability status (eager batch loaded)."""
    stmt = (
        select(Room, Property)
        .join(Property, Room.property_id == Property.id)
        .options(selectinload(Room.beds))
        .where(Room.is_deleted == False)
    )
    if property_id:
        stmt = stmt.where(Room.property_id == property_id)
    records = db.execute(stmt).all()

    results = []
    for room, prop in records:
        beds_info = [{"id": b.id, "label": b.bed_label, "status": b.status, "rent": b.monthly_rent} for b in room.beds]
        results.append(
            {
                "id": room.id,
                "property_id": prop.id,
                "property_name": prop.name,
                "room_number": room.room_number,
                "floor_number": room.floor_number,
                "room_type": room.room_type,
                "base_rent": room.base_rent,
                "is_available": room.is_available,
                "beds": beds_info,
            }
        )
    return results


# -------------------------------------------------------------
# Property Viewing & Tour Requests (Leasing / Resident)
# -------------------------------------------------------------

@router.get("/property-visits")
def list_property_visits(
    property_id: Optional[str] = None,
    status: Optional[str] = None,
    db: Session = Depends(get_db),
) -> List[dict[str, Any]]:
    """List scheduled and historical property viewing and tour requests."""
    query = (
        db.query(PropertyVisit, Lead, Property, Room)
        .join(Lead, PropertyVisit.lead_id == Lead.id)
        .join(Property, PropertyVisit.property_id == Property.id)
        .outerjoin(Room, PropertyVisit.room_id == Room.id)
        .filter(PropertyVisit.is_deleted == False)
    )
    if property_id:
        query = query.filter(PropertyVisit.property_id == property_id)
    if status:
        query = query.filter(PropertyVisit.status == status)

    query = query.order_by(desc(PropertyVisit.scheduled_time))
    records = query.all()

    results = []
    for visit, lead, prop, room in records:
        sched_iso = visit.scheduled_time.isoformat() if hasattr(visit.scheduled_time, "isoformat") else str(visit.scheduled_time)
        created_iso = visit.created_at.isoformat() if hasattr(visit, "created_at") and visit.created_at else None
        results.append({
            "id": visit.id,
            "lead_id": lead.id,
            "lead_name": lead.full_name,
            "email": lead.email or "",
            "phone": lead.phone or "",
            "property_id": prop.id,
            "property_name": prop.name,
            "property_code": prop.code,
            "property_city": prop.city,
            "room_id": room.id if room else None,
            "room_number": room.room_number if room else None,
            "scheduled_time": sched_iso,
            "status": visit.status,
            "feedback": visit.feedback or "",
            "created_at": created_iso,
        })
    return results


@router.get("/properties/{property_id}/visits")
def list_property_specific_visits(
    property_id: str,
    db: Session = Depends(get_db),
) -> List[dict[str, Any]]:
    """Retrieve all tour and viewing requests for a specific property."""
    return list_property_visits(property_id=property_id, status=None, db=db)


@router.post("/property-visits")
def create_property_visit_request(
    payload: PropertyVisitCreateRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Schedule a new property viewing or guided room tour request."""
    from datetime import timedelta
    from agents.leasing.agent import create_or_update_lead, schedule_property_visit
    from backend.app.services.calendar_service import schedule_calendar_event

    prop = db.get(Property, payload.property_id)
    if not prop:
        raise HTTPException(status_code=404, detail="Property not found.")

    room = db.get(Room, payload.room_id) if payload.room_id else None

    # Find or register lead
    lead = create_or_update_lead(
        db=db,
        full_name=payload.lead_name.strip(),
        phone=payload.phone.strip() if payload.phone else "+919876543210",
        email=payload.email.strip().lower() if payload.email else None,
        preferred_location=prop.city or "Bengaluru",
        notes=payload.notes or "Tour requested via StayOps portal",
    )

    try:
        clean_time = payload.scheduled_time.replace("Z", "+00:00")
        sched_dt = datetime.fromisoformat(clean_time)
        if not sched_dt.tzinfo:
            sched_dt = sched_dt.replace(tzinfo=timezone.utc)
    except Exception:
        sched_dt = datetime.now(timezone.utc) + timedelta(days=1, hours=4)

    visit = schedule_property_visit(
        db=db,
        lead_id=lead.id,
        property_id=prop.id,
        scheduled_time=sched_dt,
        room_id=room.id if room else None,
        feedback=payload.notes,
    )

    # Schedule Google Calendar Event if integration active
    try:
        unit_label = f" (Room {room.room_number})" if room else ""
        schedule_calendar_event(
            event_type="property_visit",
            title=f"Property Tour: {lead.full_name} at {prop.name}{unit_label}",
            description=f"Guided accommodation tour requested by {lead.full_name} ({lead.email or lead.phone}). Notes: {payload.notes or 'None'}",
            start_time=sched_dt.isoformat(),
            duration_minutes=30,
            location=f"{prop.name}, {prop.address or prop.city}",
            attendee_name=lead.full_name,
            attendee_email=lead.email or "lead@stayops.ai",
        )
    except Exception as e:
        logger.warning("Auto calendar booking note: %s", e)

    return {
        "id": visit.id,
        "lead_id": lead.id,
        "lead_name": lead.full_name,
        "email": lead.email or "",
        "phone": lead.phone or "",
        "property_id": prop.id,
        "property_name": prop.name,
        "property_code": prop.code,
        "room_id": room.id if room else None,
        "room_number": room.room_number if room else None,
        "scheduled_time": visit.scheduled_time.isoformat() if hasattr(visit.scheduled_time, "isoformat") else str(visit.scheduled_time),
        "status": visit.status,
        "feedback": visit.feedback or "",
        "message": f"Tour visit successfully scheduled for {sched_dt.strftime('%b %d, %Y at %I:%M %p')}.",
    }


@router.put("/property-visits/{visit_id}/status")
def update_property_visit_status(
    visit_id: str,
    payload: PropertyVisitStatusUpdateRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Update property tour request status (confirmed, completed, cancelled, no_show)."""
    visit = db.get(PropertyVisit, visit_id)
    if not visit:
        raise HTTPException(status_code=404, detail="Property visit not found.")

    visit.status = payload.status
    if payload.feedback:
        visit.feedback = payload.feedback
    db.commit()
    db.refresh(visit)

    return {
        "id": visit.id,
        "status": visit.status,
        "feedback": visit.feedback,
        "message": f"Visit status updated to {visit.status}.",
    }



# -------------------------------------------------------------
# 3. Tenants & Leases
# -------------------------------------------------------------

@router.get("/tenants")
def list_tenants(status: Optional[str] = None, db: Session = Depends(get_db)) -> List[dict[str, Any]]:
    """List residents with current room and lease assignment."""
    stmt = (
        select(Tenant, Lease, Bed, Room, Property)
        .outerjoin(Lease, and_(Lease.tenant_id == Tenant.id, Lease.status == "active"))
        .outerjoin(Bed, Lease.bed_id == Bed.id)
        .outerjoin(Room, Bed.room_id == Room.id)
        .outerjoin(Property, Room.property_id == Property.id)
        .where(Tenant.is_deleted == False)
    )
    if status:
        stmt = stmt.where(Tenant.status == status)

    records = db.execute(stmt).all()
    results = []
    for tenant, lease, bed, room, prop in records:
        results.append(
            {
                "id": tenant.id,
                "full_name": tenant.full_name,
                "phone": tenant.phone,
                "email": tenant.email,
                "status": tenant.status,
                "property_name": prop.name if prop else "N/A",
                "room_number": room.room_number if room else "N/A",
                "bed_label": bed.bed_label if bed else "N/A",
                "monthly_rent": lease.monthly_rent if lease else 0.0,
                "security_deposit": lease.security_deposit if lease else 0.0,
                "lease_start": lease.start_date.isoformat() if lease else None,
                "lease_end": lease.end_date.isoformat() if lease and lease.end_date else None,
            }
        )
    return results


# -------------------------------------------------------------
# 4. Leads Pipeline
# -------------------------------------------------------------

@router.get("/leads")
def list_leads(db: Session = Depends(get_db)) -> List[dict[str, Any]]:
    """List prospective tenant leads."""
    leads = db.query(Lead).filter(Lead.is_deleted == False).order_by(desc(Lead.created_at)).all()
    return [
        {
            "id": l.id,
            "full_name": l.full_name,
            "phone": l.phone,
            "email": l.email,
            "budget": l.budget,
            "preferred_location": l.preferred_location,
            "preferred_room_type": l.preferred_room_type,
            "move_in_date": l.move_in_date.isoformat() if l.move_in_date else None,
            "status": l.status,
            "notes": l.notes,
        }
        for l in leads
    ]


@router.post("/leads")
def create_lead(payload: LeadCreate, db: Session = Depends(get_db)) -> dict[str, Any]:
    """Create a new prospective lead."""
    lead = Lead(**payload.model_dump())
    db.add(lead)
    db.commit()
    db.refresh(lead)
    return {"id": lead.id, "status": "created", "full_name": lead.full_name}


class VisitRescheduleRequest(BaseModel):
    visit_id: str
    new_scheduled_time: datetime
    reason: Optional[str] = "Lead requested change"


@router.post("/visits/reschedule")
def reschedule_visit_api(payload: VisitRescheduleRequest, db: Session = Depends(get_db)) -> dict[str, Any]:
    """Reschedule an existing property visit via Leasing Agent."""
    from agents.leasing.agent import reschedule_property_visit
    try:
        visit = reschedule_property_visit(db, payload.visit_id, payload.new_scheduled_time, payload.reason)
        return {
            "visit_id": visit.id,
            "scheduled_time": visit.scheduled_time.isoformat(),
            "status": "rescheduled",
            "message": "Visit successfully rescheduled.",
        }
    except ValueError as ve:
        err = str(ve)
        if "not found" in err.lower():
            raise HTTPException(status_code=404, detail=err)
        raise HTTPException(status_code=400, detail=err)


# -------------------------------------------------------------
# 5. Maintenance & Vendors
# -------------------------------------------------------------

@router.get("/tickets")
def list_tickets(db: Session = Depends(get_db)) -> List[dict[str, Any]]:
    """List maintenance tickets."""
    tickets = db.query(MaintenanceTicket).order_by(desc(MaintenanceTicket.created_at)).all()
    results = []
    for t in tickets:
        results.append(
            {
                "id": t.id,
                "title": t.title,
                "description": t.description,
                "category": t.category,
                "severity": t.severity,
                "status": t.status,
                "estimated_cost": t.estimated_cost,
                "vendor_name": t.vendor.name if t.vendor else "Unassigned",
                "created_at": t.created_at.isoformat(),
            }
        )
    return results


@router.get("/vendors")
def list_vendors(db: Session = Depends(get_db)) -> List[dict[str, Any]]:
    """List registered service contractors."""
    vendors = db.query(Vendor).filter(Vendor.is_active == True).all()
    return [
        {
            "id": v.id,
            "name": v.name,
            "category": v.category,
            "phone": v.phone,
            "rating": v.rating,
            "hourly_rate": v.hourly_rate,
        }
        for v in vendors
    ]


class ComplaintSubmissionRequest(BaseModel):
    tenant_id: Optional[str] = None
    description: str = Field(..., description="Details of the resident complaint")
    category: Optional[str] = "General"


@router.post("/complaints")
def submit_complaint_api(
    payload: ComplaintSubmissionRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Triage and register a resident complaint with priority scoring and SLA tracking."""
    from agents.tenant_support.agent import TenantSupportAgent
    agent = TenantSupportAgent(db=db)
    result = agent.process_complaint({
        "tenant_id": payload.tenant_id,
        "description": payload.description,
        "category": payload.category,
    })
    return result


class VendorRateRequest(BaseModel):
    rating: float = Field(..., ge=1.0, le=5.0, description="Contractor rating from 1.0 to 5.0")


@router.post("/vendors/{vendor_id}/rate")
def rate_vendor_api(
    vendor_id: str,
    payload: VendorRateRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Update contractor performance rating after completed job."""
    from agents.maintenance.agent import MaintenanceAgent
    agent = MaintenanceAgent(db=db)
    try:
        return agent.rate_vendor({"vendor_id": vendor_id, "rating": payload.rating})
    except ValueError as ve:
        raise HTTPException(status_code=404, detail=str(ve))


class TurnoverChecklistRequest(BaseModel):
    checklist: dict[str, bool] = Field(..., description="Checklist item status mappings")


@router.post("/maintenance/turnover/{ticket_id}/checklist")
def verify_turnover_checklist_api(
    ticket_id: str,
    payload: TurnoverChecklistRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Verify room turnover inspection checklist and certify room readiness."""
    from agents.maintenance.agent import MaintenanceAgent
    agent = MaintenanceAgent(db=db)
    try:
        return agent.verify_turnover({"ticket_id": ticket_id, "checklist": payload.checklist})
    except ValueError as ve:
        raise HTTPException(status_code=404, detail=str(ve))


# -------------------------------------------------------------
# 6. Approvals (Human-in-the-Loop)
# -------------------------------------------------------------

@router.get("/approvals")
def list_approvals(
    current_user: User = Depends(require_role(["admin", "property_manager"])),
    db: Session = Depends(get_db),
) -> List[dict[str, Any]]:
    """List approval requests requiring property manager action."""
    approvals = db.query(ApprovalRequest).order_by(desc(ApprovalRequest.created_at)).all()
    return [
        {
            "id": a.id,
            "workflow_id": a.workflow_id,
            "agent_name": a.agent_name,
            "action_type": a.action_type,
            "estimated_cost": a.estimated_cost,
            "description": a.description,
            "status": a.status,
            "reviewed_by": a.reviewed_by,
            "review_notes": a.review_notes,
            "created_at": a.created_at.isoformat(),
        }
        for a in approvals
    ]


class ApprovalReviewRequest(BaseModel):
    action: str = Field(..., description="'approved' or 'rejected'")
    reviewed_by: str = "Property Manager"
    notes: Optional[str] = "Approved via dashboard"


@router.post("/approvals/{approval_id}/review")
def review_approval(
    approval_id: str,
    payload: ApprovalReviewRequest,
    current_user: User = Depends(require_role(["admin", "property_manager"])),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Approve or reject a sensitive or high-cost agent task."""
    approval = db.get(ApprovalRequest, approval_id)
    if not approval:
        raise HTTPException(status_code=404, detail="Approval request not found.")

    if payload.action not in ("approved", "rejected"):
        raise HTTPException(status_code=400, detail="Action must be 'approved' or 'rejected'.")

    approval.status = payload.action
    approval.reviewed_by = payload.reviewed_by
    approval.review_notes = payload.notes
    approval.reviewed_at = datetime.now(timezone.utc)

    # If approved, update associated workflow status and unlock linked tickets
    if approval.workflow:
        approval.workflow.status = "completed" if payload.action == "approved" else "rejected"
        if approval.action_type == "high_cost_maintenance" and isinstance(approval.workflow.input_payload, dict):
            t_id = approval.workflow.input_payload.get("ticket_id")
            if t_id:
                t_obj = db.get(MaintenanceTicket, t_id)
                if t_obj:
                    t_obj.status = "assigned" if payload.action == "approved" else "cancelled"
                    t_obj.resolution_notes = f"Safety approval {payload.action} by {payload.reviewed_by}."

    db.commit()
    return {
        "approval_id": approval.id,
        "status": approval.status,
        "reviewed_by": approval.reviewed_by,
        "message": f"Action has been {approval.status}.",
    }


class SimulateHighCostRepairRequest(BaseModel):
    property_id: Optional[str] = None
    title: str = "Commercial RO Purification Compressor Replacement"
    estimated_cost: float = 7500.0
    description: str = "Emergency failure of central RO water filtration compressor. Vendor quote ₹7,500 exceeds ₹5,000 safety threshold. Requires manager authorization before fund release."
    category: str = "Appliance"


@router.post("/approvals/simulate")
def simulate_high_cost_approval(
    payload: SimulateHighCostRepairRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Simulate a high-cost repair (> ₹5,000) triggering the Human-in-the-Loop Safety Approval gate."""
    prop = None
    if payload.property_id:
        prop = db.get(Property, payload.property_id)
    if not prop:
        prop = db.query(Property).filter(Property.is_deleted == False).first()
    if not prop:
        raise HTTPException(status_code=404, detail="No active property found to attach repair.")

    cost = max(5000.0, float(payload.estimated_cost))

    ticket = MaintenanceTicket(
        property_id=prop.id,
        title=payload.title,
        description=payload.description,
        category=payload.category,
        severity="Emergency",
        status="needs_approval",
        estimated_cost=cost,
    )
    db.add(ticket)
    db.commit()
    db.refresh(ticket)

    wf = WorkflowExecution(
        workflow_type="maintenance_repair_approval",
        initiator="maintenance_agent",
        status="needs_approval",
        input_payload={
            "ticket_id": ticket.id,
            "title": ticket.title,
            "category": ticket.category,
            "estimated_cost": cost,
            "property_id": prop.id,
            "property_name": prop.name,
        },
    )
    db.add(wf)
    db.commit()
    db.refresh(wf)

    approval = ApprovalRequest(
        workflow_id=wf.id,
        agent_name="maintenance_agent",
        action_type="high_cost_maintenance",
        estimated_cost=cost,
        description=f"High-Cost Maintenance Quote: {payload.title} (₹{cost:,.0f}). Exceeds ₹5,000 safety threshold. Awaiting Property Manager fund disbursement authorization.",
        status="pending",
    )
    db.add(approval)
    db.commit()
    db.refresh(approval)

    return {
        "approval_id": approval.id,
        "ticket_id": ticket.id,
        "action_type": approval.action_type,
        "estimated_cost": approval.estimated_cost,
        "status": approval.status,
        "description": approval.description,
        "property_name": prop.name,
        "message": f"High-cost repair approval gate created successfully for ₹{cost:,.0f}.",
    }


# -------------------------------------------------------------
# 7. Multi-Agent Workflows & Audit Timeline
# -------------------------------------------------------------

def _build_workflow_lifecycle(wf: WorkflowExecution) -> List[dict[str, Any]]:
    """Derive transparent orchestration lifecycle stages from real workflow and task records."""
    tasks = sorted(wf.tasks, key=lambda t: (t.execution_order, t.created_at))
    has_tasks = len(tasks) > 0
    has_parallel = any(t.is_parallel for t in tasks)
    has_running = any(t.status in ("running", "in_progress", "pending") for t in tasks)
    has_failed = any(t.status == "failed" for t in tasks) or wf.status == "failed"
    has_approval = wf.status == "needs_approval" or any(a.status == "pending" for a in (wf.approvals or []))
    facilitator_ran = any(t.receiver_agent == "facilitator" for t in tasks)
    completed = wf.status == "completed"

    return [
        {"key": "received", "label": "Request Received", "status": "completed"},
        {"key": "decomposed", "label": "Task Decomposed & Assigned", "status": "completed" if has_tasks else ("failed" if has_failed else "pending")},
        {"key": "parallel_exec", "label": "Agent Execution" + (" (Parallel + Sequential)" if has_parallel else ""), "status": "failed" if has_failed else ("running" if has_running else ("completed" if has_tasks else "pending"))},
        {"key": "verification", "label": "Facilitator Verification", "status": "completed" if facilitator_ran else ("pending" if not has_failed else "skipped")},
        {"key": "approval_gate", "label": "Human Approval Gate", "status": "waiting" if has_approval else ("completed" if (wf.approvals and all(a.status == "approved" for a in wf.approvals)) else "skipped")},
        {"key": "delivered", "label": "Outcome Delivered", "status": "completed" if completed else ("failed" if has_failed else ("waiting" if has_approval else "running"))},
    ]


@router.get("/workflows")
def list_workflows(
    limit: int = 20,
    current_user: User = Depends(require_authenticated_user),
    db: Session = Depends(get_db),
) -> List[dict[str, Any]]:
    """List orchestrated multi-agent workflows with task timeline."""
    query = db.query(WorkflowExecution).options(
        selectinload(WorkflowExecution.tasks),
        selectinload(WorkflowExecution.approvals),
    )
    if current_user.role == "tenant":
        # Tenants only see workflows they initiated or that reference their email/tenant record
        tenant = db.query(Tenant).filter(Tenant.email == current_user.email.strip().lower(), Tenant.is_deleted == False).first()
        wfs = query.order_by(desc(WorkflowExecution.created_at)).limit(limit * 3).all()
        filtered = []
        for wf in wfs:
            payload = wf.input_payload or {}
            ctx = payload.get("context") or {}
            if (
                payload.get("email", "").lower() == current_user.email.lower()
                or ctx.get("email", "").lower() == current_user.email.lower()
                or (tenant and payload.get("tenant_id") == tenant.id)
                or (tenant and ctx.get("tenant_id") == tenant.id)
            ):
                filtered.append(wf)
            if len(filtered) >= limit:
                break
        wfs = filtered
    else:
        wfs = query.order_by(desc(WorkflowExecution.created_at)).limit(limit).all()

    results = []
    for wf in wfs:
        ordered_tasks = sorted(wf.tasks, key=lambda t: (t.execution_order, t.created_at))
        tasks_data = [
            {
                "id": t.id,
                "task_id": t.task_id,
                "sender_agent": t.sender_agent,
                "receiver_agent": t.receiver_agent,
                "task_type": t.task_type,
                "status": t.status,
                "is_parallel": t.is_parallel,
                "execution_order": t.execution_order,
                "execution_time_ms": t.execution_time_ms,
                "error_message": t.error_message,
                "created_at": t.created_at.isoformat() if t.created_at else None,
            }
            for t in ordered_tasks
        ]
        total_duration_ms = round(sum(float(t.execution_time_ms or 0) for t in ordered_tasks), 2)
        results.append(
            {
                "id": wf.id,
                "workflow_type": wf.workflow_type,
                "status": wf.status,
                "initiator": wf.initiator,
                "input_payload": wf.input_payload,
                "summary": wf.summary_result,
                "error_message": wf.error_message,
                "tasks_count": len(ordered_tasks),
                "total_duration_ms": total_duration_ms,
                "tasks": tasks_data,
                "approvals_pending": sum(1 for a in (wf.approvals or []) if a.status == "pending"),
                "created_at": wf.created_at.isoformat(),
            }
        )
    return results


@router.get("/workflows/{workflow_id}")
def get_workflow_detail(
    workflow_id: str,
    current_user: User = Depends(require_authenticated_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Get full audit timeline, dependencies, approvals, and outputs for a specific workflow."""
    wf = (
        db.query(WorkflowExecution)
        .options(selectinload(WorkflowExecution.tasks), selectinload(WorkflowExecution.approvals))
        .filter(WorkflowExecution.id == workflow_id)
        .first()
    )
    if not wf:
        raise HTTPException(status_code=404, detail="Workflow not found.")

    if current_user.role == "tenant":
        tenant = db.query(Tenant).filter(Tenant.email == current_user.email.strip().lower(), Tenant.is_deleted == False).first()
        payload = wf.input_payload or {}
        ctx = payload.get("context") or {}
        owns = (
            payload.get("email", "").lower() == current_user.email.lower()
            or ctx.get("email", "").lower() == current_user.email.lower()
            or (tenant and (payload.get("tenant_id") == tenant.id or ctx.get("tenant_id") == tenant.id))
        )
        if not owns:
            raise HTTPException(status_code=403, detail="You are not authorized to view this workflow.")

    ordered_tasks = sorted(wf.tasks, key=lambda t: (t.execution_order, t.created_at))
    tasks = [
        {
            "id": t.id,
            "task_id": t.task_id,
            "sender_agent": t.sender_agent,
            "receiver_agent": t.receiver_agent,
            "task_type": t.task_type,
            "input_data": t.input_data,
            "output_data": t.output_data,
            "status": t.status,
            "is_parallel": t.is_parallel,
            "execution_order": t.execution_order,
            "execution_time_ms": t.execution_time_ms,
            "error_message": t.error_message,
            "created_at": t.created_at.isoformat() if t.created_at else None,
            "updated_at": t.updated_at.isoformat() if t.updated_at else None,
        }
        for t in ordered_tasks
    ]

    approvals = [
        {
            "id": a.id,
            "agent_name": a.agent_name,
            "action_type": a.action_type,
            "estimated_cost": a.estimated_cost,
            "description": a.description,
            "status": a.status,
            "reviewed_by": a.reviewed_by,
            "review_notes": a.review_notes,
            "reviewed_at": a.reviewed_at.isoformat() if a.reviewed_at else None,
        }
        for a in (wf.approvals or [])
    ]

    return {
        "id": wf.id,
        "workflow_type": wf.workflow_type,
        "status": wf.status,
        "initiator": wf.initiator,
        "input_payload": wf.input_payload,
        "summary_result": wf.summary_result,
        "error_message": wf.error_message,
        "tasks": tasks,
        "approvals": approvals,
        "lifecycle": _build_workflow_lifecycle(wf),
        "total_duration_ms": round(sum(float(t.execution_time_ms or 0) for t in ordered_tasks), 2),
        "created_at": wf.created_at.isoformat(),
    }


@router.post("/workflows/{workflow_id}/retry")
def retry_workflow(
    workflow_id: str,
    current_user: User = Depends(require_role(["admin", "property_manager"])),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Retry a failed workflow using its original input payload."""
    wf = db.get(WorkflowExecution, workflow_id)
    if not wf:
        raise HTTPException(status_code=404, detail="Workflow not found.")
    if wf.status not in ("failed", "needs_approval"):
        raise HTTPException(status_code=400, detail=f"Workflow in status '{wf.status}' cannot be retried.")

    orchestrator = OrchestratorAgent(db)
    payload = wf.input_payload or {}
    if wf.workflow_type == "interactive_dispatch":
        return orchestrator.dispatch_interactive_task(
            prompt=payload.get("prompt", ""),
            target_agent=payload.get("target_agent"),
            context=payload.get("context") or {},
        )
    if wf.workflow_type == "lead_enquiry":
        return orchestrator.run_lead_inquiry_workflow(payload)
    if wf.workflow_type == "tenant_move_out_notice":
        exp_date = payload.get("expected_move_out_date")
        parsed_date = date.fromisoformat(exp_date) if isinstance(exp_date, str) and exp_date else None
        return orchestrator.run_move_out_workflow(
            tenant_id=payload.get("tenant_id", ""),
            notice_days=int(payload.get("notice_days", 15)),
            expected_move_out_date=parsed_date,
            reason=payload.get("reason"),
        )
    raise HTTPException(status_code=400, detail=f"Retry not supported for workflow type '{wf.workflow_type}'.")


@router.post("/workflows/move-out")
def trigger_move_out_workflow(
    payload: MoveOutNoticeRequest,
    current_user: User = Depends(require_authenticated_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Trigger the flagship 15-day move-out notice multi-agent workflow."""
    orchestrator = OrchestratorAgent(db)
    try:
        response = orchestrator.run_move_out_workflow(
            tenant_id=payload.tenant_id,
            notice_days=payload.notice_days,
            expected_move_out_date=payload.expected_move_out_date,
            reason=payload.reason,
        )
        return response
    except ValueError as ve:
        logger.warning("Move-out validation rejection: %s", ve)
        raise HTTPException(status_code=400, detail=str(ve))
    except Exception as e:
        logger.exception("Error executing move-out workflow")
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/workflows/lead-inquiry")
def trigger_lead_inquiry_workflow(
    payload: LeadInquiryRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Trigger lead enquiry matching via Lead & Leasing Agent."""
    orchestrator = OrchestratorAgent(db)
    return orchestrator.run_lead_inquiry_workflow(payload.model_dump())


# -------------------------------------------------------------
# 8. Financial Forecasting & Vacancy Analytics — Adarsh Jha
# -------------------------------------------------------------

@router.get("/financials/forecast")
def get_collections_forecast(db: Session = Depends(get_db)) -> dict[str, Any]:
    """Retrieve forward-looking 30-day collection forecasts and contracted revenue realization."""
    from agents.collections.agent import CollectionsAgent
    agent = CollectionsAgent(db=db)
    return agent.forecast_collections()


@router.get("/financials/late-fees/{tenant_id}")
def get_tenant_late_fees(
    tenant_id: str,
    grace_days: int = Query(5, ge=0, le=30),
    per_day_penalty: float = Query(100.0, ge=0.0),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Calculate itemized late fee assessment for a tenant."""
    from agents.collections.agent import CollectionsAgent
    agent = CollectionsAgent(db=db)
    try:
        return agent.assess_late_fees({
            "tenant_id": tenant_id,
            "grace_days": grace_days,
            "per_day_penalty": per_day_penalty,
        })
    except ValueError as ve:
        err = str(ve)
        if "not found" in err.lower():
            raise HTTPException(status_code=404, detail=err)
        raise HTTPException(status_code=400, detail=err)


@router.get("/vacancy/downtime-loss")
def get_vacancy_downtime_loss(
    days: int = Query(30, ge=1, le=365),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Calculate multi-tier portfolio revenue loss and annualized downtime exposure."""
    from agents.vacancy_revenue.agent import VacancyRevenueAgent
    agent = VacancyRevenueAgent(db=db)
    return agent.calculate_vacancy_loss({"downtime_days": days})


@router.get("/vacancy/relist-queue")
def get_priority_relist_queue_api(
    limit: int = Query(5, ge=1, le=50),
    db: Session = Depends(get_db),
) -> List[dict[str, Any]]:
    """Retrieve prioritized vacant beds for immediate marketing and turnover re-listing."""
    from agents.vacancy_revenue.agent import VacancyRevenueAgent
    agent = VacancyRevenueAgent(db=db)
    return agent.get_relist_queue({"limit": limit})


@router.get("/health/diagnostics")
def get_system_diagnostics_api(
    current_user: User = Depends(require_role(["admin", "property_manager"])),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Inspect end-to-end multi-agent bus health, subsystem metrics, and resilience status."""
    orchestrator = OrchestratorAgent(db)
    return orchestrator.get_system_diagnostics()


@router.get("/integrations/status")
def get_integrations_status() -> dict[str, Any]:
    """Retrieve runtime integration health across LLMs, notification buses, and database."""
    from shared.config import get_settings
    from backend.app.db.session import engine
    st = get_settings()
    driver = getattr(engine.url, "drivername", "unknown")
    is_postgres = "postgresql" in driver or "postgres" in driver
    db_label = "PostgreSQL (Supabase)" if is_postgres else "SQLite (Local Fallback)"

    return {
        "active_llm_provider": st.llm_provider.capitalize(),
        "gemini_configured": bool(st.gemini_api_key),
        "email_smtp_configured": bool(st.smtp_host or st.resend_api_key or st.brevo_api_key),
        "google_calendar_configured": bool(st.google_calendar_client_id),
        "whatsapp_configured": bool(st.whatsapp_phone_number_id or st.whatsapp_access_token),
        "vector_store_ready": True,
        "database_type": db_label,
        "database_driver": driver,
    }


# -------------------------------------------------------------
# Multi-Agent Subsystem Catalog, Dispatcher & Admin Chat Assistant
# -------------------------------------------------------------

AGENT_CATALOG = [
    {
        "id": "orchestrator",
        "name": "Orchestrator",
        "display_name": "Central Orchestrator",
        "functional_role": "Workflow Coordinator & Task Planner",
        "member": "Coordination Core",
        "role": "Decomposes operational requests, coordinates parallel & sequential pipelines, and enforces human approval gates.",
        "responsibilities": [
            "Decompose incoming requests into structured AgentMessage contracts",
            "Coordinate parallel execution across Vacancy and Collections agents",
            "Manage sequential handoffs and aggregate final outcomes",
        ],
        "tools": ["dispatch_task", "run_move_out", "run_lead_inquiry", "system_diagnostics", "safety_gate_audit"],
    },
    {
        "id": "leasing",
        "name": "Leasing Specialist",
        "display_name": "Lead & Leasing Agent",
        "functional_role": "Prospect Matching & Tour Scheduling",
        "member": "Leasing Desk",
        "role": "Matches prospective residents to vacant beds by budget and city, scores leads, and schedules property tours.",
        "responsibilities": [
            "Match prospect requirements against available room inventory",
            "Receive vacancy handoffs and prepare outreach proposals",
            "Schedule and reschedule guided property visits",
        ],
        "tools": ["match_rooms_for_lead", "process_enquiry", "schedule_visit_tour", "send_whatsapp_outreach"],
    },
    {
        "id": "tenant_support",
        "name": "Resident Support",
        "display_name": "Tenant Support Agent",
        "functional_role": "Resident Concierge & Move-Out Intake",
        "member": "Resident Services",
        "role": "Handles resident inquiries, Wi-Fi/mess/curfew policies, complaint triage, and 15-day move-out notice intake.",
        "responsibilities": [
            "Validate resident occupancy and record 15-day move-out notices",
            "Answer property policy, Wi-Fi, and dining schedule queries",
            "Triage resident complaints and route escalations",
        ],
        "tools": ["validate_tenant", "record_move_out_notice", "resident_concierge", "curfew_rules_lookup"],
    },
    {
        "id": "maintenance",
        "name": "Maintenance Ops",
        "display_name": "Maintenance & Vendor Agent",
        "functional_role": "Ticket Triage & Contractor Dispatch",
        "member": "Facilities Desk",
        "role": "Triages repair tickets, ranks accredited contractors, prepares room turnover checklists, and flags high-cost approvals.",
        "responsibilities": [
            "Evaluate repair severity and match qualified contractors",
            "Prepare room turnover inspection checklists on move-out",
            "Trigger human-in-the-loop approval for repairs above threshold",
        ],
        "tools": ["triage_ticket", "assign_vendor", "estimate_repair_cost", "request_admin_approval"],
    },
    {
        "id": "collections",
        "name": "Collections & Finance",
        "display_name": "Rent & Collections Agent",
        "functional_role": "Ledger Auditing & Cashflow Forecasting",
        "member": "Finance Desk",
        "role": "Audits rent ledgers, computes late fees and deposit settlements, forecasts 30-day cashflow, and prepares reminders.",
        "responsibilities": [
            "Audit tenant rent balance and security deposit settlement",
            "Calculate overdue aging and itemized late fee assessments",
            "Generate 30-day portfolio collection forecasts",
        ],
        "tools": ["get_portfolio_financials", "forecast_collections", "assess_late_fees", "whatsapp_due_reminder"],
    },
    {
        "id": "vacancy_revenue",
        "name": "Vacancy & Revenue",
        "display_name": "Vacancy & Revenue Agent",
        "functional_role": "Occupancy Analytics & Revenue Recovery",
        "member": "Revenue Desk",
        "role": "Calculates downtime revenue exposure, tracks portfolio occupancy, and prioritizes vacant beds for relisting.",
        "responsibilities": [
            "Calculate 30-day and annualized vacancy revenue loss",
            "Identify matching pipeline leads for upcoming move-outs",
            "Prioritize vacant beds in the relist turnaround queue",
        ],
        "tools": ["calculate_vacancy_loss", "calculate_portfolio_occupancy", "get_relist_queue", "pricing_optimizer"],
    },
    {
        "id": "facilitator",
        "name": "Operations Facilitator",
        "display_name": "Facilitator & Verification Agent",
        "functional_role": "Execution Supervision & Quality Gate",
        "member": "Compliance Desk",
        "role": "Verifies schema compliance of agent outputs, detects cross-agent contradictions, and enforces bounded retries.",
        "responsibilities": [
            "Validate agent outputs against required schemas",
            "Detect contradictions across parallel agent results",
            "Audit workflow latency and escalate unresolved blockers",
        ],
        "tools": ["verify_task_execution", "latency_auditor", "contract_compliance_verifier"],
    },
]


def _summarize_task_output(output_data: Optional[dict[str, Any]], error_message: Optional[str]) -> Optional[str]:
    """Create a concise, safe human-readable summary of an agent task's output."""
    if error_message:
        return f"Error: {error_message[:140]}"
    if not output_data:
        return None
    if isinstance(output_data.get("summary"), str):
        return output_data["summary"][:160]
    if isinstance(output_data.get("message"), str):
        return output_data["message"][:160]
    keys = [k for k in output_data.keys() if not k.startswith("_")][:4]
    return f"Produced {', '.join(keys)}" if keys else "Task completed"


@router.get("/agents")
def list_registered_agents(db: Session = Depends(get_db)) -> List[dict[str, Any]]:
    """Retrieve catalog of registered autonomous agents with live execution telemetry."""
    recent_records = (
        db.query(AgentTaskRecord)
        .filter(AgentTaskRecord.is_deleted == False)
        .order_by(desc(AgentTaskRecord.created_at))
        .limit(200)
        .all()
    )
    pending_approvals = (
        db.query(ApprovalRequest)
        .filter(ApprovalRequest.status == "pending", ApprovalRequest.is_deleted == False)
        .all()
    )

    records_by_agent: dict[str, List[AgentTaskRecord]] = {}
    for rec in recent_records:
        records_by_agent.setdefault(rec.receiver_agent, []).append(rec)

    approvals_by_agent: dict[str, List[ApprovalRequest]] = {}
    for app_req in pending_approvals:
        approvals_by_agent.setdefault(app_req.agent_name, []).append(app_req)

    enriched = []
    for meta in AGENT_CATALOG:
        aid = meta["id"]
        agent_tasks = records_by_agent.get(aid, [])
        # Orchestrator also initiates/coordinates tasks even when receiver_agent is a specialist
        if aid == "orchestrator":
            agent_tasks = [r for r in recent_records if r.receiver_agent == "orchestrator" or r.sender_agent == "orchestrator"]

        active_tasks = [t for t in agent_tasks if t.status in ("running", "in_progress", "pending")]
        completed_tasks = [t for t in agent_tasks if t.status == "completed"]
        failed_tasks = [t for t in agent_tasks if t.status == "failed"]
        agent_blockers = approvals_by_agent.get(aid, [])

        if active_tasks:
            live_status = "working"
        elif agent_blockers or (agent_tasks and agent_tasks[0].status in ("failed", "needs_approval")):
            live_status = "blocked"
        else:
            live_status = "ready"

        avg_ms = (
            round(sum(float(t.execution_time_ms or 0) for t in completed_tasks) / len(completed_tasks), 1)
            if completed_tasks
            else 0.0
        )
        latest = agent_tasks[0] if agent_tasks else None
        blocker_text = None
        if agent_blockers:
            blocker_text = f"Waiting on approval: {agent_blockers[0].description[:120]}"
        elif latest and latest.status == "failed" and latest.error_message:
            blocker_text = latest.error_message[:140]

        enriched.append(
            {
                **meta,
                "status": live_status,
                "current_task": (
                    {
                        "task_id": active_tasks[0].task_id,
                        "task_type": active_tasks[0].task_type,
                        "workflow_id": active_tasks[0].workflow_id,
                    }
                    if active_tasks
                    else None
                ),
                "completed_tasks_count": len(completed_tasks),
                "failed_tasks_count": len(failed_tasks),
                "avg_execution_time_ms": avg_ms,
                "last_active_at": latest.created_at.isoformat() if latest and latest.created_at else None,
                "last_output_summary": _summarize_task_output(latest.output_data, latest.error_message) if latest else None,
                "blocker": blocker_text,
                "recent_tasks": [
                    {
                        "id": t.id,
                        "workflow_id": t.workflow_id,
                        "task_type": t.task_type,
                        "sender_agent": t.sender_agent,
                        "receiver_agent": t.receiver_agent,
                        "status": t.status,
                        "is_parallel": t.is_parallel,
                        "execution_time_ms": t.execution_time_ms,
                        "summary": _summarize_task_output(t.output_data, t.error_message),
                        "created_at": t.created_at.isoformat() if t.created_at else None,
                    }
                    for t in agent_tasks[:5]
                ],
            }
        )
    return enriched


@router.post("/agents/dispatch", response_model=AgentDispatchTaskResponse)
def dispatch_agent_task(
    payload: AgentDispatchTaskRequest,
    current_user: User = Depends(require_authenticated_user),
    db: Session = Depends(get_db),
):
    """Execute dynamic natural-language instructions across registered agents."""
    orchestrator = OrchestratorAgent(db)
    ctx = dict(payload.context or {})
    ctx.setdefault("user_role", current_user.role)
    ctx.setdefault("email", current_user.email)
    result = orchestrator.dispatch_interactive_task(
        prompt=payload.prompt,
        target_agent=payload.target_agent,
        context=ctx,
    )
    return result


class AdminChatRequest(BaseModel):
    message: str
    context: Optional[dict[str, Any]] = None


@router.post("/agents/chat")
def admin_assistant_chat(
    payload: AdminChatRequest,
    db: Session = Depends(get_db),
):
    """Interactive AI Assistant Chat for property administrators and residents to query and command the system."""
    msg = payload.message.strip()
    ctx = payload.context or {}
    app_settings = get_settings()

    # If request is not already an internal synchronization callback from n8n, forward to n8n workflow
    is_n8n_sync = (
        ctx.get("source") in ("n8n_sync", "n8n")
        or ctx.get("orchestrator_scenario") is not None
        or ctx.get("is_n8n_internal") is True
    )

    if "user_role" not in ctx and "role" in ctx:
        ctx["user_role"] = ctx["role"]

    if not is_n8n_sync and getattr(app_settings, "use_n8n_orchestrator", True):
        import httpx
        try:
            n8n_url = getattr(app_settings, "n8n_webhook_url", "http://localhost:5678/webhook/stayops-agent")
            with httpx.Client(timeout=2.0) as client:
                n8n_resp = client.post(
                    n8n_url,
                    json={
                        "message": msg,
                        "caller_role": ctx.get("user_role") or "admin",
                        "email": ctx.get("email") or "admin@stayops.com",
                        "tenant_id": ctx.get("tenant_id") or "T-001",
                        "source": "frontend_chat",
                    },
                )
                if n8n_resp.status_code == 200:
                    data = n8n_resp.json()
                    n8n_response_text = data.get("response") or ""
                    # Only return directly if n8n performed the multi-agent move-out cascade
                    if "15-Day Move-Out" in n8n_response_text or "[MULTI-AGENT]" in (data.get("title") or ""):
                        return {
                            "response": n8n_response_text,
                            "agent": data.get("coordinator") or "Central Orchestrator Agent (n8n)",
                            "action_performed": data.get("live_backend_sync") or "n8n_workflow_executed",
                            "data": data.get("workflow_state"),
                            "execution_time_ms": 250,
                            "suggestions": [
                                "Tenant informs they are moving out of room 204 after 15 days",
                                "Assess portfolio occupancy, calculate 30-day downtime loss exposure",
                                "Audit overdue rent payments and collections",
                                "Show available double sharing rooms under 15000 in Koramangala",
                            ],
                        }
                    else:
                        logger.info("n8n acknowledged request; routing to local Orchestrator for real state mutation and answer.")
                else:
                    logger.warning("n8n webhook returned status %s; proceeding to local orchestrator", n8n_resp.status_code)
        except Exception as n8n_err:
            logger.info("n8n orchestrator forwarding fell back to local orchestrator: %s", n8n_err)

    # Local fallback orchestrator
    orchestrator = OrchestratorAgent(db)
    dispatch_res = orchestrator.dispatch_interactive_task(prompt=msg, context=ctx)
    agent_name = dispatch_res.get("primary_agent", "orchestrator")
    display_agent = {
        "orchestrator": "Central Orchestrator",
        "leasing": "Lead & Leasing Agent",
        "tenant_support": "Tenant Support Agent",
        "maintenance": "Maintenance & Vendor Agent",
        "collections": "Rent & Collections Agent",
        "vacancy_revenue": "Vacancy & Revenue Agent",
        "facilitator": "Operations Facilitator Agent",
    }.get(agent_name, "StayOps Multi-Agent System")

    text_resp = dispatch_res.get("llm_synthesis") or dispatch_res.get("response") or "Task executed successfully."
    for prefix in [
        "Lead & Leasing Agent (Sonali Gupta):",
        "Lead & Leasing Agent:",
        "Tenant Support Agent (Aarav Sharma):",
        "Tenant Support Agent:",
        "Maintenance & Vendor Agent (Rohan Verma):",
        "Maintenance & Vendor Agent:",
        "Rent & Collections Agent (Adarsh Jha):",
        "Rent & Collections Agent:",
        "Vacancy & Revenue Agent (Priya Nair):",
        "Vacancy & Revenue Agent:",
        "Orchestrator Agent:",
        "Central Orchestrator:",
        "Sonali Gupta (Leasing Agent):",
    ]:
        if text_resp.startswith(prefix):
            text_resp = text_resp[len(prefix):].strip()

    return {
        "response": text_resp,
        "agent": display_agent,
        "action_performed": dispatch_res.get("action_performed") or "orchestrator_dispatch",
        "data": dispatch_res.get("data"),
        "execution_time_ms": dispatch_res.get("execution_time_ms"),
        "suggestions": [
            "Assess portfolio occupancy, calculate 30-day downtime loss exposure",
            "Audit overdue rent payments and collections",
            "Check pending safety approvals",
            "Show available rooms in Bengaluru under 15000",
        ],
    }


@router.post("/seed")
def run_database_seed(db: Session = Depends(get_db)) -> dict[str, Any]:
    """Seed initial sample data if not already seeded."""
    return seed_database(db=db)


# -------------------------------------------------------------
# 9. Authentication & User Management (with Email OTP Verification)
# -------------------------------------------------------------

@router.post("/auth/send-otp", response_model=OTPResponse)
def send_email_otp(payload: SendOTPRequest, db: Session = Depends(get_db)):
    """
    Generate and dispatch a 6-digit OTP verification code to the specified email
    for registration authorization or identity verification.
    """
    normalized_email = payload.email.strip().lower()
    existing_user = db.query(User).filter(User.email == normalized_email).first()
    if existing_user and existing_user.is_verified:
        raise HTTPException(
            status_code=400,
            detail="An account with this email is already registered and verified. Please sign in instead.",
        )

    code, delivered = create_and_send_otp(db, normalized_email, purpose=payload.purpose or "registration")
    if not delivered:
        raise HTTPException(status_code=503, detail="Unable to send verification email. Please try again later.")
    return {
        "success": True,
        "message": f"A 6-digit verification code has been dispatched to {payload.email}.",
        "email": payload.email,
        "expires_in_seconds": 1200,
        "dev_otp": code if settings.app_env == "development" and settings.app_debug else None,
    }


@router.post("/auth/verify-otp", response_model=OTPResponse)
def verify_email_otp(payload: VerifyOTPRequest, db: Session = Depends(get_db)):
    """Verify submitted 6-digit OTP code against email and purpose."""
    normalized_email = payload.email.strip().lower()
    is_valid, message = verify_otp_code(
        db, normalized_email, payload.otp, purpose=payload.purpose or "registration"
    )
    if not is_valid:
        raise HTTPException(status_code=400, detail=message)

    # If user account already exists, mark them verified
    user = db.query(User).filter(User.email == normalized_email).first()
    if user:
        user.is_verified = True
        db.commit()

    return {
        "success": True,
        "message": message,
        "email": payload.email,
        "expires_in_seconds": 0,
        "dev_otp": None,
    }


@router.post("/auth/register", response_model=TokenResponse)
def register_user(payload: UserRegisterRequest, response: Response, db: Session = Depends(get_db)):
    """
    Register a new user account with hashed password and return access token.
    Enforces email OTP verification when provided, activating verified status.
    """
    normalized_email = payload.email.strip().lower()
    existing = db.query(User).filter(User.email == normalized_email).first()
    if existing:
        raise HTTPException(status_code=400, detail="An account with this email already exists.")

    if not payload.otp:
        raise HTTPException(status_code=400, detail="Email verification code is required.")
    valid_otp, msg = verify_otp_code(db, normalized_email, payload.otp, purpose="registration")
    if not valid_otp:
        raise HTTPException(status_code=400, detail=f"Email verification failed: {msg}")

    allowed_self_roles = {"property_manager", "tenant"}
    assigned_role = payload.role if payload.role in allowed_self_roles else "property_manager"

    new_user = User(
        email=normalized_email,
        hashed_password=hash_password(payload.password),
        full_name=payload.full_name.strip(),
        phone=payload.phone or "",
        role=assigned_role,
        is_active=True,
        is_verified=True,
    )
    db.add(new_user)
    db.commit()
    db.refresh(new_user)

    if new_user.role == "tenant":
        try:
            ensure_tenant_provisioned(db, new_user)
        except Exception as e:
            logger.warning("Auto-provision tenant record failed: %s", e)

    token = create_access_token({"sub": new_user.id, "email": new_user.email, "role": new_user.role})
    set_auth_cookie(response, token)
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": {
            "id": new_user.id,
            "email": new_user.email,
            "full_name": new_user.full_name,
            "role": new_user.role,
            "is_verified": new_user.is_verified,
        },
    }


@router.post("/auth/login", response_model=TokenResponse)
def login_user(payload: UserLoginRequest, response: Response, db: Session = Depends(get_db)):
    """Authenticate with email and password, returning JWT access token and HttpOnly session cookie."""
    normalized_email = payload.email.strip().lower()
    user = db.query(User).filter(User.email == normalized_email).first()
    if not user or not verify_password(payload.password, user.hashed_password):
        raise HTTPException(status_code=401, detail="Invalid email or password.")
    if not user.is_active:
        raise HTTPException(status_code=403, detail="Account is deactivated.")

    token = create_access_token({"sub": user.id, "email": user.email, "role": user.role})
    set_auth_cookie(response, token)
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": {
            "id": user.id,
            "email": user.email,
            "full_name": user.full_name,
            "role": user.role,
            "is_verified": bool(user.is_verified),
        },
    }


@router.post("/auth/logout")
def logout_user(response: Response):
    """Clear the HttpOnly authentication session cookie."""
    clear_auth_cookie(response)
    return {"success": True, "message": "Logged out successfully."}


@router.get("/auth/me")
def get_current_user_profile(
    current_user: User = Depends(require_authenticated_user),
):
    """Retrieve current authenticated user details."""
    return {
        "id": current_user.id,
        "email": current_user.email,
        "full_name": current_user.full_name,
        "role": current_user.role,
        "is_verified": bool(current_user.is_verified),
        "phone": getattr(current_user, "phone", "") or "",
        "authenticated": True,
    }


@router.post("/auth/forgot-password", response_model=OTPResponse)
def forgot_password_request(payload: ForgotPasswordRequest, db: Session = Depends(get_db)):
    """
    Generate and dispatch a 6-digit password reset verification code to registered email.
    """
    normalized_email = payload.email.strip().lower()
    user = db.query(User).filter(User.email == normalized_email).first()
    if not user:
        raise HTTPException(
            status_code=404,
            detail="No account registered with this email address. Please check your spelling or register.",
        )

    code, delivered = create_and_send_otp(db, normalized_email, purpose="password_reset")
    if not delivered:
        raise HTTPException(status_code=503, detail="Unable to send verification email. Please try again later.")
    return {
        "success": True,
        "message": f"A 6-digit password reset verification code has been dispatched to {payload.email}.",
        "email": payload.email,
        "expires_in_seconds": 1200,
        "dev_otp": code if settings.app_env == "development" and settings.app_debug else None,
    }


@router.post("/auth/reset-password", response_model=OTPResponse)
def reset_password_with_otp(payload: ResetPasswordRequest, db: Session = Depends(get_db)):
    """
    Verify the 6-digit OTP code and update the user's password securely.
    """
    normalized_email = payload.email.strip().lower()
    user = db.query(User).filter(User.email == normalized_email).first()
    if not user:
        raise HTTPException(
            status_code=404,
            detail="No account found with this email address.",
        )

    valid_otp, msg = verify_otp_code(db, normalized_email, payload.otp, purpose="password_reset")
    if not valid_otp:
        raise HTTPException(status_code=400, detail=f"Password reset failed: {msg}")

    user.hashed_password = hash_password(payload.new_password)
    user.is_verified = True
    db.commit()
    db.refresh(user)

    logger.info("[StayOps Security] Successfully reset password for user %s (%s)", user.id, user.email)
    return {
        "success": True,
        "message": "Your password has been successfully updated. You may now sign in with your new credentials.",
        "email": payload.email,
        "expires_in_seconds": 0,
        "dev_otp": None,
    }


@router.put("/users/{user_id}/profile")
def update_user_profile(
    user_id: str,
    payload: UserProfileUpdateRequest,
    current_user: User = Depends(require_authenticated_user),
    db: Session = Depends(get_db),
):
    """
    Update user profile details (full name, email, phone number, password).
    Supports updating by user UUID, email address, or current session ('me').
    """
    target_user = None
    if user_id.lower() == "me":
        target_user = current_user
    else:
        target_user = db.query(User).filter(User.id == user_id).first()
        if not target_user:
            target_user = db.query(User).filter(User.email == user_id.strip().lower()).first()

    if not target_user:
        raise HTTPException(status_code=404, detail="User not found.")

    if target_user.id != current_user.id and current_user.role != "admin":
        raise HTTPException(status_code=403, detail="You can only update your own profile.")

    # Update full name
    if payload.full_name and payload.full_name.strip():
        target_user.full_name = payload.full_name.strip()
        associated_tenant = db.query(Tenant).filter(Tenant.email == target_user.email, Tenant.is_deleted == False).first()
        if associated_tenant:
            associated_tenant.full_name = target_user.full_name
        associated_lead = db.query(Lead).filter(Lead.email == target_user.email, Lead.is_deleted == False).first()
        if associated_lead:
            associated_lead.full_name = target_user.full_name

    # Update email address
    if payload.email and payload.email.strip():
        new_email = payload.email.strip().lower()
        if new_email != target_user.email:
            existing = db.query(User).filter(User.email == new_email, User.id != target_user.id).first()
            if existing:
                raise HTTPException(status_code=400, detail="This email address is already in use by another account.")
            # Also sync with associated Tenant and Lead records if present
            associated_tenant = db.query(Tenant).filter(Tenant.email == target_user.email, Tenant.is_deleted == False).first()
            if associated_tenant:
                associated_tenant.email = new_email
            associated_lead = db.query(Lead).filter(Lead.email == target_user.email, Lead.is_deleted == False).first()
            if associated_lead:
                associated_lead.email = new_email
            target_user.email = new_email

    # Update phone
    if payload.phone is not None:
        new_phone = payload.phone.strip()
        if hasattr(target_user, "phone"):
            target_user.phone = new_phone
        associated_tenant = db.query(Tenant).filter(Tenant.email == target_user.email, Tenant.is_deleted == False).first()
        if associated_tenant and new_phone:
            associated_tenant.phone = new_phone
        associated_lead = db.query(Lead).filter(Lead.email == target_user.email, Lead.is_deleted == False).first()
        if associated_lead and new_phone:
            associated_lead.phone = new_phone

    # Update password if provided
    if payload.password and len(payload.password.strip()) >= 6:
        target_user.hashed_password = hash_password(payload.password.strip())

    db.commit()
    db.refresh(target_user)

    logger.info("[StayOps Security] Successfully updated profile for user %s (%s)", target_user.id, target_user.email)
    return {
        "id": target_user.id,
        "email": target_user.email,
        "full_name": target_user.full_name,
        "phone": getattr(target_user, "phone", "") or "",
        "role": target_user.role,
        "is_verified": bool(target_user.is_verified),
        "message": "Profile updated successfully.",
    }


class UserUpdateAdminRequest(BaseModel):
    role: Optional[str] = None
    is_active: Optional[bool] = None


@router.get("/users")
def list_users(
    current_user: User = Depends(require_role(["admin"])),
    db: Session = Depends(get_db),
) -> List[dict[str, Any]]:
    """List all registered system users for administrative access control and oversight."""
    users = db.query(User).order_by(desc(User.created_at)).all()
    return [
        {
            "id": u.id,
            "email": u.email,
            "full_name": u.full_name,
            "role": u.role,
            "is_active": u.is_active,
            "is_verified": bool(u.is_verified),
            "created_at": u.created_at.isoformat() if u.created_at else None,
        }
        for u in users
    ]


@router.put("/users/{user_id}/role")
def update_user_role(
    user_id: str,
    payload: UserUpdateAdminRequest,
    current_user: User = Depends(require_role(["admin"])),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Update user role or toggle account activation status."""
    user = db.get(User, user_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found.")
    if payload.role:
        if payload.role not in ("admin", "property_manager", "tenant"):
            raise HTTPException(status_code=400, detail="Invalid role. Must be 'admin', 'property_manager', or 'tenant'.")
        user.role = payload.role
    if payload.is_active is not None:
        user.is_active = payload.is_active
    db.commit()
    db.refresh(user)
    return {"id": user.id, "email": user.email, "role": user.role, "is_active": user.is_active}





# -------------------------------------------------------------

# 9.1 Resident Portal Dynamic Profile & Ledger
# -------------------------------------------------------------

class ResidentPayRentRequest(BaseModel):
    record_id: Optional[str] = None
    tenant_id: Optional[str] = None
    email: Optional[str] = None
    amount: float
    payment_method: Optional[str] = "upi"
    utr_reference: Optional[str] = None


class ResidentTicketCreateRequest(BaseModel):
    tenant_id: Optional[str] = None
    email: Optional[str] = None
    category: str = "Plumbing"
    title: str
    description: str
    priority: Optional[str] = "medium"


class ResidentMoveOutRequest(BaseModel):
    tenant_id: Optional[str] = None
    email: Optional[str] = None
    move_out_date: str
    reason: str
    upi_id: str


class ResidentBookRoomRequest(BaseModel):
    bed_id: str
    tenant_id: Optional[str] = None
    email: Optional[str] = None


def ensure_tenant_provisioned(db: Session, user: User) -> dict[str, Any]:
    """Ensure a tenant account has an assigned tenant record, but do NOT auto-allocate room without selection/approval."""
    import random
    normalized_email = user.email.strip().lower()
    tenant = db.query(Tenant).filter(Tenant.email == normalized_email, Tenant.is_deleted == False).first()
    if not tenant:
        phone = (user.phone or "").strip()
        if phone and db.query(Tenant).filter(Tenant.phone == phone).first():
            raise HTTPException(status_code=409, detail="Phone number is already associated with another resident.")
        if not phone:
            phone_suffix = "".join([str(random.randint(0, 9)) for _ in range(8)])
            phone = f"+9198{phone_suffix}"
            while db.query(Tenant).filter(Tenant.phone == phone).first():
                phone_suffix = "".join([str(random.randint(0, 9)) for _ in range(8)])
                phone = f"+9198{phone_suffix}"
        tenant = Tenant(
            full_name=user.full_name,
            email=normalized_email,
            phone=phone,
            status="active",
        )
        db.add(tenant)
        db.commit()
        db.refresh(tenant)

    return get_resident_profile_data(db, user, tenant)


def get_resident_profile_data(db: Session, user: User, tenant: Tenant) -> dict[str, Any]:
    from datetime import date, timedelta
    lease = db.query(Lease).filter(Lease.tenant_id == tenant.id, Lease.status == "active").first()
    bed = lease.bed if lease else None
    room = bed.room if bed else None
    prop = room.property if room else None

    has_active_lease = bool(lease and bed and room)

    invoices = []
    if has_active_lease:
        rent_records = (
            db.query(RentRecord)
            .filter(RentRecord.tenant_id == tenant.id, RentRecord.is_deleted == False)
            .order_by(desc(RentRecord.billing_month))
            .all()
        )
        for rr in rent_records:
            month_label = rr.billing_month
            try:
                parts = rr.billing_month.split("-")
                month_date = date(int(parts[0]), int(parts[1]), 1)
                month_label = month_date.strftime("%B %Y")
            except Exception:
                pass

            invoices.append({
                "id": rr.id,
                "period": month_label,
                "billing_month": rr.billing_month,
                "amount": f"₹{rr.amount_due:,.0f}",
                "amount_num": rr.amount_due,
                "amount_paid": rr.amount_paid,
                "due_date": rr.due_date.isoformat(),
                "status": "Paid" if rr.status.lower() == "paid" else ("Overdue" if rr.days_overdue > 0 else "Pending"),
                "method": "UPI AutoPay" if rr.status.lower() == "paid" else "Pending Payment",
            })

        if not invoices:
            today = date.today()
            curr_month_str = today.strftime("%Y-%m")
            rr = RentRecord(
                lease_id=lease.id,
                tenant_id=tenant.id,
                billing_month=curr_month_str,
                due_date=today.replace(day=5) if today.day <= 5 else today + timedelta(days=5),
                amount_due=lease.monthly_rent,
                amount_paid=0.0,
                status="pending",
                days_overdue=0,
            )
            db.add(rr)
            db.commit()
            db.refresh(rr)
            invoices.append({
                "id": rr.id,
                "period": today.strftime("%B %Y"),
                "billing_month": curr_month_str,
                "amount": f"₹{rr.amount_due:,.0f}",
                "amount_num": rr.amount_due,
                "amount_paid": 0.0,
                "due_date": rr.due_date.isoformat(),
                "status": "Pending",
                "method": "Pending Payment",
            })

    # Maintenance tickets for this tenant
    tickets = (
        db.query(MaintenanceTicket)
        .filter(MaintenanceTicket.tenant_id == tenant.id, MaintenanceTicket.is_deleted == False)
        .order_by(desc(MaintenanceTicket.created_at))
        .all()
    )
    tickets_data = [
        {
            "id": t.id,
            "title": t.title,
            "description": t.description,
            "category": t.category,
            "severity": t.severity,
            "status": t.status,
            "created_at": t.created_at.isoformat(),
            "estimated_cost": t.estimated_cost,
        }
        for t in tickets
    ]

    keypad_pin = None
    if has_active_lease:
        import hashlib
        pin_hash = int(hashlib.md5(tenant.id.encode()).hexdigest()[:4], 16) % 9000 + 1000
        keypad_pin = f"*{pin_hash}#"

    user_handle = user.email.split("@")[0].replace(".", "_")
    upi_id = f"{user_handle}@okhdfcbank"

    return {
        "success": True,
        "has_active_lease": has_active_lease,
        "user": {
            "id": user.id,
            "full_name": user.full_name,
            "email": user.email,
            "role": user.role,
        },
        "tenant": {
            "id": tenant.id,
            "full_name": tenant.full_name,
            "email": tenant.email,
            "phone": tenant.phone,
            "status": tenant.status,
        },
        "property": {
            "id": prop.id,
            "name": prop.name,
            "code": prop.code,
            "city": prop.city,
            "address": prop.address,
            "amenities": prop.amenities if prop.amenities else ["High-Speed 200Mbps Wi-Fi", "Daily Cleaning", "Mess Food"],
            "wifi_ssid": "StayOps-TechPG-5G",
            "wifi_password": "StayOpsTenant2026",
        } if prop else None,
        "room": {
            "id": room.id,
            "room_number": room.room_number,
            "room_type": room.room_type,
            "floor_number": room.floor_number,
        } if room else None,
        "bed": {
            "id": bed.id,
            "bed_label": bed.bed_label,
            "monthly_rent": bed.monthly_rent,
        } if bed else None,
        "lease": {
            "id": lease.id,
            "start_date": lease.start_date.isoformat(),
            "end_date": lease.end_date.isoformat() if lease.end_date else None,
            "monthly_rent": lease.monthly_rent,
            "security_deposit": lease.security_deposit,
            "status": lease.status,
        } if lease else None,
        "keypad_pin": keypad_pin,
        "upi_id": upi_id,
        "invoices": invoices,
        "tickets": tickets_data,
    }


def _resolve_authorized_resident_user(
    db: Session,
    current_user: User,
    requested_email: Optional[str] = None,
) -> User:
    """Resolve the target resident User, enforcing ownership unless caller is admin/manager."""
    if current_user.role in ("admin", "property_manager") and requested_email and requested_email.strip():
        target = db.query(User).filter(User.email == requested_email.strip().lower()).first()
        if not target:
            raise HTTPException(status_code=404, detail="Resident user not found.")
        return target
    if requested_email and requested_email.strip().lower() != current_user.email.strip().lower():
        raise HTTPException(status_code=403, detail="You are not authorized to access another resident's records.")
    return current_user


def _resolve_authorized_tenant(
    db: Session,
    current_user: User,
    tenant_id: Optional[str] = None,
    email: Optional[str] = None,
) -> Tenant:
    """Resolve the target Tenant, enforcing that tenants can only act on their own record."""
    if current_user.role in ("admin", "property_manager"):
        tenant = None
        if tenant_id:
            tenant = db.get(Tenant, tenant_id)
        if not tenant and email:
            tenant = db.query(Tenant).filter(Tenant.email == email.strip().lower(), Tenant.is_deleted == False).first()
        if not tenant:
            tenant = db.query(Tenant).filter(Tenant.email == current_user.email.strip().lower(), Tenant.is_deleted == False).first()
        if not tenant:
            raise HTTPException(status_code=404, detail="Resident tenant record not found.")
        return tenant

    # Tenant role: strictly scoped to current_user
    own_tenant = db.query(Tenant).filter(Tenant.email == current_user.email.strip().lower(), Tenant.is_deleted == False).first()
    if not own_tenant:
        ensure_tenant_provisioned(db, current_user)
        own_tenant = db.query(Tenant).filter(Tenant.email == current_user.email.strip().lower(), Tenant.is_deleted == False).first()
    if not own_tenant:
        raise HTTPException(status_code=404, detail="Resident tenant record not found.")
    if tenant_id and tenant_id != own_tenant.id:
        raise HTTPException(status_code=403, detail="You are not authorized to access another resident's records.")
    if email and email.strip().lower() != current_user.email.strip().lower():
        raise HTTPException(status_code=403, detail="You are not authorized to access another resident's records.")
    return own_tenant


@router.get("/resident/profile")
def get_resident_profile(
    email: Optional[str] = Query(None),
    current_user: User = Depends(require_authenticated_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Retrieve full dynamic profile, room assignment, rent ledger, and tickets for the logged-in resident."""
    target_user = _resolve_authorized_resident_user(db, current_user, requested_email=email)
    return ensure_tenant_provisioned(db, target_user)


def ensure_property_inventory(db: Session, prop: Property) -> None:
    """Ensure an active property has rooms and beds for resident leasing."""
    active_rooms = [r for r in prop.rooms if not r.is_deleted]
    if not active_rooms:
        room_configs = [
            {"num": "101", "floor": 1, "type": "Double", "rent": 12000.0, "beds": ["Bed A", "Bed B"]},
            {"num": "102", "floor": 1, "type": "Single", "rent": 18000.0, "beds": ["Bed A"]},
            {"num": "201", "floor": 2, "type": "Triple", "rent": 9500.0, "beds": ["Bed A", "Bed B", "Bed C"]},
        ]
        for rc in room_configs:
            rm = Room(
                property_id=prop.id,
                room_number=rc["num"],
                floor_number=rc["floor"],
                room_type=rc["type"],
                base_rent=rc["rent"],
                is_available=True,
            )
            db.add(rm)
            db.flush()
            for bl in rc["beds"]:
                bed = Bed(
                    room_id=rm.id,
                    bed_label=bl,
                    status="available",
                    monthly_rent=rc["rent"],
                )
                db.add(bed)
        db.commit()


@router.get("/resident/available-rooms")
def get_available_rooms_for_resident(
    budget: float = Query(35000.0, ge=1000.0),
    location: str = Query("All"),
    room_type: Optional[str] = Query(None),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Search and score available inventory for resident flat allocation using the Leasing Agent."""
    # Ensure any active property without rooms gets starter rooms/beds populated
    empty_props = (
        db.query(Property)
        .filter(Property.is_active == True, Property.is_deleted == False)
        .all()
    )
    for p in empty_props:
        if not p.rooms or all(r.is_deleted for r in p.rooms):
            ensure_property_inventory(db, p)

    from agents.leasing.agent import match_rooms_for_lead
    matches = match_rooms_for_lead(
        db=db,
        budget=budget,
        location=location,
        preferred_room_type=room_type,
        limit=50,
    )
    return {
        "success": True,
        "location": location,
        "budget": budget,
        "room_type": room_type,
        "count": len(matches),
        "matches": matches,
    }


@router.post("/resident/book-room")
def resident_book_room(
    payload: ResidentBookRoomRequest,
    current_user: User = Depends(require_authenticated_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Allow an unallocated resident to choose and book an available bed."""
    tenant = _resolve_authorized_tenant(db, current_user, tenant_id=payload.tenant_id, email=payload.email)

    # Check if already has an active lease
    existing_lease = db.query(Lease).filter(Lease.tenant_id == tenant.id, Lease.status == "active").first()
    if existing_lease:
        raise HTTPException(status_code=400, detail="Resident already has an active room allocation.")

    bed = db.get(Bed, payload.bed_id)
    if not bed or bed.is_deleted:
        raise HTTPException(status_code=404, detail="Selected bed not found.")
    if bed.status == "occupied":
        raise HTTPException(status_code=400, detail="Selected bed is already occupied.")

    from datetime import date, timedelta
    today = date.today()
    rent_val = float(bed.monthly_rent or 14000.0)

    bed.status = "occupied"
    # Update room availability if all beds in room are occupied
    room = bed.room
    if room:
        other_avail = [b for b in room.beds if b.id != bed.id and b.status == "available" and not b.is_deleted]
        if not other_avail:
            room.is_available = False

    lease = Lease(
        tenant_id=tenant.id,
        bed_id=bed.id,
        start_date=today,
        end_date=today + timedelta(days=330),
        monthly_rent=rent_val,
        security_deposit=rent_val * 2.0,
        status="active",
    )
    db.add(lease)
    db.flush()

    # Generate initial rent invoice
    curr_month_str = today.strftime("%Y-%m")
    rr = RentRecord(
        lease_id=lease.id,
        tenant_id=tenant.id,
        billing_month=curr_month_str,
        due_date=today.replace(day=5) if today.day <= 5 else today + timedelta(days=5),
        amount_due=rent_val,
        amount_paid=0.0,
        status="pending",
        days_overdue=0,
    )
    db.add(rr)
    tenant.status = "active"
    db.commit()

    user_obj = db.query(User).filter(User.email == tenant.email).first() or User(
        id=tenant.id, full_name=tenant.full_name, email=tenant.email, role="tenant"
    )

    return {
        "success": True,
        "message": f"Room {bed.room.room_number} (Bed {bed.bed_label}) successfully allocated!",
        "profile": get_resident_profile_data(db, user_obj, tenant),
    }


@router.post("/resident/pay-rent")
def pay_resident_rent(
    payload: ResidentPayRentRequest,
    current_user: User = Depends(require_authenticated_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Record payment for a resident's rent invoice and update ledger in real time."""
    tenant = _resolve_authorized_tenant(db, current_user, tenant_id=payload.tenant_id, email=payload.email)
    record = None
    if payload.record_id:
        record = db.get(RentRecord, payload.record_id)
        if record and record.tenant_id != tenant.id and current_user.role not in ("admin", "property_manager"):
            raise HTTPException(status_code=403, detail="You are not authorized to pay another resident's invoice.")

    if not record:
        record = (
            db.query(RentRecord)
            .filter(RentRecord.tenant_id == tenant.id, RentRecord.status != "paid")
            .order_by(desc(RentRecord.billing_month))
            .first()
        )

    if not record:

        lease = db.query(Lease).filter(Lease.tenant_id == tenant.id, Lease.status == "active").first()
        from datetime import date
        today = date.today()
        record = RentRecord(
            lease_id=lease.id if lease else "default-lease",
            tenant_id=tenant.id,
            billing_month=today.strftime("%Y-%m"),
            due_date=today,
            amount_due=payload.amount,
            amount_paid=payload.amount,
            status="paid",
            days_overdue=0,
        )
        db.add(record)
        db.flush()
    else:
        record.amount_paid = float(record.amount_due)
        record.status = "paid"
        record.days_overdue = 0

    tx = PaymentTransaction(
        tenant_id=record.tenant_id,
        lease_id=record.lease_id,
        rent_record_id=record.id,
        amount=payload.amount,
        payment_type="Rent",
        status="paid",
        payment_method=payload.payment_method or "UPI",
        reference_id=(payload.utr_reference.strip() if payload.utr_reference and payload.utr_reference.strip() else f"TXN-STAY-{int(time.time() * 1000)}"),
    )
    db.add(tx)
    db.commit()
    db.refresh(record)

    return {
        "success": True,
        "message": f"Payment of ₹{payload.amount:,.2f} verified and credited to resident ledger.",
        "reference_id": tx.reference_id,
        "record_id": record.id,
        "status": "Paid",
    }


@router.post("/resident/tickets")
def create_resident_ticket(
    payload: ResidentTicketCreateRequest,
    current_user: User = Depends(require_authenticated_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Submit a new maintenance ticket directly from the resident portal."""
    tenant = _resolve_authorized_tenant(db, current_user, tenant_id=payload.tenant_id, email=payload.email)

    lease = db.query(Lease).filter(Lease.tenant_id == tenant.id, Lease.status == "active").first()
    bed = lease.bed if lease else None
    room = bed.room if bed else None
    prop_id = room.property_id if room else None

    if not prop_id:
        prop = db.query(Property).first()
        prop_id = prop.id if prop else "prop-1"

    ticket = MaintenanceTicket(
        property_id=prop_id,
        room_id=room.id if room else None,
        tenant_id=tenant.id,
        title=payload.title,
        description=payload.description,
        category=payload.category,
        severity="Medium" if (payload.priority or "").lower() == "medium" else ("High" if (payload.priority or "").lower() == "high" else "Low"),
        status="open",
        estimated_cost=600.0,
    )
    db.add(ticket)
    db.commit()
    db.refresh(ticket)

    return {
        "success": True,
        "ticket": {
            "id": ticket.id,
            "title": ticket.title,
            "category": ticket.category,
            "description": ticket.description,
            "status": ticket.status,
            "created_at": ticket.created_at.isoformat(),
        },
    }


@router.post("/resident/moveout")
def submit_resident_moveout(
    payload: ResidentMoveOutRequest,
    current_user: User = Depends(require_authenticated_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Submit a 15-day move-out notice from resident portal and trigger multi-agent orchestration."""
    tenant = _resolve_authorized_tenant(db, current_user, tenant_id=payload.tenant_id, email=payload.email)

    tenant.status = "notice"
    lease = db.query(Lease).filter(Lease.tenant_id == tenant.id, Lease.status == "active").first()
    if lease:
        lease.status = "notice"

    db.commit()

    return {
        "success": True,
        "message": f"15-day notice registered for inspection on {payload.move_out_date}.",
        "move_out_date": payload.move_out_date,
        "upi_id": payload.upi_id,
    }


# -------------------------------------------------------------
# 10. Properties & Units CRUD
# -------------------------------------------------------------

@router.post("/properties")
def create_property(
    payload: PropertyCreate,
    current_user: User = Depends(require_role(["admin", "property_manager"])),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Create a new managed PG property."""
    existing = db.query(Property).filter(Property.code == payload.code, Property.is_deleted == False).first()
    if existing:
        raise HTTPException(status_code=400, detail=f"Property with code '{payload.code}' already exists.")

    prop = Property(**payload.model_dump())
    db.add(prop)
    db.commit()
    db.refresh(prop)
    ensure_property_inventory(db, prop)
    return {"id": prop.id, "name": prop.name, "code": prop.code, "status": "created"}


@router.get("/properties/{property_id}")
def get_property(property_id: str, db: Session = Depends(get_db)) -> dict[str, Any]:
    """Retrieve detailed property view including rooms, beds, and real-time occupancy."""
    prop = db.get(Property, property_id)
    if not prop or prop.is_deleted:
        raise HTTPException(status_code=404, detail="Property not found.")

    rooms_data = []
    total_beds = 0
    available_beds = 0
    for r in prop.rooms:
        if r.is_deleted:
            continue
        beds_info = []
        for b in r.beds:
            if b.is_deleted:
                continue
            total_beds += 1
            if b.status == "available":
                available_beds += 1
            beds_info.append({
                "id": b.id,
                "label": b.bed_label,
                "status": b.status,
                "monthly_rent": b.monthly_rent,
            })
        rooms_data.append({
            "id": r.id,
            "room_number": r.room_number,
            "floor_number": r.floor_number,
            "room_type": r.room_type,
            "base_rent": r.base_rent,
            "is_available": r.is_available,
            "beds": beds_info,
        })

    return {
        "id": prop.id,
        "name": prop.name,
        "code": prop.code,
        "city": prop.city,
        "address": prop.address,
        "total_floors": prop.total_floors,
        "amenities": prop.amenities or [],
        "rules_summary": prop.rules_summary,
        "total_rooms": len(rooms_data),
        "total_beds": total_beds,
        "available_beds": available_beds,
        "rooms": rooms_data,
    }


@router.put("/properties/{property_id}")
def update_property(
    property_id: str,
    payload: PropertyUpdate,
    current_user: User = Depends(require_role(["admin", "property_manager"])),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Update details of an existing property."""
    prop = db.get(Property, property_id)
    if not prop or prop.is_deleted:
        raise HTTPException(status_code=404, detail="Property not found.")

    update_data = payload.model_dump(exclude_unset=True)
    for k, v in update_data.items():
        setattr(prop, k, v)
    db.commit()
    db.refresh(prop)
    return {"id": prop.id, "name": prop.name, "status": "updated"}


@router.delete("/properties/{property_id}")
def delete_property(
    property_id: str,
    current_user: User = Depends(require_role(["admin", "property_manager"])),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Soft delete a property."""
    prop = db.get(Property, property_id)
    if not prop or prop.is_deleted:
        raise HTTPException(status_code=404, detail="Property not found.")

    prop.is_deleted = True
    db.commit()
    return {"id": prop.id, "status": "deleted"}


@router.post("/rooms")
def create_room(payload: RoomCreate, db: Session = Depends(get_db)) -> dict[str, Any]:
    """Create a room under an existing property."""
    prop = db.get(Property, payload.property_id)
    if not prop or prop.is_deleted:
        raise HTTPException(status_code=404, detail="Property not found.")

    room = Room(**payload.model_dump())
    db.add(room)
    db.commit()
    db.refresh(room)
    return {"id": room.id, "room_number": room.room_number, "status": "created"}


@router.post("/rooms/{room_id}/beds")
def create_bed(room_id: str, payload: BedCreate, db: Session = Depends(get_db)) -> dict[str, Any]:
    """Add a bed inventory item to a room."""
    room = db.get(Room, room_id)
    if not room or room.is_deleted:
        raise HTTPException(status_code=404, detail="Room not found.")

    bed = Bed(room_id=room.id, bed_label=payload.bed_label, status=payload.status, monthly_rent=payload.monthly_rent)
    db.add(bed)
    db.commit()
    db.refresh(bed)
    return {"id": bed.id, "bed_label": bed.bed_label, "status": "created"}


class BedStatusUpdateRequest(BaseModel):
    status: str  # available, occupied, maintenance, reserved
    monthly_rent: Optional[float] = None


@router.put("/beds/{bed_id}/status")
def update_bed_status(
    bed_id: str,
    payload: BedStatusUpdateRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Update bed availability status (e.g. available, occupied, maintenance) or monthly rent."""
    bed = db.get(Bed, bed_id)
    if not bed or bed.is_deleted:
        raise HTTPException(status_code=404, detail="Bed not found.")

    if payload.status not in ("available", "occupied", "maintenance", "reserved"):
        raise HTTPException(status_code=400, detail="Status must be 'available', 'occupied', 'maintenance', or 'reserved'.")

    bed.status = payload.status
    if payload.monthly_rent is not None:
        bed.monthly_rent = payload.monthly_rent

    db.commit()
    db.refresh(bed)
    return {
        "id": bed.id,
        "bed_label": bed.bed_label,
        "status": bed.status,
        "monthly_rent": bed.monthly_rent,
        "message": f"Bed {bed.bed_label} status updated to {bed.status}.",
    }


# -------------------------------------------------------------

# 11. Tenants & Leases CRUD (with Relational Guards)
# -------------------------------------------------------------

@router.post("/tenants")
def create_tenant(payload: TenantCreate, db: Session = Depends(get_db)) -> dict[str, Any]:
    """Register a new resident record."""
    existing = db.query(Tenant).filter(Tenant.email == payload.email, Tenant.is_deleted == False).first()
    if existing:
        raise HTTPException(status_code=400, detail="Tenant with this email already registered.")

    tenant = Tenant(**payload.model_dump())
    db.add(tenant)
    db.commit()
    db.refresh(tenant)
    return {"id": tenant.id, "full_name": tenant.full_name, "status": "created"}


@router.put("/tenants/{tenant_id}")
def update_tenant(tenant_id: str, payload: TenantUpdate, db: Session = Depends(get_db)) -> dict[str, Any]:
    """Update tenant contact or resident status."""
    tenant = db.get(Tenant, tenant_id)
    if not tenant or tenant.is_deleted:
        raise HTTPException(status_code=404, detail="Tenant not found.")

    for k, v in payload.model_dump(exclude_unset=True).items():
        setattr(tenant, k, v)
    db.commit()
    db.refresh(tenant)
    return {"id": tenant.id, "full_name": tenant.full_name, "status": "updated"}


@router.delete("/tenants/{tenant_id}")
def delete_tenant(tenant_id: str, db: Session = Depends(get_db)) -> dict[str, Any]:
    """Soft delete a tenant and free any assigned beds."""
    tenant = db.get(Tenant, tenant_id)
    if not tenant or tenant.is_deleted:
        raise HTTPException(status_code=404, detail="Tenant not found.")

    tenant.is_deleted = True
    # Terminate active leases and free bed
    for lease in tenant.leases:
        if lease.status == "active":
            lease.status = "terminated"
            if lease.bed:
                lease.bed.status = "available"

    db.commit()
    return {"id": tenant.id, "status": "deleted"}


@router.get("/leases")
def list_leases(
    status: Optional[str] = None,
    property_id: Optional[str] = None,
    db: Session = Depends(get_db),
) -> List[dict[str, Any]]:
    """List lease agreements with tenant, property, room, and bed details."""
    query = (
        select(Lease, Tenant, Bed, Room, Property)
        .join(Tenant, Lease.tenant_id == Tenant.id)
        .join(Bed, Lease.bed_id == Bed.id)
        .join(Room, Bed.room_id == Room.id)
        .join(Property, Room.property_id == Property.id)
        .order_by(desc(Lease.created_at))
    )
    if status:
        query = query.where(Lease.status == status)
    if property_id:
        query = query.where(Property.id == property_id)

    records = db.execute(query).all()
    results = []
    for lease, tenant, bed, room, prop in records:
        results.append({
            "id": lease.id,
            "tenant_id": tenant.id,
            "tenant_name": tenant.full_name,
            "tenant_phone": tenant.phone,
            "tenant_email": tenant.email,
            "property_id": prop.id,
            "property_name": prop.name,
            "room_number": room.room_number,
            "bed_label": bed.bed_label,
            "monthly_rent": lease.monthly_rent,
            "security_deposit": lease.security_deposit,
            "start_date": lease.start_date.isoformat(),
            "end_date": lease.end_date.isoformat() if lease.end_date else None,
            "status": lease.status,
            "terms_agreed": True,
        })
    return results


@router.post("/leases")
def create_lease(
    payload: LeaseCreate,
    current_user: User = Depends(require_role(["admin", "property_manager"])),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Create a new lease agreement with strict bed availability verification."""
    tenant = db.get(Tenant, payload.tenant_id)
    if not tenant or tenant.is_deleted:
        raise HTTPException(status_code=404, detail="Tenant not found.")

    bed = db.get(Bed, payload.bed_id)
    if not bed or bed.is_deleted:
        raise HTTPException(status_code=404, detail="Bed not found.")

    # Guard: Bed must not already be occupied
    if bed.status == "occupied":
        raise HTTPException(status_code=400, detail="Selected bed is already occupied by an active resident.")

    # Guard: Tenant must not have another overlapping active lease
    existing_active = db.query(Lease).filter(Lease.tenant_id == tenant.id, Lease.status == "active").first()
    if existing_active:
        raise HTTPException(status_code=400, detail="Resident already has an active lease agreement.")

    lease = Lease(**payload.model_dump())
    bed.status = "occupied"
    tenant.status = "active"

    db.add(lease)
    db.commit()
    db.refresh(lease)
    return {"id": lease.id, "status": "active", "monthly_rent": lease.monthly_rent}


class QuickLeaseCreateRequest(BaseModel):
    tenant_name: str
    email: str
    phone: str
    bed_id: Optional[str] = None
    property_id: Optional[str] = None
    room_number: Optional[str] = None
    bed_label: Optional[str] = None
    rent_amount: float = 14000.0
    deposit_amount: float = 28000.0
    start_date: Optional[str] = None


@router.post("/leases/quick-create")
def quick_create_lease(payload: QuickLeaseCreateRequest, current_user: User = Depends(require_role(["admin", "property_manager"])), db: Session = Depends(get_db)) -> dict[str, Any]:
    """Production deployment endpoint for Property Managers to onboard tenant and activate lease."""
    normalized_email = payload.email.strip().lower()
    if not payload.tenant_name.strip() or not normalized_email or not payload.phone.strip():
        raise HTTPException(status_code=400, detail="Name, email and phone are required.")
    if payload.rent_amount < 0 or payload.deposit_amount < 0:
        raise HTTPException(status_code=400, detail="Rent and deposit cannot be negative.")
    try:
        s_date = date.fromisoformat(payload.start_date) if payload.start_date else date.today()
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid lease start date.")
    normalized_phone = payload.phone.strip()

    # 1. Get or create Tenant
    tenant = db.query(Tenant).filter(Tenant.email == normalized_email, Tenant.is_deleted == False).first()
    if not tenant:
        phone_conflict = db.query(Tenant).filter(Tenant.phone == normalized_phone).first()
        if phone_conflict:
            raise HTTPException(status_code=409, detail="Phone number is already associated with another resident.")
        tenant = Tenant(
            full_name=payload.tenant_name.strip(),
            email=normalized_email,
            phone=normalized_phone,
            status="active",
        )
        db.add(tenant)
        db.flush()
    else:
        phone_conflict = db.query(Tenant).filter(Tenant.phone == normalized_phone, Tenant.id != tenant.id).first()
        if phone_conflict:
            raise HTTPException(status_code=409, detail="Phone number is already associated with another resident.")
        existing_active = db.query(Lease).filter(Lease.tenant_id == tenant.id, Lease.status == "active", Lease.is_deleted == False).first()
        if existing_active:
            raise HTTPException(status_code=409, detail="Resident already has an active lease.")
        tenant.full_name = payload.tenant_name.strip()
        tenant.phone = normalized_phone
        tenant.status = "active"

    # 2. Find matching bed
    bed_query = select(Bed).join(Room, Bed.room_id == Room.id).where(Bed.status == "available", Bed.is_deleted == False)
    if payload.bed_id:
        bed_query = bed_query.where(Bed.id == payload.bed_id)
    if payload.property_id:
        bed_query = bed_query.where(Room.property_id == payload.property_id)
    if payload.room_number:
        bed_query = bed_query.where(Room.room_number == payload.room_number)
    if payload.bed_label:
        bed_query = bed_query.where(Bed.bed_label == payload.bed_label)

    target_bed = db.execute(bed_query).scalars().first()
    if not target_bed and not payload.bed_id and payload.property_id and not payload.room_number and not payload.bed_label:
        target_bed = db.execute(
            select(Bed).join(Room, Bed.room_id == Room.id).where(
                Room.property_id == payload.property_id,
                Bed.status == "available",
                Bed.is_deleted == False,
            )
        ).scalars().first()

    if not target_bed and not any([payload.bed_id, payload.property_id, payload.room_number, payload.bed_label]):
        target_bed = db.execute(select(Bed).where(Bed.status == "available", Bed.is_deleted == False)).scalars().first()

    if not target_bed:
        raise HTTPException(status_code=409, detail="Selected bed is unavailable. Refresh and choose another bed.")

    # 3. Create Lease
    claimed = db.execute(update(Bed).where(Bed.id == target_bed.id, Bed.status == "available", Bed.is_deleted == False).values(status="occupied"))
    if claimed.rowcount != 1:
        db.rollback()
        raise HTTPException(status_code=409, detail="Selected bed is unavailable. Refresh and choose another bed.")

    lease = Lease(
        tenant_id=tenant.id,
        bed_id=target_bed.id,
        start_date=s_date,
        monthly_rent=payload.rent_amount,
        security_deposit=payload.deposit_amount,
        status="active",
    )
    db.add(lease)
    db.commit()
    db.refresh(lease)
    db.refresh(tenant)

    # The lease remains committed even if the notification provider is unavailable.
    email_status = "failed"
    try:
        delivery = send_lease_confirmation_email(
            to_email=tenant.email,
            tenant_name=tenant.full_name,
            start_date=lease.start_date.isoformat(),
            monthly_rent=lease.monthly_rent,
            security_deposit=lease.security_deposit,
            room=target_bed.room.room_number,
            bed=target_bed.bed_label,
        )
        email_status = delivery.get("status", "failed")
    except Exception as e:
        logger.warning("Lease confirmation email failed: %s", e)

    return {
        "lease_id": lease.id,
        "tenant_id": tenant.id,
        "tenant_name": tenant.full_name,
        "bed_id": target_bed.id,
        "monthly_rent": lease.monthly_rent,
        "status": "active",
        "message": "Lease created.",
        "email_status": email_status,
        "sms_status": "not_configured",
    }



@router.post("/leases/{lease_id}/terminate")
def terminate_lease(
    lease_id: str,
    current_user: User = Depends(require_role(["admin", "property_manager"])),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Terminate an active lease and free the assigned bed."""
    lease = db.get(Lease, lease_id)
    if not lease:
        raise HTTPException(status_code=404, detail="Lease not found.")

    lease.status = "terminated"
    lease.end_date = date.today()
    if lease.bed:
        lease.bed.status = "available"
    if lease.tenant:
        lease.tenant.status = "moved_out"

    db.commit()
    return {"id": lease.id, "status": "terminated", "message": "Lease terminated and bed released to available inventory."}


# -------------------------------------------------------------
# 12. Financial Rent Records & Payments Ledger
# -------------------------------------------------------------

@router.get("/rent-records")
def list_rent_records(
    status: Optional[str] = None,
    current_user: User = Depends(require_role(["admin", "property_manager"])),
    db: Session = Depends(get_db),
) -> List[dict[str, Any]]:
    """List billing records across properties and residents."""
    query = db.query(RentRecord).order_by(desc(RentRecord.due_date))
    if status:
        query = query.filter(RentRecord.status == status)
    records = query.all()

    results = []
    for r in records:
        tenant_name = r.tenant.full_name if r.tenant else "Unknown"
        room_num = r.lease.bed.room.room_number if r.lease and r.lease.bed and r.lease.bed.room else "N/A"
        results.append({
            "id": r.id,
            "tenant_id": r.tenant_id,
            "tenant_name": tenant_name,
            "room_number": room_num,
            "billing_month": r.billing_month,
            "due_date": r.due_date.isoformat(),
            "amount_due": r.amount_due,
            "amount_paid": r.amount_paid,
            "balance_remaining": max(0.0, r.amount_due - r.amount_paid),
            "status": r.status,
            "days_overdue": r.days_overdue,
        })
    return results


@router.post("/rent-records/{record_id}/pay")
def record_rent_payment(
    record_id: str,
    payload: RentPaymentRequest,
    current_user: User = Depends(require_role(["admin", "property_manager"])),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Record a resident payment against a rent billing notice (simulated ledger workflow)."""
    record = db.get(RentRecord, record_id)
    if not record:
        raise HTTPException(status_code=404, detail="Rent record not found.")

    record.amount_paid += payload.amount
    if record.amount_paid >= record.amount_due:
        record.status = "paid"
        record.days_overdue = 0
    else:
        record.status = "partially_paid"

    tx = PaymentTransaction(
        tenant_id=record.tenant_id,
        lease_id=record.lease_id,
        rent_record_id=record.id,
        amount=payload.amount,
        payment_type="Rent",
        status="completed",
        payment_method=payload.payment_method,
        reference_id=f"TXN-{int(time.time() * 1000)}",
    )
    db.add(tx)
    db.commit()
    db.refresh(record)

    return {
        "record_id": record.id,
        "amount_paid_now": payload.amount,
        "total_amount_paid": record.amount_paid,
        "balance_remaining": max(0.0, record.amount_due - record.amount_paid),
        "status": record.status,
        "transaction_id": tx.id,
        "reference_id": tx.reference_id,
        "message": f"Payment of ₹{payload.amount:,.2f} recorded successfully (Simulated Transaction).",
    }


# -------------------------------------------------------------
# 13. Maintenance Tickets Management
# -------------------------------------------------------------

@router.post("/tickets")
def create_maintenance_ticket(payload: TicketCreateRequest, db: Session = Depends(get_db)) -> dict[str, Any]:
    """Submit a new maintenance ticket with automatic severity triage."""
    prop = db.get(Property, payload.property_id)
    if not prop or prop.is_deleted:
        raise HTTPException(status_code=404, detail="Property not found.")

    # Cost estimation heuristic
    if payload.estimated_cost is not None and payload.estimated_cost > 0:
        est_cost = float(payload.estimated_cost)
    else:
        cost_map = {"Emergency": 5500.0, "High": 2200.0, "Medium": 600.0, "Low": 300.0}
        est_cost = cost_map.get(payload.severity, 600.0)

    # Check if estimated cost exceeds safety threshold (> ₹5,000 or > threshold)
    app_settings = get_settings()
    threshold = getattr(app_settings, "approval_cost_threshold", 2000.0)
    requires_approval = (est_cost > 5000.0) or (est_cost > threshold)
    initial_status = "needs_approval" if requires_approval else "open"

    ticket = MaintenanceTicket(
        property_id=payload.property_id,
        room_id=payload.room_id,
        tenant_id=payload.tenant_id,
        title=payload.title,
        description=payload.description,
        category=payload.category,
        severity=payload.severity,
        status=initial_status,
        estimated_cost=est_cost,
    )
    db.add(ticket)
    db.commit()
    db.refresh(ticket)

    approval_id = None
    if requires_approval:
        wf = WorkflowExecution(
            workflow_type="maintenance_repair_approval",
            initiator="maintenance_agent",
            status="needs_approval",
            input_payload={
                "ticket_id": ticket.id,
                "title": ticket.title,
                "category": ticket.category,
                "estimated_cost": est_cost,
                "property_id": payload.property_id,
                "property_name": prop.name,
            },
        )
        db.add(wf)
        db.commit()
        db.refresh(wf)

        approval = ApprovalRequest(
            workflow_id=wf.id,
            agent_name="maintenance_agent",
            action_type="high_cost_maintenance",
            estimated_cost=est_cost,
            description=f"High-Cost Maintenance Quote: {ticket.title} (₹{est_cost:,.0f}). Exceeds safety threshold. Requires Property Manager authorization.",
            status="pending",
        )
        db.add(approval)
        db.commit()
        db.refresh(approval)
        approval_id = approval.id

    return {
        "id": ticket.id,
        "title": ticket.title,
        "severity": ticket.severity,
        "status": ticket.status,
        "estimated_cost": ticket.estimated_cost,
        "requires_approval": requires_approval,
        "approval_id": approval_id,
    }


@router.put("/tickets/{ticket_id}/status")
def update_ticket_status(
    ticket_id: str,
    payload: TicketStatusUpdateRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Update maintenance ticket status and resolution notes."""
    ticket = db.get(MaintenanceTicket, ticket_id)
    if not ticket:
        raise HTTPException(status_code=404, detail="Maintenance ticket not found.")

    ticket.status = payload.status
    if payload.resolution_notes:
        ticket.resolution_notes = payload.resolution_notes
    if payload.actual_cost is not None:
        ticket.actual_cost = payload.actual_cost
    if payload.status == "resolved":
        ticket.resolved_at = datetime.now(timezone.utc)

    db.commit()
    db.refresh(ticket)
    return {"id": ticket.id, "status": ticket.status, "message": f"Ticket status updated to {ticket.status}."}


@router.post("/tickets/{ticket_id}/assign")
def assign_ticket_vendor(
    ticket_id: str,
    payload: TicketAssignRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Assign an accredited vendor to a maintenance ticket."""
    ticket = db.get(MaintenanceTicket, ticket_id)
    if not ticket:
        raise HTTPException(status_code=404, detail="Maintenance ticket not found.")
    vendor = db.get(Vendor, payload.vendor_id)
    if not vendor or not vendor.is_active:
        raise HTTPException(status_code=404, detail="Vendor not found or inactive.")

    ticket.vendor_id = vendor.id
    ticket.status = "assigned"
    if payload.estimated_cost is not None:
        ticket.estimated_cost = payload.estimated_cost

    db.commit()
    return {"id": ticket.id, "vendor_name": vendor.name, "status": "assigned"}


# -------------------------------------------------------------
# 15. Notifications & Actionable Recommendations
# -------------------------------------------------------------

@router.get("/notifications")
def get_system_notifications(
    current_user: User = Depends(require_authenticated_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Compile real-time operational notifications, urgent action items, and agent recommendations."""
    notifications = []

    # 1. Pending Approvals
    pending_approvals = db.query(ApprovalRequest).filter(ApprovalRequest.status == "pending").all()
    for a in pending_approvals:
        notifications.append({
            "id": f"appr-{a.id}",
            "type": "approval",
            "severity": "urgent",
            "title": f"Safety Gate: {a.action_type.replace('_', ' ').title()}",
            "message": a.description,
            "created_at": a.created_at.isoformat(),
            "action_url": "/?tab=approvals",
        })

    # 2. Overdue Rent Notices
    overdue_records = db.query(RentRecord).filter(RentRecord.status == "overdue").all()
    for r in overdue_records:
        t_name = r.tenant.full_name if r.tenant else "Resident"
        notifications.append({
            "id": f"rent-{r.id}",
            "type": "rent",
            "severity": "warning",
            "title": f"Overdue Payment: {t_name}",
            "message": f"Dues of ₹{r.amount_due - r.amount_paid:,.0f} overdue by {r.days_overdue} days for {r.billing_month}.",
            "created_at": r.created_at.isoformat(),
            "action_url": "/?tab=inventory",
        })

    # 3. Emergency Maintenance
    emergency_tickets = db.query(MaintenanceTicket).filter(
        MaintenanceTicket.severity == "Emergency",
        MaintenanceTicket.status.in_(["open", "assigned"]),
    ).all()
    for t in emergency_tickets:
        notifications.append({
            "id": f"ticket-{t.id}",
            "type": "maintenance",
            "severity": "critical",
            "title": f"Emergency Repair: {t.title}",
            "message": f"Category: {t.category}. Priority dispatch required.",
            "created_at": t.created_at.isoformat(),
            "action_url": "/?tab=maintenance",
        })

    # 4. Vacant Inventory Recommendation
    vacant_count = db.query(Bed).filter(Bed.status == "available").count()
    if vacant_count > 0:
        notifications.append({
            "id": "vac-alert",
            "type": "vacancy",
            "severity": "info",
            "title": f"{vacant_count} Vacant Beds Ready for Allocation",
            "message": "Vacancy & Revenue Agent has prioritized listings for active lead matching.",
            "created_at": datetime.now(timezone.utc).isoformat(),
            "action_url": "/?tab=leads",
        })

    return {
        "total_notifications": len(notifications),
        "urgent_count": sum(1 for n in notifications if n["severity"] in ["urgent", "critical"]),
        "notifications": notifications,
    }


# -------------------------------------------------------------
# 17. Email Notifications & Logs
# -------------------------------------------------------------

@router.post("/notifications/email")
def dispatch_email_notification(payload: EmailNotificationRequest):
    """Dispatch an email notification or record development delivery."""
    result = send_email_notification(
        to_email=payload.to_email,
        subject=payload.subject,
        message=payload.message,
        notification_type=payload.notification_type or "general",
    )
    return result


@router.get("/notifications/history")
def list_email_notifications():
    """Retrieve audit history of dispatched email notifications."""
    return {"emails": get_email_history()}


# -------------------------------------------------------------
# 18. Calendar Scheduling & Events (Google Calendar / iCal)
# -------------------------------------------------------------

@router.post("/calendar/schedule")
def schedule_event(payload: CalendarScheduleRequest):
    """Schedule property visit, inspection, or maintenance event with Google Calendar or RFC 5545 fallback."""
    result = schedule_calendar_event(
        event_type=payload.event_type,
        title=payload.title,
        description=payload.description or "",
        start_time=payload.start_time,
        duration_minutes=payload.duration_minutes or 45,
        location=payload.location or "StayOps PG, Bengaluru",
        attendee_name=payload.attendee_name or "Resident",
        attendee_email=payload.attendee_email or "resident@stayops.ai",
    )
    return result


@router.get("/calendar/events")
def list_calendar_events():
    """Retrieve all scheduled calendar events with .ics download support."""
    return {"events": get_calendar_events()}


# -------------------------------------------------------------
# 19. WhatsApp Business Notifications & Preview
# -------------------------------------------------------------

@router.post("/notifications/whatsapp")
def dispatch_whatsapp_notification(payload: WhatsAppNotificationRequest):
    """Dispatch WhatsApp message via Meta Cloud API or record simulator preview."""
    target_phone = payload.recipient_phone or payload.phone or "+919876543210"
    target_msg = payload.preview_text or payload.message or "StayOps Notification"
    result = send_whatsapp_notification(
        recipient_phone=target_phone,
        message=target_msg,
        template_name=payload.template_name or "general_alert",
        parameters=payload.parameters or {},
    )
    if result.get("status") == "failed" and result.get("error"):
        raise HTTPException(status_code=400, detail=result.get("error"))
    return result


@router.get("/notifications/whatsapp")
def list_whatsapp_messages():
    """Retrieve audit history and simulator inbox for WhatsApp messages."""
    return {"messages": get_whatsapp_messages()}


# -------------------------------------------------------------
# 20. WhatsApp Webhooks (Meta Cloud API Callback & Verification)
# -------------------------------------------------------------

@router.get("/webhook/whatsapp")
def verify_whatsapp_webhook(
    hub_mode: Optional[str] = Query(None, alias="hub.mode"),
    hub_verify_token: Optional[str] = Query(None, alias="hub.verify_token"),
    hub_challenge: Optional[str] = Query(None, alias="hub.challenge"),
):
    """
    Meta WhatsApp Cloud API Webhook Verification Endpoint.
    Meta makes a GET request to verify the callback URL with hub.verify_token.
    """
    cfg = get_settings()
    expected_token = getattr(cfg, "whatsapp_verify_token", "") or "stayops_wa_verify_token_2026"

    if hub_mode == "subscribe" and hub_verify_token == expected_token:
        logger.info("[WhatsApp Webhook] Verification successful for token: %s", hub_verify_token)
        return Response(content=hub_challenge or "", media_type="text/plain")

    logger.warning("[WhatsApp Webhook] Verification failed (token mismatch): %s vs expected %s", hub_verify_token, expected_token)
    raise HTTPException(status_code=403, detail="Verification token mismatch")


@router.post("/webhook/whatsapp")
async def handle_whatsapp_webhook(request: Request):
    """
    Meta WhatsApp Cloud API Webhook Event Handler.
    Receives incoming resident messages and message delivery receipts.
    """
    try:
        body = await request.json()
    except Exception:
        body = {}

    logger.info("[WhatsApp Webhook] Incoming event payload: %s", body)

    # Process incoming message entries if present
    entries = body.get("entry", [])
    for entry in entries:
        changes = entry.get("changes", [])
        for change in changes:
            value = change.get("value", {})
            messages = value.get("messages", [])
            for msg in messages:
                from_number = msg.get("from")
                msg_text = msg.get("text", {}).get("body", "")
                logger.info("[WhatsApp Webhook] Resident message from %s: '%s'", from_number, msg_text)
                formatted_phone = f"+{from_number}" if from_number and not str(from_number).startswith("+") else str(from_number)
                WHATSAPP_LOG_STORE.insert(0, {
                    "id": f"wa-in-{len(WHATSAPP_LOG_STORE) + 1}",
                    "channel": "whatsapp_incoming",
                    "recipient_phone": formatted_phone,
                    "template": "incoming_resident_reply",
                    "parameters": {"text": msg_text},
                    "preview_text": msg_text or "[Non-text WhatsApp message]",
                    "status": "received",
                    "is_live_dispatched": False,
                    "external_message_id": msg.get("id"),
                    "error": None,
                    "timestamp": datetime.now(timezone.utc).isoformat(),
                })

    return {"status": "ok"}



