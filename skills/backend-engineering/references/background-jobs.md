# Background Job Recipes

## Recipe 5: Asynchronous Background Job Processing (Celery + Redis)

File: `app/services/tasks.py` (install `celery[redis]`; plain `celery` lacks packages the Redis transport needs)

```python
from typing import Any

from celery import Celery, Task
from celery.schedules import crontab

from app.core.config import settings

celery_app = Celery(
    "app_worker",
    broker=settings.CELERY_BROKER_URL.get_secret_value(),
    backend=settings.CELERY_RESULT_BACKEND.get_secret_value(),
    # Every other module that defines tasks. The worker discards tasks from modules that are not listed.
    include=["app.services.maintenance", "app.services.notifications"],
)

celery_app.conf.update(
    task_serializer="json",
    accept_content=["json"],
    result_serializer="json",
    timezone="UTC",
    enable_utc=True,
    task_track_started=True,
    # Hung tasks are killed instead of occupying a worker forever
    task_soft_time_limit=540,
    task_time_limit=600,
    # Redeliver work if a worker dies. Tasks can run twice, so every task must be idempotent.
    task_acks_late=True,
    task_reject_on_worker_lost=True,
    worker_prefetch_multiplier=1,
    # Must be longer than task_time_limit, or Redis redelivers tasks that are still running
    broker_transport_options={"visibility_timeout": 3600},
    result_expires=86400,
    beat_schedule={
        "delete-expired-rows": {"task": "delete_expired_rows", "schedule": crontab(hour=3, minute=0)},
    },
)


@celery_app.task(
    name="execute_heavy_task",
    bind=True,
    autoretry_for=(ConnectionError, TimeoutError),
    retry_backoff=True,
    retry_jitter=True,
    max_retries=5,
)
def execute_heavy_task(self: Task, payload_dict: dict[str, Any]) -> dict[str, Any]:
    task_id = self.request.id
    # Perform compute, generate exports, send batched notifications
    return {"status": "SUCCESS", "task_id": task_id, "output": "Completed successfully."}
```

Tasks are synchronous functions. A task that needs the database runs one coroutine with `asyncio.run()` and opens its session with `TaskSessionLocal` (Recipe 8). `AsyncSessionLocal` fails there from the second task on, because its pooled connections belong to the event loop of the first task. Example: `app/services/maintenance.py` in `references/auth.md`.
