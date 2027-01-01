# Database Recipes

## Recipe 1: Defining SQLAlchemy 2.0 ORM Entities

Files: `app/models/enums.py` and `app/models/entities.py`

```python
# 1. app/models/enums.py - String Enums for Constrained Fields
from enum import StrEnum


class UserRole(StrEnum):
    MEMBER = "member"
    ADMIN = "admin"
    OWNER = "owner"


class ResourceStatus(StrEnum):
    ACTIVE = "active"
    PAUSED = "paused"
    ARCHIVED = "archived"


# 2. app/models/entities.py - SQLAlchemy 2.0 Modern Async Declarative Models
from datetime import datetime

from sqlalchemy import BigInteger, Boolean, DateTime, ForeignKey, Index, String, Text, func
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship

from app.models.enums import ResourceStatus, UserRole


class Base(DeclarativeBase):
    pass


class User(Base):
    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    email: Mapped[str] = mapped_column(String(255), unique=True, nullable=False, index=True)
    password_hash: Mapped[str | None] = mapped_column(String(255))  # None for OAuth-only accounts
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    role: Mapped[str] = mapped_column(String(32), default=UserRole.MEMBER.value, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    email_verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    token_version: Mapped[int] = mapped_column(default=1, nullable=False)  # Increase to end all sessions
    totp_secret: Mapped[str | None] = mapped_column(String(255))  # Encrypted
    totp_enabled: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    totp_last_step: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    # Relationships with lifecycle cascades
    resources: Mapped[list[Resource]] = relationship(
        "Resource",
        back_populates="user",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )


class Resource(Base):
    __tablename__ = "resources"
    # Matches the list query: filter by owner, newest first
    __table_args__ = (Index("ix_resources_user_id_created_at", "user_id", "created_at"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(32), default=ResourceStatus.ACTIVE.value, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    user: Mapped[User] = relationship("User", back_populates="resources")
```

---

## Recipe 2: Writing an Alembic Migration

File: `alembic/versions/0002_add_resources_table.py`

```python
"""add resources table

Revision ID: 0002_add_resources_table
Revises: 0001_initial_schema
Create Date: 2026-10-15 12:00:00.000000

"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa

revision: str = '0002_add_resources_table'
down_revision: Union[str, None] = '0001_initial_schema'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

def upgrade() -> None:
    op.create_table(
        'resources',
        sa.Column('id', sa.String(length=64), nullable=False),
        sa.Column('user_id', sa.String(length=64), nullable=False),
        sa.Column('title', sa.String(length=255), nullable=False),
        sa.Column('content', sa.Text(), nullable=False),
        sa.Column('status', sa.String(length=32), nullable=False, server_default='active'),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id')
    )
    op.create_index('ix_resources_user_id_created_at', 'resources', ['user_id', 'created_at'])

def downgrade() -> None:
    op.drop_index('ix_resources_user_id_created_at', table_name='resources')
    op.drop_table('resources')
```

---

File: `alembic/env.py`

```python
import asyncio

from alembic import context
from sqlalchemy import Connection
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy.pool import NullPool

from app.core.config import settings
from app.models import auth, entities  # noqa: F401 - every module with models, or autogenerate drops its tables


def run_migrations(connection: Connection) -> None:
    context.configure(connection=connection, target_metadata=entities.Base.metadata)
    with context.begin_transaction():
        context.run_migrations()


async def main() -> None:
    engine = create_async_engine(
        settings.DATABASE_URL.get_secret_value(),
        poolclass=NullPool,
        hide_parameters=True,
        connect_args={"server_settings": {"lock_timeout": "5000"}},  # Fail instead of blocking the live application
    )
    async with engine.connect() as connection:
        await connection.run_sync(run_migrations)


asyncio.run(main())
```

`alembic check` reports models that have no migration. Run it in CI after `alembic upgrade head`.

---

## Recipe 8: Database Engine & Session Dependency

File: `app/core/database.py` (requires `fastapi>=0.121`)

```python
from collections.abc import AsyncGenerator
from typing import Annotated

from fastapi import Depends
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.core.config import settings

engine = create_async_engine(
    settings.DATABASE_URL.get_secret_value(),
    pool_size=settings.DB_POOL_SIZE,
    max_overflow=settings.DB_MAX_OVERFLOW,
    pool_pre_ping=True,
    pool_recycle=1800,
    hide_parameters=True,  # Database errors must not write emails or password hashes to the log
    connect_args={"server_settings": {"statement_timeout": "30000"}},  # milliseconds
)
AsyncSessionLocal = async_sessionmaker(engine, expire_on_commit=False)

# For Celery tasks only. Every asyncio.run() has a new event loop, so connections cannot be reused.
task_engine = create_async_engine(settings.DATABASE_URL.get_secret_value(), poolclass=NullPool, hide_parameters=True)
TaskSessionLocal = async_sessionmaker(task_engine, expire_on_commit=False)


async def get_db() -> AsyncGenerator[AsyncSession]:
    # Closing the session rolls back anything the route did not commit
    async with AsyncSessionLocal() as session:
        yield session


# scope="function" releases the connection before the response is sent.
# The default scope would hold it for the whole duration of a streaming response.
DbSession = Annotated[AsyncSession, Depends(get_db, scope="function")]
```

- Routes that write must call `await db.commit()`. `flush()` alone loses the data.
- Keep `replicas x workers x (DB_POOL_SIZE + DB_MAX_OVERFLOW)`, plus Celery connections, below PostgreSQL `max_connections`.
- The application connects as a role that is not a superuser. Use a separate role for migrations.
