# Security Recipes

## Recipe 9: Password Hashing, JWT & Current User

```python
# 1. app/core/security.py
import asyncio
from datetime import UTC, datetime, timedelta

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError

from app.core.config import settings

ALGORITHM = "HS256"
_hasher = PasswordHasher(time_cost=2, memory_cost=19456, parallelism=1)  # OWASP Argon2id minimum
_slots = asyncio.Semaphore(4)  # Limits memory: 4 x 19 MB per worker process
# Checked when the account does not exist, so response time does not reveal it
_DUMMY_HASH = _hasher.hash("dummy-password")


async def hash_password(password: str) -> str:
    async with _slots:
        return await asyncio.to_thread(_hasher.hash, password)


async def verify_password(password: str, password_hash: str | None) -> bool:
    async with _slots:
        try:
            await asyncio.to_thread(_hasher.verify, password_hash or _DUMMY_HASH, password)
        except VerificationError, InvalidHashError:
            return False
    return password_hash is not None


def needs_rehash(password_hash: str) -> bool:
    return _hasher.check_needs_rehash(password_hash)


def create_access_token(user_id: str, token_version: int) -> str:
    now = datetime.now(UTC)
    claims = {
        "sub": user_id,
        "ver": token_version,
        "iat": now,
        "exp": now + timedelta(seconds=settings.ACCESS_TOKEN_TTL_SECONDS),
        "iss": settings.JWT_ISSUER,
        "aud": settings.JWT_AUDIENCE,
    }
    return jwt.encode(claims, settings.JWT_SECRET.get_secret_value(), algorithm=ALGORITHM)


def decode_access_token(token: str) -> tuple[str, int]:
    """Return the user ID and token version, or raise jwt.InvalidTokenError."""
    claims = jwt.decode(
        token,
        settings.JWT_SECRET.get_secret_value(),
        algorithms=[ALGORITHM],  # Never read the algorithm from the token
        issuer=settings.JWT_ISSUER,
        audience=settings.JWT_AUDIENCE,
        options={"require": ["exp", "iat", "sub", "iss", "aud", "ver"]},
    )
    return claims["sub"], int(claims["ver"])


# 2. app/core/auth.py
from typing import Annotated

import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import DbSession
from app.core.security import decode_access_token
from app.models.entities import User

bearer = HTTPBearer(auto_error=False)


async def authenticate(db: AsyncSession, token: str) -> str | None:
    """Return the user ID for a valid access token. Also used for WebSockets."""
    try:
        user_id, version = decode_access_token(token)
    except jwt.InvalidTokenError, ValueError:
        return None
    # A valid signature is not enough: the account may be disabled or its sessions ended
    stmt = select(User.id).where(User.id == user_id, User.is_active.is_(True), User.token_version == version)
    return await db.scalar(stmt)


async def get_current_user_id(
    db: DbSession,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
) -> str:
    user_id = await authenticate(db, credentials.credentials) if credentials else None
    if user_id is None:
        raise HTTPException(
            status.HTTP_401_UNAUTHORIZED,
            "Not authenticated.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return user_id


CurrentUserId = Annotated[str, Depends(get_current_user_id)]
```

---

## Recipe 10: SSRF-Safe Outbound Requests

File: `app/services/safe_http.py`

```python
import asyncio
import ipaddress
import socket

import httpx2

MAX_RESPONSE_BYTES = 1_000_000
TOTAL_TIMEOUT_SECONDS = 15
PUBLIC_IPV6 = ipaddress.ip_network("2000::/3")  # is_global is also true for unassigned and NAT64 ranges


class UnsafeURLError(ValueError):
    pass


def is_public_ip(value: str) -> bool:
    ip = ipaddress.ip_address(value)
    if isinstance(ip, ipaddress.IPv6Address):
        if ip.ipv4_mapped:
            ip = ip.ipv4_mapped
        elif ip not in PUBLIC_IPV6 or ip.sixtofour:  # 6to4 can embed a private IPv4 address
            return False
    return ip.is_global and not ip.is_multicast


async def _resolve_public_ip(host: str, port: int) -> str:
    try:
        infos = await asyncio.get_running_loop().getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except (socket.gaierror, UnicodeError) as exc:
        raise UnsafeURLError("Hostname does not resolve.") from exc
    ips = [str(info[4][0]) for info in infos]
    if not ips or not all(is_public_ip(ip) for ip in ips):
        raise UnsafeURLError("Destination is not a public address.")
    return ips[0]


async def safe_post(url: str, content: bytes, headers: dict[str, str]) -> tuple[int, bytes]:
    """POST to a user-supplied URL. Connects to the validated IP, so DNS rebinding has no effect."""
    try:
        target = httpx2.URL(url)
    except httpx2.InvalidURL as exc:
        raise UnsafeURLError("Invalid URL.") from exc
    if target.scheme not in ("http", "https") or not target.host or target.userinfo:
        raise UnsafeURLError("Only plain http(s) URLs are allowed.")
    if target.port not in (None, 80, 443):
        raise UnsafeURLError("Port is not allowed.")

    async with asyncio.timeout(TOTAL_TIMEOUT_SECONDS):
        hostname = target.raw_host.decode()
        ip = await _resolve_public_ip(hostname, target.port or (443 if target.scheme == "https" else 80))
        async with httpx2.AsyncClient(follow_redirects=False, trust_env=False, timeout=10.0) as client:
            async with client.stream(
                "POST",
                target.copy_with(host=ip),
                content=content,
                # identity + aiter_raw: a small compressed response cannot expand in memory
                headers={**headers, "Host": target.netloc.decode(), "Accept-Encoding": "identity"},
                extensions={"sni_hostname": hostname},  # TLS is still verified against the hostname
            ) as response:
                body = b""
                async for chunk in response.aiter_raw():
                    body += chunk
                    if len(body) > MAX_RESPONSE_BYTES:
                        raise UnsafeURLError("Response is too large.")
                return response.status_code, body
```

