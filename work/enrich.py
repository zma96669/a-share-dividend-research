import concurrent.futures
import datetime as dt
import hashlib
import html
import json
import re
import time
import urllib.parse
import urllib.request
from pathlib import Path

from collect import get


ROOT = Path(__file__).resolve().parent
RAW = ROOT / "sina_raw"
RAW.mkdir(exist_ok=True)
AS_OF = "2026-11-30"


def price(code):
    market = 1 if code.startswith("6") else 0
    params = {"secid": f"{market}.{code}", "klt": 103, "fqt": 0, "beg": "20060101", "end": AS_OF.replace("-", ""), "lmt": 1000, "ut": "7eea3edcaed734bea9cbfc24409ed989", "fields1": "f1,f2,f3,f4,f5,f6", "fields2": "f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61"}
    url = "https://push2his.eastmoney.com/api/qt/stock/kline/get?" + urllib.parse.urlencode(params, safe=",")
    try:
        document = get(f"price_{code}", url, attempts=2)
    except RuntimeError:
        alternate = {**params, "beg": "0", "end": "20500101"}
        url = "https://push2his.eastmoney.com/api/qt/stock/kline/get?" + urllib.parse.urlencode(alternate, safe=",")
        try:
            document = get(f"pricealt_{code}", url, attempts=2)
        except RuntimeError:
            prefix = "sh" if market == 1 else "bj" if code.startswith("920") else "sz"
            symbol = prefix + code
            url = "https://proxy.finance.qq.com/ifzqgtimg/appstock/app/newfqkline/get?" + urllib.parse.urlencode({"param": f"{symbol},month,,,500,"})
            document = get(f"qqnewprice_{code}", url, attempts=2)
            month = document.get("data", {}).get(symbol, {}).get("month", [])
            document = {"data": {"klines": [",".join(str(value) for value in row[:6]) for row in month]}}
    data = document.get("data")
    if not data or not data.get("klines"):
        raise ValueError(f"No price history {code}")
    rows = [line.split(",") for line in data["klines"]]
    rows = [row for row in rows if row[0] <= AS_OF]
    if not rows:
        raise ValueError(f"No price before snapshot {code}")
    by_year = {}
    for row in rows:
        by_year[int(row[0][:4])] = {"date": row[0], "close": float(row[2])}
    return {"code": code, "last": {"date": rows[-1][0], "close": float(rows[-1][2])}, "annual": by_year, "source": url}


def sina(code):
    url = f"https://money.finance.sina.com.cn/corp/go.php/vISSUE_ShareBonus/stockid/{code}.phtml"
    filename = RAW / f"{code}.html"
    metadata = RAW / f"{code}.json"
    if filename.exists() and metadata.exists():
        raw = filename.read_bytes()
    else:
        for attempt in range(4):
            try:
                request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0", "Referer": "https://finance.sina.com.cn/"})
                with urllib.request.urlopen(request, timeout=40) as response:
                    raw = response.read()
                if b"sharebonus_1" not in raw:
                    raise ValueError("No dividend table returned")
                filename.write_bytes(raw)
                metadata.write_text(json.dumps({"url": url, "fetched_at": dt.datetime.now().astimezone().isoformat(), "sha256": hashlib.sha256(raw).hexdigest()}, ensure_ascii=False), encoding="utf-8")
                time.sleep(0.12)
                break
            except Exception:
                if attempt == 3:
                    raise
                time.sleep(2 * (attempt + 1))
    text = raw.decode("gb18030", errors="replace")
    match = re.search(r'<table\s+id=["\']sharebonus_1["\'][^>]*>(.*?)</table>', text, flags=re.S | re.I)
    if not match:
        raise ValueError("Dividend table parse error")
    records = []
    for table_row in re.findall(r"<tr[^>]*>(.*?)</tr>", match.group(1), flags=re.S | re.I):
        cells = re.findall(r"<td[^>]*>(.*?)</td>", table_row, flags=re.S | re.I)
        cells = [html.unescape(re.sub(r"<[^>]+>", "", value)).strip() for value in cells]
        if len(cells) < 7 or cells[4] != "实施":
            continue
        try:
            records.append({"notice": cells[0], "bonus10": float(cells[1]), "transfer10": float(cells[2]), "cash10": float(cells[3]), "ex_date": cells[5], "record_date": cells[6]})
        except ValueError:
            continue
    return {"code": code, "records": records, "source": url}


def run():
    screening = json.loads((ROOT / "screening.json").read_text(encoding="utf-8"))
    codes = screening["candidate_codes"]
    jobs = [(kind, code) for code in codes for kind in ["price", "sina"]]
    results = {"price": {}, "sina": {}}
    errors = []
    print("ENRICH", len(codes), "companies", len(jobs), "tasks", flush=True)
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        futures = {pool.submit(price if kind == "price" else sina, code): (kind, code) for kind, code in jobs}
        for count, future in enumerate(concurrent.futures.as_completed(futures), 1):
            kind, code = futures[future]
            try:
                results[kind][code] = future.result()
            except Exception as error:
                errors.append({"kind": kind, "code": code, "error": str(error)})
                print("ERROR", kind, code, str(error), flush=True)
            if count % 100 == 0 or count == len(jobs):
                print("ENRICH PROGRESS", count, "/", len(jobs), "errors", len(errors), flush=True)
                (ROOT / "enrichment_progress.json").write_text(json.dumps({"finished": count, "total": len(jobs), "errors": errors}, ensure_ascii=False), encoding="utf-8")
    for kind, data in results.items():
        (ROOT / f"{kind}_results.json").write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    (ROOT / "enrichment_errors.json").write_text(json.dumps(errors, ensure_ascii=False, indent=2), encoding="utf-8")
    print("ENRICH COMPLETE", {kind: len(data) for kind, data in results.items()}, "errors", len(errors), flush=True)


if __name__ == "__main__":
    run()
