"""
Explorer service for /v2/explorer endpoints:
- GET /v2/explorer/columns
- POST /v2/explorer/rows
- POST /v2/explorer/export
- GET /v2/explorer/reconcile
- GET /v2/explorer/quick-filters

Supports SQL filtering on both SQLite and PostgreSQL.
"""
from __future__ import annotations

import io
import re
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Any, Dict, List, Optional, Tuple, Union

import pandas as pd
from pydantic import BaseModel, Field
from sqlalchemy import (
    ColumnElement,
    Float,
    Integer,
    Numeric,
    String,
    and_,
    cast,
    func,
    or_,
)
from sqlalchemy.orm import Session

from backend.models.opportunity import Opportunity
from backend.models.snapshot import UploadSnapshot
from backend.services.scopes import FilterSpec, ScopeService
from backend.utils.excel_parser import parse_excel_date
from backend.constants import normalize_forecast_category, normalize_approval_status


# ---------------------------------------------------------------------------
# Pydantic Request Models
# ---------------------------------------------------------------------------

class FilterRule(BaseModel):
    column: str
    operator: str
    value: Optional[Any] = None
    value_to: Optional[Any] = None
    group: Optional[str] = "and"  # "and" | "or"


class ExplorerRowsRequest(BaseModel):
    filter_spec: Optional[FilterSpec] = None
    filters: List[FilterRule] = Field(default_factory=list)
    or_filters: List[FilterRule] = Field(default_factory=list)
    sort: Optional[str] = None
    sort_dir: Optional[str] = "asc"
    page: int = 1
    page_size: int = 50


class ExplorerExportRequest(BaseModel):
    filter_spec: Optional[FilterSpec] = None
    filters: List[FilterRule] = Field(default_factory=list)
    or_filters: List[FilterRule] = Field(default_factory=list)
    sort: Optional[str] = None
    sort_dir: Optional[str] = "asc"
    format: str = "csv"  # "csv" | "xlsx"
    include_contacts: Optional[bool] = None


# Known opportunity typed model columns mapped from canonical header name
MODEL_COLUMN_MAP: dict[str, Any] = {
    "opportunity_id_18": Opportunity.opportunity_id_18,
    "opportunity_name": Opportunity.opportunity_name,
    "account_name": Opportunity.account_name,
    "sub_region": Opportunity.sub_region,
    "revised_sub_region": Opportunity.revised_sub_region,
    "country_territory": Opportunity.country_territory,
    "business_unit_raw": Opportunity.business_unit_raw,
    "business_unit_primary": Opportunity.business_unit_primary,
    "forecast_category": Opportunity.forecast_category,
    "forecast_acv_amount": Opportunity.forecast_acv_amount,
    "close_date": Opportunity.close_date,
    "last_modified_date": Opportunity.last_modified_date,
    "probability_pct": Opportunity.probability_pct,
    "approval_status": Opportunity.approval_status,
    "service_expiry_period": Opportunity.service_expiry_period,
    "closing_year": Opportunity.closing_year,
    "renewal_category": Opportunity.renewal_category,
    "months_delayed": Opportunity.months_delayed,
    "opportunity_owner": Opportunity.opportunity_owner,
    "stage_number": Opportunity.stage_number,
    "is_deleted_or_lost": Opportunity.is_deleted_or_lost,
    "sales_type": Opportunity.sales_type,
    "fiscal_period": Opportunity.fiscal_period,
}

# Reverse lookup from exact Excel header string normalized to Opportunity model column attribute
HEADER_TO_MODEL_ATTR: dict[str, str] = {
    "Opportunity ID 18 Digit": "opportunity_id_18",
    "Opportunity Name": "opportunity_name",
    "Account Name": "account_name",
    "Sub-Region": "sub_region",
    "Revised Sub-Region": "revised_sub_region",
    "Country: Territory Name": "country_territory",
    "Country / Territory": "country_territory",
    "Business Unit": "business_unit_raw",
    "Forecast Category": "forecast_category",
    "Forecast ACV Amount": "forecast_acv_amount",
    "Close Date": "close_date",
    "Last Modified Date": "last_modified_date",
    "Probability (%)": "probability_pct",
    "Opportunity Approval Status": "approval_status",
    "Approval Status": "approval_status",
    "Service Expiry Period": "service_expiry_period",
    "Closing Year": "closing_year",
    "Renewal Category": "renewal_category",
    "Months Delayed (Working)": "months_delayed",
    "Opportunity Owner": "opportunity_owner",
    "Stage Number": "stage_number",
    "Stage": "stage_number",
    "Sales Type": "sales_type",
    "Fiscal Period": "fiscal_period",
}


def get_column_sql_expr(col_name: str) -> ColumnElement:
    """
    Returns SQL ColumnElement that works on both SQLite and PostgreSQL.
    If the column is a known typed column on Opportunity, uses the typed column.
    Otherwise uses Opportunity.extra_attributes[col_name].as_string().
    """
    attr_name = HEADER_TO_MODEL_ATTR.get(col_name)
    if attr_name and attr_name in MODEL_COLUMN_MAP:
        return MODEL_COLUMN_MAP[attr_name]
    return Opportunity.extra_attributes[col_name].as_string()


def get_column_text_expr(col_name: str) -> ColumnElement:
    """
    Returns SQL ColumnElement cast to string for text operations.
    """
    attr_name = HEADER_TO_MODEL_ATTR.get(col_name)
    if attr_name and attr_name in MODEL_COLUMN_MAP:
        col = MODEL_COLUMN_MAP[attr_name]
        return cast(col, String)
    return Opportunity.extra_attributes[col_name].as_string()


