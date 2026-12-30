# CI/CD Supply Chain Security

## Rules

- **Pin every action to a full commit SHA.** Tags can be moved: in March 2026 the Trivy action itself was compromised that way. Update the SHAs with Renovate or Dependabot after a waiting period of a few days.
- Set `permissions: contents: read` for the workflow, and add more only to the job that needs it.
- Use OIDC for cloud and registry logins. Do not store long-lived cloud keys in CI.
- Never use `pull_request_target` or self-hosted runners to run code from forks.
- Never put `${{ github.event.* }}` text directly into a `run:` script. Pass it through `env:`.
- Protect the main branch: required review, required checks, no force push. Require approval for the production environment.
- Deploy only images that this pipeline has signed, by digest.

## Workflow

File: `.github/workflows/build.yml`

```yaml
name: build

on:
  push:
    branches:
      - main
  pull_request:
  schedule:
    - cron: "17 3 * * *"

permissions:
  contents: read

concurrency:
  group: build-${{ github.ref }}
  cancel-in-progress: ${{ github.event_name == 'pull_request' }}

jobs:
  secrets:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          fetch-depth: 0
          persist-credentials: false
      - uses: gitleaks/gitleaks-action@e0c47f4f8be36e29cdc102c57e68cb5cbf0e8d1e # v3.0.0
        env:
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}

  image:
    runs-on: ubuntu-24.04
    needs: secrets
    permissions:
      contents: read
      packages: write
      id-token: write
    strategy:
      matrix:
        include:
          - service: migrate
            context: backend
            target: migrate
          - service: api
            context: backend
            target: api
          - service: worker
            context: backend
            target: worker
          - service: beat
            context: backend
            target: beat
          - service: frontend
            context: frontend
            target: ""
          - service: nginx
            context: nginx
            target: ""
          - service: valkey
            context: valkey
            target: ""
    env:
      IMAGE: ghcr.io/${{ github.repository }}/${{ matrix.service }}
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - uses: docker/setup-buildx-action@f87e5991a6d7451dcb8d9637bfbc97413f497069 # v4.4.1

      - name: Build for the scan
        uses: docker/build-push-action@c3c9e263c25d99ce0380d002d59b67737d91b0dc # v7.4.0
        with:
          context: ${{ matrix.context }}
          target: ${{ matrix.target }}
          pull: true
          load: true
          tags: scan:local

      - name: Fail on any fixable CVE
        uses: aquasecurity/trivy-action@ed142fd0673e97e23eac54620cfb913e5ce36c25 # v0.36.0
        with:
          image-ref: scan:local
          ignore-unfixed: true
          exit-code: "1"

      - uses: docker/setup-qemu-action@99012661954931238ded8c8b007157a8430204e1 # v4.4.0
        if: github.ref == 'refs/heads/main'
      - uses: docker/login-action@8aa5831fb8d48d8f76594c7ddde61ae58019f550 # v4.8.0
        if: github.ref == 'refs/heads/main'
        with:
          registry: ghcr.io
          username: ${{ github.actor }}
          password: ${{ secrets.GITHUB_TOKEN }}

      - name: Build and push with SBOM and provenance
        id: push
        if: github.ref == 'refs/heads/main'
        uses: docker/build-push-action@c3c9e263c25d99ce0380d002d59b67737d91b0dc # v7.4.0
        with:
          context: ${{ matrix.context }}
          target: ${{ matrix.target }}
          platforms: linux/amd64,linux/arm64
          push: true
          sbom: true
          provenance: mode=max
          tags: ${{ env.IMAGE }}:${{ github.sha }}

      - uses: sigstore/cosign-installer@881c63bd87e38389154debd8331404ce7ca8a3ab # v4.1.4
        if: github.ref == 'refs/heads/main'
      - name: Sign the image
        if: github.ref == 'refs/heads/main'
        env:
          DIGEST: ${{ steps.push.outputs.digest }}
        run: cosign sign --yes "${IMAGE}@${DIGEST}"
```

PostgreSQL uses the official image, so this workflow does not build or scan it. Scan `postgres:18-alpine` separately and review the findings.

- The nightly run finds CVEs that are published after the build.
- `packages: write` is for the push to GHCR, and `id-token: write` for keyless signing.
- Keep the version after each action SHA. Renovate and Dependabot read it.

GHCR image names must be lowercase. If the repository name contains capital letters, set `IMAGE` by hand.

## Verify Before Deployment

```bash
cosign verify \
  --certificate-identity "https://github.com/<owner>/<repo>/.github/workflows/build.yml@refs/heads/main" \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  ghcr.io/<owner>/<repo>/api@sha256:<digest>
```

To deploy registry images, write the full name with the commit SHA directly in `prod-docker-compose.yml`: `image: ghcr.io/<owner>/<repo>/<service>:<commit-sha>`. Verify each image, then run `pull` and `up -d --no-build`.

## When a CVE Has No Fix

1. Check whether the affected code is used at all, and whether an attacker can reach it.
2. Remove the package, or switch to another supported version or base image.
3. If neither is possible, add the ID to `.trivyignore.yaml` with a reason and an `expired_at` date of at most 30 days.
