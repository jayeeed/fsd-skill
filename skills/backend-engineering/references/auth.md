# Authentication Recipes

Complete signup, login, refresh, logout, email verification, password reset, 2FA, and OAuth. Read this before writing or changing any authentication code. It builds on Recipes 8, 9, and 13 in `SKILL.md`.

Extra packages: `email-validator`, `pyotp`, `cryptography`, `authlib`, `itsdangerous`.

## Rules

| Topic | Rule |
| :--- | :--- |
| Account discovery | Signup and reset always answer `202`. Login failures share one message. The password is hashed even when the account does not exist. |
| Refresh tokens | Random, stored as SHA-256, single-use. Reuse after the grace window revokes the whole family. |
| Session length | A rotated token inherits the original expiry, so every session ends after `REFRESH_TOKEN_TTL_DAYS`. |
| Immediate logout | `users.token_version` is in every access token. Increase it on password reset, deactivation, or "log out everywhere". |
| Locking | Every session change locks the user row first. This prevents races between refresh, logout, and reset. |
| Email links | Put the token in the URL fragment (`/reset#token=...`). Fragments are not sent to servers, logs, or `Referer`. The page sends it in a `POST` body. |
| Link target | Build links from the first entry of `settings.ALLOWED_ORIGINS`, never from the `Host` header of the request. Otherwise an attacker can make the email point to their own site. |
| 2FA | TOTP secrets are encrypted, codes cannot be replayed, and recovery codes are single-use. Offer passkeys (WebAuthn) for admin accounts. |
| OAuth | Authorization Code flow with PKCE, `state`, and `nonce`. Accounts are matched by provider and `sub`, never by email alone. |

Add to `Settings`: `ALLOWED_ORIGINS`, `REFRESH_TOKEN_TTL_DAYS`, and `FIELD_ENCRYPTION_KEYS` are already in Standard 2. For OAuth add these, also to `.env` and `.env.example`:

```python
SESSION_SECRET: SecretStr = Field(min_length=32)
GOOGLE_CLIENT_ID: str
GOOGLE_CLIENT_SECRET: SecretStr
GOOGLE_DISCOVERY_URL: str  # https://accounts.google.com/.well-known/openid-configuration
OAUTH_REDIRECT_URL: str  # https://app.example.com/api/v1/auth/oauth/google/callback
```

## 1. Models

File: `app/models/auth.py`

```python
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, String, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column

from app.models.entities import Base


class RefreshToken(Base):
    __tablename__ = "refresh_tokens"

    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    family_id: Mapped[str] = mapped_column(String(32), index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class OneTimeToken(Base):
    """Email verification, password reset, and 2FA recovery codes."""

    __tablename__ = "one_time_tokens"

    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    purpose: Mapped[str] = mapped_column(String(16))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class OAuthIdentity(Base):
    __tablename__ = "oauth_identities"
    __table_args__ = (UniqueConstraint("provider", "subject"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    provider: Mapped[str] = mapped_column(String(32))
    subject: Mapped[str] = mapped_column(String(255))
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
```

`alembic/env.py` imports this module, so autogenerate sees the tables. The Celery schedule (Recipe 5) deletes old rows every day.

File: `app/services/maintenance.py`

```python
import asyncio
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete

from app.core.database import TaskSessionLocal
from app.models.auth import OneTimeToken, RefreshToken
from app.models.entities import User
from app.services.tasks import celery_app


async def _delete_expired_rows() -> None:
    now = datetime.now(UTC)
    async with TaskSessionLocal() as db:
        await db.execute(delete(RefreshToken).where(RefreshToken.expires_at < now))
        await db.execute(delete(OneTimeToken).where(OneTimeToken.expires_at < now))
        # Accounts that were never verified keep an email address reserved
        unverified = (User.email_verified_at.is_(None), User.created_at < now - timedelta(days=7))
        await db.execute(delete(User).where(*unverified))
        await db.commit()


@celery_app.task(name="delete_expired_rows", ignore_result=True)
def delete_expired_rows() -> None:
    asyncio.run(_delete_expired_rows())
```

