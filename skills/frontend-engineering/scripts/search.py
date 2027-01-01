#!/usr/bin/env python3
"""Search the references and data of this skill. Needs only Python 3.

python3 scripts/search.py "refresh token"                 Find the sections to read
python3 scripts/search.py "postgres" --domain versions    Search one data file
python3 scripts/search.py --domain checklist              Print a whole data file

The same file is in the backend, frontend, and docker skills.
"""
import argparse
import csv
import re
import sys
from math import log
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
STOP = set("a an and are as at be by do for from how i in is it no not of on or the to use with".split())


def tokens(text):
    text = re.sub(r"([a-z])([A-Z])", r"\1 \2", text)
    # ponytail: the first 6 letters stand for the word stem, a real stemmer if results get noisy
    return [w[:6] for w in re.findall(r"[a-z0-9]+", text.lower()) if w not in STOP]


def read_sections():
    """One entry per heading of each reference file. Headings inside code blocks do not count."""
    for path in sorted((ROOT / "references").glob("*.md")):
        lines = path.read_text(encoding="utf-8").splitlines()
        starts, fence = [], False
        for number, line in enumerate(lines):
            if line.lstrip().startswith("```"):
                fence = not fence
            elif not fence and re.match(r"#{1,3} ", line):
                starts.append(number)
        for start, end in zip(starts, starts[1:] + [len(lines)]):
            body = "\n".join(lines[start + 1:end])
            if re.sub(r"[-\s]", "", body):
                title = lines[start].lstrip("# ")
                where = f"references/{path.name}:{start + 1}-{end}"
                yield {"title": title, "text": body, "show": f"{where}  {title}"}


def read_rows(domain):
    with (ROOT / "data" / f"{domain}.csv").open(encoding="utf-8", newline="") as file:
        for row in csv.DictReader(file):
            title = next(iter(row.values()))
            show = "\n".join(f"- {name}: {value}" for name, value in row.items())
            yield {"title": title, "text": " ".join(row.values()), "show": show}


def search(entries, query, limit):
    """BM25. A word in the title counts four times."""
    docs = [tokens(e["title"]) * 4 + tokens(e["text"]) for e in entries]
    average = sum(map(len, docs)) / len(docs)
    scores = [0.0] * len(docs)
    for word in set(tokens(query)):
        found = sum(word in doc for doc in docs)
        weight = log(1 + (len(docs) - found + 0.5) / (found + 0.5))
        for i, doc in enumerate(docs):
            count = doc.count(word)
            scores[i] += weight * count * 2.5 / (count + 1.5 * (0.25 + 0.75 * len(doc) / average))
    ranked = sorted(range(len(docs)), key=lambda i: -scores[i])
    return [entries[i] for i in ranked[:limit] if scores[i] > 0]


def main():
    data = sorted(path.stem for path in (ROOT / "data").glob("*.csv"))
    parser = argparse.ArgumentParser(description="Search the references and data of this skill.")
    parser.add_argument("query", nargs="?", default="")
    parser.add_argument("--domain", choices=["guide", *data], help="guide = the reference files. Default: everything")
    parser.add_argument("-n", type=int, default=3, help="results per domain (default: 3)")
    args = parser.parse_args()
    if not args.query.strip() and args.domain in (None, "guide"):
        parser.error("write a query, or choose a data file with --domain")

    hits = 0
    for domain in [args.domain] if args.domain else ["guide", *data]:
        entries = list(read_sections() if domain == "guide" else read_rows(domain))
        results = search(entries, args.query, args.n) if args.query.strip() else entries
        hits += len(results)
        if results:
            print(f"## {domain}")
            print(("\n" if domain == "guide" else "\n\n").join(entry["show"] for entry in results) + "\n")
    if not hits:
        print("No match. Use other words, or read the file named in the index of SKILL.md.")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
