"""
Customer Contact Service:
- Opportunity-level and account-level contact CRUD (Admin only) with masked audit logs.
- Opportunity contact resolution (opportunity-level contacts win over account-level).
- Batch lookup and formatting for Data Explorer rows and exports.
- Excel (.xlsx) template generation, validation preview, and idempotent upsert import.
"""
from __future__ import annotations

import io
import logging
import re
from datetime import datetime, timezone
from typing import Any, Optional

import openpyxl
from openpyxl.styles import Font, PatternFill
from sqlalchemy import and_, inspect, or_
from sqlalchemy.orm import Session

from backend.models.customer_contact import (
    CustomerContact,
    CustomerContactUpload,
    normalize_account_name,
    normalize_email,
)
from backend.models.opportunity import Opportunity
from backend.models.snapshot import UploadSnapshot
from backend.services.audit_service import log_audit_event
from backend.services.auth_service import mask_email
from backend.services.context import UserContext

log = logging.getLogger(__name__)

CUSTOMER_CONTACT_COLUMN_NAME = "Customer Contact"
# TEMPLATE_COLUMNS = ["Opportunity ID", "Account Name", "Contact Name", "Email", "Phone"]
TEMPLATE_COLUMNS = ["Opportunity ID", "Account Name", "Contact Name", "Email", "Phone", "Position", "Decision Authority"]

_EMAIL_PATTERN = re.compile(r"^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$")
_OPP_ID_PATTERN = re.compile(r"^[A-Za-z0-9]{18}$")

_HEADER_ALIASES = {
    "opportunity id": "opportunity_id",
    "opportunity id 18 digit": "opportunity_id",
    "opportunity id (18 digit)": "opportunity_id",
    "opportunity_id": "opportunity_id",
    "opportunity_id_18": "opportunity_id",
    "opp id": "opportunity_id",
    "account name": "account_name",
    "account_name": "account_name",
    "account": "account_name",
    "contact name": "contact_name",
    "contact_name": "contact_name",
    "name": "contact_name",
    "email": "email",
    "contact email": "email",
    "email address": "email",
    "phone": "phone",
    "phone number": "phone",
    "contact phone": "phone",
    "mobile": "phone",
    "position": "position",
    "contact position": "position",
    "job title": "position",
    "title": "position",
    "role": "position",
    "decision authority": "decision_authority",
    "decision_authority": "decision_authority",
    "authority": "decision_authority",
    "decision maker": "decision_authority",
    "is decision maker": "decision_authority",
}


class ContactValidationError(ValueError):
    pass


def normalize_decision_authority(value: Optional[str]) -> Optional[str]:
    cleaned = " ".join(str(value or "").strip().split()).lower()
    if not cleaned:
        return None
    if cleaned in ("yes", "y"):
        return "Yes"
    if cleaned in ("no", "n"):
        return "No"
    raise ContactValidationError("Decision Authority must be 'Yes', 'No', or blank.")


def is_valid_email(value: Optional[str]) -> bool:
    if not value:
        return False
    return bool(_EMAIL_PATTERN.match(str(value).strip()))


def is_valid_opp_id(value: Optional[str]) -> bool:
    if not value:
        return False
    return bool(_OPP_ID_PATTERN.match(str(value).strip()))


def format_single_contact(c: CustomerContact) -> str:
    name = (c.contact_name or "").strip()
    email = (c.email or "").strip()
    phone = (c.phone or "").strip()
    # Commented out "<email> (phone)" formatting in favor of comma-separated readable cells:
    # base = f"{name} <{email}>" if name else email
    # return f"{base} ({phone})" if phone else base
    return ", ".join(p for p in (name, email, phone) if p)


def format_contacts_cell(contacts: list[CustomerContact]) -> str:
    if not contacts:
        return ""
    return "; ".join(format_single_contact(c) for c in contacts)


def _actor_label(ctx: Optional[UserContext]) -> str:
    if not ctx:
        return "System"
    name = (
        getattr(ctx, "display_name", None)
        or getattr(ctx, "user_name", None)
        or getattr(ctx, "name", None)
        or ""
    ).strip()
    if name:
        return name
    email = getattr(ctx, "email", None) or getattr(ctx, "user_email", None)
    return mask_email(email) if email else (getattr(ctx, "role", None) or "admin")


def _actor_masked_email(ctx: Optional[UserContext]) -> Optional[str]:
    if not ctx:
        return None
    email = getattr(ctx, "email", None) or getattr(ctx, "user_email", None)
    return mask_email(email) if email else None


def _serialize_contact(c: CustomerContact, is_effective: Optional[bool] = None) -> dict[str, Any]:
    scope = "opportunity" if c.opportunity_id else "account"
    payload = {
        "id": c.id,
        "opportunity_id": c.opportunity_id,
        "account_name": c.account_name,
        "contact_name": c.contact_name or "",
        "email": c.email,
        "phone": c.phone,
        "position": getattr(c, "position", None),
        "decision_authority": getattr(c, "decision_authority", None),
        "scope": scope,
        "created_by": c.created_by,
        "updated_by": c.updated_by,
        "created_at": c.created_at.isoformat() if c.created_at else None,
        "updated_at": c.updated_at.isoformat() if c.updated_at else None,
    }
    if is_effective is not None:
        payload["is_effective"] = is_effective
    return payload