Before you add this task to an existing project, set `email_verified_at` for all current users in the migration that creates the column. Accounts from `app/seed.py` need it too. Otherwise the task deletes them and all their data.

## 2. Schemas

File: `app/schemas/auth.py`

```python
from typing import Annotated

from pydantic import AfterValidator, BaseModel, ConfigDict, EmailStr, Field, SecretStr

Email = Annotated[EmailStr, Field(max_length=255), AfterValidator(str.lower)]
NewPassword = Annotated[SecretStr, Field(min_length=12, max_length=128)]
AnyPassword = Annotated[SecretStr, Field(max_length=128)]
RawToken = Annotated[str, Field(min_length=8, max_length=128)]


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class SignupRequest(StrictModel):
    email: Email
    password: NewPassword
    name: str = Field(min_length=1, max_length=255)


class LoginRequest(StrictModel):
    email: Email
    password: AnyPassword
    code: str | None = Field(None, max_length=128, description="TOTP or recovery code")


class EmailRequest(StrictModel):
    email: Email


class TokenRequest(StrictModel):
    token: RawToken


class PasswordResetConfirm(StrictModel):
    token: RawToken
    password: NewPassword


class PasswordConfirm(StrictModel):
    password: AnyPassword


class TotpEnable(StrictModel):
    code: str = Field(pattern=r"^\d{6}$")


class AccessTokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"  # noqa: S105


class TotpSetupResponse(BaseModel):
    otpauth_uri: str


class RecoveryCodesResponse(BaseModel):
    recovery_codes: list[str]
```

Also reject passwords found in known breaches (Have I Been Pwned range API). Do not require special characters or regular password changes.

## 3. Session Service

File: `app/services/sessions.py`

