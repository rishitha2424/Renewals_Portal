"""0015_customer_contacts

Revision ID: 0015_customer_contacts
Revises: 0014_sso_identity_binding
Create Date: 2026-12-02 21:30:00.000000

Adds SQLite- and PostgreSQL-safe idempotent tables:
- customer_contacts
- customer_contact_uploads
"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa


revision: str = "0015_customer_contacts"
down_revision: Union[str, Sequence[str], None] = "0014_sso_identity_binding"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _ensure_index(inspector: sa.Inspector, table: str, index_name: str, columns: list[str]) -> None:
    existing = {idx["name"] for idx in inspector.get_indexes(table)}
    if index_name not in existing:
        op.create_index(index_name, table, columns)


def upgrade() -> None:
    conn = op.get_bind()
    inspector = sa.inspect(conn)
    tables = set(inspector.get_table_names())
    is_pg = conn.dialect.name == "postgresql"
    false_default = sa.text("false") if is_pg else sa.text("0")

    if "customer_contacts" not in tables:
        op.create_table(
            "customer_contacts",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("opportunity_id", sa.String(18), nullable=True),
            sa.Column("account_name", sa.String(255), nullable=True),
            sa.Column("account_name_norm", sa.String(255), nullable=True),
            sa.Column("contact_name", sa.String(255), nullable=False, server_default=""),
            sa.Column("email", sa.String(255), nullable=False),
            sa.Column("email_norm", sa.String(255), nullable=False),
            sa.Column("phone", sa.String(64), nullable=True),
            sa.Column("created_by", sa.String(255), nullable=True),
            sa.Column("updated_by", sa.String(255), nullable=True),
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.Column("updated_at", sa.DateTime(), nullable=False),
        )
        inspector = sa.inspect(conn)
    else:
        existing_cols = {c["name"] for c in inspector.get_columns("customer_contacts")}
        add_specs = [
            ("opportunity_id", sa.Column("opportunity_id", sa.String(18), nullable=True)),
            ("account_name", sa.Column("account_name", sa.String(255), nullable=True)),
            ("account_name_norm", sa.Column("account_name_norm", sa.String(255), nullable=True)),
            ("contact_name", sa.Column("contact_name", sa.String(255), nullable=False, server_default="")),
            ("email", sa.Column("email", sa.String(255), nullable=False, server_default="")),
            ("email_norm", sa.Column("email_norm", sa.String(255), nullable=False, server_default="")),
            ("phone", sa.Column("phone", sa.String(64), nullable=True)),
            ("created_by", sa.Column("created_by", sa.String(255), nullable=True)),
            ("updated_by", sa.Column("updated_by", sa.String(255), nullable=True)),
            ("created_at", sa.Column("created_at", sa.DateTime(), nullable=True)),
            ("updated_at", sa.Column("updated_at", sa.DateTime(), nullable=True)),
        ]
        for col_name, col_def in add_specs:
            if col_name not in existing_cols:
                op.add_column("customer_contacts", col_def)
        inspector = sa.inspect(conn)

    _ensure_index(inspector, "customer_contacts", "ix_customer_contacts_opportunity_id", ["opportunity_id"])
    _ensure_index(inspector, "customer_contacts", "ix_customer_contacts_account_name", ["account_name"])
    _ensure_index(inspector, "customer_contacts", "ix_customer_contacts_account_name_norm", ["account_name_norm"])
    _ensure_index(inspector, "customer_contacts", "ix_customer_contacts_email", ["email"])
    _ensure_index(inspector, "customer_contacts", "ix_customer_contacts_email_norm", ["email_norm"])
    _ensure_index(inspector, "customer_contacts", "ix_customer_contacts_opp_email", ["opportunity_id", "email_norm"])
    _ensure_index(inspector, "customer_contacts", "ix_customer_contacts_acct_email", ["account_name_norm", "email_norm"])

    if "customer_contact_uploads" not in tables:
        op.create_table(
            "customer_contact_uploads",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("filename", sa.String(255), nullable=False),
            sa.Column("replace_all", sa.Boolean(), nullable=False, server_default=false_default),
            sa.Column("total_rows", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("new_count", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("updated_count", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("skipped_count", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("error_count", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("actor_id", sa.String(36), nullable=True),
            sa.Column("actor_name", sa.String(255), nullable=False),
            sa.Column("created_at", sa.DateTime(), nullable=False),
        )


def downgrade() -> None:
    conn = op.get_bind()
    inspector = sa.inspect(conn)
    tables = set(inspector.get_table_names())

    if "customer_contact_uploads" in tables:
        op.drop_table("customer_contact_uploads")

    if "customer_contacts" in tables:
        existing_indexes = {idx["name"] for idx in inspector.get_indexes("customer_contacts")}
        for idx_name in [
            "ix_customer_contacts_acct_email",
            "ix_customer_contacts_opp_email",
            "ix_customer_contacts_email_norm",
            "ix_customer_contacts_email",
            "ix_customer_contacts_account_name_norm",
            "ix_customer_contacts_account_name",
            "ix_customer_contacts_opportunity_id",
        ]:
            if idx_name in existing_indexes:
                op.drop_index(idx_name, table_name="customer_contacts")
        op.drop_table("customer_contacts")

