# Production Host Hardening

## Host Checklist

- Keep Docker Engine, containerd, runc, and the kernel patched. Container escapes are fixed there, not in your images. Turn on automatic security updates.
- Membership in the `docker` group equals root. Give it only to the deployment user.
- Never expose the Docker API on TCP. Connect with `DOCKER_HOST=ssh://user@host`.
- Allow SSH with keys only, no root login, and only from a VPN or Zero-Trust access.
- For stronger isolation, use rootless Docker or set `"userns-remap": "default"`. Test first, because owners of files in `./docker-data` change.
- Set `vm.overcommit_memory = 1` in `/etc/sysctl.d/99-valkey.conf` and run `sysctl --system`. Without it, Valkey can fail to save its data when memory is low.
- Keep Docker's default seccomp and AppArmor profiles. Never use `seccomp=unconfined`.

`/etc/docker/daemon.json`:

```json
{
  "icc": false,
  "live-restore": true,
  "no-new-privileges": true,
  "log-driver": "json-file",
  "log-opts": { "max-size": "20m", "max-file": "5" }
}
```

`icc: false` affects only the default bridge. The Compose networks keep working.

## Outbound Firewall (SSRF Second Layer)

These rules stop containers on `acme-app-net-prod` from reaching private networks and the cloud metadata address. Traffic between containers on the same network and normal internet access still work.

File: `/usr/local/sbin/docker-egress.sh`

```bash
#!/bin/sh
set -eu
NET=$(docker network inspect -f '{{(index .IPAM.Config 0).Subnet}}' acme-app-net-prod)

iptables -S DOCKER-USER | sed -n '/-j APP-EGRESS/s/^-A/-D/p' | while read -r rule; do
  # shellcheck disable=SC2086
  iptables $rule
done

iptables -N APP-EGRESS 2>/dev/null || iptables -F APP-EGRESS
iptables -A APP-EGRESS -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN
iptables -A APP-EGRESS -d "$NET" -j RETURN
for range in 10.0.0.0/8 100.64.0.0/10 169.254.0.0/16 172.16.0.0/12 192.168.0.0/16; do
  iptables -A APP-EGRESS -d "$range" -j REJECT
done
iptables -I DOCKER-USER -s "$NET" -j APP-EGRESS
```

- Docker selects the subnet, so the script reads it from the network. The loop removes the rule of an earlier subnet.
- Run it again after `docker compose down`, because the new network can get another subnet and is then not protected.
- Run it after Docker starts, from a systemd unit with `After=docker.service` and `PartOf=docker.service`.
- `DOCKER-USER` covers forwarded traffic only. Block access from containers to services on the host itself in the `INPUT` chain.
- If the network has IPv6, add the same rules with `ip6tables` for `fc00::/7` and `fe80::/10`.
- On cloud servers also require IMDSv2 with a hop limit of 1.
- Check the result. The first command must fail and the second must succeed:
  ```bash
  docker exec acme-api-prod python -c "import socket; socket.create_connection(('169.254.169.254', 80), 3)"
  docker exec acme-api-prod python -c "import socket; socket.create_connection(('1.1.1.1', 443), 3)"
  ```