def _has_contacts_table(db: Session) -> bool:
    try:
        bind = db.get_bind()
        return inspect(bind).has_table("customer_contacts")
    except Exception:
        return False


def _validate_contact_fields(
    opportunity_id: Optional[str],
    account_name: Optional[str],
    contact_name: Optional[str],
    email: Optional[str],
    phone: Optional[str],
    position: Optional[str] = None,
    decision_authority: Optional[str] = None,
) -> tuple[Optional[str], Optional[str], Optional[str], str, str, Optional[str], Optional[str], Optional[str]]:
    opp_clean = (opportunity_id or "").strip() or None
    acct_clean = " ".join((account_name or "").strip().split()) or None
    acct_norm = normalize_account_name(acct_clean)
    name_clean = " ".join((contact_name or "").strip().split())
    email_clean = (email or "").strip()
    email_norm = normalize_email(email_clean)
    phone_clean = (phone or "").strip() or None
    pos_clean = " ".join((position or "").strip().split()) or None
    da_clean = normalize_decision_authority(decision_authority)

    if not email_clean:
        raise ContactValidationError("Email is required.")
    if not is_valid_email(email_clean):
        raise ContactValidationError("Invalid email format.")
    if not opp_clean and not acct_clean:
        raise ContactValidationError("At least one of Opportunity ID (18 digit) or Account Name is required.")
    if opp_clean and not is_valid_opp_id(opp_clean):
        raise ContactValidationError("Opportunity ID must be an 18-character alphanumeric ID.")
    if pos_clean and len(pos_clean) > 255:
        raise ContactValidationError("Position must be 255 characters or fewer.")

    # return opp_clean, acct_clean, acct_norm, name_clean, email_clean, phone_clean
    return opp_clean, acct_clean, acct_norm, name_clean, email_clean, phone_clean, pos_clean, da_clean


