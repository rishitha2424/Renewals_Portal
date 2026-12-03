from __future__ import annotations

from typing import Any, Iterable, Optional
import pandas as pd


def _clean_val(val: Any) -> Any:
    if val is None:
        return None
    try:
        if pd.isna(val):
            return None
    except Exception:
        pass
    return val


def _fmt_date(val: Any) -> Optional[str]:
    v = _clean_val(val)
    if v is None:
        return None
    if hasattr(v, "isoformat"):
        return v.isoformat()[:10]
    s = str(v).strip()
    return s[:10] if s else None


def _fmt_money(v: float) -> str:
    return f"${v:,.2f}"


def normalize_deal_row(row: Any) -> dict[str, Any]:
    """Normalize an Opportunity ORM row, pandas Series, or dict into a consistent deal dict."""
    if isinstance(row, dict):
        get = row.get
    elif isinstance(row, pd.Series):
        get = row.get
    else:
        def get(k: str, default: Any = None) -> Any:
            return getattr(row, k, default)

    oid = str(_clean_val(get("opportunity_id_18") or get("id")) or "").strip()
    acv_val = float(_clean_val(get("forecast_acv_amount") if _clean_val(get("forecast_acv_amount")) is not None else get("acv")) or 0.0)
    extra = get("extra_attributes") if not isinstance(row, (dict, pd.Series)) else None
    extra = extra or {}

    owner_val = str(
        _clean_val(
            get("opportunity_owner")
            or get("owner")
            or extra.get("Opportunity Owner")
            or extra.get("Owner")
        )
        or ""
    ).strip()
    stage_val = str(
        _clean_val(
            get("stage_number")
            or get("stage")
            or extra.get("Stage Number")
            or extra.get("Stage")
        )
        or ""
    ).strip()

    region_val = str(_clean_val(get("canonical_region") or get("sub_region") or get("revised_sub_region") or get("region")) or "").strip()
    bu_raw = str(_clean_val(get("business_unit_raw")) or "").strip()
    bu_prim = str(_clean_val(get("business_unit_primary") or get("business_unit")) or "").strip()
    fc_val = str(_clean_val(get("forecast_category")) or "Blank").strip() or "Blank"
    st_val = str(_clean_val(get("approval_status")) or "Blank").strip() or "Blank"

    return {
        "id": oid,
        "opportunity_id_18": oid,
        "opportunity_name": str(_clean_val(get("opportunity_name")) or ""),
        "account_name": str(_clean_val(get("account_name")) or ""),
        "forecast_category": fc_val,
        "forecast_acv_amount": acv_val,
        "acv": acv_val,
        "approval_status": st_val,
        "sub_region": region_val,
        "region": region_val,
        "business_unit_primary": bu_prim,
        "business_unit_raw": bu_raw or bu_prim,
        "business_unit": bu_raw or bu_prim,
        "close_date": _fmt_date(get("close_date") if _clean_val(get("close_date")) is not None else get("_close_date")),
        "service_expiry_date": _fmt_date(get("service_expiry_date") if _clean_val(get("service_expiry_date")) is not None else get("_service_expiry_date")),
        "owner": owner_val,
        "opportunity_owner": owner_val,
        "stage": stage_val,
        "stage_number": stage_val,
    }


def _to_id_map(rows: Iterable[Any]) -> dict[str, dict[str, Any]]:
    result: dict[str, dict[str, Any]] = {}
    if isinstance(rows, pd.DataFrame):
        if rows.empty:
            return result
        iterable = (r for _, r in rows.iterrows())
    else:
        iterable = rows or []
    for r in iterable:
        d = normalize_deal_row(r)
        if d["opportunity_id_18"]:
            result[d["opportunity_id_18"]] = d
    return result


