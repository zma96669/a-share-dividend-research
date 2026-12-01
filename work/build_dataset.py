import collections
import csv
import datetime as dt
import hashlib
import json
import math
import statistics
import urllib.parse
from pathlib import Path


ROOT = Path(__file__).resolve().parent
OUT = ROOT.parent / "outputs"
OUT.mkdir(exist_ok=True)
AS_OF = "2026-11-30"
TTM_BEGIN = "2025-12-01"


def load(filename, default=None):
    path = ROOT / filename
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else default


def numeric(value):
    return isinstance(value, (int, float)) and math.isfinite(value)


def profit_observation(finance):
    profit = finance.get("PARENT_NETPROFIT")
    deducted = finance.get("DEDUCT_PARENT_NETPROFIT")
    profit = profit if numeric(profit) else None
    deducted = deducted if numeric(deducted) else None
    return {
        "profit": profit,
        "deduct_profit": deducted,
        "profit_gap": profit - deducted if profit is not None and deducted is not None else None,
        "profit_notice": (finance.get("NOTICE_DATE") or "")[:10],
    }


def series_statistics(records, key):
    valid = [record for record in records if numeric(record.get(key))]
    values = [record[key] for record in valid]
    mean = statistics.fmean(values) if values else None
    deviation = statistics.pstdev(values) if len(values) >= 2 else None
    return {
        "count": len(values),
        "first_year": min(record["year"] for record in valid) if valid else None,
        "last_year": max(record["year"] for record in valid) if valid else None,
        "mean": mean,
        "std": deviation,
        "lower": mean - deviation if deviation is not None else None,
        "upper": mean + deviation if deviation is not None else None,
    }


def close_enough(first, second, tolerance=0.00501):
    return abs(first - second) <= tolerance


def normalize_cash(cash, event_date, target_date, splits):
    if event_date <= target_date:
        factor = math.prod(value for date, value in splits if event_date <= date <= target_date)
        return cash / factor
    factor = math.prod(value for date, value in splits if target_date < date < event_date)
    return cash * factor


def annual_cash_observation(events, splits, confirmed_zero=False, conflicts=False):
    if confirmed_zero:
        if events:
            raise ValueError("公告确认零派息与现金事件冲突")
        return 0.0
    if not events or conflicts:
        return None
    return sum(normalize_cash(row["cash10"] / 10, row["ex"], AS_OF, splits) for row in events)


def dividend_profile(records):
    ordered = sorted(records, key=lambda record: record["year"])
    complete = bool(ordered) and all(numeric(record.get("cash_current")) for record in ordered)
    contiguous = all(following["year"] == previous["year"] + 1 for previous, following in zip(ordered, ordered[1:]))
    available = complete and contiguous
    stats = series_statistics(ordered, "cash_current")
    changes = []
    streak = 1 if available else None
    for previous, following in zip(ordered, ordered[1:]):
        if following["year"] == previous["year"] + 1 and numeric(previous.get("cash_current")) and numeric(following.get("cash_current")):
            before, after = previous["cash_current"], following["cash_current"]
            flat = math.isclose(before, after, rel_tol=1e-6, abs_tol=1e-8)
            rate = 0.0 if flat else (after / before - 1) * 100 if before > 0 else None
            direction = "持平" if flat else "增派" if after > before else "减派"
            changes.append({"year": following["year"], "yoy": rate, "direction": direction})
            if available:
                streak = 1 if direction == "减派" else streak + 1
    by_year = {record["year"]: record["cash_current"] for record in ordered}

    def growth(start, finish):
        if finish <= start or any(not numeric(by_year.get(year)) for year in range(start, finish + 1)):
            return None
        if by_year[start] <= 0 or by_year[finish] < 0:
            return None
        return ((by_year[finish] / by_year[start]) ** (1 / (finish - start)) - 1) * 100

    last_year = ordered[-1]["year"] if ordered else None
    cuts = [row for row in changes if row["direction"] == "减派"]
    comparisons = len(changes)
    return {
        "available": available,
        "count": stats["count"],
        "comparisons": comparisons,
        "cut_count": len(cuts) if available and comparisons else None,
        "max_cut": max([-row["yoy"] for row in cuts if row["yoy"] is not None], default=0) if available and comparisons else None,
        "noncut_streak": streak,
        "cv": stats["std"] / stats["mean"] * 100 if available and numeric(stats["std"]) and stats["mean"] > 0 else None,
        "cagr_all": growth(ordered[0]["year"], last_year) if available else None,
        "cagr5": growth(last_year - 5, last_year) if last_year else None,
        "cagr10": growth(last_year - 10, last_year) if last_year else None,
        "changes": changes,
    }


