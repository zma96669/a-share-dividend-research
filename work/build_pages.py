import hashlib
import json
import shutil
from pathlib import Path


ROOT = Path(__file__).resolve().parent.parent
OUTPUTS = ROOT / "outputs"
PAGES = ROOT / "docs"
PRIMARY = "派息稳定与增长.html"
PUBLIC_SUFFIXES = {".html", ".json", ".csv", ".zip", ".md", ".png"}
MAX_FILE_BYTES = 100 * 1024 * 1024
MAX_SITE_BYTES = 1024 * 1024 * 1024


def build_pages(outputs=OUTPUTS, pages=PAGES):
    primary = outputs / PRIMARY
    if not primary.is_file():
        raise FileNotFoundError(f"Missing primary offline report: {primary}")
    sources = sorted(path for path in outputs.iterdir() if path.is_file() and path.suffix.lower() in PUBLIC_SUFFIXES)
    if any(path.name == "index.html" for path in sources):
        raise ValueError("outputs/index.html would conflict with the primary report")
    total = sum(path.stat().st_size for path in sources)
    if total >= MAX_SITE_BYTES:
        raise ValueError("Published site would exceed the GitHub Pages 1 GiB site limit")
    for source in sources:
        if source.stat().st_size >= MAX_FILE_BYTES:
            raise ValueError(f"File exceeds GitHub's normal 100 MiB file limit: {source.name}")
    pages.mkdir(parents=True, exist_ok=True)
    entries = []
    for source in sources:
        destination = pages / ("index.html" if source.name == PRIMARY else source.name)
        shutil.copy2(source, destination)
        if source.suffix.lower() == ".html" and source.name != PRIMARY:
            original = source.read_text(encoding="utf-8")
            linked = original.replace(f'href="{PRIMARY}"', 'href="index.html"')
            if linked != original:
                destination.write_text(linked, encoding="utf-8")
        digest = hashlib.sha256(destination.read_bytes()).hexdigest()
        entries.append({"path": destination.name, "source": source.name, "bytes": destination.stat().st_size, "sha256": digest})
    (pages / ".nojekyll").write_text("", encoding="utf-8")
    manifest = {"source": "outputs", "entry": "index.html", "files": entries, "total_bytes": total}
    (pages / "site-manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"PAGES READY: {len(entries)} files, {total:,} bytes, entry={pages / 'index.html'}", flush=True)
    return manifest


if __name__ == "__main__":
    build_pages()
