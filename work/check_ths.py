import concurrent.futures
import datetime as dt
import hashlib
import html
import json
import re
import time
import urllib.request
from pathlib import Path


ROOT = Path(__file__).resolve().parent
RAW = ROOT / "ths_raw"
RAW.mkdir(exist_ok=True)


def fetch(code):
    url = f"https://basic.10jqka.com.cn/{code}/bonus.html"
    filename = RAW / f"{code}.html"
    if filename.exists():
        raw = filename.read_bytes()
    else:
        for attempt in range(3):
            try:
                request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0", "Referer": "https://basic.10jqka.com.cn/"})
                with urllib.request.urlopen(request, timeout=25) as response:
                    raw = response.read()
                if b'bonuslist' not in raw:
                    raise ValueError("No THS dividend section")
                filename.write_bytes(raw)
                filename.with_suffix(".json").write_text(json.dumps({"url": url, "fetched_at": dt.datetime.now().astimezone().isoformat(), "sha256": hashlib.sha256(raw).hexdigest()}, ensure_ascii=False), encoding="utf-8")
                time.sleep(0.4)
                break
            except Exception:
                if attempt == 2:
                    raise
                time.sleep(2 * (attempt + 1))
    text = raw.decode("gb18030", errors="replace")
    start = text.find('id="bonuslist"')
    end = text.find("</table>", start)
    if start < 0 or end < 0:
        raise ValueError("THS dividend table parse error")
    records = []
    for row in re.findall(r"<tr[^>]*>(.*?)</tr>", text[start:end], flags=re.S | re.I):
        cells = [html.unescape(re.sub(r"<[^>]+>", "", cell)).strip() for cell in re.findall(r"<td[^>]*>(.*?)</td>", row, flags=re.S | re.I)]
        if len(cells) < 9 or cells[8] != "实施方案":
            continue
        period = re.search(r"(20\d\d)(年报|中报|一季|三季)", cells[0])
        cash = re.search(r"派(?:发)?(?:现金)?(?:红利)?\s*(?:人民币)?\s*([0-9.]+)", cells[4])
        if not period or not cash:
            continue
        month = {"年报": "12-31", "中报": "06-30", "一季": "03-31", "三季": "09-30"}[period.group(2)]
        records.append({"report_date": f"{period.group(1)}-{month}", "notice": cells[3], "cash10": float(cash.group(1)), "plan": cells[4], "raw": cells})
    return {"code": code, "source": url, "records": records}


def run():
    screening = json.loads((ROOT / "screening.json").read_text(encoding="utf-8"))
    codes = {row["code"] for row in screening["master"] if row["market"] == "北京交易所" and row["code"] in set(screening["candidate_codes"])}
    additional = ROOT / "ths_needed.json"
    if additional.exists():
        codes.update(json.loads(additional.read_text(encoding="utf-8")))
    results = {}
    errors = []
    print("THS START", len(codes), flush=True)
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        futures = {pool.submit(fetch, code): code for code in sorted(codes)}
        for count, future in enumerate(concurrent.futures.as_completed(futures), 1):
            code = futures[future]
            try:
                results[code] = future.result()
            except Exception as error:
                errors.append({"code": code, "error": str(error)})
            if count % 50 == 0 or count == len(codes):
                print("THS PROGRESS", count, "/", len(codes), "errors", len(errors), flush=True)
    (ROOT / "ths_results.json").write_text(json.dumps(results, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    (ROOT / "ths_errors.json").write_text(json.dumps(errors, ensure_ascii=False, indent=2), encoding="utf-8")
    print("THS COMPLETE", len(results), errors, flush=True)


if __name__ == "__main__":
    run()
