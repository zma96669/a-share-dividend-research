import concurrent.futures
import datetime as dt
import hashlib
import json
import urllib.request
from pathlib import Path

from pypdf import PdfReader


ROOT = Path(__file__).resolve().parent
PDFS = ROOT / "pdf_sources"
PDFS.mkdir(exist_ok=True)


def fetch(item):
    code, row = item
    source = "https://static.cninfo.com.cn/" + row["adjunctUrl"]
    identifier = row["adjunctUrl"].split("/")[-1]
    filename = PDFS / identifier
    if not filename.exists():
        request = urllib.request.Request(source, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(request, timeout=30) as response:
            raw = response.read()
        filename.write_bytes(raw)
    raw = filename.read_bytes()
    reader = PdfReader(filename)
    text = "\n\n".join(page.extract_text() or "" for page in reader.pages)
    filename.with_suffix(".txt").write_text(text, encoding="utf-8")
    metadata = {"code": code, "title": row["announcementTitle"], "url": source, "sha256": hashlib.sha256(raw).hexdigest(), "pages": len(reader.pages), "fetched_at": dt.datetime.now().astimezone().isoformat()}
    filename.with_suffix(".json").write_text(json.dumps(metadata, ensure_ascii=False, indent=2), encoding="utf-8")
    print(code, metadata["title"], identifier, "pages", len(reader.pages), flush=True)
    lines = text.splitlines()
    selected = [index for index, line in enumerate(lines) if any(term in line for term in ["每股", "每10", "每 10", "除权", "1.2946", "2.7054", "补充", "中小", "4.921"])]
    snippets = [" ".join(lines[max(0, index - 1):index + 3]) for index in selected]
    print("\n".join(snippets)[:4500], flush=True)
    return metadata


if __name__ == "__main__":
    jobs = []
    for path in sorted(ROOT.glob("notices_*.json")):
        code = path.stem.split("_")[1]
        document = json.loads(path.read_text(encoding="utf-8"))
        for row in document.get("announcements") or []:
            title = row["announcementTitle"]
            if ("权益分派实施公告" in title or "利润分配实施公告" in title) and "调整" not in title:
                jobs.append((code, row))
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        results = list(pool.map(fetch, jobs))
    (ROOT / "pdf_source_index.json").write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")