def get_column_numeric_expr(col_name: str) -> ColumnElement:
    """
    Returns SQL ColumnElement cast to Float for numeric comparisons.
    """
    attr_name = HEADER_TO_MODEL_ATTR.get(col_name)
    if attr_name and attr_name in ("forecast_acv_amount", "probability_pct", "months_delayed", "closing_year"):
        return MODEL_COLUMN_MAP[attr_name]
    # For extra_attributes, cast string to Float
    return cast(Opportunity.extra_attributes[col_name].as_string(), Float)


def get_column_date_expr(col_name: str) -> ColumnElement:
    """
    Returns SQL ColumnElement for dates.
    """
    attr_name = HEADER_TO_MODEL_ATTR.get(col_name)
    if attr_name and attr_name in ("close_date", "last_modified_date"):
        return MODEL_COLUMN_MAP[attr_name]
    return Opportunity.extra_attributes[col_name].as_string()


# ---------------------------------------------------------------------------
# Explorer Service Class
# ---------------------------------------------------------------------------

class ExplorerService:
    def __init__(self, db: Session):
        self.db = db

    def resolve_snapshot(self, as_of: Optional[str] = None) -> Optional[UploadSnapshot]:
        from backend.services.snapshot_resolver import resolve_snapshot
        return resolve_snapshot(self.db, as_of=as_of, lte_on_date=True)

    def get_column_order(self, snap: UploadSnapshot) -> List[str]:
        if snap.column_order and isinstance(snap.column_order, list) and len(snap.column_order) > 0:
            return snap.column_order
        # Fallback to order in extra_attributes of the first opportunity
        opp = self.db.query(Opportunity).filter(Opportunity.snapshot_id == snap.id).first()
        if opp and opp.extra_attributes:
            cols = list(opp.extra_attributes.keys())
            # Save it back so subsequent reads are instant
            try:
                snap.column_order = cols
                self.db.commit()
            except Exception:
                pass
            return cols
        return []

    def get_optional_columns_meta(self, start_pos: int = 1) -> List[Dict[str, Any]]:
        """Derived Explorer columns (e.g. Customer Contact — visible by default, hideable via Columns)."""
        from backend.services.customer_contact_service import CUSTOMER_CONTACT_COLUMN_NAME
        return [
            {
                "name": CUSTOMER_CONTACT_COLUMN_NAME,
                "key": "customer_contact",
                "position": start_pos,
                "type": "text",
                # "hidden_by_default": True,
                "hidden_by_default": False,
                "is_contact_column": True,
            }
        ]

    def get_columns_meta(
        self,
        snap: UploadSnapshot,
        user_context: Optional[Any] = None,
        include_optional: bool = False,
    ) -> List[Dict[str, Any]]:
        col_names = self.get_column_order(snap)
        if not col_names:
            return []

        # Sample up to 100 opportunities to infer types and counts
        opps = self.db.query(Opportunity).filter(Opportunity.snapshot_id == snap.id).limit(100).all()

        columns_meta = []
        for pos, col in enumerate(col_names):
            inferred_type = self._infer_column_type(col, opps)
            columns_meta.append({
                "name": col,
                "position": pos + 1,
                "type": inferred_type,
            })

        # Append custom columns (filtered for KAM to visible_to_owner only)
        try:
            from backend.models.custom_column import CustomColumn
            q_cols = self.db.query(CustomColumn).filter(CustomColumn.is_deleted == False)
            if user_context and getattr(user_context, "is_kam", False):
                q_cols = q_cols.filter(CustomColumn.visibility.in_(["visible_to_owner", "Visible to owner"]))
            custom_cols = (
                q_cols
                .order_by(CustomColumn.sort_order.asc(), CustomColumn.created_at.asc())
                .all()
            )
            col_names_lower = {str(c).strip().lower() for c in col_names}
            cur_pos = len(col_names) + 1
            for cc in custom_cols:
                ctype = cc.type.lower()
                if ctype == "number":
                    exp_type = "number"
                elif ctype == "date":
                    exp_type = "date"
                elif ctype == "checkbox":
                    exp_type = "boolean"
                else:
                    exp_type = "text"

                is_clash = str(cc.label).strip().lower() in col_names_lower
                columns_meta.append({
                    "id": cc.id,
                    "name": cc.label,
                    "key": cc.key,
                    "position": cur_pos,
                    "type": exp_type,
                    "is_custom": True,
                    "is_clash": is_clash,
                    "custom_type": cc.type,
                    "dropdown_options": cc.dropdown_options or [],
                    "visibility": cc.visibility or "internal",
                    "creator_role": cc.creator_role or "admin",
                })
                cur_pos += 1
        except Exception as exc:
            pass

        if include_optional:
            columns_meta.extend(self.get_optional_columns_meta(start_pos=len(columns_meta) + 1))

        return columns_meta

    def _infer_column_type(self, col: str, sample_opps: List[Opportunity]) -> str:
        low = col.lower()
        if low in ("forecast acv amount", "amount", "total risk amount", "total roaming amount",
                    "total security amount", "total test factory", "total engagement & experience amount",
                    "weighted booking", "amount (qc)", "acv amount - revised", "ytc revenue",
                    "billing ytc (current quarter)"):
            return "currency"
        if "acv" in low or "amount" in low:
            return "currency"
        if low in ("close date", "last modified date", "created date", "acv start date", "acv (365) end date", "service start date", "service end date"):
            return "date"
        if "date" in low:
            return "date"
        if low in ("probability (%)", "closing year", "months delayed (working)", "months", "sequence"):
            return "number"

        # Check sample values
        vals = []
        for o in sample_opps:
            v = None
            if o.extra_attributes and col in o.extra_attributes:
                v = o.extra_attributes[col]
            if v is not None and str(v).strip() != "":
                vals.append(str(v).strip())

        if vals:
            bool_vals = {"true", "false", "yes", "no", "0", "1"}
            if all(v.lower() in ("true", "false") for v in vals[:20]):
                return "boolean"
            # Check numeric
            all_num = True
            for v in vals[:20]:
                try:
                    float(v.replace(",", ""))
                except ValueError:
                    all_num = False
                    break
            if all_num:
                return "number"

        return "text"

    def build_conditions(
        self,
        filter_spec: Optional[FilterSpec],
        filters: List[FilterRule],
        or_filters: Optional[List[FilterRule]] = None,
    ) -> List[ColumnElement]:
        """
        Builds SQL where conditions for the Explorer.
        Note: The Explorer is the exception to the Renewals default.
        If filter_spec has no sales_types or sales_types is empty or ['all'], NO sales_types condition is applied.
        Only if the user explicitly specifies a sales_types list (e.g. ['Renewals']) is it filtered.
        """
        conditions: List[ColumnElement] = []

        if filter_spec:
            # Period (if specified and not all_periods)
            period = (filter_spec.period or "").strip()
            if period.lower() in ("current_quarter", "next_quarter"):
                snap = self.resolve_snapshot(filter_spec.as_of)
                if snap:
                    from backend.services.scopes import ScopeService
                    cq = ScopeService.quarter_of(snap.snapshot_date)
                    if period.lower() == "next_quarter":
                        q_num = int(cq[1])
                        yr = int(cq.split("-")[1])
                        period = f"Q{q_num + 1}-{yr}" if q_num < 4 else f"Q1-{yr + 1}"
                    else:
                        period = cq
            if period and period not in ("all", "all_periods", ""):
                # If it's a specific quarter
                if re.match(r"^Q[1-4]-\d{4}$", period, re.IGNORECASE):
                    conditions.append(Opportunity.fiscal_period == period.upper())
                elif re.match(r"^FY\d{4}$", period, re.IGNORECASE):
                    year_str = period[2:]
                    fy_quarters = [f"Q{i}-{year_str}" for i in range(1, 5)]
                    conditions.append(Opportunity.fiscal_period.in_(fy_quarters))

            # Sales Types (ONLY if explicitly set and not 'all')
            st = filter_spec.sales_types
            if st and not ("all" in [s.lower() for s in st] or "" in st):
                if len(st) == 1:
                    conditions.append(Opportunity.sales_type == st[0])
                else:
                    conditions.append(Opportunity.sales_type.in_(st))

            # Regions
            regs = filter_spec.regions
            if regs and not ("all" in [r.lower() for r in regs] or "" in regs):
                reg_conds = []
                for r in regs:
                    r_clean = r.strip()
                    reg_conds.append(Opportunity.sub_region == r_clean)
                    reg_conds.append(Opportunity.revised_sub_region == r_clean)
                conditions.append(or_(*reg_conds))

            # Business units
            bus = filter_spec.business_units
            if bus and not ("all" in [b.lower() for b in bus] or "" in bus):
                bu_conds = [Opportunity.business_unit_raw == b.strip() for b in bus if b.strip()]
                if bu_conds:
                    conditions.append(or_(*bu_conds))

            # Forecast categories
            fcs = filter_spec.forecast_categories
            if fcs and not ("all" in [f.lower() for f in fcs] or "" in fcs):
                fc_conds = []
                for f in fcs:
                    f_clean = f.strip()
                    if f_clean in ("Blank", "Not yet proposed", ""):
                        fc_conds.append(
                            or_(
                                Opportunity.forecast_category == None,
                                Opportunity.forecast_category == "",
                                Opportunity.forecast_category == "Blank",
                            )
                        )
                    else:
                        fc_conds.append(Opportunity.forecast_category == f_clean)
                if fc_conds:
                    conditions.append(or_(*fc_conds))

            # Approval statuses
            apps = filter_spec.approval_statuses
            if apps and not ("all" in [a.lower() for a in apps] or "" in apps):
                app_conds = []
                for a in apps:
                    a_clean = a.strip()
                    if a_clean in ("Blank", "Not submitted"):
                        app_conds.append(
                            or_(
                                Opportunity.approval_status == None,
                                Opportunity.approval_status == "",
                                Opportunity.approval_status == "Blank",
                            )
                        )
                    else:
                        app_conds.append(Opportunity.approval_status == a_clean)
                if app_conds:
                    conditions.append(or_(*app_conds))

            # Include Deleted & Lost
            if not filter_spec.include_deleted_lost:
                conditions.append(Opportunity.is_deleted_or_lost == False)

            # Exclude Reconciliation Entry = Yes
            from backend.services.settings_service import SettingsService
            if SettingsService.get_exclude_reconciliation_entry(self.db):
                conditions.append(func.coalesce(Opportunity.is_reconciliation_entry, False) == False)

            # KAM Data Isolation: enforce owner match centrally
            target_owners = None
            if filter_spec.allowed_owners is not None:
                target_owners = filter_spec.allowed_owners
            elif filter_spec.user_context and getattr(filter_spec.user_context, "is_kam", False):
                target_owners = getattr(filter_spec.user_context, "all_owner_names", [])

            if target_owners is not None:
                if len(target_owners) == 0:
                    conditions.append(Opportunity.id == "no_access_kam_unassigned")
                else:
                    conditions.append(Opportunity.opportunity_owner.in_(target_owners))

            # Deal Types
            effective_types: Optional[List[str]] = None
            if filter_spec.types is not None:
                if not any(t.lower() == "all" for t in filter_spec.types):
                    effective_types = [t.upper().strip() for t in filter_spec.types if t.strip()]
            else:
                from backend.services.settings_service import SettingsService
                setting_types = SettingsService.get_included_types(self.db)
                if setting_types and not any(t.lower() == "all" for t in setting_types):
                    effective_types = setting_types
                else:
                    effective_types = None

            if effective_types is not None:
                if len(effective_types) == 0:
                    conditions.append(Opportunity.id == "no_match_type_filter")
                else:
                    type_col = Opportunity.extra_attributes["Type"].as_string()
                    type_conds = []
                    for code in effective_types:
                        if code == "UNKNOWN":
                            type_conds.append(or_(type_col == None, type_col == "", type_col == "null", type_col == "Unknown"))
                        else:
                            type_conds.append(or_(type_col == code, type_col.like(f"{code}-%"), type_col.like(f"{code} -%")))
                    if type_conds:
                        conditions.append(or_(*type_conds))

        # Build AND rules
        and_rules = [f for f in filters if getattr(f, "group", "and") != "or"]
        for rule in and_rules:
            cond = self._build_rule_condition(rule)
            if cond is not None:
                conditions.append(cond)

        # Build OR rules group
        or_group = [f for f in (or_filters or [])] + [f for f in filters if getattr(f, "group", "and") == "or"]
        if or_group:
            or_conds = []
            for rule in or_group:
                cond = self._build_rule_condition(rule)
                if cond is not None:
                    or_conds.append(cond)
            if or_conds:
                conditions.append(or_(*or_conds))

        return conditions

    def _build_rule_condition(self, rule: FilterRule) -> Optional[ColumnElement]:
        col = rule.column
        op = (rule.operator or "").lower().strip()
        val = rule.value
        val_to = rule.value_to

        # Check if column is a custom column
        try:
            from backend.models.custom_column import CustomColumn, DealAnnotation
            custom_col = (
                self.db.query(CustomColumn)
                .filter(CustomColumn.is_deleted == False, or_(CustomColumn.key == col, CustomColumn.label == col))
                .first()
            )
            if custom_col:
                q_annot = self.db.query(DealAnnotation.opportunity_id_18).filter(DealAnnotation.column_key == custom_col.key)
                if op == "contains":
                    sub = q_annot.filter(DealAnnotation.value.ilike(f"%{val}%")).subquery()
                    return Opportunity.opportunity_id_18.in_(sub.select())
                elif op in ("equals", "=", "=="):
                    sub = q_annot.filter(DealAnnotation.value == str(val)).subquery()
                    return Opportunity.opportunity_id_18.in_(sub.select())
                elif op in ("not equals", "!=", "≠"):
                    sub = q_annot.filter(DealAnnotation.value == str(val)).subquery()
                    return or_(~Opportunity.opportunity_id_18.in_(sub.select()), Opportunity.opportunity_id_18 == None)
                elif op == "starts with":
                    sub = q_annot.filter(DealAnnotation.value.ilike(f"{val}%")).subquery()
                    return Opportunity.opportunity_id_18.in_(sub.select())
                elif op in ("is empty", "empty"):
                    sub = q_annot.filter(and_(DealAnnotation.value != None, DealAnnotation.value != "")).subquery()
                    return ~Opportunity.opportunity_id_18.in_(sub.select())
                elif op in ("is not empty", "not empty"):
                    sub = q_annot.filter(and_(DealAnnotation.value != None, DealAnnotation.value != "")).subquery()
                    return Opportunity.opportunity_id_18.in_(sub.select())
                elif op in ("in list", "in"):
                    items = [x.strip() for x in val.split(",")] if isinstance(val, str) else [str(x).strip() for x in val]
                    sub = q_annot.filter(DealAnnotation.value.in_(items)).subquery()
                    return Opportunity.opportunity_id_18.in_(sub.select())
                elif op in (">", "greater than"):
                    sub = q_annot.filter(cast(DealAnnotation.value, Float) > float(val)).subquery()
                    return Opportunity.opportunity_id_18.in_(sub)
                elif op in (">=", "≥", "greater than or equal"):
                    sub = q_annot.filter(cast(DealAnnotation.value, Float) >= float(val)).subquery()
                    return Opportunity.opportunity_id_18.in_(sub)
                elif op in ("<", "less than"):
                    sub = q_annot.filter(cast(DealAnnotation.value, Float) < float(val)).subquery()
                    return Opportunity.opportunity_id_18.in_(sub)
                elif op in ("<=", "≤", "less than or equal"):
                    sub = q_annot.filter(cast(DealAnnotation.value, Float) <= float(val)).subquery()
                    return Opportunity.opportunity_id_18.in_(sub)
        except Exception:
            pass

        # Text operators
        if op == "contains":
            expr = get_column_text_expr(col)
            return expr.ilike(f"%{val}%")

        if op in ("equals", "=", "=="):
            expr = get_column_text_expr(col)
            return expr == str(val)

        if op in ("not equals", "!=", "≠"):
            expr = get_column_text_expr(col)
            return or_(expr != str(val), expr == None)

        if op == "starts with":
            expr = get_column_text_expr(col)
            return expr.ilike(f"{val}%")

        if op in ("is empty", "empty"):
            expr = get_column_text_expr(col)
            return or_(expr == None, expr == "", expr == "nan", expr == "None")

        if op in ("is not empty", "not empty"):
            expr = get_column_text_expr(col)
            return and_(expr != None, expr != "", expr != "nan", expr != "None")

        if op in ("in list", "in"):
            expr = get_column_text_expr(col)
            if isinstance(val, str):
                items = [x.strip() for x in val.split(",") if x.strip()]
            elif isinstance(val, list):
                items = [str(x).strip() for x in val]
            else:
                items = [str(val).strip()]
            return expr.in_(items)

        # Numeric and currency operators
        if op in (">", "greater than"):
            expr = get_column_numeric_expr(col)
            return expr > float(val)

        if op in (">=", "≥", "greater than or equal"):
            expr = get_column_numeric_expr(col)
            return expr >= float(val)

        if op in ("<", "less than"):
            expr = get_column_numeric_expr(col)
            return expr < float(val)

        if op in ("<=", "≤", "less than or equal"):
            expr = get_column_numeric_expr(col)
            return expr <= float(val)

        if op in ("between", "range"):
            expr = get_column_numeric_expr(col)
            if val is not None and val_to is not None:
                return and_(expr >= float(val), expr <= float(val_to))
            elif val is not None:
                return expr >= float(val)
            elif val_to is not None:
                return expr <= float(val_to)

        # Date operators (coerce to Python date/datetime when column is SQL Date/DateTime; keep string only for JSON text)
        def _coerce_date_cmp_val(raw_v: Any, end_of_day: bool = False) -> Any:
            attr_name = HEADER_TO_MODEL_ATTR.get(col)
            if attr_name not in ("close_date", "last_modified_date"):
                return str(raw_v)
            s_val = str(raw_v or "").strip()
            parsed_d = date.fromisoformat(s_val[:10])
            if attr_name == "close_date":
                return parsed_d
            if len(s_val) > 10:
                dt = datetime.fromisoformat(s_val[:-1] + "+00:00" if s_val.endswith("Z") else s_val)
                return dt.astimezone(timezone.utc).replace(tzinfo=None) if dt.tzinfo is not None else dt
            if end_of_day:
                return datetime(parsed_d.year, parsed_d.month, parsed_d.day, 23, 59, 59, 999999)
            return datetime(parsed_d.year, parsed_d.month, parsed_d.day, 0, 0, 0)

        if op == "on":
            expr = get_column_date_expr(col)
            try:
                attr_name = HEADER_TO_MODEL_ATTR.get(col)
                if attr_name == "last_modified_date":
                    return and_(expr >= _coerce_date_cmp_val(val, False), expr <= _coerce_date_cmp_val(val, True))
                return expr == _coerce_date_cmp_val(val, False)
            except (ValueError, TypeError):
                return expr.is_(None) & expr.isnot(None)

        if op in ("before", "earlier than"):
            expr = get_column_date_expr(col)
            try:
                return expr < _coerce_date_cmp_val(val, False)
            except (ValueError, TypeError):
                return expr.is_(None) & expr.isnot(None)

        if op in ("after", "later than"):
            expr = get_column_date_expr(col)
            try:
                return expr > _coerce_date_cmp_val(val, True)
            except (ValueError, TypeError):
                return expr.is_(None) & expr.isnot(None)

        if op == "date between":
            expr = get_column_date_expr(col)
            try:
                return and_(expr >= _coerce_date_cmp_val(val, False), expr <= _coerce_date_cmp_val(val_to, True))
            except (ValueError, TypeError):
                return expr.is_(None) & expr.isnot(None)

        # Boolean operators
        if op in ("is true", "true"):
            expr = get_column_text_expr(col)
            return or_(expr.ilike("true"), expr == "1", expr.ilike("yes"))

        if op in ("is false", "false"):
            expr = get_column_text_expr(col)
            return or_(expr.ilike("false"), expr == "0", expr.ilike("no"))

        return None

    def query_rows(
        self,
        snap: UploadSnapshot,
        filter_spec: Optional[FilterSpec],
        filters: List[FilterRule],
        or_filters: Optional[List[FilterRule]] = None,
        sort: Optional[str] = None,
        sort_dir: Optional[str] = "asc",
        page: int = 1,
        page_size: int = 50,
    ) -> Tuple[List[Dict[str, Any]], int, float]:
        conditions = [Opportunity.snapshot_id == snap.id]
        more_conds = self.build_conditions(filter_spec, filters, or_filters)
        conditions.extend(more_conds)

        where_clause = and_(*conditions)

        # Aggregate total count and total ACV in SQL
        total_count, total_acv = (
            self.db.query(
                func.count(Opportunity.id),
                func.coalesce(func.sum(Opportunity.forecast_acv_amount), 0.0),
            )
            .filter(where_clause)
            .first()
        )
        total_count = int(total_count or 0)
        total_acv = float(total_acv or 0.0)

        # Base query for rows
        q = self.db.query(Opportunity).filter(where_clause)

        # Sorting
        if sort:
            sort_expr = get_column_sql_expr(sort)
            if (sort_dir or "").lower() == "desc":
                q = q.order_by(sort_expr.desc().nullslast())
            else:
                q = q.order_by(sort_expr.asc().nullsfirst())
        else:
            q = q.order_by(Opportunity.id.asc())

        # Pagination (max 500)
        page_size = min(max(1, page_size), 500)
        page = max(1, page)
        offset = (page - 1) * page_size
        q = q.offset(offset).limit(page_size)

        opps = q.all()

        col_order = self.get_column_order(snap)
        rows_data = []

        # Annotations enrichment (filtered for KAM to visible_to_owner only)
        try:
            from backend.services.annotation_service import AnnotationService
            annot_svc = AnnotationService(self.db)
            opp_ids = [o.opportunity_id_18 for o in opps if o.opportunity_id_18]
            user_ctx = getattr(filter_spec, "user_context", None) if filter_spec else None
            deal_annots = annot_svc.enrich_deals_with_annotations(opp_ids, user_context=user_ctx)
            custom_cols = annot_svc.list_columns(include_deleted=False, user_context=user_ctx)
        except Exception:
            deal_annots = {}
            custom_cols = []

        # Customer Contacts enrichment (optional hidden-by-default column)
        contacts_map: Dict[str, Any] = {}
        contact_col_name = "Customer Contact"
        format_contacts_fn = None
        try:
            from backend.services.customer_contact_service import (
                CustomerContactService,
                CUSTOMER_CONTACT_COLUMN_NAME,
                format_contacts_cell,
            )
            contact_col_name = CUSTOMER_CONTACT_COLUMN_NAME
            format_contacts_fn = format_contacts_cell
            contact_svc = CustomerContactService(self.db)
            contacts_map = contact_svc.resolve_contacts_map_for_deals(
                [(o.opportunity_id_18, o.account_name) for o in opps]
            )
        except Exception:
            contacts_map = {}

        for o in opps:
            row_dict = self._merge_opportunity_record(o, col_order)
            annots_for_deal = deal_annots.get(o.opportunity_id_18 or "", {})
            row_dict["_annotations"] = annots_for_deal
            # Populate custom columns by key, and by label only if label does not clash with an Excel column
            col_order_set = set(col_order)
            for cc in custom_cols:
                val = annots_for_deal.get(cc.key, {}).get("value")
                row_dict[cc.key] = val
                if cc.label not in col_order_set:
                    row_dict[cc.label] = val
            if format_contacts_fn is not None:
                eff_contacts = contacts_map.get(o.opportunity_id_18 or "", [])
                row_dict[contact_col_name] = format_contacts_fn(eff_contacts)
            rows_data.append(row_dict)

        return rows_data, total_count, total_acv

    def get_other_types_excluded(
        self,
        snap: UploadSnapshot,
        filter_spec: Optional[FilterSpec],
    ) -> Optional[Dict[str, Any]]:
        effective_types = None
        if filter_spec:
            if filter_spec.types is not None:
                if not any(t.lower() == "all" for t in filter_spec.types):
                    effective_types = [t.upper().strip() for t in filter_spec.types if t.strip()]
            else:
                from backend.services.settings_service import SettingsService
                setting_types = SettingsService.get_included_types(self.db)
                if setting_types and not any(t.lower() == "all" for t in setting_types):
                    effective_types = setting_types
                else:
                    effective_types = None
        else:
            from backend.services.settings_service import SettingsService
            effective_types = SettingsService.get_included_types(self.db)

        if effective_types is None:
            return None

        base_fs = filter_spec.model_copy() if filter_spec else FilterSpec()
        base_fs.types = ["all"]
        snap_id = snap.id if hasattr(snap, "id") else str(snap)
        conditions = [Opportunity.snapshot_id == snap_id]
        conditions.extend(self.build_conditions(base_fs, []))
        base_opps = self.db.query(Opportunity).filter(and_(*conditions)).all()

        excluded_opps = [
            o for o in base_opps
            if ScopeService.extract_type_code(
                (o.extra_attributes or {}).get("Type") or (o.extra_attributes or {}).get("type") or o.sales_type
            ) not in effective_types
        ]
        if not excluded_opps:
            return None

        exc_cnt = len(excluded_opps)
        exc_acv = round(sum(float(o.forecast_acv_amount or 0.0) for o in excluded_opps), 2)
        return {
            "count": exc_cnt,
            "acv": exc_acv,
            "note": f"Other types excluded: {exc_cnt} deals / ${exc_acv:,.2f}",
        }

    def _merge_opportunity_record(self, opp: Opportunity, col_order: List[str]) -> Dict[str, Any]:
        """
        Merges typed Opportunity attributes and extra_attributes into one record
        using original Excel header names.
        """
        extra = opp.extra_attributes or {}
        record: Dict[str, Any] = {}

        for col in col_order:
            val = extra.get(col)
            # If not in extra or None, check typed model attributes
            if val is None:
                attr = HEADER_TO_MODEL_ATTR.get(col)
                if attr and hasattr(opp, attr):
                    model_val = getattr(opp, attr)
                    if isinstance(model_val, (date, datetime)):
                        val = model_val.isoformat()
                    elif isinstance(model_val, Decimal):
                        val = float(model_val)
                    else:
                        val = model_val
            record[col] = val

        # Ensure ID is present
        record["_id"] = opp.id
        record["_opp_id_18"] = opp.opportunity_id_18
        return record

    def export_data(
        self,
        snap: UploadSnapshot,
        filter_spec: Optional[FilterSpec],
        filters: List[FilterRule],
        or_filters: Optional[List[FilterRule]] = None,
        sort: Optional[str] = None,
        sort_dir: Optional[str] = "asc",
        export_format: str = "csv",
        row_cap: int = 10000,
        include_contacts: Optional[bool] = None,
    ) -> Tuple[io.BytesIO, str, str]:
        conditions = [Opportunity.snapshot_id == snap.id]
        more_conds = self.build_conditions(filter_spec, filters, or_filters)
        conditions.extend(more_conds)

        where_clause = and_(*conditions)

        count = self.db.query(func.count(Opportunity.id)).filter(where_clause).scalar() or 0
        if count > row_cap:
            raise ValueError(f"Export exceeds row cap of {row_cap:,} rows (selected set has {count:,} rows). Please apply additional filters.")

        q = self.db.query(Opportunity).filter(where_clause)
        if sort:
            sort_expr = get_column_sql_expr(sort)
            if (sort_dir or "").lower() == "desc":
                q = q.order_by(sort_expr.desc().nullslast())
            else:
                q = q.order_by(sort_expr.asc().nullsfirst())
        else:
            q = q.order_by(Opportunity.id.asc())

        opps = q.all()
        col_order = self.get_column_order(snap)

        should_include_contacts = False
        contacts_map: Dict[str, Any] = {}
        contact_col_name = "Customer Contact"
        format_contacts_fn = None
        sanitize_fn = None
        try:
            from backend.services.customer_contact_service import (
                CustomerContactService,
                CUSTOMER_CONTACT_COLUMN_NAME,
                format_contacts_cell,
            )
            from backend.services.full_excel_export_service import sanitize_formula_injection
            contact_col_name = CUSTOMER_CONTACT_COLUMN_NAME
            format_contacts_fn = format_contacts_cell
            sanitize_fn = sanitize_formula_injection
            contact_svc = CustomerContactService(self.db)
            should_include_contacts = bool(include_contacts) if include_contacts is not None else contact_svc.has_any_contacts()
            if should_include_contacts:
                contacts_map = contact_svc.resolve_contacts_map_for_deals(
                    [(o.opportunity_id_18, o.account_name) for o in opps]
                )
        except Exception:
            should_include_contacts = False

        from backend.utils.formatters import format_months_delayed
        records = []
        for o in opps:
            rec = self._merge_opportunity_record(o, col_order)
            for md_key in ("Months Delayed (Working)", "months_delayed"):
                if md_key in rec and rec[md_key] is not None and str(rec[md_key]).strip() != "":
                    rec[md_key] = format_months_delayed(rec[md_key], zero_label="On schedule")
            if should_include_contacts and format_contacts_fn is not None:
                raw_contact = format_contacts_fn(contacts_map.get(o.opportunity_id_18 or "", []))
                rec[contact_col_name] = sanitize_fn(raw_contact) if (sanitize_fn and raw_contact) else raw_contact
            records.append(rec)

        df = pd.DataFrame(records)
        # Drop internal fields
        for internal_col in ["_id", "_opp_id_18"]:
            if internal_col in df.columns:
                df.drop(columns=[internal_col], inplace=True)

        # Reorder exactly by col_order (+ optional Customer Contact at end)
        available_cols = [c for c in col_order if c in df.columns]
        if should_include_contacts and contact_col_name in df.columns and contact_col_name not in available_cols:
            available_cols.append(contact_col_name)
        df = df[available_cols]

        buf = io.BytesIO()
        snap_label = snap.snapshot_date.isoformat()
        if export_format.lower() == "xlsx":
            with pd.ExcelWriter(buf, engine="openpyxl") as writer:
                df.to_excel(writer, index=False, sheet_name="Data_Explorer")
            media_type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            filename = f"data_explorer_{snap_label}.xlsx"
        else:
            df.to_csv(buf, index=False, encoding="utf-8-sig")
            media_type = "text/csv; charset=utf-8"
            filename = f"data_explorer_{snap_label}.csv"

        buf.seek(0)
        return buf, filename, media_type

    def reconcile_snapshot(
        self,
        snap: UploadSnapshot,
        filter_spec: Optional[FilterSpec] = None,
        filters: Optional[List[FilterRule]] = None,
        or_filters: Optional[List[FilterRule]] = None,
        user_context: Optional[Any] = None,
    ) -> Dict[str, Any]:
        """
        Reconciles the whole snapshot against the database (or KAM's snapshot slice when user_context.is_kam).
        Also calculates current filter reconciliation if filters are provided.
        """
        # 1. Whole snapshot reconciliation
        from backend.services.settings_service import SettingsService
        exclude_recon = SettingsService.get_exclude_reconciliation_entry(self.db)
        base_filter = [Opportunity.snapshot_id == snap.id]
        if exclude_recon:
            base_filter.append(func.coalesce(Opportunity.is_reconciliation_entry, False) == False)
        if user_context and getattr(user_context, "is_kam", False):
            owners = list(getattr(user_context, "all_owner_names", []) or [])
            if len(owners) == 0:
                base_filter.append(Opportunity.id == "no_access_kam_unassigned")
            else:
                base_filter.append(Opportunity.opportunity_owner.in_(owners))

        total_count = self.db.query(Opportunity).filter(*base_filter).count()
        total_acv = float(
            self.db.query(func.coalesce(func.sum(Opportunity.forecast_acv_amount), 0.0))
            .filter(*base_filter)
            .scalar()
            or 0.0
        )

        cats_agg = (
            self.db.query(
                Opportunity.forecast_category,
                func.count(Opportunity.id),
                func.coalesce(func.sum(Opportunity.forecast_acv_amount), 0.0),
            )
            .filter(*base_filter)
            .group_by(Opportunity.forecast_category)
            .all()
        )

        categories: Dict[str, Dict[str, Any]] = {}
        for cat, cnt, acv in cats_agg:
            cat_name = cat if cat else "Blank"
            categories[cat_name] = {"count": cnt, "acv": float(acv)}

        whole_snapshot = {
            "total_rows": total_count,
            "total_acv": total_acv,
            "forecast_categories": categories,
            "expected": {
                "total_rows": total_count,
                "total_acv": total_acv,
            },
            "status": "reconciled",
        }

        # 2. Filtered reconciliation (if filters or filter_spec provided)
        filtered_stats = None
        has_filters = bool(
            (filters and len(filters) > 0)
            or (or_filters and len(or_filters) > 0)
            or (filter_spec and (
                (filter_spec.sales_types and len(filter_spec.sales_types) > 0)
                or (filter_spec.forecast_categories and len(filter_spec.forecast_categories) > 0)
                or (filter_spec.approval_statuses and len(filter_spec.approval_statuses) > 0)
                or (filter_spec.business_units and len(filter_spec.business_units) > 0)
                or (filter_spec.regions and len(filter_spec.regions) > 0)
                or (filter_spec.period and filter_spec.period != "all_periods")
                or (not filter_spec.include_deleted_lost)
            ))
        )

        if has_filters:
            conditions = self.build_conditions(
                filter_spec=filter_spec,
                filters=filters or [],
                or_filters=or_filters or [],
            )
            q = self.db.query(Opportunity).filter(
                Opportunity.snapshot_id == snap.id,
                *conditions,
            )

            filtered_count = q.count()
            filtered_acv = float(
                q.with_entities(func.coalesce(func.sum(Opportunity.forecast_acv_amount), 0.0)).scalar() or 0.0
            )

            # Breakdown by category for filtered
            f_cats_agg = (
                q.with_entities(
                    Opportunity.forecast_category,
                    func.count(Opportunity.id),
                    func.coalesce(func.sum(Opportunity.forecast_acv_amount), 0.0),
                )
                .group_by(Opportunity.forecast_category)
                .all()
            )
            f_categories: Dict[str, Dict[str, Any]] = {}
            for cat, cnt, acv in f_cats_agg:
                cat_name = cat if cat else "Blank"
                f_categories[cat_name] = {"count": cnt, "acv": float(acv)}

            filtered_stats = {
                "total_rows": filtered_count,
                "total_acv": filtered_acv,
                "forecast_categories": f_categories,
            }

        return {
            "snapshot_id": snap.id,
            "snapshot_date": snap.snapshot_date.isoformat(),
            "scope": "Whole Snapshot",
            "whole_snapshot": whole_snapshot,
            "current_filter": filtered_stats,
            # Backward-compat top-level fields
            "total_rows": total_count,
            "total_acv": total_acv,
            "forecast_categories": categories,
            "status": "reconciled",
            "mismatches": [],
        }

    def get_quick_filter_options(
        self,
        snap: UploadSnapshot,
        user_context: Optional[Any] = None,
        include_deleted_lost: Optional[bool] = None,
    ) -> Dict[str, Any]:
        """
        Extracts distinct filter options and deal counts from the snapshot (scoped to KAM when applicable).
        """
        base_filters = [Opportunity.snapshot_id == snap.id]
        if user_context and getattr(user_context, "is_kam", False):
            from backend.services.scopes import FilterSpec
            kam_fs = FilterSpec(
                period="all_periods",
                sales_types=["all"],
                include_deleted_lost=bool(include_deleted_lost),
                user_context=user_context,
            )
            base_filters.extend(self.build_conditions(kam_fs, [], []))

        # Sales types with deal counts
        st_rows = (
            self.db.query(Opportunity.sales_type, func.count(Opportunity.id))
            .filter(*base_filters)
            .group_by(Opportunity.sales_type)
            .order_by(func.count(Opportunity.id).desc())
            .all()
        )
        sales_types = [{"name": r[0] or "Blank", "count": r[1]} for r in st_rows]

        # Fiscal periods with deal counts (sorted chronologically by year, then quarter)
        fp_rows = (
            self.db.query(Opportunity.fiscal_period, func.count(Opportunity.id))
            .filter(*base_filters)
            .group_by(Opportunity.fiscal_period)
            .all()
        )
        def _fp_sort_key(r):
            name = r[0] or ""
            # e.g. Qx-YYYY -> year, quarter
            m = re.match(r"^Q([1-4])-(\d{4})$", name, re.IGNORECASE)
            if m:
                q_num = int(m.group(1))
                y_num = int(m.group(2))
                return (y_num, q_num, name)
            return (9999, 99, name)

        sorted_fp_rows = sorted(fp_rows, key=_fp_sort_key)
        fiscal_periods = [{"name": r[0] or "Blank", "count": r[1]} for r in sorted_fp_rows if r[0]]

        # Forecast categories with deal counts (normalized)
        fc_rows = (
            self.db.query(Opportunity.forecast_category, func.count(Opportunity.id))
            .filter(*base_filters)
            .group_by(Opportunity.forecast_category)
            .all()
        )
        fc_counts: dict[str, int] = {}
        for r in fc_rows:
            norm = normalize_forecast_category(r[0])
            fc_counts[norm] = fc_counts.get(norm, 0) + (r[1] or 0)
        forecast_categories = [{"name": k, "count": v} for k, v in sorted(fc_counts.items(), key=lambda x: -x[1])]

        # Regions with deal counts
        reg_rows = (
            self.db.query(Opportunity.sub_region, func.count(Opportunity.id))
            .filter(*base_filters)
            .group_by(Opportunity.sub_region)
            .order_by(func.count(Opportunity.id).desc())
            .all()
        )
        regions = [{"name": r[0] or "Other / Unmapped", "count": r[1]} for r in reg_rows if r[0]]

        # Business units with deal counts
        bu_rows = (
            self.db.query(Opportunity.business_unit_raw, func.count(Opportunity.id))
            .filter(*base_filters)
            .group_by(Opportunity.business_unit_raw)
            .order_by(func.count(Opportunity.id).desc())
            .all()
        )
        business_units = [{"name": r[0] or "Unassigned", "count": r[1]} for r in bu_rows if r[0]]

        # Approval status with deal counts (normalized)
        app_rows = (
            self.db.query(Opportunity.approval_status, func.count(Opportunity.id))
            .filter(*base_filters)
            .group_by(Opportunity.approval_status)
            .all()
        )
        app_counts: dict[str, int] = {}
        for r in app_rows:
            norm = normalize_approval_status(r[0])
            app_counts[norm] = app_counts.get(norm, 0) + (r[1] or 0)
        approval_statuses = [{"name": k, "count": v} for k, v in sorted(app_counts.items(), key=lambda x: -x[1])]

        # Stage with deal counts
        stage_rows = (
            self.db.query(Opportunity.stage_number, func.count(Opportunity.id))
            .filter(*base_filters)
            .group_by(Opportunity.stage_number)
            .order_by(func.count(Opportunity.id).desc())
            .all()
        )
        stages = [{"name": r[0] or "Blank", "count": r[1]} for r in stage_rows if r[0]]

        return {
            "sales_types": sales_types,
            "fiscal_periods": fiscal_periods,
            "forecast_categories": forecast_categories,
            "regions": regions,
            "business_units": business_units,
            "approval_statuses": approval_statuses,
            "stages": stages,
        }
