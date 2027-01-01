# Container Architecture

## System Architecture & Container Topology

Modern containerized web applications are architected as **isolated multi-service clusters** communicating over private software-defined bridge networks with centralized ingress, health-monitored dependencies, and strict resource isolation.

---

## Standard Multi-Service Container Topology

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                             Public Internet / Edge                          │
│                      (Cloudflare Tunnel / DNS / Public IP)                  │
└──────────────────────────────────────┬──────────────────────────────────────┘
                                       │ HTTPS / WebSockets
                                       ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ Ingress Reverse Proxy & Load Balancer (Nginx / Envoy / Traefik)             │
│ - SSL/TLS Termination & Cloudflare Real-IP extraction                       │
│ - Rate limiting, connection limits, and unbuffered streaming bypass         │
└──────┬──────────────────────┬───────────────────────────────┬───────────────┘
       │ /api/                │ /                             │ /monitoring/
       ▼                      ▼                               ▼
┌──────────────┐       ┌──────────────┐                ┌──────────────┐
│Backend API   │       │Frontend App  │                │Metrics / Dash│
│(FastAPI/Node)│       │(Next.js/SPA) │                │(Grafana/Prom)│
└──────┬───────┘       └──────────────┘                └──────────────┘
       │
 ┌─────┴───────────────┬──────────────────────────────┐
 ▼                     ▼                              ▼
┌──────────────┐ ┌──────────────┐              ┌──────────────┐
│Relational DB │ │Cache & Broker│              │Async Worker  │
│(PostgreSQL)  │ │   (Valkey)   │              │   (Celery)   │
└──────────────┘ └──────────────┘              └──────────────┘
```
