"""0016_contact_position_decision_authority

Revision ID: 0016_contact_position_decision_authority
Revises: 0015_customer_contacts
Create Date: 2026-12-14 12:05:00.000000

Adds optional position (String(255)) and decision_authority (Yes/No/NULL)
columns to customer_contacts in a SQLite- and PostgreSQL-safe idempotent way.
"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa


revision: str = "0016_contact_position_decision_authority"
down_revision: Union[str, Sequence[str], None] = "0015_customer_contacts"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    conn = op.get_bind()
    inspector = sa.inspect(conn)
    if "customer_contacts" not in set(inspector.get_table_names()):
        return

    existing_cols = {c["name"] for c in inspector.get_columns("customer_contacts")}
    if "position" not in existing_cols:
        op.add_column("customer_contacts", sa.Column("position", sa.String(255), nullable=True))
    if "decision_authority" not in existing_cols:
        op.add_column("customer_contacts", sa.Column("decision_authority", sa.String(16), nullable=True))


def downgrade() -> None:
    conn = op.get_bind()
    inspector = sa.inspect(conn)
    if "customer_contacts" not in set(inspector.get_table_names()):
        return

    existing_cols = {c["name"] for c in inspector.get_columns("customer_contacts")}
    to_drop = [col for col in ("decision_authority", "position") if col in existing_cols]
    if not to_drop:
        return

    with op.batch_alter_table("customer_contacts") as batch_op:
        for col in to_drop:
            batch_op.drop_column(col)