```python
import hashlib
import hmac
import secrets
import time
from datetime import UTC, datetime, timedelta

import pyotp
from cryptography.fernet import Fernet, MultiFernet
from fastapi import HTTPException, Request, Response, status
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.security import create_access_token
from app.models.auth import OneTimeToken, RefreshToken
from app.models.entities import User

REFRESH_COOKIE = "__Secure-refresh"
COOKIE_PATH = "/api/v1/auth"
GRACE = timedelta(seconds=10)  # Two browser tabs may refresh at the same moment

# First key encrypts, all keys decrypt. Rotate by adding a new key in front.
_fernet = MultiFernet([Fernet(k) for k in settings.FIELD_ENCRYPTION_KEYS.get_secret_value().split(",")])


def new_token() -> tuple[str, str]:
    raw = secrets.token_urlsafe(32)
    return raw, hash_token(raw)


def hash_token(raw: str) -> str:
    return hashlib.sha256(raw.encode()).hexdigest()


def unauthorized(detail: str = "Not authenticated.") -> HTTPException:
    return HTTPException(status.HTTP_401_UNAUTHORIZED, detail, headers={"WWW-Authenticate": "Bearer"})


def require_same_origin(request: Request) -> None:
    """CSRF protection for endpoints that act on the cookie. Browsers always send Origin on POST."""
    if request.headers.get("origin") not in settings.ALLOWED_ORIGINS:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Origin not allowed.")


async def lock_user(db: AsyncSession, user_id: str) -> User | None:
    stmt = select(User).where(User.id == user_id).with_for_update()
    return (await db.scalars(stmt, execution_options={"populate_existing": True})).first()


def _set_cookie(response: Response, raw: str, expires_at: datetime) -> None:
    response.set_cookie(
        REFRESH_COOKIE, raw, expires=expires_at, path=COOKIE_PATH, httponly=True, secure=True, samesite="strict"
    )


def start_session(
    db: AsyncSession, response: Response, user: User, family_id: str | None = None, expires_at: datetime | None = None
) -> str:
    """Add a refresh token, set the cookie, and return an access token. The caller commits."""
    raw, token_hash = new_token()
    expires_at = expires_at or datetime.now(UTC) + timedelta(days=settings.REFRESH_TOKEN_TTL_DAYS)
    family_id = family_id or secrets.token_hex(16)
    db.add(RefreshToken(token_hash=token_hash, user_id=user.id, family_id=family_id, expires_at=expires_at))
    _set_cookie(response, raw, expires_at)
    return create_access_token(user.id, user.token_version)


async def revoke_sessions(db: AsyncSession, user_id: str, family_id: str | None = None) -> None:
    stmt = update(RefreshToken).where(RefreshToken.user_id == user_id, RefreshToken.revoked_at.is_(None))
    if family_id:
        stmt = stmt.where(RefreshToken.family_id == family_id)
    await db.execute(stmt.values(revoked_at=datetime.now(UTC)))


async def rotate_session(db: AsyncSession, response: Response, raw: str) -> str:
    owner = await db.scalar(select(RefreshToken.user_id).where(RefreshToken.token_hash == hash_token(raw)))
    user = await lock_user(db, owner) if owner else None
    token = await db.get(RefreshToken, hash_token(raw), populate_existing=True) if user else None
    now = datetime.now(UTC)
    if not user or not token or not user.is_active or token.revoked_at or token.expires_at <= now:
        raise unauthorized()
    if token.used_at:
        if now - token.used_at <= GRACE:
            return create_access_token(user.id, user.token_version)  # The other tab already got the new cookie
        await revoke_sessions(db, user.id, token.family_id)  # Someone replayed an old token
        await db.commit()
        raise unauthorized()
    token.used_at = now
    access_token = start_session(db, response, user, token.family_id, token.expires_at)
    await db.commit()
    return access_token


async def end_session(db: AsyncSession, raw: str) -> None:
    token = await db.get(RefreshToken, hash_token(raw))
    if token and await lock_user(db, token.user_id):
        await revoke_sessions(db, token.user_id, token.family_id)
        await db.commit()


def add_one_time_token(db: AsyncSession, user_id: str, purpose: str, lifetime: timedelta) -> str:
    raw, token_hash = new_token()
    expires_at = datetime.now(UTC) + lifetime
    db.add(OneTimeToken(token_hash=token_hash, user_id=user_id, purpose=purpose, expires_at=expires_at))
    return raw


async def use_one_time_token(db: AsyncSession, raw: str, purpose: str, user_id: str | None = None) -> str | None:
    """Mark the token used in one atomic statement and return its user ID."""
    now = datetime.now(UTC)
    stmt = update(OneTimeToken).where(
        OneTimeToken.token_hash == hash_token(raw),
        OneTimeToken.purpose == purpose,
        OneTimeToken.used_at.is_(None),
        OneTimeToken.expires_at > now,
    )
    if user_id:
        stmt = stmt.where(OneTimeToken.user_id == user_id)
    return await db.scalar(stmt.values(used_at=now).returning(OneTimeToken.user_id))


def encrypt_field(value: str) -> str:
    return _fernet.encrypt(value.encode()).decode()


def check_totp(user: User, code: str) -> bool:
    """Call with the user row locked. Each time step is accepted once."""
    if not user.totp_secret:
        return False
    totp = pyotp.TOTP(_fernet.decrypt(user.totp_secret.encode()).decode())
    now_step = int(time.time()) // 30
    for step in (now_step - 1, now_step, now_step + 1):
        if step > user.totp_last_step and hmac.compare_digest(totp.at(step * 30).encode(), code.encode()):
            user.totp_last_step = step
            return True
    return False
```

## 4. Routes

File: `app/apis/v1/auth.py`

