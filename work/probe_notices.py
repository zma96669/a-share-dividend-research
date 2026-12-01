import concurrent.futures
import json
import urllib.parse
import urllib.request
from pathlib import Path


ROOT = Path(__file__).resolve().parent
stocks = {row["code"]: row for row in json.loads((ROOT / "screening.json").read_text(encoding="utf-8"))["master"]}
TARGETS = [("600900", "2016-01-01~2016-12-31"), ("603883", "2024-01-01~2024-12-31"), ("920726", "2021-01-01~2022-12-31"), ("603165", "2026-01-01~2026-11-30"), ("600989", "2026-01-01~2026-11-30")]


def query(target):
    code, period = target
    company = stocks[code]
    params = {"pageNum": 1, "pageSize": 50, "column": "szse" if code.startswith(("0", "3")) else "sse" if code.startswith("6") else "bj", "tabName": "fulltext", "stock": code + "," + (company.get("cninfo_org") or ""), "searchkey": "实施", "secid": "", "plate": "", "category": "", "trade": "", "seDate": period, "sortName": "time", "sortType": "asc", "isHLtitle": "false"}
    url = "https://www.cninfo.com.cn/new/hisAnnouncement/query"
    request = urllib.request.Request(url, data=urllib.parse.urlencode(params).encode(), headers={"User-Agent": "Mozilla/5.0", "Referer": "https://www.cninfo.com.cn/", "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8"})
    try:
        with urllib.request.urlopen(request, timeout=25) as response:
            raw = response.read()
        document = json.loads(raw)
        (ROOT / f"notices_{code}_{period[:4]}.json").write_bytes(raw)
        print(code, document.get("totalAnnouncement"), [(row["announcementTitle"], row["adjunctUrl"]) for row in document.get("announcements") or []], flush=True)
    except Exception as error:
        print("NOTICE ERROR", code, error, flush=True)


if __name__ == "__main__":
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        list(pool.map(query, TARGETS))
