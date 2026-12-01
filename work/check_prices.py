import concurrent.futures
import datetime as dt
import hashlib
import json
import re
import time
import urllib.request
from pathlib import Path

from retry_prices import qq_price


ROOT = Path(__file__).resolve().parent
RAW = ROOT / "quote_checks"
RAW.mkdir(exist_ok=True)


def quote_batch(codes):
    symbols = [("sh" if code.startswith("6") else "bj" if code.startswith("920") else "sz") + code for code in codes]
    url = "https://qt.gtimg.cn/q=" + ",".join(symbols)
    identifier = hashlib.sha256(",".join(codes).encode()).hexdigest()[:16]
    filename = RAW / f"{identifier}.txt"
    if filename.exists():
        raw = filename.read_bytes()
    else:
        request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0", "Referer": "https://gu.qq.com/"})
        with urllib.request.urlopen(request, timeout=25) as response:
            raw = response.read()
        filename.write_bytes(raw)
        filename.with_suffix(".json").write_text(json.dumps({"url": url, "sha256": hashlib.sha256(raw).hexdigest(), "fetched_at": dt.datetime.now().astimezone().isoformat()}, ensure_ascii=False), encoding="utf-8")
        time.sleep(0.2)
    text = raw.decode("gb18030", errors="replace")
    results = {}
    for symbol, content in re.findall(r'v_([a-z]+\d+)="([^"\n]*)"', text):
        fields = content.split("~")
        if len(fields) > 30:
            try:
                results[fields[2]] = {"date": fields[30], "last": float(fields[3]), "previous": float(fields[4]), "source": url}
            except ValueError:
                continue
    return results


def main():
    screening = json.loads((ROOT / "screening.json").read_text(encoding="utf-8"))
    prices = json.loads((ROOT / "price_results.json").read_text(encoding="utf-8"))
    master = {row["code"]: row for row in screening["master"]}
    codes = sorted(screening["candidate_codes"])
    batches = [codes[index:index + 80] for index in range(0, len(codes), 80)]
    quotes = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        for result in pool.map(quote_batch, batches):
            quotes.update(result)
    dividends = json.loads((ROOT / "dividends.json").read_text(encoding="utf-8"))
    today_ex = {row["SECURITY_CODE"] for row in dividends if (row.get("EX_DIVIDEND_DATE") or "").startswith("2026-12-01")}
    current_checks = {}
    for code in codes:
        quote, price = quotes.get(code), prices.get(code)
        if code in today_ex:
            other = qq_price(code)
            actual = price["last"]["close"] if price else None
            expected = other["last"]["close"]
            current_checks[code] = {"status": "match" if actual is not None and abs(actual - expected) < 0.01001 else "mismatch", "close": actual, "tencent_monthly": expected, "method": "monthly_for_ex_date", "reason": "12月1日除权除息，昨日参考价可能已调整，改用腾讯11月30日未复权月K收盘价比较", "source": other["source"]}
        elif not quote or not quote["date"].startswith("20261201"):
            current_checks[code] = {"status": "skipped_quote_date", "quote": quote}
        elif not price:
            current_checks[code] = {"status": "missing_primary"}
        else:
            actual = price["last"]["close"]
            expected = quote["previous"]
            current_checks[code] = {"status": "match" if abs(actual - expected) < 0.01001 else "mismatch", "close": actual, "tencent_previous": expected, "quote_datetime": quote["date"]}
    historical = {}
    full20 = [code for code in codes if len(master[code]["required_years"]) == 20]
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        futures = {pool.submit(qq_price, code): code for code in full20}
        for future in concurrent.futures.as_completed(futures):
            code = futures[future]
            try:
                other = future.result()
                first = prices.get(code, {}).get("annual", {})
                second = other["annual"]
                mismatches = []
                compared = 0
                for year in range(2006, 2026):
                    values1 = [value for key, value in first.items() if int(key) <= year]
                    values2 = [value for key, value in second.items() if int(key) <= year]
                    if not values1 or not values2:
                        mismatches.append({"year": year, "reason": "missing_price"})
                        continue
                    value1 = max(values1, key=lambda row: row["date"])
                    value2 = max(values2, key=lambda row: row["date"])
                    compared += 1
                    if abs(value1["close"] - value2["close"]) > 0.01001:
                        mismatches.append({"year": year, "primary": value1, "tencent": value2})
                historical[code] = {"status": "match" if not mismatches else "mismatch", "compared": compared, "mismatches": mismatches, "source": other["source"], "independent_provider": "eastmoney.com" in prices.get(code, {}).get("source", "")}
            except Exception as error:
                historical[code] = {"status": "error", "error": str(error)}
    summary = {"current_matched": sum(row["status"] == "match" for row in current_checks.values()), "current_mismatched": sum(row["status"] == "mismatch" for row in current_checks.values()), "current_skipped": sum(row["status"].startswith("skipped") for row in current_checks.values()), "historical_full20_companies": len(historical), "historical_years_compared": sum(row.get("compared", 0) for row in historical.values()), "historical_mismatched": sum(row["status"] == "mismatch" for row in historical.values())}
    summary["historical_independent_companies"] = sum(row.get("independent_provider", False) for row in historical.values())
    summary["historical_independent_years"] = sum(row.get("compared", 0) for row in historical.values() if row.get("independent_provider"))
    summary["current_independent_companies"] = sum(row["status"] == "match" and "eastmoney.com" in prices.get(code, {}).get("source", "") for code, row in current_checks.items())
    summary["current_monthly_instead_of_quote"] = sum(row.get("method") == "monthly_for_ex_date" for row in current_checks.values())
    document = {"summary": summary, "current": current_checks, "historical": historical}
    (ROOT / "price_validation.json").write_text(json.dumps(document, ensure_ascii=False, indent=2), encoding="utf-8")
    print("PRICE VALIDATION", summary, flush=True)
    print("DIFFERENCES", {code: row for code, row in current_checks.items() if row["status"] == "mismatch"}, {code: row for code, row in historical.items() if row["status"] != "match"}, flush=True)


if __name__ == "__main__":
    main()
