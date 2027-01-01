# Version Policy: Long-Term Support & No Known CVEs

Use the newest release line that has long-term support, at its newest patch version, with no known CVE. Do not use a line only because it is the latest.

The versions are in `data/versions.csv`. Print them with `python3 scripts/search.py --domain versions`.

- Before you add or change a version, check support dates on `https://endoflife.date/<product>` and the exact version on `https://osv.dev`. If it is affected, use the nearest fixed patch in the same line. If there is none, use the neighboring supported line.
- Commit `package-lock.json`. Run `npm audit` in CI and every night. Deploy critical `next` and `react` patches the same day.
- Before adding a package, check the exact name (typosquatting), maintainer, and download history. Prefer a few lines of your own code over a small package.
- Create `.npmrc` in the project root:
  ```ini
  # Most npm malware runs in install scripts, and is usually found within days
  ignore-scripts=true
  min-release-age=7
  ```
  For an urgent security patch that is newer than 7 days, run `npm install <package>@<version> --min-release-age=0` after reading its advisory.