def build_delta_diff(
    curr_rows: Any,
    prev_rows: Any,
    *,
    full_curr_rows: Any = None,
    full_prev_rows: Any = None,
    slice_label: str = "slice",
) -> dict[str, Any]:
    """
    Compute exact deal-level delta between two slice snapshots.
    Ensures sum(delta_acv_change) == round(sum(curr) - sum(prev), 2) and
    len(added) - len(left) == len(curr) - len(prev).
    """
    curr_map = _to_id_map(curr_rows)
    prev_map = _to_id_map(prev_rows)
    full_curr_map = _to_id_map(full_curr_rows) if full_curr_rows is not None else curr_map
    full_prev_map = _to_id_map(full_prev_rows) if full_prev_rows is not None else prev_map

    def _classify_transition(prev_d: dict[str, Any], curr_d: dict[str, Any], fallback_type: str, fallback_old: str, fallback_new: str):
        fc_p, fc_c = prev_d["forecast_category"], curr_d["forecast_category"]
        st_p, st_c = prev_d["approval_status"], curr_d["approval_status"]
        cd_p, cd_c = prev_d.get("close_date") or "", curr_d.get("close_date") or ""
        if fc_p != fc_c:
            return ("Forecast category changed", fc_p, fc_c, fc_p, fc_c, None, None)
        if st_p != st_c:
            return ("Status changed", st_p, st_c, None, None, st_p, st_c)
        if cd_p != cd_c:
            return ("Close date changed", cd_p or "None", cd_c or "None", None, None, None, None)
        return (fallback_type, fallback_old, fallback_new, None, None, None, None)

    added_deals: list[dict[str, Any]] = []
    for oid, cd in curr_map.items():
        if oid not in prev_map:
            deal = dict(cd)
            acv_v = round(float(cd["forecast_acv_amount"] or 0.0), 2)
            p_other = full_prev_map.get(oid)
            if p_other:
                c_type, old_v, new_v, f_cat, t_cat, f_st, t_st = _classify_transition(
                    p_other, cd, "Added", "Moved into slice", slice_label
                )
            else:
                c_type, old_v, new_v, f_cat, t_cat, f_st, t_st = (
                    "Added",
                    "Not in prior snapshot",
                    f"{cd['forecast_category']} ({_fmt_money(acv_v)})",
                    None,
                    None,
                    None,
                    None,
                )
            deal["change_type"] = c_type
            deal["old_value"] = old_v
            deal["new_value"] = new_v
            if f_cat is not None:
                deal["from_category"] = f_cat
                deal["to_category"] = t_cat
            if f_st is not None:
                deal["from_status"] = f_st
                deal["to_status"] = t_st
            deal["delta_group"] = f"Added to {slice_label}"
            deal["delta_acv_change"] = acv_v
            added_deals.append(deal)

    left_deals: list[dict[str, Any]] = []
    for oid, pd_row in prev_map.items():
        if oid not in curr_map:
            deal = dict(pd_row)
            acv_v = round(float(pd_row["forecast_acv_amount"] or 0.0), 2)
            c_other = full_curr_map.get(oid)
            if c_other:
                c_type, old_v, new_v, f_cat, t_cat, f_st, t_st = _classify_transition(
                    pd_row, c_other, "Removed", slice_label, "Moved out of slice"
                )
            else:
                c_type, old_v, new_v, f_cat, t_cat, f_st, t_st = (
                    "Removed",
                    f"{pd_row['forecast_category']} ({_fmt_money(acv_v)})",
                    "Deleted / removed",
                    None,
                    None,
                    None,
                    None,
                )
            deal["change_type"] = c_type
            deal["old_value"] = old_v
            deal["new_value"] = new_v
            if f_cat is not None:
                deal["from_category"] = f_cat
                deal["to_category"] = t_cat
            if f_st is not None:
                deal["from_status"] = f_st
                deal["to_status"] = t_st
            deal["delta_group"] = f"Left {slice_label} – moved or lost"
            deal["delta_acv_change"] = round(-acv_v, 2)
            left_deals.append(deal)

    changed_deals: list[dict[str, Any]] = []
    for oid, cd in curr_map.items():
        if oid in prev_map:
            pd_row = prev_map[oid]
            curr_acv = float(cd["forecast_acv_amount"] or 0.0)
            prev_acv = float(pd_row["forecast_acv_amount"] or 0.0)
            diff = round(curr_acv - prev_acv, 2)
            if abs(diff) > 0.001:
                deal = dict(cd)
                deal["change_type"] = "ACV changed"
                deal["old_value"] = _fmt_money(prev_acv)
                deal["new_value"] = _fmt_money(curr_acv)
                deal["old_acv"] = round(prev_acv, 2)
                deal["new_acv"] = round(curr_acv, 2)
                deal["delta_group"] = "Amount changed"
                deal["delta_acv_change"] = diff
                changed_deals.append(deal)

    added_acv = round(sum(float(d["forecast_acv_amount"] or 0.0) for d in added_deals), 2)
    left_acv = round(sum(float(d["forecast_acv_amount"] or 0.0) for d in left_deals), 2)
    changed_diff = round(sum(float(d["delta_acv_change"] or 0.0) for d in changed_deals), 2)

    curr_total_acv = sum(float(d["forecast_acv_amount"] or 0.0) for d in curr_map.values())
    prev_total_acv = sum(float(d["forecast_acv_amount"] or 0.0) for d in prev_map.values())
    net_count = len(curr_map) - len(prev_map)
    net_acv = round(curr_total_acv - prev_total_acv, 2)

    all_deals = added_deals + left_deals + changed_deals
    all_deals.sort(key=lambda d: abs(float(d.get("delta_acv_change") or 0.0)), reverse=True)

    return {
        "count": net_count,
        "acv": net_acv,
        "delta_groups": {
            "added": {
                "name": f"Added to {slice_label} ({len(added_deals)})",
                "count": len(added_deals),
                "acv": added_acv,
                "deals": added_deals,
            },
            "left": {
                "name": f"Left {slice_label} – moved or lost ({len(left_deals)})",
                "count": len(left_deals),
                "acv": left_acv,
                "deals": left_deals,
            },
            "amount_changed": {
                "name": f"Amount changed ({len(changed_deals)})",
                "count": len(changed_deals),
                "acv": changed_diff,
                "deals": changed_deals,
            },
            "net": {
                "count": net_count,
                "acv": net_acv,
            },
        },
        "deals": all_deals,
    }


