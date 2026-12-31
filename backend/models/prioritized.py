"""
Prioritized Summary models.
Stores uploaded Prioritized workbooks (per snapshot date, keeping history),
parsed dynamic Summary blocks/rows + formula criteria, and referenced-tab deal memberships.
"""
from __future__ import annotations

import uuid
from datetime import date, datetime, timezone
from typing import Any, Optional

from sqlalchemy import Boolean, Date, DateTime, Float, ForeignKey, Index, Integer, JSON, String
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from backend.database import Base


class PrioritizedUpload(Base):
    __tablename__ = "prioritized_uploads"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    snapshot_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    file_name: Mapped[str] = mapped_column(String(255), nullable=False)
    file_hash: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    period_label: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    row_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    summary_row_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    has_cached_values: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    reconcile_match_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    reconcile_mismatch_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    reconcile_details_json: Mapped[Optional[Any]] = mapped_column(
        JSON().with_variant(JSONB, "postgresql"), nullable=True
    )
    uploaded_by: Mapped[str] = mapped_column(String(255), nullable=False, default="Admin")
    uploaded_at: Mapped[datetime] = mapped_column(
        DateTime, default=lambda: datetime.now(timezone.utc), nullable=False
    )
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True, index=True)

    summary_rows: Mapped[list["PrioritizedSummaryRow"]] = relationship(
        "PrioritizedSummaryRow", back_populates="upload", cascade="all, delete-orphan"
    )
    memberships: Mapped[list["PrioritizedDealMembership"]] = relationship(
        "PrioritizedDealMembership", back_populates="upload", cascade="all, delete-orphan"
    )


class PrioritizedSummaryRow(Base):
    __tablename__ = "prioritized_summary_rows"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    upload_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("prioritized_uploads.id", ondelete="CASCADE"), nullable=False, index=True
    )
    block_key: Mapped[str] = mapped_column(String(64), nullable=False)
    block_title: Mapped[str] = mapped_column(String(255), nullable=False)
    block_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    side_group: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    row_label: Mapped[str] = mapped_column(String(255), nullable=False)
    row_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    is_total: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    source_tab: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    criteria_json: Mapped[Optional[Any]] = mapped_column(
        JSON().with_variant(JSONB, "postgresql"), nullable=True
    )
    cached_count: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    cached_value: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    recomputed_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    recomputed_value: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)

    upload: Mapped["PrioritizedUpload"] = relationship("PrioritizedUpload", back_populates="summary_rows")

    __table_args__ = (
        Index("ix_prioritized_summary_upload_order", "upload_id", "block_order", "row_order"),
    )


class PrioritizedDealMembership(Base):
    __tablename__ = "prioritized_deal_memberships"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    upload_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("prioritized_uploads.id", ondelete="CASCADE"), nullable=False, index=True
    )
    tab_name: Mapped[str] = mapped_column(String(128), nullable=False, index=True)
    row_num: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    opportunity_id_18: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    opportunity_name: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    account_name: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    opportunity_owner: Mapped[Optional[str]] = mapped_column(String(255), nullable=True, index=True)
    stage_number: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    forecast_category: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    forecast_acv_amount: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    close_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    region: Mapped[Optional[str]] = mapped_column(String(128), nullable=True, index=True)
    revised_sub_region_raw: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    business_unit: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    approval_status: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    service_start_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    service_end_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)

    upload: Mapped["PrioritizedUpload"] = relationship("PrioritizedUpload", back_populates="memberships")

    __table_args__ = (
        Index("ix_prioritized_memberships_upload_tab", "upload_id", "tab_name"),
    )

