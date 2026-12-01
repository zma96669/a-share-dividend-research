import concurrent.futures
import urllib.parse
import urllib.request
from pathlib import Path


BASE = "https://datacenter-web.eastmoney.com/api/data/v1/get?"
REPORTS = [
    ("dividend", {"reportName": "RPT_SHAREBONUS_DET", "filter": '(SECURITY_CODE="600036")'}),
    ("income", {"reportName": "RPT_DMSK_FN_INCOME", "filter": '(SECURITY_CODE="600036")(REPORT_DATE=\'2025-12-31\')'}),
    ("performance", {"reportName": "RPT_LICO_FN_CPD", "filter": '(SECURITY_CODE="600036")(REPORTDATE=\'2025-12-31\')'}),
    ("basic", {"reportName": "RPT_LICO_BASICINFO", "filter": '(SECURITY_CODE="600036")'}),
]
URLS = [(name, BASE + urllib.parse.urlencode({"columns": "ALL", "pageSize": 3, "pageNumber": 1, "source": "WEB", "client": "WEB", **params})) for name, params in REPORTS]
URLS += [
    ("kline", "https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=1.600036&klt=103&fqt=0&beg=20060101&end=20261201&lmt=1000&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61"),
    ("tencent", "https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=sh600036,month,2006-01-01,2026-12-01,320"),
    ("sina_div", "https://money.finance.sina.com.cn/corp/go.php/vISSUE_ShareBonus/stockid/600036.phtml"),
    ("quote", "https://push2.eastmoney.com/api/qt/clist/get?pn=1&pz=10000&po=0&np=1&fid=f12&fs=m:0+t:6,m:0+t:80,m:1+t:2,m:1+t:23,m:0+t:81+s:2048&fields=f12,f13,f14,f2,f18,f26,f124,f115,f20,f21,f7"),
]


def fetch(item):
    name, url = item
    try:
        request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0", "Referer": "https://data.eastmoney.com/"})
        with urllib.request.urlopen(request, timeout=40) as response:
            raw = response.read()
            encoding = "gb18030" if name == "sina_div" else "utf-8"
            text = raw.decode(encoding, errors="replace")
        Path(f"work/probe_{name}.txt").write_text(text, encoding="utf-8")
        print(name, url, text[:12500] if name != "sina_div" else text[text.find('sharebonus_1') - 100:text.find('sharebonus_1') + 3000], flush=True)
    except Exception as error:
        print(name, type(error).__name__, str(error), flush=True)


if __name__ == "__main__":
    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:
        list(pool.map(fetch, URLS))