def check_sina(events, other):
    expected = collections.defaultdict(float)
    actual = collections.defaultdict(float)
    for row in events:
        expected[row["ex"]] += row["cash10"]
    if other:
        for row in other["records"]:
            if "0000" not in row["ex_date"]:
                actual[row["ex_date"]] += row["cash10"]
    mismatches = [{"date": date, "eastmoney_cash10": round(cash, 8), "sina_cash10": actual.get(date)} for date, cash in expected.items() if date not in actual or not close_enough(cash, actual[date])]
    mismatches.extend({"date": date, "eastmoney_cash10": None, "sina_cash10": cash} for date, cash in actual.items() if TTM_BEGIN <= date <= AS_OF and cash > 0 and date not in expected)
    return {"ok": bool(expected) and not mismatches, "expected_dates": len(expected), "matched_dates": len(expected) - len(mismatches), "differences": mismatches}


def check_ths(events, other, listed):
    expected = collections.defaultdict(float)
    actual = collections.defaultdict(float)
    for row in events:
        expected[row["report"]] += row["cash10"]
    if other:
        for row in other["records"]:
            if "2000-01-01" <= row["notice"] <= AS_OF:
                actual[row["report_date"]] += row["cash10"]
    differences = [{"report": date, "eastmoney_cash10": round(cash, 8), "ths_cash10": actual.get(date)} for date, cash in expected.items() if date not in actual or not close_enough(cash, actual[date])]
    return {"ok": bool(expected) and not differences, "expected_periods": len(expected), "matched_periods": len(expected) - len(differences), "differences": differences}


