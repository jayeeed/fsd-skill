# File Upload & WebSocket Recipes

## 1. File Uploads

| Risk | Rule |
| :--- | :--- |
| Memory or disk exhaustion | Limit the size in Nginx **and** in the application. Limit files per user. |
| Disguised files | Decide the type from the file content, never from the name or `Content-Type` header. Allow a short list of types. |
| Path traversal | Generate the stored name on the server. Keep the original name only as display text in the database. |
| Stored XSS | Download as an attachment with `nosniff`. Never serve SVG or HTML uploads inline. |
| Access to other users' files | Save an owner row for each file and check it on every download. |
| Malicious images | Re-encode images (removes GPS metadata and payloads) in a Celery task with pixel limits. |
| Malware | Scan with ClamAV or a provider before other users can download the file. |

Use private object storage (S3, R2, GCS) in production. For large files, give the client a presigned upload URL with a short expiry, a fixed key, and a size limit. The local version below suits a single server. The upload folder must be a volume, because the container file system is read-only.

Extra package: `python-multipart`. Add `UPLOAD_DIR: Path` to `Settings`, and to `.env` and `.env.example`.

File: `app/services/uploads.py`

```python
import asyncio
import secrets
from dataclasses import dataclass
from pathlib import Path

from fastapi import HTTPException, UploadFile, status
from fastapi.responses import FileResponse

from app.core.config import settings

MAX_BYTES = 5 * 1024 * 1024
SIGNATURES = {
    b"\x89PNG\r\n\x1a\n": ("png", "image/png"),
    b"\xff\xd8\xff": ("jpg", "image/jpeg"),
    b"%PDF-": ("pdf", "application/pdf"),
}


@dataclass(frozen=True)
class StoredFile:
    key: str
    content_type: str
    size: int


async def save_upload(file: UploadFile) -> StoredFile:
    """Validate and store. The caller saves the key with the owner's user_id."""
    data = await file.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise HTTPException(status.HTTP_413_CONTENT_TOO_LARGE, "File is too large.")
    found = next((kind for magic, kind in SIGNATURES.items() if data.startswith(magic)), None)
    if not found:
        raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "File type is not allowed.")
    extension, content_type = found
    key = f"{secrets.token_hex(16)}.{extension}"
    await asyncio.to_thread((settings.UPLOAD_DIR / key).write_bytes, data)
    return StoredFile(key, content_type, len(data))


def download(key: str) -> FileResponse:
    """`key` comes from a database row that was already filtered by owner."""
    root = settings.UPLOAD_DIR.resolve()
    path: Path = (root / key).resolve()
    if not path.is_relative_to(root) or not path.is_file():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "File not found.")
    return FileResponse(
        path,
        media_type="application/octet-stream",
        filename=path.name,  # Sends Content-Disposition: attachment
        headers={"X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox"},
    )
```

## 2. WebSockets

- Browsers do not apply CORS to WebSockets. **Check the `Origin` header**, or any website can open a connection as the user.
- Browsers cannot send an `Authorization` header here. Send the access token as the **first message**. Never put it in the URL, because URLs are logged.
- End the connection when the access token would expire. The client reconnects with a new token.
- Limit message size (`uvicorn --ws-max-size 65536`), message rate, and connections per user. Validate every message with Pydantic, and check ownership for every action.
- Do not hold a database session for the life of the connection.
- With several workers, send messages between them through Valkey pub/sub.

File: `app/apis/v1/ws.py`

```python
import asyncio

from fastapi import APIRouter, WebSocket, WebSocketDisconnect, status
from pydantic import BaseModel, Field, ValidationError

from app.core.auth import authenticate
from app.core.config import settings
from app.core.database import AsyncSessionLocal

router = APIRouter()


class AuthMessage(BaseModel):
    token: str = Field(max_length=4096)


class ClientMessage(BaseModel):
    text: str = Field(min_length=1, max_length=4000)


async def _authenticate(websocket: WebSocket) -> str | None:
    try:
        async with asyncio.timeout(5):
            message = AuthMessage.model_validate_json(await websocket.receive_text())
    except TimeoutError, ValidationError:
        return None
    async with AsyncSessionLocal() as db:
        return await authenticate(db, message.token)


@router.websocket("/v1/ws")
async def websocket_endpoint(websocket: WebSocket) -> None:
    if websocket.headers.get("origin") not in settings.ALLOWED_ORIGINS:
        await websocket.close()  # Before accept(): the client gets HTTP 403
        return
    await websocket.accept()
    try:
        user_id = await _authenticate(websocket)
        if not user_id:
            await websocket.close(status.WS_1008_POLICY_VIOLATION)
            return
        await websocket.send_json({"type": "ready"})
        async with asyncio.timeout(settings.ACCESS_TOKEN_TTL_SECONDS):
            while True:
                message = ClientMessage.model_validate_json(await websocket.receive_text())
                await websocket.send_json({"type": "echo", "text": message.text})
    except ValidationError:
        await websocket.close(status.WS_1003_UNSUPPORTED_DATA)
    except TimeoutError:
        await websocket.close(status.WS_1008_POLICY_VIOLATION, "Token expired")
    except WebSocketDisconnect:
        pass
```