class CustomerContactService:
    def __init__(self, db: Session):
        self.db = db

    def get_contacts_for_opportunity(
        self,
        ctx: UserContext,
        opp_id: str,
        snapshot_id: Optional[str] = None,
    ) -> dict[str, Any]:
        opp_id_clean = (opp_id or "").strip()
        if not opp_id_clean:
            raise ContactValidationError("Opportunity ID is required.")

        # Resolve opportunity record (checking active/selected snapshot first, then latest snapshot)
        opp: Optional[Opportunity] = None
        if snapshot_id:
            opp = (
                self.db.query(Opportunity)
                .filter(Opportunity.snapshot_id == snapshot_id, Opportunity.opportunity_id_18 == opp_id_clean)
                .first()
            )
        if opp is None:
            active_snap = self.db.query(UploadSnapshot).filter(UploadSnapshot.is_active_today == True).first()
            if active_snap:
                opp = (
                    self.db.query(Opportunity)
                    .filter(Opportunity.snapshot_id == active_snap.id, Opportunity.opportunity_id_18 == opp_id_clean)
                    .first()
                )
        if opp is None:
            fallback = (
                self.db.query(Opportunity, UploadSnapshot)
                .join(UploadSnapshot, Opportunity.snapshot_id == UploadSnapshot.id)
                .filter(Opportunity.opportunity_id_18 == opp_id_clean)
                .order_by(UploadSnapshot.snapshot_date.desc(), Opportunity.id.desc())
                .first()
            )
            if fallback:
                opp = fallback[0]

        if opp is None:
            if ctx and ctx.is_kam:
                raise PermissionError("Access forbidden: You do not have access to this opportunity.")
            account_name = None
        else:
            if ctx and ctx.is_kam:
                owner = (opp.opportunity_owner or "").strip()
                if owner not in (ctx.all_owner_names or set()):
                    raise PermissionError("Access forbidden: You do not have access to this opportunity.")
            account_name = opp.account_name

        opp_contacts = (
            self.db.query(CustomerContact)
            .filter(CustomerContact.opportunity_id == opp_id_clean)
            .order_by(CustomerContact.created_at.asc(), CustomerContact.contact_name.asc())
            .all()
        )
        acct_norm = normalize_account_name(account_name)
        acct_contacts: list[CustomerContact] = []
        if acct_norm:
            acct_contacts = (
                self.db.query(CustomerContact)
                .filter(
                    CustomerContact.opportunity_id.is_(None),
                    CustomerContact.account_name_norm == acct_norm,
                )
                .order_by(CustomerContact.created_at.asc(), CustomerContact.contact_name.asc())
                .all()
            )

        effective = opp_contacts if len(opp_contacts) > 0 else acct_contacts
        winning_scope = "opportunity" if len(opp_contacts) > 0 else ("account" if len(acct_contacts) > 0 else None)

        return {
            "opportunity_id": opp_id_clean,
            "account_name": account_name,
            "winning_scope": winning_scope,
            "effective_contacts": [_serialize_contact(c, is_effective=True) for c in effective],
            "opportunity_contacts": [_serialize_contact(c, is_effective=True) for c in opp_contacts],
            "account_contacts": [_serialize_contact(c, is_effective=(len(opp_contacts) == 0)) for c in acct_contacts],
            "formatted_summary": format_contacts_cell(effective),
        }

    def has_any_contacts(self) -> bool:
        """Return True if customer_contacts table exists and contains at least one row."""
        if not _has_contacts_table(self.db):
            return False
        try:
            return self.db.query(CustomerContact.id).limit(1).first() is not None
        except Exception:
            return False

    def resolve_contacts_map_for_deals(
        self,
        opp_acct_pairs: list[tuple[Optional[str], Optional[str]]],
    ) -> dict[str, list[CustomerContact]]:
        """
        Batch-resolve effective contacts for a list of (opportunity_id_18, account_name) pairs.
        Opportunity-level contacts always win over account-level contacts.
        """
        if not opp_acct_pairs or not _has_contacts_table(self.db):
            return {}

        opp_ids = sorted({str(oid).strip() for oid, _ in opp_acct_pairs if oid and str(oid).strip()})
        acct_norms = sorted({n for _, acct in opp_acct_pairs if (n := normalize_account_name(acct))})

        opp_map: dict[str, list[CustomerContact]] = {}
        if opp_ids:
            opp_rows = (
                self.db.query(CustomerContact)
                .filter(CustomerContact.opportunity_id.in_(opp_ids))
                .order_by(CustomerContact.created_at.asc(), CustomerContact.contact_name.asc())
                .all()
            )
            for c in opp_rows:
                if c.opportunity_id:
                    opp_map.setdefault(c.opportunity_id, []).append(c)

        acct_map: dict[str, list[CustomerContact]] = {}
        if acct_norms:
            acct_rows = (
                self.db.query(CustomerContact)
                .filter(
                    CustomerContact.opportunity_id.is_(None),
                    CustomerContact.account_name_norm.in_(acct_norms),
                )
                .order_by(CustomerContact.created_at.asc(), CustomerContact.contact_name.asc())
                .all()
            )
            for c in acct_rows:
                if c.account_name_norm:
                    acct_map.setdefault(c.account_name_norm, []).append(c)

        resolved: dict[str, list[CustomerContact]] = {}
        for oid, acct in opp_acct_pairs:
            oid_clean = str(oid).strip() if oid else ""
            if not oid_clean:
                continue
            if oid_clean in opp_map and len(opp_map[oid_clean]) > 0:
                resolved[oid_clean] = opp_map[oid_clean]
            else:
                an = normalize_account_name(acct)
                resolved[oid_clean] = acct_map.get(an, []) if an else []
        return resolved

    def list_contacts(
        self,
        search: Optional[str] = None,
        scope: Optional[str] = None,
        page: int = 1,
        page_size: int = 50,
    ) -> dict[str, Any]:
        q = self.db.query(CustomerContact)
        if scope == "opportunity":
            q = q.filter(CustomerContact.opportunity_id.is_not(None))
        elif scope == "account":
            q = q.filter(CustomerContact.opportunity_id.is_(None))
        if search and search.strip():
            pat = f"%{search.strip()}%"
            q = q.filter(
                or_(
                    CustomerContact.contact_name.ilike(pat),
                    CustomerContact.email.ilike(pat),
                    CustomerContact.phone.ilike(pat),
                    CustomerContact.position.ilike(pat),
                    CustomerContact.account_name.ilike(pat),
                    CustomerContact.opportunity_id.ilike(pat),
                )
            )
        total = q.count()
        page = max(1, page)
        page_size = min(max(1, page_size), 200)
        rows = (
            q.order_by(CustomerContact.updated_at.desc(), CustomerContact.contact_name.asc())
            .offset((page - 1) * page_size)
            .limit(page_size)
            .all()
        )
        return {
            "total": total,
            "page": page,
            "page_size": page_size,
            "items": [_serialize_contact(r) for r in rows],
        }

    def _find_existing(
        self,
        opp_id: Optional[str],
        acct_norm: Optional[str],
        email_norm: str,
    ) -> Optional[CustomerContact]:
        if opp_id:
            return (
                self.db.query(CustomerContact)
                .filter(
                    CustomerContact.opportunity_id == opp_id,
                    CustomerContact.email_norm == email_norm,
                )
                .first()
            )
        return (
            self.db.query(CustomerContact)
            .filter(
                CustomerContact.opportunity_id.is_(None),
                CustomerContact.account_name_norm == acct_norm,
                CustomerContact.email_norm == email_norm,
            )
            .first()
        )

    def create_or_upsert_contact(
        self,
        ctx: UserContext,
        opportunity_id: Optional[str] = None,
        account_name: Optional[str] = None,
        contact_name: Optional[str] = None,
        email: Optional[str] = None,
        phone: Optional[str] = None,
        position: Optional[str] = None,
        decision_authority: Optional[str] = None,
        ip_address: Optional[str] = None,
    ) -> tuple[dict[str, Any], bool]:
        opp_clean, acct_clean, acct_norm, name_clean, email_clean, phone_clean, pos_clean, da_clean = _validate_contact_fields(
            opportunity_id, account_name, contact_name, email, phone, position, decision_authority
        )
        email_norm = normalize_email(email_clean)
        actor = _actor_label(ctx)
        now = datetime.now(timezone.utc)

        existing = self._find_existing(opp_clean, acct_norm, email_norm)
        if existing:
            existing.contact_name = name_clean
            existing.email = email_clean
            existing.email_norm = email_norm
            existing.phone = phone_clean
            existing.position = pos_clean
            existing.decision_authority = da_clean
            if acct_clean:
                existing.account_name = acct_clean
                existing.account_name_norm = acct_norm
            existing.updated_by = actor
            existing.updated_at = now
            self.db.commit()
            self.db.refresh(existing)
            log_audit_event(
                self.db,
                event_type="customer_contact_updated",
                user_id=getattr(ctx, "user_id", None),
                user_email=_actor_masked_email(ctx),
                ip_address=ip_address,
                details={
                    "contact_id": existing.id,
                    "scope": "opportunity" if existing.opportunity_id else "account",
                    "opportunity_id": existing.opportunity_id,
                    "account_name": existing.account_name,
                    "contact_email_masked": mask_email(existing.email),
                    "actor": actor,
                    "via": "manual_upsert",
                },
            )
            return _serialize_contact(existing), False

        rec = CustomerContact(
            opportunity_id=opp_clean,
            account_name=acct_clean,
            account_name_norm=acct_norm,
            contact_name=name_clean,
            email=email_clean,
            email_norm=email_norm,
            phone=phone_clean,
            position=pos_clean,
            decision_authority=da_clean,
            created_by=actor,
            updated_by=actor,
            created_at=now,
            updated_at=now,
        )
        self.db.add(rec)
        self.db.commit()
        self.db.refresh(rec)
        log_audit_event(
            self.db,
            event_type="customer_contact_created",
            user_id=getattr(ctx, "user_id", None),
            user_email=_actor_masked_email(ctx),
            ip_address=ip_address,
            details={
                "contact_id": rec.id,
                "scope": "opportunity" if rec.opportunity_id else "account",
                "opportunity_id": rec.opportunity_id,
                "account_name": rec.account_name,
                "contact_email_masked": mask_email(rec.email),
                "actor": actor,
            },
        )
        return _serialize_contact(rec), True

    def update_contact(
        self,
        ctx: UserContext,
        contact_id: str,
        opportunity_id: Optional[str] = None,
        account_name: Optional[str] = None,
        contact_name: Optional[str] = None,
        email: Optional[str] = None,
        phone: Optional[str] = None,
        position: Optional[str] = None,
        decision_authority: Optional[str] = None,
        ip_address: Optional[str] = None,
    ) -> Optional[dict[str, Any]]:
        rec = self.db.query(CustomerContact).filter(CustomerContact.id == contact_id).first()
        if not rec:
            return None

        target_opp = opportunity_id if opportunity_id is not None else rec.opportunity_id
        target_acct = account_name if account_name is not None else rec.account_name
        target_name = contact_name if contact_name is not None else rec.contact_name
        target_email = email if email is not None else rec.email
        target_phone = phone if phone is not None else rec.phone
        target_pos = position if position is not None else rec.position
        target_da = decision_authority if decision_authority is not None else rec.decision_authority

        opp_clean, acct_clean, acct_norm, name_clean, email_clean, phone_clean, pos_clean, da_clean = _validate_contact_fields(
            target_opp, target_acct, target_name, target_email, target_phone, target_pos, target_da
        )
        email_norm = normalize_email(email_clean)

        # Prevent silent collision with another contact on the same scope + email
        dup = self._find_existing(opp_clean, acct_norm, email_norm)
        if dup and dup.id != rec.id:
            raise ContactValidationError("A contact with this email already exists for this scope.")

        actor = _actor_label(ctx)
        rec.opportunity_id = opp_clean
        rec.account_name = acct_clean
        rec.account_name_norm = acct_norm
        rec.contact_name = name_clean
        rec.email = email_clean
        rec.email_norm = email_norm
        rec.phone = phone_clean
        rec.position = pos_clean
        rec.decision_authority = da_clean
        rec.updated_by = actor
        rec.updated_at = datetime.now(timezone.utc)
        self.db.commit()
        self.db.refresh(rec)

        log_audit_event(
            self.db,
            event_type="customer_contact_updated",
            user_id=getattr(ctx, "user_id", None),
            user_email=_actor_masked_email(ctx),
            ip_address=ip_address,
            details={
                "contact_id": rec.id,
                "scope": "opportunity" if rec.opportunity_id else "account",
                "opportunity_id": rec.opportunity_id,
                "account_name": rec.account_name,
                "contact_email_masked": mask_email(rec.email),
                "actor": actor,
            },
        )
        return _serialize_contact(rec)

    def delete_contact(
        self,
        ctx: UserContext,
        contact_id: str,
        ip_address: Optional[str] = None,
    ) -> bool:
        rec = self.db.query(CustomerContact).filter(CustomerContact.id == contact_id).first()
        if not rec:
            return False

        masked = mask_email(rec.email)
        scope = "opportunity" if rec.opportunity_id else "account"
        opp_id = rec.opportunity_id
        acct_name = rec.account_name
        actor = _actor_label(ctx)

        self.db.delete(rec)
        self.db.commit()

        log_audit_event(
            self.db,
            event_type="customer_contact_deleted",
            user_id=getattr(ctx, "user_id", None),
            user_email=_actor_masked_email(ctx),
            ip_address=ip_address,
            details={
                "contact_id": contact_id,
                "scope": scope,
                "opportunity_id": opp_id,
                "account_name": acct_name,
                "contact_email_masked": masked,
                "actor": actor,
            },
        )
        return True

    @staticmethod
    def generate_template_xlsx() -> io.BytesIO:
        wb = openpyxl.Workbook()
        ws = wb.active
        ws.title = "Customer Contacts"

        navy_fill = PatternFill(start_color="12284C", end_color="12284C", fill_type="solid")
        white_bold = Font(name="Calibri", size=11, bold=True, color="FFFFFF")

        ws.append(TEMPLATE_COLUMNS)
        for col_idx in range(1, len(TEMPLATE_COLUMNS) + 1):
            cell = ws.cell(row=1, column=col_idx)
            cell.fill = navy_fill
            cell.font = white_bold

        # Sample rows showing both opportunity-linked and account-linked contacts
        # ws.append(["006Qp00000as0WCIAY", "Example Account Inc.", "Jane Doe", "jane.doe@example.com", "+1-555-0101"])
        # ws.append(["", "Example Account Inc.", "John Smith", "john.smith@example.com", ""])
        ws.append(["006Qp00000as0WCIAY", "Example Account Inc.", "Jane Doe", "jane.doe@example.com", "+1-555-0101", "VP Procurement", "Yes"])
        ws.append(["", "Example Account Inc.", "John Smith", "john.smith@example.com", "", "Technical Manager", "No"])

        # widths = [24, 28, 24, 30, 18]
        widths = [24, 28, 24, 30, 18, 26, 20]
        for idx, w in enumerate(widths, start=1):
            col_letter = openpyxl.utils.get_column_letter(idx)
            ws.column_dimensions[col_letter].width = w

        guide = wb.create_sheet(title="Instructions")
        guide.append(["Column", "Required", "Notes"])
        guide.append(["Opportunity ID", "Conditional", "18-digit Salesforce ID. Required unless Account Name is given. Opportunity contacts override account contacts."])
        guide.append(["Account Name", "Conditional", "Applies to all opportunities on that account unless overridden by an opportunity-level contact."])
        guide.append(["Contact Name", "Optional", "Customer contact full name."])
        guide.append(["Email", "Required", "Valid email address. Upsert key is (Opportunity ID or Account Name, Email)."])
        guide.append(["Phone", "Optional", "Optional phone number."])
        guide.append(["Position", "Optional", "Optional job title or role (up to 255 characters)."])
        guide.append(["Decision Authority", "Optional", "Optional: Yes, No, or leave blank."])
        guide.column_dimensions["A"].width = 20
        guide.column_dimensions["B"].width = 14
        guide.column_dimensions["C"].width = 80

        buf = io.BytesIO()
        wb.save(buf)
        buf.seek(0)
        return buf

    def _parse_and_validate_excel(
        self,
        file_bytes: bytes,
        replace_all: bool = False,
    ) -> dict[str, Any]:
        try:
            wb = openpyxl.load_workbook(io.BytesIO(file_bytes), read_only=True, data_only=True)
        except Exception:
            raise ContactValidationError("Could not read Excel workbook. Please upload a valid .xlsx file.")

        ws = wb.active
        rows_iter = ws.iter_rows(values_only=True)
        try:
            header_raw = next(rows_iter)
        except StopIteration:
            raise ContactValidationError("Excel file is empty.")

        col_idx_map: dict[str, int] = {}
        for idx, h in enumerate(header_raw):
            if h is None:
                continue
            norm_h = " ".join(str(h).strip().lower().split())
            mapped = _HEADER_ALIASES.get(norm_h)
            if mapped and mapped not in col_idx_map:
                col_idx_map[mapped] = idx

        if "email" not in col_idx_map:
            raise ContactValidationError(
                "Missing required column 'Email'. Download the template to see expected columns: "
                + ", ".join(TEMPLATE_COLUMNS)
            )
        if "opportunity_id" not in col_idx_map and "account_name" not in col_idx_map:
            raise ContactValidationError(
                "Workbook must contain at least one of 'Opportunity ID' or 'Account Name'."
            )

        def _get_cell(row_tuple: tuple, field: str) -> str:
            i = col_idx_map.get(field)
            if i is None or i >= len(row_tuple) or row_tuple[i] is None:
                return ""
            return str(row_tuple[i]).strip()

        # Preload existing contacts when not replacing all
        existing_opp_map: dict[tuple[str, str], dict[str, Any]] = {}
        existing_acct_map: dict[tuple[str, str], dict[str, Any]] = {}
        if not replace_all:
            for c in self.db.query(CustomerContact).all():
                snapshot = {
                    "contact_name": c.contact_name or "",
                    "phone": c.phone or "",
                    "position": c.position or "",
                    "decision_authority": c.decision_authority or "",
                    "account_name": c.account_name or "",
                    "email": c.email,
                }
                if c.opportunity_id:
                    existing_opp_map[(c.opportunity_id, c.email_norm)] = snapshot
                elif c.account_name_norm:
                    existing_acct_map[(c.account_name_norm, c.email_norm)] = snapshot

        seen_in_file: dict[tuple[str, str, str], dict[str, Any]] = {}
        valid_rows: list[dict[str, Any]] = []
        error_rows: list[dict[str, Any]] = []
        new_count = 0
        updated_count = 0
        skipped_count = 0
        total_rows = 0

        for row_num, row_tuple in enumerate(rows_iter, start=2):
            opp_raw = _get_cell(row_tuple, "opportunity_id")
            acct_raw = _get_cell(row_tuple, "account_name")
            name_raw = _get_cell(row_tuple, "contact_name")
            email_raw = _get_cell(row_tuple, "email")
            phone_raw = _get_cell(row_tuple, "phone")
            pos_raw = _get_cell(row_tuple, "position")
            da_raw = _get_cell(row_tuple, "decision_authority")

            if not any([opp_raw, acct_raw, name_raw, email_raw, phone_raw, pos_raw, da_raw]):
                continue
            total_rows += 1

            try:
                opp_clean, acct_clean, acct_norm, name_clean, email_clean, phone_clean, pos_clean, da_clean = _validate_contact_fields(
                    opp_raw, acct_raw, name_raw, email_raw, phone_raw, pos_raw, da_raw
                )
            except ContactValidationError as exc:
                error_rows.append({
                    "row": row_num,
                    "opportunity_id": opp_raw,
                    "account_name": acct_raw,
                    "contact_name": name_raw,
                    "email": email_raw,
                    "phone": phone_raw,
                    "position": pos_raw,
                    "decision_authority": da_raw,
                    "error": str(exc),
                })
                continue

            email_norm = normalize_email(email_clean)
            scope_key = ("opp", opp_clean or "", email_norm) if opp_clean else ("acct", acct_norm or "", email_norm)

            if scope_key in seen_in_file:
                prev = seen_in_file[scope_key]
                changed = (
                    prev["contact_name"] != name_clean
                    or (prev["phone"] or "") != (phone_clean or "")
                    or (prev["position"] or "") != (pos_clean or "")
                    or (prev["decision_authority"] or "") != (da_clean or "")
                    or (acct_clean is not None and (prev["account_name"] or "") != acct_clean)
                )
                if changed:
                    updated_count += 1
                    seen_in_file[scope_key] = {
                        "contact_name": name_clean,
                        "phone": phone_clean or "",
                        "position": pos_clean or "",
                        "decision_authority": da_clean or "",
                        "account_name": acct_clean or "",
                    }
                    action = "updated"
                else:
                    skipped_count += 1
                    action = "skipped"
            else:
                existing_snap = (
                    existing_opp_map.get((opp_clean, email_norm))
                    if opp_clean
                    else existing_acct_map.get((acct_norm or "", email_norm))
                )
                if existing_snap is None:
                    new_count += 1
                    action = "new"
                else:
                    changed = (
                        existing_snap["contact_name"] != name_clean
                        or existing_snap["phone"] != (phone_clean or "")
                        or existing_snap["position"] != (pos_clean or "")
                        or existing_snap["decision_authority"] != (da_clean or "")
                        or (acct_clean is not None and existing_snap["account_name"] != acct_clean)
                    )
                    if changed:
                        updated_count += 1
                        action = "updated"
                    else:
                        skipped_count += 1
                        action = "skipped"
                seen_in_file[scope_key] = {
                    "contact_name": name_clean,
                    "phone": phone_clean or "",
                    "position": pos_clean or "",
                    "decision_authority": da_clean or "",
                    "account_name": acct_clean or "",
                }

            valid_rows.append({
                "row": row_num,
                "action": action,
                "opportunity_id": opp_clean,
                "account_name": acct_clean,
                "account_name_norm": acct_norm,
                "contact_name": name_clean,
                "email": email_clean,
                "email_norm": email_norm,
                "phone": phone_clean,
                "position": pos_clean,
                "decision_authority": da_clean,
            })

        wb.close()
        return {
            "replace_all": replace_all,
            "total_rows": total_rows,
            "new_count": new_count,
            "updated_count": updated_count,
            "skipped_count": skipped_count,
            "error_count": len(error_rows),
            "error_rows": error_rows,
            "valid_rows": valid_rows,
        }

    def preview_excel_upload(self, file_bytes: bytes, replace_all: bool = False) -> dict[str, Any]:
        parsed = self._parse_and_validate_excel(file_bytes, replace_all=replace_all)
        return {
            "replace_all": parsed["replace_all"],
            "total_rows": parsed["total_rows"],
            "new_count": parsed["new_count"],
            "updated_count": parsed["updated_count"],
            "skipped_count": parsed["skipped_count"],
            "error_count": parsed["error_count"],
            "error_rows": parsed["error_rows"][:200],
            "preview_rows": [
                {
                    "row": r["row"],
                    "action": r["action"],
                    "opportunity_id": r["opportunity_id"],
                    "account_name": r["account_name"],
                    "contact_name": r["contact_name"],
                    "email": r["email"],
                    "phone": r["phone"],
                    "position": r["position"],
                    "decision_authority": r["decision_authority"],
                }
                for r in parsed["valid_rows"][:50]
            ],
        }

    def commit_excel_upload(
        self,
        ctx: UserContext,
        file_bytes: bytes,
        filename: str,
        replace_all: bool = False,
        ip_address: Optional[str] = None,
    ) -> dict[str, Any]:
        parsed = self._parse_and_validate_excel(file_bytes, replace_all=replace_all)
        actor = _actor_label(ctx)
        now = datetime.now(timezone.utc)

        if replace_all:
            self.db.query(CustomerContact).delete()
            self.db.flush()

        for row in parsed["valid_rows"]:
            existing = self._find_existing(row["opportunity_id"], row["account_name_norm"], row["email_norm"])
            if existing:
                if row["action"] == "updated":
                    existing.contact_name = row["contact_name"]
                    existing.email = row["email"]
                    existing.email_norm = row["email_norm"]
                    existing.phone = row["phone"]
                    existing.position = row["position"]
                    existing.decision_authority = row["decision_authority"]
                    if row["account_name"]:
                        existing.account_name = row["account_name"]
                        existing.account_name_norm = row["account_name_norm"]
                    existing.updated_by = actor
                    existing.updated_at = now
            else:
                rec = CustomerContact(
                    opportunity_id=row["opportunity_id"],
                    account_name=row["account_name"],
                    account_name_norm=row["account_name_norm"],
                    contact_name=row["contact_name"],
                    email=row["email"],
                    email_norm=row["email_norm"],
                    phone=row["phone"],
                    position=row["position"],
                    decision_authority=row["decision_authority"],
                    created_by=actor,
                    updated_by=actor,
                    created_at=now,
                    updated_at=now,
                )
                self.db.add(rec)
                self.db.flush()

        upload_log = CustomerContactUpload(
            filename=(filename or "contacts.xlsx")[:255],
            replace_all=bool(replace_all),
            total_rows=parsed["total_rows"],
            new_count=parsed["new_count"],
            updated_count=parsed["updated_count"],
            skipped_count=parsed["skipped_count"],
            error_count=parsed["error_count"],
            actor_id=getattr(ctx, "user_id", None),
            actor_name=actor,
            created_at=now,
        )
        self.db.add(upload_log)
        self.db.commit()
        self.db.refresh(upload_log)

        log_audit_event(
            self.db,
            event_type="customer_contacts_uploaded",
            user_id=getattr(ctx, "user_id", None),
            user_email=_actor_masked_email(ctx),
            ip_address=ip_address,
            details={
                "upload_id": upload_log.id,
                "filename": upload_log.filename,
                "replace_all": upload_log.replace_all,
                "total_rows": upload_log.total_rows,
                "new_count": upload_log.new_count,
                "updated_count": upload_log.updated_count,
                "skipped_count": upload_log.skipped_count,
                "error_count": upload_log.error_count,
                "actor": actor,
            },
        )

        return {
            "upload": {
                "id": upload_log.id,
                "filename": upload_log.filename,
                "replace_all": upload_log.replace_all,
                "total_rows": upload_log.total_rows,
                "new_count": upload_log.new_count,
                "updated_count": upload_log.updated_count,
                "skipped_count": upload_log.skipped_count,
                "error_count": upload_log.error_count,
                "actor_name": upload_log.actor_name,
                "created_at": upload_log.created_at.isoformat() if upload_log.created_at else None,
            },
            "error_rows": parsed["error_rows"][:200],
        }

    def list_upload_history(self, limit: int = 50) -> list[dict[str, Any]]:
        rows = (
            self.db.query(CustomerContactUpload)
            .order_by(CustomerContactUpload.created_at.desc())
            .limit(min(max(1, limit), 200))
            .all()
        )
        return [
            {
                "id": r.id,
                "filename": r.filename,
                "replace_all": r.replace_all,
                "total_rows": r.total_rows,
                "new_count": r.new_count,
                "updated_count": r.updated_count,
                "skipped_count": r.skipped_count,
                "error_count": r.error_count,
                "actor_name": r.actor_name,
                "created_at": r.created_at.isoformat() if r.created_at else None,
            }
            for r in rows
        ]

    def get_internal_contacts_for_account(
        self,
        account_name: str,
        ip_address: Optional[str] = None,
    ) -> dict[str, Any]:
        acct_clean = " ".join((account_name or "").strip().split())
        acct_norm = normalize_account_name(acct_clean)
        if not acct_norm:
            raise ContactValidationError("account_name is required.")

        acct_contacts = (
            self.db.query(CustomerContact)
            .filter(
                CustomerContact.opportunity_id.is_(None),
                CustomerContact.account_name_norm == acct_norm,
            )
            .order_by(CustomerContact.created_at.asc(), CustomerContact.contact_name.asc())
            .all()
        )

        opp_bu_map: dict[str, Optional[str]] = {}
        matched_acct_display: Optional[str] = None
        active_snap = (
            self.db.query(UploadSnapshot)
            .filter(UploadSnapshot.is_active_today == True)
            .first()
        )
        if active_snap:
            active_opps = (
                self.db.query(Opportunity)
                .filter(
                    Opportunity.snapshot_id == active_snap.id,
                    Opportunity.is_deleted_or_lost == False,
                    Opportunity.account_name.is_not(None),
                )
                .all()
            )
            for opp in active_opps:
                if normalize_account_name(opp.account_name) == acct_norm:
                    if matched_acct_display is None and opp.account_name:
                        matched_acct_display = opp.account_name.strip()
                    bu_val = " ".join(
                        (opp.business_unit_raw or opp.business_unit_primary or "").strip().split()
                    ) or None
                    if opp.opportunity_id_18:
                        opp_bu_map[opp.opportunity_id_18] = bu_val

        opp_contacts: list[CustomerContact] = []
        if opp_bu_map:
            opp_contacts = (
                self.db.query(CustomerContact)
                .filter(CustomerContact.opportunity_id.in_(list(opp_bu_map.keys())))
                .order_by(CustomerContact.created_at.asc(), CustomerContact.contact_name.asc())
                .all()
            )

        if matched_acct_display is None and acct_contacts:
            matched_acct_display = acct_contacts[0].account_name
        display_name = matched_acct_display or acct_clean

        def _internal_item(c: CustomerContact, scope_label: str, bu_val: Optional[str]) -> dict[str, Any]:
            return {
                "contact_name": c.contact_name or "",
                "position": c.position,
                "decision_authority": c.decision_authority,
                "email": c.email,
                "phone": c.phone,
                "scope": scope_label,
                "business_unit": bu_val,
                "updated_at": c.updated_at.isoformat() if c.updated_at else None,
            }

        contacts_out = [_internal_item(c, "account", None) for c in acct_contacts] + [
            _internal_item(c, "opportunity", opp_bu_map.get(c.opportunity_id or ""))
            for c in opp_contacts
        ]

        log.info(
            "Internal contacts lookup completed: account=%s count=%d",
            acct_norm,
            len(contacts_out),
        )
        log_audit_event(
            self.db,
            event_type="internal_contacts_read",
            user_id="internal_service",
            user_email=None,
            ip_address=ip_address,
            details={
                "account_name": display_name,
                "count": len(contacts_out),
                "account_count": len(acct_contacts),
                "opportunity_count": len(opp_contacts),
                "contact_emails_masked": [mask_email(item["email"]) for item in contacts_out],
            },
        )

        return {
            "account_name": display_name,
            "account_name_norm": acct_norm,
            "count": len(contacts_out),
            "contacts": contacts_out,
        }

    def get_internal_contact_accounts(
        self,
        ip_address: Optional[str] = None,
    ) -> dict[str, Any]:
        account_stats: dict[str, dict[str, Any]] = {}

        acct_rows = (
            self.db.query(CustomerContact)
            .filter(
                CustomerContact.opportunity_id.is_(None),
                CustomerContact.account_name_norm.is_not(None),
            )
            .all()
        )
        for c in acct_rows:
            norm = c.account_name_norm
            if not norm:
                continue
            entry = account_stats.setdefault(
                norm,
                {
                    "account_name": (c.account_name or norm).strip(),
                    "contact_count": 0,
                    "account_contact_count": 0,
                    "opportunity_contact_count": 0,
                },
            )
            entry["account_contact_count"] += 1
            entry["contact_count"] += 1

        opp_rows = (
            self.db.query(CustomerContact)
            .filter(CustomerContact.opportunity_id.is_not(None))
            .all()
        )
        if opp_rows:
            active_snap = (
                self.db.query(UploadSnapshot)
                .filter(UploadSnapshot.is_active_today == True)
                .first()
            )
            if active_snap:
                opp_ids = list({c.opportunity_id for c in opp_rows if c.opportunity_id})
                active_opps = (
                    self.db.query(Opportunity.opportunity_id_18, Opportunity.account_name)
                    .filter(
                        Opportunity.snapshot_id == active_snap.id,
                        Opportunity.is_deleted_or_lost == False,
                        Opportunity.opportunity_id_18.in_(opp_ids),
                        Opportunity.account_name.is_not(None),
                    )
                    .all()
                )
                opp_acct_map = {oid: acct for oid, acct in active_opps if oid and acct}
                for c in opp_rows:
                    raw_acct = opp_acct_map.get(c.opportunity_id or "")
                    norm = normalize_account_name(raw_acct)
                    if not norm:
                        continue
                    clean_acct = " ".join((raw_acct or "").strip().split())
                    entry = account_stats.setdefault(
                        norm,
                        {
                            "account_name": clean_acct,
                            "contact_count": 0,
                            "account_contact_count": 0,
                            "opportunity_contact_count": 0,
                        },
                    )
                    if clean_acct:
                        entry["account_name"] = clean_acct
                    entry["opportunity_contact_count"] += 1
                    entry["contact_count"] += 1

        accounts_out = sorted(account_stats.values(), key=lambda x: x["account_name"].lower())
        total_contacts = sum(a["contact_count"] for a in accounts_out)

        log.info("Internal contact accounts lookup completed: accounts=%d", len(accounts_out))
        log_audit_event(
            self.db,
            event_type="internal_contact_accounts_read",
            user_id="internal_service",
            user_email=None,
            ip_address=ip_address,
            details={
                "account_count": len(accounts_out),
                "total_contacts": total_contacts,
            },
        )

        return {
            "count": len(accounts_out),
            "accounts": accounts_out,
        }