def compute_acv_changes_summary(curr_rows: Any, prev_rows: Any) -> dict[str, Any]:
    """Compute ACV amount changes on existing deals present in both curr_rows and prev_rows."""
    curr_map = _to_id_map(curr_rows)
    prev_map = _to_id_map(prev_rows)
    items: list[dict[str, Any]] = []
    pos_acv = 0.0
    neg_acv = 0.0
    for oid, cd in curr_map.items():
        if oid not in prev_map:
            continue
        pd_row = prev_map[oid]
        new_acv = round(float(cd["forecast_acv_amount"] or 0.0), 2)
        old_acv = round(float(pd_row["forecast_acv_amount"] or 0.0), 2)
        diff = round(new_acv - old_acv, 2)
        if abs(diff) > 0.005:
            if diff > 0:
                pos_acv += diff
            else:
                neg_acv += abs(diff)
            d = dict(cd)
            d["old_acv"] = old_acv
            d["new_acv"] = new_acv
            d["acv_diff"] = diff
            d["delta_acv_change"] = diff
            d["change_type"] = "ACV changed"
            d["old_value"] = _fmt_money(old_acv)
            d["new_value"] = _fmt_money(new_acv)
            items.append(d)
    items.sort(key=lambda d: abs(float(d.get("delta_acv_change") or 0.0)), reverse=True)
    return {
        "count": len(items),
        "acv": round(pos_acv - neg_acv, 2),
        "positive_acv": round(pos_acv, 2),
        "negative_acv": round(neg_acv, 2),
        "deals": items,
    }

