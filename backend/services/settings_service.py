"""
SettingsService — manages user-configurable rules stored in the database.
All business rules (delayed group name, exclusions, thresholds, sheet keywords)
derive from these settings without hard-coding.
"""
from __future__ import annotations
from datetime import datetime, timezone
import json
import logging
from typing import Any, Optional
from sqlalchemy.orm import Session
from backend.models.setting import SystemSetting

log = logging.getLogger(__name__)

DEFAULT_SETTINGS: dict[str, dict[str, Any]] = {
    "delayed_group": {
        "value": "",  # Empty indicates auto-detect (word "delay" in Group column)
        "description": "Group column value representing Delayed Renewals. Leave empty for automatic detection.",
    },
    "included_type_codes": {
        "value": "All",
        "description": "Deal Type codes to include across the application (default All). Specific codes narrow every page.",
    },
    "lookback_years": {
        "value": "1",
        "description": "Number of lookback years for Delayed Renewals and Slippage service start date calculations.",
    },
    "excluded_stages": {
        "value": json.dumps(["Deleted", "Lost", "Won & Closed", "PO & Signed Contract", "Finance Review"]),
        "description": "Stage names excluded from Delayed Renewals, Slippage, and Jan 1st Renewals.",
    },
    "timezone": {
        "value": "",
        "description": "Server timezone for calculating current date (e.g. UTC, America/New_York, Asia/Kolkata). Leave empty for server local timezone.",
    },
    "exclude_zero_negative_acv": {
        "value": "true",
        "description": "Exclude deals with zero or negative ACV from headline totals.",
    },
    "close_date_far_ahead_years": {
        "value": "5",
        "description": "Flag deals with close dates further than this number of years ahead for review.",
    },
    "manual_sheet_keywords": {
        "value": json.dumps(["delayed", "slippage"]),
        "description": "Keywords used to detect extra manual sheets in workbooks for admin reconciliation.",
    },
    "exclude_reconciliation_entry": {
        "value": "true",
        "description": "Exclude deals where Reconciliation Entry = Yes across the application.",
    },
    "allow_viewer_comments": {
        "value": "true",
        "description": "Allow viewers to add comments to opportunities. If false, only admins may comment.",
    },
    "kam_default_period": {
        "value": "current_quarter",
        "description": "Default period filter for KAM portal views (My Overview and My Opportunities). Options: current_quarter, all_open, next_quarter, FY2026, etc.",
    },
    "max_comment_batch_size": {
        "value": "50",
        "description": "Maximum number of deals that can be commented on in a single batch operation from deal lists.",
    },
    "not_submitted_notice": {
        "value": json.dumps({
            "enabled": False,
            "count": 0,
            "acv_amount": 0.0,
            "custom_text": "",
            "updated_at": None,
            "updated_by": None,
        }),
        "description": "Admin-managed daily notice displayed wherever Not Submitted approval status appears.",
    },
}


