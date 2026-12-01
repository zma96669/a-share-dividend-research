import concurrent.futures
import json
import urllib.parse
from pathlib import Path

from collect import get


ROOT = Path(__file__).resolve().parent
AS_OF = "2026-11-30"


def qq_price(code):
    prefix = "sh" if code.startswith("6") else "bj" if code.startswith("920") else "sz"
    symbol = prefix + code
    url = "https://proxy.finance.qq.com/ifzqgtimg/appstock/app/newfqkline/get?" + urllib.parse.urlencode({"param": f"{symbol},month,,,500,"})
    document = get(f"qqnewprice_{code}", url, attempts=3)
    rows = document.get("data", {}).get(symbol, {}).get("month", [])
    rows = [row for row in rows if row[0] <= AS_OF]
    if not rows:
        raise ValueError(f"No Tencent monthly records for {code}")
    annual = {}
    for row in rows:
        annual[int(row[0][:4])] = {"date": row[0], "close": float(row[2])}
    return {"code": code, "last": {"date": rows[-1][0], "close": float(rows[-1][2])}, "annual": annual, "source": url}


if __name__ == "__main__":
    screening = json.loads((ROOT / "screening.json").read_text(encoding="utf-8"))
    results = json.loads((ROOT / "price_results.json").read_text(encoding="utf-8"))
    codes = sorted(set(screening["candidate_codes"]) - set(results))
    errors = []
    print("PRICE RECOVERY", len(codes), flush=True)
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        futures = {pool.submit(qq_price, code): code for code in codes}
        for count, future in enumerate(concurrent.futures.as_completed(futures), 1):
            code = futures[future]
            try:
                results[code] = future.result()
            except Exception as error:
                errors.append({"code": code, "error": str(error)})
                print("ERROR", code, error, flush=True)
            if count % 50 == 0 or count == len(codes):
                print("RECOVERY", count, "/", len(codes), "errors", len(errors), flush=True)
    (ROOT / "price_results.json").write_text(json.dumps(results, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    (ROOT / "price_recovery_errors.json").write_text(json.dumps(errors, ensure_ascii=False, indent=2), encoding="utf-8")
    enrichment_errors = ROOT / "enrichment_errors.json"
    if enrichment_errors.exists():
        prior_errors = json.loads(enrichment_errors.read_text(encoding="utf-8"))
        if prior_errors:
            (ROOT / "enrichment_pre_recovery_errors.json").write_text(json.dumps(prior_errors, ensure_ascii=False, indent=2), encoding="utf-8")
        unresolved = [row for row in prior_errors if row["kind"] != "price" or row["code"] not in results]
        enrichment_errors.write_text(json.dumps(unresolved, ensure_ascii=False, indent=2), encoding="utf-8")
        progress_path = ROOT / "enrichment_progress.json"
        if progress_path.exists():
            progress = json.loads(progress_path.read_text(encoding="utf-8"))
            progress["errors"] = unresolved
            progress["price_recovery_completed"] = True
            progress_path.write_text(json.dumps(progress, ensure_ascii=False, indent=2), encoding="utf-8")
    print("RECOVERED PRICE TOTAL", len(results), "errors", len(errors), flush=True)