```python
import logging
import secrets
from datetime import UTC, datetime, timedelta

import pyotp
from fastapi import APIRouter, BackgroundTasks, HTTPException, Request, Response, status
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert

from app.core.auth import CurrentUserId
from app.core.config import settings
from app.core.database import DbSession
from app.core.limiter import client_network, enforce_rate_limit
from app.core.security import hash_password, needs_rehash, verify_password
from app.models.auth import OneTimeToken
from app.models.entities import User
from app.schemas.auth import (
    AccessTokenResponse,
    EmailRequest,
    LoginRequest,
    PasswordConfirm,
    PasswordResetConfirm,
    RecoveryCodesResponse,
    SignupRequest,
    TokenRequest,
    TotpEnable,
    TotpSetupResponse,
)
from app.services import sessions
from app.services.notifications import send_email

audit = logging.getLogger("audit")
router = APIRouter(prefix="/v1/auth", tags=["Auth"])


async def limit(request: Request, name: str, email: str | None = None) -> None:
    await enforce_rate_limit(f"{name}-ip", client_network(request), 20, 60)
    if email:
        await enforce_rate_limit(f"{name}-email", sessions.hash_token(email), 10, 900)


@router.post("/signup", status_code=status.HTTP_202_ACCEPTED)
async def signup(payload: SignupRequest, request: Request, db: DbSession, background: BackgroundTasks) -> None:
    await limit(request, "signup", payload.email)
    password_hash = await hash_password(payload.password.get_secret_value())
    values = {"id": f"usr_{secrets.token_hex(12)}", "email": payload.email, "name": payload.name}
    stmt = insert(User).values(**values, password_hash=password_hash).on_conflict_do_nothing(index_elements=["email"])
    user_id = await db.scalar(stmt.returning(User.id))
    # Same response in both cases. Only the owner of the mailbox learns whether the account existed.
    token = sessions.add_one_time_token(db, user_id, "verify", timedelta(hours=24)) if user_id else None
    await db.commit()
    background.add_task(send_email.delay, payload.email, "verify" if token else "account-exists", token)


@router.post("/verify-email", status_code=status.HTTP_204_NO_CONTENT)
async def verify_email(payload: TokenRequest, request: Request, db: DbSession) -> None:
    await limit(request, "verify")
    user_id = await sessions.use_one_time_token(db, payload.token, "verify")
    user = await sessions.lock_user(db, user_id) if user_id else None
    if not user:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Invalid or expired token.")
    user.email_verified_at = datetime.now(UTC)
    await db.commit()


@router.post("/login")
async def login(payload: LoginRequest, request: Request, response: Response, db: DbSession) -> AccessTokenResponse:
    await limit(request, "login", payload.email)
    password = payload.password.get_secret_value()
    found = (await db.execute(select(User.id, User.password_hash).where(User.email == payload.email))).first()
    valid = await verify_password(password, found.password_hash if found else None)
    user = await sessions.lock_user(db, found.id) if found and valid else None
    # The hash must be unchanged since it was checked: a reset may have happened in between
    if not found or not user or user.password_hash != found.password_hash or not user.is_active:
        audit.warning("login_failed email_hash=%s", sessions.hash_token(payload.email)[:16])
        raise sessions.unauthorized("Invalid email or password.")
    if not user.email_verified_at:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "email_not_verified")
    if user.totp_enabled:
        if not payload.code:
            raise sessions.unauthorized("code_required")
        valid_code = sessions.check_totp(user, payload.code) or await sessions.use_one_time_token(
            db, payload.code, "recovery", user.id
        )
        if not valid_code:
            audit.warning("login_2fa_failed user_id=%s", user.id)
            raise sessions.unauthorized("Invalid code.")
    if needs_rehash(user.password_hash or ""):
        user.password_hash = await hash_password(password)
    access_token = sessions.start_session(db, response, user)
    await db.commit()
    audit.info("login user_id=%s", user.id)
    return AccessTokenResponse(access_token=access_token)


@router.post("/refresh")
async def refresh(request: Request, response: Response, db: DbSession) -> AccessTokenResponse:
    sessions.require_same_origin(request)
    raw = request.cookies.get(sessions.REFRESH_COOKIE)
    if not raw:
        raise sessions.unauthorized()
    return AccessTokenResponse(access_token=await sessions.rotate_session(db, response, raw))


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(request: Request, response: Response, db: DbSession) -> None:
    sessions.require_same_origin(request)
    if raw := request.cookies.get(sessions.REFRESH_COOKIE):
        await sessions.end_session(db, raw)
    response.delete_cookie(
        sessions.REFRESH_COOKIE, path=sessions.COOKIE_PATH, secure=True, httponly=True, samesite="strict"
    )


@router.post("/password-reset", status_code=status.HTTP_202_ACCEPTED)
async def request_reset(payload: EmailRequest, request: Request, db: DbSession, background: BackgroundTasks) -> None:
    await limit(request, "reset", payload.email)
    user_id = await db.scalar(select(User.id).where(User.email == payload.email, User.is_active.is_(True)))
    if user_id:
        token = sessions.add_one_time_token(db, user_id, "reset", timedelta(minutes=30))
        await db.commit()
        background.add_task(send_email.delay, payload.email, "reset", token)


@router.post("/password-reset/confirm", status_code=status.HTTP_204_NO_CONTENT)
async def confirm_reset(payload: PasswordResetConfirm, request: Request, db: DbSession) -> None:
    await limit(request, "reset-confirm")
    password_hash = await hash_password(payload.password.get_secret_value())
    user_id = await sessions.use_one_time_token(db, payload.token, "reset")
    user = await sessions.lock_user(db, user_id) if user_id else None
    if not user:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Invalid or expired token.")
    user.password_hash = password_hash
    user.email_verified_at = user.email_verified_at or datetime.now(UTC)
    user.token_version += 1  # Existing access tokens stop working at once
    await sessions.revoke_sessions(db, user.id)
    await db.execute(delete(OneTimeToken).where(OneTimeToken.user_id == user.id, OneTimeToken.purpose == "reset"))
    await db.commit()
    audit.info("password_reset user_id=%s", user.id)


@router.post("/2fa/setup")
async def setup_2fa(
    payload: PasswordConfirm, request: Request, user_id: CurrentUserId, db: DbSession
) -> TotpSetupResponse:
    """Asks for the password again, so a stolen access token cannot change 2FA."""
    await limit(request, "2fa")
    user = await sessions.lock_user(db, user_id)
    if not user or not await verify_password(payload.password.get_secret_value(), user.password_hash):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Wrong password.")
    if user.totp_enabled:
        raise HTTPException(status.HTTP_409_CONFLICT, "2FA is already enabled.")
    secret = pyotp.random_base32()
    user.totp_secret = sessions.encrypt_field(secret)
    await db.commit()
    uri = pyotp.TOTP(secret).provisioning_uri(user.email, issuer_name=settings.APP_NAME)
    return TotpSetupResponse(otpauth_uri=uri)


@router.post("/2fa/enable")
async def enable_2fa(
    payload: TotpEnable, request: Request, user_id: CurrentUserId, db: DbSession
) -> RecoveryCodesResponse:
    await limit(request, "2fa")
    user = await sessions.lock_user(db, user_id)
    if not user or user.totp_enabled or not sessions.check_totp(user, payload.code):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Invalid code.")
    user.totp_enabled = True
    codes = [sessions.add_one_time_token(db, user_id, "recovery", timedelta(days=3650)) for _ in range(10)]
    await db.commit()
    audit.info("2fa_enabled user_id=%s", user_id)
    return RecoveryCodesResponse(recovery_codes=codes)
```

