# Nginx Specification

## Specification C: Hardened Nginx Ingress Reverse Proxy (`nginx/Dockerfile`)

```dockerfile
FROM nginx:1.30-alpine

RUN apk upgrade --no-cache && rm -rf /etc/nginx/conf.d/*

COPY nginx.conf /etc/nginx/nginx.conf
COPY conf.d/ /etc/nginx/conf.d/

USER nginx

EXPOSE 80

HEALTHCHECK --interval=10s --timeout=3s --retries=3 --start-period=5s \
  CMD wget -qO- http://127.0.0.1/health || exit 1

CMD ["nginx", "-g", "daemon off;"]
```

- The service names are written directly in the configuration, because they are the same in both Compose files. Nginx needs no variables.
- Docker (20.10+) lets an unprivileged user listen on port 80 inside a container.

`nginx/nginx.conf`:

```nginx
worker_processes 2;
worker_rlimit_nofile 8192;
pid /run/nginx.pid;
error_log /dev/stderr warn;

events {
    worker_connections 4096;
}

http {
    include /etc/nginx/mime.types;
    default_type application/octet-stream;

    server_tokens off;
    sendfile on;
    keepalive_timeout 65s;
    client_max_body_size 10m;
    client_body_timeout 15s;
    client_header_timeout 15s;
    proxy_max_temp_file_size 0;

    gzip on;
    gzip_proxied any;
    gzip_vary on;
    gzip_min_length 1024;
    gzip_types application/json;

    log_format main '$remote_addr [$time_iso8601] "$request_method $uri" $status '
                    '$body_bytes_sent ${request_time}s id=$request_id';
    access_log /dev/stdout main;

    set_real_ip_from 172.30.0.0/24;
    real_ip_header CF-Connecting-IP;

    limit_req_zone $binary_remote_addr zone=api_limit:10m rate=20r/s;
    limit_req_zone $binary_remote_addr zone=auth_limit:10m rate=30r/m;
    limit_conn_zone $binary_remote_addr zone=conn_limit:10m;
    limit_req_status 429;
    limit_conn_status 429;

    map $http_upgrade $upgrade_header {
        default      '';
        ~*^websocket$ websocket;
    }
    map $http_upgrade $connection_upgrade {
        default      '';
        ~*^websocket$ upgrade;
    }
    map $http_x_forwarded_proto $forwarded_proto {
        default $scheme;
        https   https;
    }

    include /etc/nginx/conf.d/*.conf;
}
```

- `worker_processes` is a fixed number, because `auto` counts the CPU cores of the host and ignores the CPU limit of the container.
- `proxy_max_temp_file_size 0`: large responses are not written to the cache folder, which is in memory here and counts toward the memory limit.
- `gzip` compresses JSON. Next.js compresses its own pages. It is off for `/api/v1/auth/`, because compressing secrets can leak them (BREACH).
- The log uses `$uri` instead of `$request`, because query strings can contain tokens.
- `set_real_ip_from` is the subnet of `edge-net`, where the Cloudflare Tunnel connects. Without it all visitors share one IP and one rate limit. Never use a wider range: clients could forge their IP.
- The `$http_upgrade` maps forward only WebSocket upgrades. Forwarding any value allows h2c request smuggling.
- `$forwarded_proto` keeps `https` when TLS was terminated in front of Nginx.

`nginx/conf.d/app.conf`:

```nginx
server {
    listen 80 default_server;
    server_name _;

    resolver 127.0.0.11 valid=10s ipv6=off;
    set $api_upstream http://acme-api:8000;
    set $frontend_upstream http://acme-frontend:3000;

    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $forwarded_proto;
    proxy_set_header X-Request-ID $request_id;
    proxy_set_header Upgrade $upgrade_header;
    proxy_set_header Connection $connection_upgrade;

    limit_conn conn_limit 50;

    location = /health {
        access_log off;
        default_type text/plain;
        return 200 "ok\n";
    }

    location /api/v1/auth/ {
        gzip off;
        limit_req zone=auth_limit burst=10 nodelay;
        proxy_pass $api_upstream;
    }

    location /api/v1/stream {
        limit_req zone=api_limit burst=20 nodelay;
        proxy_buffering off;
        proxy_read_timeout 600s;
        proxy_pass $api_upstream;
    }

    location = /api/v1/ws {
        limit_req zone=api_limit burst=10 nodelay;
        proxy_read_timeout 3600s;
        proxy_pass $api_upstream;
    }

    location /api/ {
        limit_req zone=api_limit burst=40 nodelay;
        proxy_pass $api_upstream;
    }

    location / {
        proxy_pass $frontend_upstream;
    }
}
```

- Set `server_name` to the real domain in production.
- `resolver` with variables in `proxy_pass`: a recreated container gets a new IP, and Nginx finds it without a reload.
- Do not add `proxy_set_header` inside a `location`. It would drop all the headers set above.
- `X-Forwarded-For` is overwritten on purpose, so clients cannot forge it.

- Where TLS terminates, add `Strict-Transport-Security: max-age=31536000; includeSubDomains`. The other security headers come from `next.config.ts` (`frontend-engineering` skill).
- `/monitoring/`, `/metrics`, and other admin paths need authentication (SSO, Cloudflare Access, or VPN). Never expose them openly.
