"""Add prioritized_uploads, prioritized_summary_rows, and prioritized_deal_memberships tables.

Revision ID: 0017_prioritized_summary
Revises: 0016_contact_position_decision_authority
Create Date: 2026-12-31
"""
from __future__ import annotations

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0017_prioritized_summary"
down_revision = "0016_contact_position_decision_authority"
branch_labels = None
depends_on = None


def _ensure_index(inspector: sa.Inspector, table_name: str, index_name: str, columns: list[str]) -> None:
    existing = {idx["name"] for idx in inspector.get_indexes(table_name)}
    if index_name not in existing:
        op.create_index(index_name, table_name, columns)


def _json_col():
    return sa.JSON().with_variant(postgresql.JSONB(), "postgresql")


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    existing_tables = set(inspector.get_table_names())
    is_pg = bind.dialect.name == "postgresql"
    true_default = sa.text("true") if is_pg else sa.text("1")
    false_default = sa.text("false") if is_pg else sa.text("0")

    if "prioritized_uploads" not in existing_tables:
        op.create_table(
            "prioritized_uploads",
            sa.Column("id", sa.String(length=36), nullable=False),
            sa.Column("snapshot_date", sa.Date(), nullable=False),
            sa.Column("file_name", sa.String(length=255), nullable=False),
            sa.Column("file_hash", sa.String(length=64), nullable=True),
            sa.Column("period_label", sa.String(length=64), nullable=False, server_default=""),
            sa.Column("row_count", sa.Integer(), nullable=False, server_default=sa.text("0")),
            sa.Column("summary_row_count", sa.Integer(), nullable=False, server_default=sa.text("0")),
            sa.Column("has_cached_values", sa.Boolean(), nullable=False, server_default=false_default),
            sa.Column("reconcile_match_count", sa.Integer(), nullable=False, server_default=sa.text("0")),
            sa.Column("reconcile_mismatch_count", sa.Integer(), nullable=False, server_default=sa.text("0")),
            sa.Column("reconcile_details_json", _json_col(), nullable=True),
            sa.Column("uploaded_by", sa.String(length=255), nullable=False, server_default="Admin"),
            sa.Column("uploaded_at", sa.DateTime(), nullable=False),
            sa.Column("is_active", sa.Boolean(), nullable=False, server_default=true_default),
            sa.PrimaryKeyConstraint("id"),
        )
        inspector = sa.inspect(bind)

    _ensure_index(inspector, "prioritized_uploads", "ix_prioritized_uploads_snapshot_date", ["snapshot_date"])
    _ensure_index(inspector, "prioritized_uploads", "ix_prioritized_uploads_is_active", ["is_active"])

    if "prioritized_summary_rows" not in existing_tables:
        op.create_table(
            "prioritized_summary_rows",
            sa.Column("id", sa.String(length=36), nullable=False),
            sa.Column("upload_id", sa.String(length=36), nullable=False),
            sa.Column("block_key", sa.String(length=64), nullable=False),
            sa.Column("block_title", sa.String(length=255), nullable=False),
            sa.Column("block_order", sa.Integer(), nullable=False, server_default=sa.text("0")),
            sa.Column("side_group", sa.String(length=32), nullable=True),
            sa.Column("row_label", sa.String(length=255), nullable=False),
            sa.Column("row_order", sa.Integer(), nullable=False, server_default=sa.text("0")),
            sa.Column("is_total", sa.Boolean(), nullable=False, server_default=false_default),
            sa.Column("source_tab", sa.String(length=128), nullable=True),
            sa.Column("criteria_json", _json_col(), nullable=True),
            sa.Column("cached_count", sa.Integer(), nullable=True),
            sa.Column("cached_value", sa.Float(), nullable=True),
            sa.Column("recomputed_count", sa.Integer(), nullable=False, server_default=sa.text("0")),
            sa.Column("recomputed_value", sa.Float(), nullable=False, server_default=sa.text("0")),
            sa.ForeignKeyConstraint(["upload_id"], ["prioritized_uploads.id"], ondelete="CASCADE"),
            sa.PrimaryKeyConstraint("id"),
        )
        inspector = sa.inspect(bind)

    _ensure_index(inspector, "prioritized_summary_rows", "ix_prioritized_summary_rows_upload_id", ["upload_id"])
    _ensure_index(inspector, "prioritized_summary_rows", "ix_prioritized_summary_upload_order", ["upload_id", "block_order", "row_order"])

    if "prioritized_deal_memberships" not in existing_tables:
        op.create_table(
            "prioritized_deal_memberships",
            sa.Column("id", sa.String(length=36), nullable=False),
            sa.Column("upload_id", sa.String(length=36), nullable=False),
            sa.Column("tab_name", sa.String(length=128), nullable=False),
            sa.Column("row_num", sa.Integer(), nullable=False, server_default=sa.text("0")),
            sa.Column("opportunity_id_18", sa.String(length=32), nullable=False),
            sa.Column("opportunity_name", sa.String(length=500), nullable=True),
            sa.Column("account_name", sa.String(length=255), nullable=True),
            sa.Column("opportunity_owner", sa.String(length=255), nullable=True),
            sa.Column("stage_number", sa.String(length=128), nullable=True),
            sa.Column("forecast_category", sa.String(length=128), nullable=True),
            sa.Column("forecast_acv_amount", sa.Float(), nullable=False, server_default=sa.text("0")),
            sa.Column("close_date", sa.Date(), nullable=True),
            sa.Column("region", sa.String(length=128), nullable=True),
            sa.Column("revised_sub_region_raw", sa.String(length=128), nullable=True),
            sa.Column("business_unit", sa.String(length=255), nullable=True),
            sa.Column("approval_status", sa.String(length=128), nullable=True),
            sa.Column("service_start_date", sa.Date(), nullable=True),
            sa.Column("service_end_date", sa.Date(), nullable=True),
            sa.ForeignKeyConstraint(["upload_id"], ["prioritized_uploads.id"], ondelete="CASCADE"),
            sa.PrimaryKeyConstraint("id"),
        )
        inspector = sa.inspect(bind)

    _ensure_index(inspector, "prioritized_deal_memberships", "ix_prioritized_deal_memberships_upload_id", ["upload_id"])
    _ensure_index(inspector, "prioritized_deal_memberships", "ix_prioritized_deal_memberships_tab_name", ["tab_name"])
    _ensure_index(inspector, "prioritized_deal_memberships", "ix_prioritized_deal_memberships_opportunity_id_18", ["opportunity_id_18"])
    _ensure_index(inspector, "prioritized_deal_memberships", "ix_prioritized_deal_memberships_opportunity_owner", ["opportunity_owner"])
    _ensure_index(inspector, "prioritized_deal_memberships", "ix_prioritized_deal_memberships_region", ["region"])
    _ensure_index(inspector, "prioritized_deal_memberships", "ix_prioritized_memberships_upload_tab", ["upload_id", "tab_name"])


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    existing_tables = set(inspector.get_table_names())
    if "prioritized_deal_memberships" in existing_tables:
        op.drop_table("prioritized_deal_memberships")
    if "prioritized_summary_rows" in existing_tables:
        op.drop_table("prioritized_summary_rows")
    if "prioritized_uploads" in existing_tables:
        op.drop_table("prioritized_uploads")