- `BackgroundTasks` runs the synchronous `send_email.delay` in a thread after the response. The response time therefore does not reveal whether an email was sent, and a slow broker does not block the event loop.
- If the verification email is lost, the user requests a password reset. It also verifies the address, so no separate "send again" endpoint is needed.
- Someone can sign up with another person's address. The verification email must say: "If you did not create this account, do not click." The `account-exists` email contains a link to the password reset, which removes the password that the other person chose.
- A password change needs the current password. Then do the same as `confirm_reset`: new hash, `token_version += 1`, and `revoke_sessions`.
- Turning 2FA off needs the password **and** a valid code. Delete the unused recovery codes at the same time.
- Email the user after a password, email, or 2FA change.

File: `app/services/notifications.py`

```python
from app.services.tasks import celery_app


@celery_app.task(
    name="send_email",
    autoretry_for=(ConnectionError, TimeoutError),
    retry_backoff=True,
    max_retries=5,
    ignore_result=True,
)
def send_email(to: str, template: str, token: str | None) -> None:
    """Connect your email provider here. Never log `token`."""
    raise NotImplementedError
```

## 5. OAuth / OpenID Connect

File: `app/apis/v1/oauth.py`

```python
import secrets
from datetime import UTC, datetime

from authlib.integrations.starlette_client import OAuth, OAuthError
from fastapi import APIRouter, Request, Response
from fastapi.responses import RedirectResponse
from sqlalchemy import select

from app.core.config import settings
from app.core.database import DbSession
from app.models.auth import OAuthIdentity
from app.models.entities import User
from app.services import sessions

router = APIRouter(prefix="/v1/auth/oauth/google", tags=["Auth"])

oauth = OAuth()
oauth.register(
    "google",
    client_id=settings.GOOGLE_CLIENT_ID,
    client_secret=settings.GOOGLE_CLIENT_SECRET.get_secret_value(),
    server_metadata_url=settings.GOOGLE_DISCOVERY_URL,
    client_kwargs={"scope": "openid email profile", "code_challenge_method": "S256"},  # PKCE
)


@router.get("/login")
async def oauth_login(request: Request) -> Response:
    # Authlib creates state, nonce, and the PKCE verifier. The redirect URL is fixed, never taken from the request.
    return await oauth.google.authorize_redirect(request, settings.OAUTH_REDIRECT_URL)


@router.get("/callback")
async def oauth_callback(request: Request, db: DbSession) -> Response:
    try:
        # Checks state, exchanges the code, and verifies the ID token signature, issuer, audience, and nonce
        claims = (await oauth.google.authorize_access_token(request))["userinfo"]
    except OAuthError:
        return RedirectResponse("/auth/signin?error=oauth_failed", 303)
    if not claims.get("email_verified"):
        return RedirectResponse("/auth/signin?error=email_not_verified", 303)

    match = (OAuthIdentity.provider == "google", OAuthIdentity.subject == claims["sub"])
    user_id = await db.scalar(select(OAuthIdentity.user_id).where(*match))
    if not user_id:
        email = claims["email"].lower()
        if await db.scalar(select(User.id).where(User.email == email)):
            # Never link by email automatically. The user signs in first, then links the provider in settings.
            return RedirectResponse("/auth/signin?error=account_exists", 303)
        user_id = f"usr_{secrets.token_hex(12)}"
        name = claims.get("name") or email
        db.add(User(id=user_id, email=email, name=name, email_verified_at=datetime.now(UTC)))
        await db.flush()
        db.add(OAuthIdentity(provider="google", subject=claims["sub"], user_id=user_id))
        await db.flush()

    user = await sessions.lock_user(db, user_id)
    if not user or not user.is_active:
        return RedirectResponse("/auth/signin?error=oauth_failed", 303)
    response = RedirectResponse("/", 303)
    sessions.start_session(db, response, user)  # Only the cookie. The page calls /refresh for the access token.
    await db.commit()
    return response
```

Register the temporary login state cookie in `app/main.py`:

```python
app.add_middleware(
    SessionMiddleware,  # from starlette.middleware.sessions
    secret_key=settings.SESSION_SECRET.get_secret_value(),
    session_cookie="__Secure-oauth",
    path="/api/v1/auth/oauth",
    max_age=600,
    same_site="lax",  # "strict" would drop the cookie on the way back from the provider
    https_only=True,
)
```

- If the account has 2FA enabled and your policy requires it for OAuth too, ask for the code before calling `start_session`.

## 6. Required Tests

- Refresh works once, an old token is accepted only inside the grace window, and later reuse ends the whole session.
- Logout and password reset end existing sessions. Password reset also blocks existing access tokens.
- A one-time token works once, and not for another purpose.
- A TOTP code cannot be used twice.
- Signup for an existing email gives the same response as for a new one.
- Refresh and logout fail without an allowed `Origin`.
- The OAuth callback fails with a wrong `state`, and an existing email is not linked automatically.
