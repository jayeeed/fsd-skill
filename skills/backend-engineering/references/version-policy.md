# Version Policy: Long-Term Support & No Known CVEs

Use the newest release line that has long-term support, at its newest patch version, with no known CVE. Do not use a line only because it is the latest.

The versions are in `data/versions.csv`. Print them with `python3 scripts/search.py --domain versions`.

Before you add or change any version:
1. Check the support dates on `https://endoflife.date/<product>`. Prefer a line with at least two years left and at least three patch releases.
2. Check the exact version for CVEs: `pip-audit` for packages, `trivy image` for images, and `https://osv.dev` or NVD for everything else.
3. If it is affected, use the nearest fixed patch in the same line. If there is none, use the neighboring supported line. If no version is safe, replace the component.
4. `data/versions.csv` was checked on 2026-12-30. New CVEs appear daily, so rely on the CI check, not on that file.