def build():
    screening = load("screening.json")
    candidates = set(screening["candidate_codes"])
    income = {(row["SECURITY_CODE"], int(row["REPORT_DATE"][:4])): row for row in load("income.json")}
    dividends = collections.defaultdict(list)
    for row in load("dividends.json"):
        dividends[row["SECURITY_CODE"]].append(row)
    prices = load("price_results.json", {})
    sina = load("sina_results.json", {})
    ths = load("ths_results.json", {})
    price_validation = load("price_validation.json", {})
    manual = {(row["code"], row["ex"]): row for row in load("manual_verifications.json", [])}
    annual_verifications = {(row["code"], row["year"]): row for row in load("manual_annual_verifications.json", [])}
    pdf_sources = {path.stem: json.loads(path.read_text(encoding="utf-8")) for path in (ROOT / "pdf_sources").glob("*.json")}
    companies = []
    ths_needed = []
    for original in screening["master"]:
        company = dict(original)
        code = company["code"]
        company["years"] = []
        events = []
        split_dates = collections.defaultdict(set)
        for row in dividends[code]:
            exdate = (row.get("EX_DIVIDEND_DATE") or "")[:10]
            if row["ASSIGN_PROGRESS"] != "实施分配" or not company["listed"] <= exdate <= AS_OF:
                continue
            bonus = (row.get("BONUS_RATIO") or 0) + (row.get("IT_RATIO") or 0)
            bonus = max(bonus, row.get("BONUS_IT_RATIO") or 0)
            if bonus > 0:
                split_dates[exdate].add(1 + bonus / 10)
            cash = row.get("PRETAX_BONUS_RMB")
            if not numeric(cash) or cash <= 0:
                continue
            events.append({"report": row["REPORT_DATE"][:10], "year": int(row["REPORT_DATE"][:4]), "ex": exdate, "record": (row.get("EQUITY_RECORD_DATE") or "")[:10], "notice": (row.get("NOTICE_DATE") or "")[:10], "cash10": cash, "bonus10": row.get("BONUS_RATIO"), "transfer10": row.get("IT_RATIO"), "plan": row.get("IMPL_PLAN_PROFILE")})
            verification = manual.get((code, exdate))
            if verification:
                events[-1]["cash10_source"] = cash
                events[-1]["cash10"] = verification["cash10"]
                events[-1]["official_verification"] = {**verification, **pdf_sources[verification["pdf"]]}
            special_text = (events[-1].get("plan") or "") + (verification.get("reason", "") if verification else "")
            events[-1]["special_hint"] = any(term in special_text for term in ["特别", "特別", "特殊", "一次性", "special"])
        splits = sorted((date, max(values)) for date, values in split_dates.items())
        expected_events = [row for row in events if row["year"] in company["required_years"]]
        company["events"] = sorted(events, key=lambda row: (row["ex"], row["report"]))
        company["splits"] = [[date, factor] for date, factor in splits]
        company["split_conflicts"] = [date for date, values in split_dates.items() if len(values) > 1]
        company["candidate"] = code in candidates
        company["confirmed_zero_years"] = sorted(year for source_code, year in annual_verifications if source_code == code and year in company["required_years"] and annual_verifications[(source_code, year)]["cash"] == 0)
        company["official_verifications"] = [row["official_verification"] for row in events if row.get("official_verification")]
        company["ttm_cash"] = None
        company["ttm_yield"] = None
        company["fiscal_cash_current"] = None
        company["fiscal_yield"] = None
        company["close"] = None
        company["price_date"] = None
        company["price_source"] = prices.get(code, {}).get("source")
        company["price_check"] = price_validation.get("current", {}).get(code)
        company["historical_price_check"] = price_validation.get("historical", {}).get(code)
        company["price_missing_years"] = []
        company["profit_missing_years"] = []
        company["deduct_profit_missing_years"] = []
        for year in company["required_years"]:
            finance = income.get((code, year), {})
            profits = profit_observation(finance)
            if profits["profit"] is None:
                company["profit_missing_years"].append(year)
            if profits["deduct_profit"] is None:
                company["deduct_profit_missing_years"].append(year)
            historical = prices.get(code, {}).get("annual", {})
            prior = [value for price_year, value in historical.items() if int(price_year) <= year]
            price = max(prior, key=lambda value: value["date"]) if prior else None
            year_events = [row for row in expected_events if row["year"] == year]
            raw_cash = sum(row["cash10"] / 10 for row in year_events) if year_events else None
            normalized = None
            yield_value = None
            if price and year_events:
                normalized = sum(normalize_cash(row["cash10"] / 10, row["ex"], price["date"], splits) for row in year_events)
                yield_value = normalized / price["close"] * 100 if price["close"] > 0 else None
            if not price and code in candidates:
                company["price_missing_years"].append(year)
            company["years"].append({"year": year, "close": price["close"] if price else None, "price_date": price["date"] if price else None, "stale": bool(price and price["date"][:4] != str(year)), **profits, "cash_raw": raw_cash, "cash": normalized, "yield": yield_value, "cash_records": len(year_events), "cash_found": bool(year_events)})
        company["history_stats"] = {key: series_statistics(company["years"], key) for key in ["yield", "close", "profit", "deduct_profit"]}
        for annual in company["years"]:
            year_events = [row for row in expected_events if row["year"] == annual["year"]]
            verification = annual_verifications.get((code, annual["year"]))
            confirmed_zero = verification is not None and verification["cash"] == 0
            annual["cash_current"] = annual_cash_observation(year_events, splits, confirmed_zero, bool(company["split_conflicts"]))
            if confirmed_zero:
                annual["cash_zero_verification"] = {**verification, **pdf_sources[verification["pdf"]]}
            annual["special_hint"] = any(row["special_hint"] for row in expected_events if row["year"] == annual["year"])
        company["history_stats"]["cash_current"] = series_statistics(company["years"], "cash_current")
        profile = dividend_profile(company["years"])
        company["dividend_profile"] = profile
        changes = {row["year"]: row for row in profile["changes"]}
        for annual in company["years"]:
            change = changes.get(annual["year"], {})
            annual["cash_yoy"] = change.get("yoy")
            annual["cash_direction"] = change.get("direction")
        company.update({"cash_mean": company["history_stats"]["cash_current"]["mean"], "cash_std": company["history_stats"]["cash_current"]["std"], "cash_cv": profile["cv"], "cash_cuts": profile["cut_count"], "cash_max_cut": profile["max_cut"], "cash_cagr": profile["cagr_all"], "cash_cagr5": profile["cagr5"], "cash_cagr10": profile["cagr10"], "cash_noncut_streak": profile["noncut_streak"], "special_hint_years": sum(row["special_hint"] for row in company["years"])})
        yield_stats = company["history_stats"]["yield"]
        company.update({"yield_mean": yield_stats["mean"], "yield_std": yield_stats["std"], "yield_lower": yield_stats["lower"], "yield_upper": yield_stats["upper"], "yield_count": yield_stats["count"]})
        company["last_profit"] = next((row["profit"] for row in company["years"] if row["year"] == 2025), None)
        if code in candidates:
            audit_events = [row for row in events if row["year"] in company["required_years"] or TTM_BEGIN <= row["ex"] <= AS_OF]
            check1 = check_sina(audit_events, sina.get(code))
            check2 = check_ths(audit_events, ths.get(code), company["listed"])
            company["sina_check"] = check1
            company["ths_check"] = check2
            official_resolved = bool(company["official_verifications"]) and all((code, row["date"]) in manual for row in check1["differences"])
            if official_resolved:
                company["check_status"] = "差异事件公告复核，其他事件跨源一致"
                company["check_source"] = "official"
            elif check1["ok"]:
                company["check_status"] = "新浪逐除息日金额一致"
                company["check_source"] = "sina"
            elif check2["ok"]:
                company["check_status"] = "同花顺逐报告期金额一致"
                company["check_source"] = "ths"
            else:
                company["check_status"] = "跨源金额待核对"
                company["check_source"] = "pending"
                ths_needed.append(code)
            company["dividend_crosschecked"] = check1["ok"] or check2["ok"] or official_resolved
            snapshot = prices.get(code, {}).get("last")
            if snapshot:
                company["close"] = snapshot["close"]
                company["price_date"] = snapshot["date"]
                company["ttm_cash"] = sum(normalize_cash(row["cash10"] / 10, row["ex"], AS_OF, splits) for row in events if TTM_BEGIN <= row["ex"] <= AS_OF)
                company["fiscal_cash_current"] = sum(normalize_cash(row["cash10"] / 10, row["ex"], AS_OF, splits) for row in events if row["year"] == 2025)
                company["ttm_yield"] = company["ttm_cash"] / snapshot["close"] * 100
                company["fiscal_yield"] = company["fiscal_cash_current"] / snapshot["close"] * 100
            company["ready"] = bool(company["dividend_crosschecked"] and snapshot and all(row["cash_found"] for row in company["years"]) and not company["price_missing_years"] and not company["profit_missing_years"] and not company["split_conflicts"])
            company["cuts"] = company["cash_cuts"]
            company["flags"] = []
            if company["official_verifications"]:
                company["flags"].append("存在公告复核事件，优先公告而非平台多数表决；详见复核记录")
            if code in {"600900", "600989"}:
                company["flags"].append("含差异化分红：采用普通流通股/中小股东税前实得口径，不用平均除息参考金额")
            if not company["dividend_crosschecked"]:
                company["flags"].append("分红金额跨源尚未一致")
            if company["price_missing_years"]:
                company["flags"].append("部分历史价格缺失")
            if company["profit_missing_years"]:
                company["flags"].append("部分归母净利润缺失")
            if company["price_date"] != AS_OF:
                company["flags"].append("价格非基准日成交价，可能停牌或行情缺失")
            if (company["price_check"] or {}).get("status") == "mismatch" or (company["historical_price_check"] or {}).get("status") == "mismatch":
                company["ready"] = False
                company["flags"].append("价格接口比对存在分歧")
            if company["last_profit"] is not None and company["last_profit"] < 0:
                company["flags"].append("2025年归母净利润为负")
            if company["ttm_yield"] is not None and company["ttm_yield"] >= 10:
                company["flags"].append("TTM股息率达到10%，需留意特别分红及股价下跌")
            if len(company["required_years"]) < 5:
                company["flags"].append("观察期少于5年，不代表长期稳定")
            if splits:
                company["flags"].append("已按送股及转增调整每股分红；未处理配股、缩股等复杂事项")
        else:
            company["ready"] = False
            company["dividend_crosschecked"] = False
            company["check_status"] = "未进入候选公司交叉核对"
            company["check_source"] = "not_applicable"
            company["cuts"] = None
            company["flags"] = []
        companies.append(company)
    eligible = [row for row in companies if row["candidate"]]
    ready = [row for row in eligible if row["ready"]]
    summary = {"universe": len(companies), "candidates": len(eligible), "ready": len(ready), "pending": len(eligible) - len(ready), "full20": sum(len(row["required_years"]) == 20 for row in eligible), "full20_ready": sum(len(row["required_years"]) == 20 for row in ready), "annual_rows": sum(len(row["years"]) for row in eligible), "price_covered": sum(row["close"] is not None for row in eligible), "profits_missing": sum(len(row["profit_missing_years"]) for row in eligible), "historical_prices_missing": sum(len(row["price_missing_years"]) for row in eligible), "crosschecks": dict(collections.Counter(row["check_status"] for row in eligible)), "market": screening["summary"]["market"], "input_rows": load("collection_summary.json")["summary"]}
    summary["price_validation"] = price_validation.get("summary")
    document = {"meta": {"title": "A股连续现金分红全市场研究", "generated_at": dt.datetime.now().astimezone().isoformat(), "universe_date": "2026-12-01", "as_of": AS_OF, "ttm_begin": TTM_BEGIN, "fiscal_first": 2006, "fiscal_last": 2025, "version": 2, "statistics": {"default_sort": "yield_mean", "window": "每家公司受检财年内的有效年度数据，各年等权", "mean": "算术平均数，非复合收益率、非历史分红均值除以当前价格", "std": "总体标准差，分母N；少于2个有效年度不列示", "missing": "不补零，独立展示有效年数；均值和标准差不代表未来预测"}, "summary": summary, "validation": "全量结构化筛选与候选公司跨源金额核对；并非逐条公告审计。净利润主要来自东方财富单源。"}, "companies": companies}
    document["meta"]["version"] = 5
    document["meta"]["profit_comparison"] = {
        "source": "东方财富 RPT_DMSK_FN_INCOME 年度合并利润表，使用本次原始采集快照",
        "fields": {"profit": "PARENT_NETPROFIT", "deduct_profit": "DEDUCT_PARENT_NETPROFIT"},
        "unit": "原始及CSV为人民币元，图表及逐年表为亿元；同一纵轴",
        "gap": "归母净利润减扣非归母净利润，仅作口径差额对照，不替代公告非经常性损益明细",
        "validation": "字段及覆盖检查，不等于逐份年报审计复核；缺失不补零，负值保留，统计分别按有效年度计算",
        "annual_rows": sum(len(company["years"]) for company in companies),
        "deduct_missing": sum(len(company["deduct_profit_missing_years"]) for company in companies),
        "candidate_deduct_missing": sum(len(company["deduct_profit_missing_years"]) for company in eligible),
    }
    document["meta"]["dividend_analysis"] = {"basis": "归属财年税前每股现金分红，统一送转换算至2026-11-30股份口径，不依赖历史或当前股价", "cagr": "5年CAGR为2020到2025，共6个年度端点；10年为2015到2025，共11个年度端点；要求整个区间连续有效", "cv": "总体标准差/正均值×100%，无量纲相对波动，至少2年", "cut": "相邻完整财年减派；rel_tol=1e-6、abs_tol=1e-8内视为持平；最大减派幅度以正百分比列示", "special": "仅对方案文字及已核实公告理由中的特别/一次性分红线索提示，不代表穷尽；总派息统计不剔除这些金额", "limits": "仅候选且无股本因子冲突的公司计算。股利支付率、现金流覆盖、资本开支与债务未完整核验，不作可持续性评级。未处理配股、缩股、复杂重组"}
    document["meta"]["dividend_analysis"]["limits"] = "未入选公司也展示已采集的派息记录与可计算区间，通常未跨源复核；全期统计要求连续完整，5/10年增长分别检查各自区间。未检出不补零，只有存档公告确认未派息才记0。主榜资格不因此放宽。股本因子冲突时不换算，未处理配股、缩股、复杂重组；不作可持续性评级。"
    (OUT / "完整数据.json").write_text(json.dumps(document, ensure_ascii=False, separators=(",", ":"), allow_nan=False), encoding="utf-8")
    (ROOT / "ths_needed.json").write_text(json.dumps(ths_needed, ensure_ascii=False), encoding="utf-8")
    (ROOT / "dataset_summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
    export_csv(companies)
    export_dividend_csv(companies)
    print(json.dumps(summary, ensure_ascii=False, indent=2), flush=True)
    print("TOP20", [(row["code"], row["name"], round(row["ttm_yield"] or 0, 3), row["check_status"]) for row in sorted(ready, key=lambda row: -(row["ttm_yield"] or 0))[:20]], flush=True)
    return document


def export_csv(companies):
    with (OUT / "全部A股筛选底表.csv").open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(["代码", "名称", "市场", "上市日期", "检查起年", "检查年数", "是否结构化入选", "主榜数据条件满足", "未检出现金分红年份", "分红金额跨源核对", "TTM试算股息率%", "基准股价元", "股价日期", "2025归母净利润元", "说明", "历史平均股息率%", "股息率总体标准差百分点", "均值减1标准差%", "均值加1标准差%", "有效股息率年数"])
        for row in sorted(companies, key=lambda entry: entry["code"]):
            writer.writerow([row["code"], row["name"], row["market"], row["listed"], row["start_year"], len(row["required_years"]), row["candidate"], row["ready"], ";".join(map(str, row["missing_years"])), row["check_status"], row["ttm_yield"], row["close"], row["price_date"], row["last_profit"], ";".join(row["flags"]), row["yield_mean"], row["yield_std"], row["yield_lower"], row["yield_upper"], row["yield_count"]])
    with (OUT / "入选候选逐年数据.csv").open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(["代码", "名称", "财年", "年末未复权股价元", "实际价格日期", "归母净利润元", "利润公告日期", "原始每股分红简单合计元", "对应年末股份口径每股分红元", "事后归属股息率%", "现金分红事件数", "分红金额跨源核对", "主榜数据条件满足", "历史平均股息率%", "股息率总体标准差百分点", "均值减1标准差%", "均值加1标准差%", "有效股息率年数", "扣非归母净利润元", "归母减扣非差额元"])
        for row in companies:
            if not row["candidate"]:
                continue
            for year in row["years"]:
                writer.writerow([row["code"], row["name"], year["year"], year["close"], year["price_date"], year["profit"], year["profit_notice"], year["cash_raw"], year["cash"], year["yield"], year["cash_records"], row["check_status"], row["ready"], row["yield_mean"], row["yield_std"], row["yield_lower"], row["yield_upper"], row["yield_count"], year["deduct_profit"], year["profit_gap"]])


def export_dividend_csv(companies):
    ranked = sorted((company for company in companies if company["candidate"]), key=lambda company: (company["cash_cuts"] is None, company["cash_cuts"] or 0, -company["dividend_profile"]["comparisons"], company["code"]))
    with (OUT / "派息稳定与增长汇总.csv").open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(["代码", "名称", "有效派息年数", "同比比较次数", "减派次数", "最大年度减派幅度%", "截至2025连续未减派年数", "每股派息均值元_基准日股份", "每股派息总体标准差元", "派息变异系数CV%", "全观察期CAGR%", "2020至2025五年CAGR%", "2015至2025十年CAGR%", "特别一次性分红线索年数_未穷尽", "是否满足主榜条件", "分红核对状态"])
        for company in ranked:
            writer.writerow([company["code"], company["name"], company["dividend_profile"]["count"], company["dividend_profile"]["comparisons"], company["cash_cuts"], company["cash_max_cut"], company["cash_noncut_streak"], company["cash_mean"], company["cash_std"], company["cash_cv"], company["cash_cagr"], company["cash_cagr5"], company["cash_cagr10"], company["special_hint_years"], company["ready"], company["check_status"]])
    with (OUT / "派息稳定与增长逐年.csv").open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(["代码", "名称", "财年", "税前每股派息元_20261130送转股份口径", "同比变化%", "派息变化方向", "特别一次性线索_未穷尽", "归母净利润元", "每股派息元_原年度年末股份口径", "分红核对状态", "扣非归母净利润元", "归母减扣非差额元"])
        for company in ranked:
            for annual in company["years"]:
                writer.writerow([company["code"], company["name"], annual["year"], annual["cash_current"], annual["cash_yoy"], annual["cash_direction"], annual["special_hint"], annual["profit"], annual["cash"], company["check_status"], annual["deduct_profit"], annual["profit_gap"]])


if __name__ == "__main__":
    build()