---

## Recipe 11: Verifying Inbound Webhooks

File: `app/core/webhooks.py`

```python
import hashlib
import hmac
import time

from fastapi import HTTPException, Request, status

from app.core.config import settings

MAX_AGE_SECONDS = 300


async def verified_webhook_body(request: Request) -> bytes:
    """Dependency that returns the raw body. The signature covers "<timestamp>.<body>"."""
    body = await request.body()  # Raw bytes: re-serialized JSON does not match the signature
    timestamp = request.headers.get("x-timestamp", "")
    signature = request.headers.get("x-signature-256", "").removeprefix("sha256=")
    secret = settings.WEBHOOK_SECRET.get_secret_value().encode()
    expected = hmac.new(secret, timestamp.encode() + b"." + body, hashlib.sha256).hexdigest()
    # Compare bytes: compare_digest raises TypeError on non-ASCII strings
    if not hmac.compare_digest(expected.encode(), signature.encode()):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid signature.")
    # The timestamp is signed, so it is known to be a sender-made integer from here on
    if abs(time.time() - int(timestamp)) > MAX_AGE_SECONDS:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Stale webhook.")
    return body
```

- Insert the provider's event ID into a table with a unique constraint in the same transaction as the side effect. A duplicate returns `200` and does nothing.
- Header names and signed content differ per provider (Stripe, GitHub). Prefer the provider's official verification function.

---

## Recipe 13: Redis-Backed Rate Limiting

File: `app/core/limiter.py`

```python
import ipaddress
import logging
from collections.abc import Awaitable, Callable

from fastapi import HTTPException, Request, status
from redis.asyncio import Redis
from redis.exceptions import RedisError

from app.core.config import settings

logger = logging.getLogger(__name__)
redis = Redis.from_url(settings.REDIS_URL.get_secret_value(), socket_timeout=2, socket_connect_timeout=2)


def client_network(request: Request) -> str:
    """One client. An IPv6 user controls a whole /64 network, so all its addresses count as one."""
    host = request.client.host if request.client else "unknown"
    if ":" not in host or "." in host:
        return host
    return str(ipaddress.ip_network(f"{host}/64", strict=False))


async def enforce_rate_limit(
    name: str, identity: str, limit: int, window_seconds: int, fail_open: bool = False
) -> None:
    """Fixed window. If Valkey is down, refuse with 503, or allow the request when fail_open is set."""
    key = f"ratelimit:{name}:{identity}"
    try:
        async with redis.pipeline(transaction=True) as pipe:
            pipe.incr(key)
            pipe.expire(key, window_seconds, nx=True)
            count, _ = await pipe.execute()
    except RedisError:
        logger.exception("rate limiter unavailable name=%s", name)
        if fail_open:
            return
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Try again later.") from None
    if count > limit:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            "Too many requests.",
            headers={"Retry-After": str(window_seconds)},
        )


def rate_limit(
    name: str, limit: int, window_seconds: int, fail_open: bool = False
) -> Callable[[Request], Awaitable[None]]:
    """Per client IP. Usage: dependencies=[Depends(rate_limit("search", 30, 60, fail_open=True))]"""

    async def dependency(request: Request) -> None:
        await enforce_rate_limit(name, client_network(request), limit, window_seconds, fail_open)

    return dependency
```

- Keep `fail_open=False` for login, signup, reset, 2FA, and anything that costs money. Use `fail_open=True` only where availability matters more than the limit.
- For login, also limit per account identifier. Attackers rotate IP addresses. The cost of this limit: someone who knows an email address can block its login for one window, so keep the window short and never lock an account permanently.
