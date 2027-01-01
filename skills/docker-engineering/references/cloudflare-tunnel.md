# Cloudflare Tunnel

## C. Cloudflare Tunnel (separate project, one per server)

The tunnel publishes the site without any open port on the server. It has its own folder, because it serves all projects on `edge-net`.

`edge/docker-compose.yml`:

```yaml
name: edge

services:
  edge-cloudflared:
    build:
      context: ./cloudflared
      dockerfile: Dockerfile
    image: edge-cloudflared
    container_name: edge-cloudflared
    restart: always
    init: true
    read_only: true
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    deploy:
      resources:
        limits:
          cpus: '0.50'
          memory: 256M
          pids: 100
    logging:
      driver: json-file
      options:
        max-size: "20m"
        max-file: "5"
    env_file:
      - .env
    networks:
      - edge-net

networks:
  edge-net:
    name: edge-net
    external: true
```

`edge/.env` contains only `TUNNEL_TOKEN`.

`edge/cloudflared/Dockerfile`:

```dockerfile
FROM cloudflare/cloudflared:2026.12.2 AS source

FROM alpine:3.24
RUN apk upgrade --no-cache && apk add --no-cache ca-certificates
COPY --from=source /usr/local/bin/cloudflared /usr/local/bin/cloudflared

USER nobody

HEALTHCHECK --interval=15s --timeout=5s --retries=3 --start-period=20s \
  CMD wget -qO- http://127.0.0.1:2000/ready || exit 1

CMD ["cloudflared", "--no-autoupdate", "tunnel", "--metrics", "127.0.0.1:2000", "run"]
```

The official image contains OS libraries with unfixed CVEs. The program does not need them, so only the binary is copied.

1. In the Cloudflare Zero Trust dashboard create a tunnel, and put its token in `edge/.env` as `TUNNEL_TOKEN`.
2. Add a public hostname that points to `http://acme-nginx-prod:80`. Never point it to the API, the database, or Valkey directly.
3. Turn on "Always Use HTTPS" for the domain. Protect admin sites with Cloudflare Access.
4. `cloudflared` has no LTS version. Cloudflare supports each release for one year, so update it monthly. On 2026-12-30 no recent release was free of findings: 2026.12.2 has one MEDIUM CVE in a tracing library (CVE-2026-162188). Update when a fixed release appears.
