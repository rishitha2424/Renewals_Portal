"""0014_sso_identity_binding

Revision ID: 0014_sso_identity_binding
Revises: 0013_comments_messages_history_and_email_events
Create Date: 2026-11-30 14:15:00.000000

Adds Microsoft Entra identity binding columns on users:
- users.sso_subject (oid/sub, if not already created)
- users.sso_tenant_id (tid)
"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa


revision: str = "0014_sso_identity_binding"
down_revision: Union[str, Sequence[str], None] = "0013_comments_messages_history_and_email_events"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    conn = op.get_bind()
    inspector = sa.inspect(conn)
    tables = set(inspector.get_table_names())
    if "users" not in tables:
        return

    user_cols = {c["name"] for c in inspector.get_columns("users")}
    if "sso_subject" not in user_cols:
        op.add_column("users", sa.Column("sso_subject", sa.String(length=256), nullable=True))
    if "sso_tenant_id" not in user_cols:
        op.add_column("users", sa.Column("sso_tenant_id", sa.String(length=128), nullable=True))


def downgrade() -> None:
    conn = op.get_bind()
    inspector = sa.inspect(conn)
    tables = set(inspector.get_table_names())
    if "users" not in tables:
        return

    user_cols = {c["name"] for c in inspector.get_columns("users")}
    if "sso_tenant_id" in user_cols:
        with op.batch_alter_table("users") as batch_op:
            batch_op.drop_column("sso_tenant_id")