class SettingsService:
    @staticmethod
    def _ensure_table(db: Session) -> None:
        try:
            from backend.database import Base
            from backend.models.setting import SystemSetting  # noqa: F401
            Base.metadata.create_all(bind=db.get_bind())
        except Exception as e:
            log.warning("Could not auto-create system_settings table: %s", e)

    @staticmethod
    def get_setting(db: Session, key: str, default: str | None = None) -> str:
        from backend.services.cache_service import analytics_cache
        cached = analytics_cache.get_setting_value(db, key)
        if cached is not analytics_cache._MISSING:
            if cached is not None:
                return cached
            if default is not None:
                return default
            return DEFAULT_SETTINGS.get(key, {}).get("value", "")

        try:
            row = db.query(SystemSetting).filter(SystemSetting.key == key).first()
        except Exception:
            try:
                db.rollback()
                SettingsService._ensure_table(db)
                row = db.query(SystemSetting).filter(SystemSetting.key == key).first()
            except Exception as e:
                log.warning("Could not query SystemSetting '%s': %s", key, e)
                return default if default is not None else DEFAULT_SETTINGS.get(key, {}).get("value", "")

        val = row.value if (row and row.value is not None) else None
        analytics_cache.set_setting_value(db, key, val)
        if val is not None:
            return val
        if default is not None:
            return default
        return DEFAULT_SETTINGS.get(key, {}).get("value", "")

    @staticmethod
    def set_setting(db: Session, key: str, value: str, description: str | None = None) -> SystemSetting:
        try:
            row = db.query(SystemSetting).filter(SystemSetting.key == key).first()
        except Exception:
            db.rollback()
            SettingsService._ensure_table(db)
            row = db.query(SystemSetting).filter(SystemSetting.key == key).first()

        if not row:
            desc = description or DEFAULT_SETTINGS.get(key, {}).get("description")
            row = SystemSetting(key=key, value=str(value), description=desc)
            db.add(row)
        else:
            row.value = str(value)
            if description:
                row.description = description
        db.commit()
        db.refresh(row)
        try:
            from backend.services.cache_service import analytics_cache
            analytics_cache.invalidate_settings()
        except Exception:
            pass
        return row

    @staticmethod
    def get_included_types(db: Optional[Session] = None) -> list[str]:
        if db is None:
            try:
                from backend.database import SessionLocal
                session = SessionLocal()
                res = SettingsService.get_included_types(session)
                session.close()
                return res
            except Exception:
                return ["ALL"]
        try:
            raw_types = SettingsService.get_setting(db, "included_type_codes", "All")
            raw_clean = raw_types.strip()
            if not raw_clean or raw_clean.lower() in ("all", "['all']", '["all"]'):
                return ["ALL"]
            parsed = json.loads(raw_clean) if raw_clean.startswith("[") else [s.strip() for s in raw_clean.split(",")]
            types = [str(x).strip().upper() for x in parsed if str(x).strip()]
            if not types or any(t.lower() == "all" for t in types):
                return ["ALL"]
            return types
        except Exception:
            return ["ALL"]

    @staticmethod
    def get_lookback_years(db: Optional[Session] = None) -> int:
        if db is None:
            return 1
        try:
            val = SettingsService.get_setting(db, "lookback_years", "1")
            return max(1, int(val))
        except Exception:
            return 1

    @staticmethod
    def get_excluded_stages(db: Optional[Session] = None) -> list[str]:
        default_stages = ["Deleted", "Lost", "Won & Closed", "PO & Signed Contract", "Finance Review"]
        if db is None:
            return default_stages
        try:
            val = SettingsService.get_setting(db, "excluded_stages", json.dumps(default_stages))
            parsed = json.loads(val) if val.strip().startswith("[") else [s.strip() for s in val.split(",")]
            res = [str(x).strip() for x in parsed if str(x).strip()]
            return res or default_stages
        except Exception:
            return default_stages

    @staticmethod
    def get_timezone(db: Optional[Session] = None) -> str:
        if db is None:
            return ""
        try:
            return SettingsService.get_setting(db, "timezone", "").strip()
        except Exception:
            return ""

    @staticmethod
    def get_kam_default_period(db: Optional[Session] = None) -> str:
        if db is None:
            try:
                from backend.database import SessionLocal
                session = SessionLocal()
                res = SettingsService.get_kam_default_period(session)
                session.close()
                return res
            except Exception:
                return "current_quarter"
        try:
            val = SettingsService.get_setting(db, "kam_default_period", "current_quarter")
            return val.strip() if val else "current_quarter"
        except Exception:
            return "current_quarter"

    @staticmethod
    def get_max_comment_batch_size(db: Optional[Session] = None) -> int:
        if db is None:
            try:
                from backend.database import SessionLocal
                session = SessionLocal()
                res = SettingsService.get_max_comment_batch_size(session)
                session.close()
                return res
            except Exception:
                return 50
        try:
            val = SettingsService.get_setting(db, "max_comment_batch_size", "50")
            return max(1, int(val.strip())) if val else 50
        except Exception:
            return 50

    @staticmethod
    def get_exclude_reconciliation_entry(db: Optional[Session] = None) -> bool:
        if db is None:
            try:
                from backend.database import SessionLocal
                session = SessionLocal()
                res = SettingsService.get_exclude_reconciliation_entry(session)
                session.close()
                return res
            except Exception:
                return True
        try:
            val = SettingsService.get_setting(db, "exclude_reconciliation_entry", "true")
            return str(val).strip().lower() in ("true", "1", "yes")
        except Exception:
            return True

    @staticmethod
    def get_allow_viewer_comments(db: Optional[Session] = None) -> bool:
        if db is None:
            try:
                from backend.database import SessionLocal
                session = SessionLocal()
                res = SettingsService.get_allow_viewer_comments(session)
                session.close()
                return res
            except Exception:
                return True
        try:
            val = SettingsService.get_setting(db, "allow_viewer_comments", "true")
            return str(val).strip().lower() in ("true", "1", "yes")
        except Exception:
            return True

    @staticmethod
    def get_all_settings(
        db: Session,
        available_groups: list[str] | None = None,
        available_types: list[str] | None = None,
    ) -> dict[str, Any]:
        result: dict[str, Any] = {}
        for k, default_meta in DEFAULT_SETTINGS.items():
            val = SettingsService.get_setting(db, k)
            result[k] = {
                "key": k,
                "value": val,
                "description": default_meta.get("description", ""),
            }

        # Resolve auto-detected delayed group if applicable
        configured_group = result["delayed_group"]["value"]
        detected_group = None
        if available_groups:
            for g in available_groups:
                if g and "delay" in str(g).strip().lower():
                    detected_group = str(g).strip()
                    break

        resolved_group = configured_group.strip() if configured_group.strip() else detected_group
        result["delayed_group"]["effective_value"] = resolved_group
        result["delayed_group"]["is_auto_detected"] = not bool(configured_group.strip())
        result["delayed_group"]["available_groups"] = available_groups or []

        # Resolve included type codes
        raw_types = result.get("included_type_codes", {}).get("value", "All")
        raw_clean = str(raw_types).strip()
        if not raw_clean or raw_clean.lower() in ("all", "['all']", '["all"]'):
            type_list = ["ALL"]
        else:
            try:
                parsed_types = json.loads(raw_clean) if raw_clean.startswith("[") else [s.strip() for s in raw_clean.split(",")]
                type_list = [str(x).strip().upper() for x in parsed_types if str(x).strip()] or ["ALL"]
            except Exception:
                type_list = ["ALL"]

        result["included_type_codes"]["effective_value"] = type_list
        result["included_type_codes"]["available_types"] = available_types or []
        note = "All types" if (type_list == ["ALL"] or "ALL" in type_list) else (" and ".join(type_list) + " types only")
        result["included_type_codes"]["note"] = note

        return result

    @staticmethod
    def get_delayed_rules(
        db: Session,
        available_groups: list[str] | None = None,
        available_types: list[str] | None = None,
    ) -> dict[str, Any]:
        """
        Returns parsed, typed rules for delayed renewals & slippage calculations.
        """
        configured_group = SettingsService.get_setting(db, "delayed_group", "").strip()
        detected_group = None
        if available_groups:
            for g in available_groups:
                if g and "delay" in str(g).strip().lower():
                    detected_group = str(g).strip()
                    break

        effective_group = configured_group if configured_group else detected_group
        exclude_non_pos = SettingsService.get_setting(db, "exclude_zero_negative_acv", "true").lower() in ("true", "1", "yes")

        included_types = SettingsService.get_included_types(db)
        type_note = "All types" if (included_types == ["ALL"] or "ALL" in included_types) else (" and ".join(included_types) + " types only")

        lookback_years = SettingsService.get_lookback_years(db)
        excluded_stages = SettingsService.get_excluded_stages(db)

        try:
            far_ahead_years = int(SettingsService.get_setting(db, "close_date_far_ahead_years", "5"))
        except (ValueError, TypeError):
            far_ahead_years = 5

        try:
            manual_keywords = json.loads(SettingsService.get_setting(db, "manual_sheet_keywords", '["delayed", "slippage"]'))
            if not isinstance(manual_keywords, list):
                manual_keywords = ["delayed", "slippage"]
        except Exception:
            manual_keywords = ["delayed", "slippage"]

        return {
            "delayed_group": effective_group,
            "is_auto_detected": not bool(configured_group),
            "fallback_used": effective_group is None,
            "included_type_codes": included_types,
            "type_filter_note": type_note,
            "exclude_zero_negative_acv": exclude_non_pos,
            "close_date_far_ahead_years": far_ahead_years,
            "manual_sheet_keywords": manual_keywords,
            "lookback_years": lookback_years,
            "excluded_stages": excluded_stages,
        }

    @staticmethod
    def _format_notice_acv(val: float) -> str:
        abs_v = abs(float(val or 0.0))
        if abs_v < 0.001:
            return "$0"
        sign = "-" if float(val or 0.0) < 0 else ""
        if abs_v >= 1_000_000:
            return f"{sign}${abs_v / 1_000_000:.2f}M"
        if abs_v >= 1_000:
            return f"{sign}${abs_v / 1_000:.2f}K"
        return f"{sign}${abs_v:,.0f}"

    @staticmethod
    def _get_live_website_not_submitted(db: Session) -> tuple[int, float]:
        """Compute active-snapshot current-quarter Not Submitted (Blank) count and ACV."""
        try:
            from backend.services.analytics_service import AnalyticsService
            from backend.services.context import ADMIN_CONTEXT
            from backend.services.scopes import ScopeService
            from backend.models.snapshot import UploadSnapshot

            snap = db.query(UploadSnapshot).filter(UploadSnapshot.is_active_today == True).first()
            if not snap:
                snap = db.query(UploadSnapshot).order_by(UploadSnapshot.snapshot_date.desc()).first()
            if not snap:
                return 0, 0.0
            quarter_scope = ScopeService.quarter_of(snap.snapshot_date)
            aps = AnalyticsService(db).get_approval_status(
                ADMIN_CONTEXT,
                snapshot_id=snap.id,
                scope=quarter_scope,
                include_deleted_lost=False,
            )
            for r in aps.get("rows", []):
                if str(r.get("approval_status", "")).strip().lower() in ("blank", "not submitted"):
                    return max(0, int(r.get("count", 0) or 0)), max(0.0, float(r.get("acv", 0.0) or 0.0))
        except Exception as exc:
            log.warning("Could not compute live website Not Submitted totals: %s", type(exc).__name__)
        return 0, 0.0

    @staticmethod
    def format_not_submitted_notice(
        count: int,
        acv_amount: float,
        custom_text: str = "",
        website_count: int = 0,
        website_acv: float = 0.0,
    ) -> str:
        clean_count = max(0, int(count or 0))
        clean_acv = max(0.0, float(acv_amount or 0.0))
        clean_web_count = max(0, int(website_count or 0))
        clean_web_acv = max(0.0, float(website_acv or 0.0))

        count_phrase = f"{clean_count:,} {'deal' if clean_count == 1 else 'deals'}"
        amount_phrase = SettingsService._format_notice_acv(clean_acv)
        web_count_phrase = f"{clean_web_count:,} {'deal' if clean_web_count == 1 else 'deals'}"
        web_amount_phrase = SettingsService._format_notice_acv(clean_web_acv)

        custom = (custom_text or "").strip()
        if custom:
            rendered = (
                custom.replace("{admin_deals}", count_phrase)
                .replace("{admin_count}", f"{clean_count:,}")
                .replace("{admin_amount}", amount_phrase)
                .replace("{website_deals}", web_count_phrase)
                .replace("{website_count}", f"{clean_web_count:,}")
                .replace("{website_amount}", web_amount_phrase)
                .replace("{deals}", count_phrase)
                .replace("{count}", f"{clean_count:,}")
                .replace("{amount}", amount_phrase)
                .replace("{acv}", amount_phrase)
                .strip()
            )
            if not rendered.startswith("*"):
                rendered = f"* {rendered}"
            return rendered

        return (
            f"* Note: {amount_phrase} ({count_phrase}) out of {web_amount_phrase} ({web_count_phrase}) "
            "have already been shared with customers and are pending SFDC upload."
        )

    @staticmethod
    def get_not_submitted_notice(
        db: Optional[Session] = None,
        website_count: Optional[int] = None,
        website_acv: Optional[float] = None,
    ) -> dict[str, Any]:
        default_state: dict[str, Any] = {
            "enabled": False,
            "count": 0,
            "acv_amount": 0.0,
            "website_count": 0,
            "website_acv": 0.0,
            "custom_text": "",
            "formatted_text": SettingsService.format_not_submitted_notice(0, 0.0, "", 0, 0.0),
            "active_text": None,
            "updated_at": None,
            "updated_by": None,
        }
        if db is None:
            try:
                from backend.database import SessionLocal
                with SessionLocal() as session:
                    return SettingsService.get_not_submitted_notice(
                        session, website_count=website_count, website_acv=website_acv
                    )
            except Exception:
                return default_state

        try:
            raw = SettingsService.get_setting(db, "not_submitted_notice", "")
            parsed = json.loads(raw) if raw and str(raw).strip().startswith("{") else {}
            if not isinstance(parsed, dict):
                parsed = {}
        except Exception:
            parsed = {}

        enabled = bool(parsed.get("enabled", False))
        try:
            count = max(0, int(parsed.get("count", 0) or 0))
        except (TypeError, ValueError):
            count = 0
        try:
            acv_amount = max(0.0, float(parsed.get("acv_amount", 0.0) or 0.0))
        except (TypeError, ValueError):
            acv_amount = 0.0

        if website_count is None or website_acv is None:
            live_cnt, live_acv = SettingsService._get_live_website_not_submitted(db)
            eff_web_count = live_cnt if website_count is None else max(0, int(website_count or 0))
            eff_web_acv = live_acv if website_acv is None else max(0.0, float(website_acv or 0.0))
        else:
            eff_web_count = max(0, int(website_count or 0))
            eff_web_acv = max(0.0, float(website_acv or 0.0))

        custom_text = str(parsed.get("custom_text") or "").strip()
        formatted_text = SettingsService.format_not_submitted_notice(
            count, acv_amount, custom_text, eff_web_count, eff_web_acv
        )

        return {
            "enabled": enabled,
            "count": count,
            "acv_amount": acv_amount,
            "website_count": eff_web_count,
            "website_acv": eff_web_acv,
            "custom_text": custom_text,
            "formatted_text": formatted_text,
            "active_text": formatted_text if enabled else None,
            "updated_at": parsed.get("updated_at"),
            "updated_by": parsed.get("updated_by"),
        }

    @staticmethod
    def set_not_submitted_notice(
        db: Session,
        enabled: bool,
        count: int,
        acv_amount: float,
        custom_text: str = "",
        actor_id: Optional[str] = None,
        actor_email: Optional[str] = None,
        ip_address: Optional[str] = None,
    ) -> dict[str, Any]:
        from backend.services.audit_service import log_audit_event

        prev = SettingsService.get_not_submitted_notice(db)
        clean_count = max(0, int(count or 0))
        clean_acv = max(0.0, float(acv_amount or 0.0))
        clean_custom = (custom_text or "").strip()
        now_iso = datetime.now(timezone.utc).isoformat()

        payload = {
            "enabled": bool(enabled),
            "count": clean_count,
            "acv_amount": clean_acv,
            "custom_text": clean_custom,
            "updated_at": now_iso,
            "updated_by": actor_email,
        }
        SettingsService.set_setting(db, "not_submitted_notice", json.dumps(payload))
        new_state = SettingsService.get_not_submitted_notice(db)

        if not prev["enabled"] and new_state["enabled"]:
            action = "enabled"
        elif prev["enabled"] and not new_state["enabled"]:
            action = "disabled"
        else:
            action = "updated"

        log_audit_event(
            db,
            "not_submitted_notice_updated",
            user_id=actor_id,
            user_email=actor_email,
            ip_address=ip_address,
            details={
                "action": action,
                "previous": {
                    "enabled": prev["enabled"],
                    "count": prev["count"],
                    "acv_amount": prev["acv_amount"],
                    "custom_text": prev["custom_text"],
                },
                "current": {
                    "enabled": new_state["enabled"],
                    "count": new_state["count"],
                    "acv_amount": new_state["acv_amount"],
                    "custom_text": new_state["custom_text"],
                },
                "formatted_text": new_state["formatted_text"],
            },
        )
        return new_state
