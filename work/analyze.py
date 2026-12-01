import collections
import datetime as dt
import json
from pathlib import Path


ROOT = Path(__file__).resolve().parent
AS_OF = "2026-12-01"
PRICE_DATE = "2026-11-30"


def load(name):
    return json.loads((ROOT / name).read_text(encoding="utf-8"))


def make_master():
    quotes = {row["f12"]: row for row in load("universe.json")}
    cninfo = {row["code"]: row for row in load("probe_cninfo.txt")["stockList"]}
    master = {}
    for filename in ["probe_sse.txt", "probe_sse_star.txt"]:
        for row in load(filename)["result"]:
            code = row["A_STOCK_CODE"]
            if cninfo.get(code, {}).get("category") == "CDR":
                continue
            date = row["LIST_DATE"]
            master[code] = {"code": code, "name": row["SEC_NAME_CN"], "listed": f"{date[:4]}-{date[4:6]}-{date[6:8]}", "market": "上海科创板" if code.startswith("688") else "上海主板", "industry": row["CSRC_CODE_DESC"], "master_source": "上海证券交易所上市股票列表"}
    for row in load("szse_master.json")[1:]:
        if not row[4]:
            continue
        code = row[4]
        master[code] = {"code": code, "name": row[5], "listed": row[6], "market": "深圳" + row[0], "industry": row[17], "master_source": "深圳证券交易所A股列表"}
    for code, row in cninfo.items():
        if not code.startswith("920"):
            continue
        quote = quotes.get(code)
        if not quote:
            continue
        listing = quote.get("f26")
        if not isinstance(listing, int) or listing <= 0 or "退" in row["zwjc"]:
            continue
        date = str(listing)
        listed = max("2021-11-15", f"{date[:4]}-{date[4:6]}-{date[6:8]}")
        if listed > AS_OF:
            continue
        master[code] = {"code": code, "name": quote["f14"], "listed": listed, "quote_listed_raw": str(listing), "market": "北京交易所", "industry": "未获取", "master_source": "巨潮证券列表与东方财富上市日期交叉；北交所官网暂不可用"}
    for code, row in master.items():
        row["cninfo_org"] = cninfo.get(code, {}).get("orgId")
        row["quote_available"] = code in quotes
    return master


def main():
    master = make_master()
    dividends = collections.defaultdict(list)
    seen = set()
    duplicated = []
    for row in load("dividends.json"):
        code = row["SECURITY_CODE"]
        key = (code, row["REPORT_DATE"], row.get("EX_DIVIDEND_DATE"), row.get("PRETAX_BONUS_RMB"), row.get("BONUS_RATIO"), row.get("IT_RATIO"), row.get("ASSIGN_PROGRESS"))
        if key in seen:
            duplicated.append(key)
            continue
        seen.add(key)
        dividends[code].append(row)
    candidates = []
    for code, company in master.items():
        first = max(2006, int(company["listed"][:4]))
        company["start_year"] = first
        company["required_years"] = list(range(first, 2026))
        implemented = []
        planned = []
        for row in dividends.get(code, []):
            exdate = (row.get("EX_DIVIDEND_DATE") or "")[:10]
            cash = row.get("PRETAX_BONUS_RMB")
            if not isinstance(cash, (int, float)) or cash <= 0:
                continue
            if row["ASSIGN_PROGRESS"] == "实施分配" and company["listed"] <= exdate <= PRICE_DATE:
                implemented.append(row)
            else:
                planned.append(row)
        covered = {int(row["REPORT_DATE"][:4]) for row in implemented}
        company["dividend_years"] = sorted(covered & set(company["required_years"]))
        company["missing_years"] = sorted(set(company["required_years"]) - covered)
        if not company["required_years"]:
            company["status"] = "观察期不足"
        elif not company["missing_years"]:
            company["status"] = "连续分红候选"
            candidates.append(code)
        else:
            company["status"] = "未满足结构化筛选"
        company["unimplemented_records"] = len(planned)
        company["dividend_record_count"] = len(implemented)
    output = {"master": list(master.values()), "candidate_codes": candidates, "duplicates": duplicated, "summary": {"market": dict(collections.Counter(row["market"] for row in master.values())), "status": dict(collections.Counter(row["status"] for row in master.values())), "candidate_years": dict(collections.Counter(len(master[code]["required_years"]) for code in candidates)), "noncash_records": sum(not isinstance(row.get("PRETAX_BONUS_RMB"), (int, float)) or row.get("PRETAX_BONUS_RMB", 0) <= 0 for row in load("dividends.json"))}}
    (ROOT / "screening.json").write_text(json.dumps(output, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(output["summary"], ensure_ascii=False, indent=2), "duplicates", len(duplicated), flush=True)
    print("Candidates", len(candidates), [(code, master[code]["name"]) for code in candidates[:35]], flush=True)


if __name__ == "__main__":
    main()
