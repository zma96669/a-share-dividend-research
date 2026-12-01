import concurrent.futures
import datetime as dt
import hashlib
import json
import math
import threading
import time
import urllib.parse
import urllib.request
from pathlib import Path


ROOT = Path(__file__).resolve().parent
CACHE = ROOT / "cache"
CACHE.mkdir(exist_ok=True)
LOCK = threading.Lock()
BASE = "https://datacenter-web.eastmoney.com/api/data/v1/get"
HEADERS = {"User-Agent": "Mozilla/5.0", "Referer": "https://data.eastmoney.com/"}
YEARS = list(range(2006, 2026))
DATE_FILTER = "(REPORT_DATE in (" + ",".join(f"'{year}-12-31'" for year in YEARS) + "))"
SPECS = {
    "universe": {
        "endpoint": "https://push2.eastmoney.com/api/qt/clist/get",
        "params": {"pn": 1, "pz": 100, "po": 0, "np": 1, "fid": "f12", "fs": "m:0+t:6,m:0+t:80,m:1+t:2,m:1+t:23,m:0+t:81+s:2048", "fields": "f12,f13,f14,f2,f18,f26,f124,f20,f21"},
    },
    "dividends": {
        "params": {"reportName": "RPT_SHAREBONUS_DET", "columns": "ALL", "filter": "(REPORT_DATE>='2006-01-01')(REPORT_DATE<='2026-12-31')", "sortColumns": "SECURITY_CODE,REPORT_DATE,NOTICE_DATE", "sortTypes": "1,1,1", "pageSize": 500},
    },
    "income": {
        "params": {"reportName": "RPT_DMSK_FN_INCOME", "columns": "SECURITY_CODE,SECURITY_NAME_ABBR,SECUCODE,ORG_CODE,REPORT_DATE,NOTICE_DATE,PARENT_NETPROFIT,DEDUCT_PARENT_NETPROFIT,REPORT_TYPE_CODE,DATE_TYPE_CODE", "filter": DATE_FILTER, "sortColumns": "SECURITY_CODE,REPORT_DATE", "sortTypes": "1,1", "pageSize": 500},
    },
}


def get(name, url, attempts=4, encoding="utf-8", refresh=False):
    filename = CACHE / f"{name}.json"
    if filename.exists() and not refresh:
        saved = json.loads(filename.read_text(encoding="utf-8"))
        if saved.get("url") == url:
            return saved["data"]
    for attempt in range(attempts):
        try:
            request = urllib.request.Request(url, headers=HEADERS)
            with urllib.request.urlopen(request, timeout=45) as response:
                raw = response.read()
            document = json.loads(raw.decode(encoding))
            if document.get("success") is False:
                raise ValueError(document.get("message"))
            if document.get("rc") not in (None, 0):
                raise ValueError(str(document)[:250])
            record = {"url": url, "fetched_at": dt.datetime.now().astimezone().isoformat(), "sha256": hashlib.sha256(raw).hexdigest(), "data": document}
            temporary = filename.with_suffix(".tmp")
            temporary.write_text(json.dumps(record, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
            temporary.replace(filename)
            time.sleep(0.12)
            return document
        except Exception as error:
            if attempt == attempts - 1:
                raise RuntimeError(f"{name}: {error}") from error
            time.sleep(1.5 * (attempt + 1))


def page(name, number):
    spec = SPECS[name]
    params = {**spec["params"]}
    if name == "universe":
        params["pn"] = number
    else:
        params.update(pageNumber=number, source="WEB", client="WEB")
    url = spec.get("endpoint", BASE) + "?" + urllib.parse.urlencode(params)
    document = get(f"{name}_{number:04d}", url)
    if name == "universe":
        result = document.get("data")
        if not result or not result.get("diff"):
            raise ValueError(f"Empty universe page {number}")
        rows = result["diff"]
        if isinstance(rows, dict):
            rows = list(rows.values())
        count = result["total"]
        pages = math.ceil(count / 100)
    else:
        result = document.get("result")
        if not result:
            raise ValueError(f"Empty {name} page {number}")
        rows, count, pages = result["data"], result["count"], result["pages"]
    return {"name": name, "page": number, "pages": pages, "count": count, "rows": rows}


def collect():
    first = {name: page(name, 1) for name in SPECS}
    results = {name: [data] for name, data in first.items()}
    jobs = [(name, number) for name, data in first.items() for number in range(2, data["pages"] + 1)]
    print("START", {name: {key: value for key, value in data.items() if key != "rows"} for name, data in first.items()}, "requests", len(jobs), flush=True)
    errors = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        futures = {pool.submit(page, name, number): (name, number) for name, number in jobs}
        for finished, future in enumerate(concurrent.futures.as_completed(futures), 1):
            name, number = futures[future]
            try:
                results[name].append(future.result())
            except Exception as error:
                errors.append({"name": name, "page": number, "error": str(error)})
                print("ERROR", name, number, str(error), flush=True)
            if finished % 25 == 0 or finished == len(jobs):
                print("PROGRESS", finished, "/", len(jobs), "errors", len(errors), flush=True)
    summary = {}
    for name, pages in results.items():
        rows = [row for data in sorted(pages, key=lambda entry: entry["page"]) for row in data["rows"]]
        summary[name] = {"expected": first[name]["count"], "actual": len(rows), "expected_pages": first[name]["pages"], "actual_pages": len(pages)}
        (ROOT / f"{name}.json").write_text(json.dumps(rows, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    (ROOT / "collection_summary.json").write_text(json.dumps({"summary": summary, "errors": errors}, ensure_ascii=False, indent=2), encoding="utf-8")
    print("COMPLETE", summary, "errors", errors, flush=True)
    if errors:
        raise SystemExit(1)


if __name__ == "__main__":
    collect()
