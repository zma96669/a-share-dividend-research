import base64
import csv
import datetime as dt
import hashlib
import html
import json
import math
import re
import zipfile
from pathlib import Path


ROOT = Path(__file__).resolve().parent
OUT = ROOT.parent / "outputs"
MODES = [("table", "表格版", "表格工作台", "默认按历史平均股息率排名，逐年图表包含均值及正负一个标准差线。"), ("atlas", "图谱版", "分红图谱", "用20年色块矩阵比较分红年限与年度股息率，适合横向浏览。"), ("reading", "阅读版", "公司阅读页", "左侧切换公司，右侧展开大幅图表和年表，适合逐家公司研究。")]


def validate(document):
    companies = document["companies"]
    summary = document["meta"]["summary"]
    assert len(companies) == summary["universe"]
    assert len({row["code"] for row in companies}) == len(companies)
    assert all(len(row["code"]) == 6 for row in companies)
    assert all(row["listed"] <= "2026-12-01" for row in companies)
    for company in companies:
        for key, stats in company["history_stats"].items():
            values = [row[key] for row in company["years"] if isinstance(row[key], (int, float)) and math.isfinite(row[key])]
            assert stats["count"] == len(values), (company["code"], key)
            if values:
                mean = sum(values) / len(values)
                assert math.isclose(stats["mean"], mean, rel_tol=1e-12, abs_tol=1e-12)
            else:
                assert stats["mean"] is None
            if len(values) >= 2:
                deviation = math.sqrt(sum((value - mean) ** 2 for value in values) / len(values))
                assert math.isclose(stats["std"], deviation, rel_tol=1e-12, abs_tol=1e-12)
                assert math.isclose(stats["lower"], stats["mean"] - stats["std"], abs_tol=1e-12)
                assert math.isclose(stats["upper"], stats["mean"] + stats["std"], abs_tol=1e-12)
            else:
                assert stats["std"] is None and stats["lower"] is None and stats["upper"] is None
        for suffix in ["mean", "std", "lower", "upper", "count"]:
            assert company["yield_" + suffix] == company["history_stats"]["yield"][suffix]
        for annual in company["years"]:
            assert "deduct_profit" in annual and "profit_gap" in annual
            expected_gap = annual["profit"] - annual["deduct_profit"] if annual["profit"] is not None and annual["deduct_profit"] is not None else None
            assert annual["profit_gap"] == expected_gap, (company["code"], annual["year"])
            zero = annual.get("cash_zero_verification")
            if zero:
                assert annual["cash_current"] == 0 and not annual["cash_found"]
                assert zero["year"] == annual["year"] and zero["code"] == company["code"]
                assert zero["url"].startswith("https://static.cninfo.com.cn/")
            elif not annual["cash_found"] or company["split_conflicts"]:
                assert annual["cash_current"] is None
            else:
                expected = sum(event["cash10"] / 10 / math.prod(factor for date, factor in company["splits"] if event["ex"] <= date <= document["meta"]["as_of"]) for event in company["events"] if event["year"] == annual["year"])
                assert math.isclose(annual["cash_current"], expected, abs_tol=1e-12)
        if not company["candidate"]:
            continue
        profile = company["dividend_profile"]
        if not company["split_conflicts"]:
            assert profile["available"]
            assert profile["count"] == len(company["required_years"])
            assert profile["comparisons"] == max(0, profile["count"] - 1)
            assert company["cash_cuts"] == (sum(row["direction"] == "减派" for row in profile["changes"]) if profile["comparisons"] else None)
            for annual in company["years"]:
                expected_cash = 0
                for event in company["events"]:
                    if event["year"] == annual["year"]:
                        factor = math.prod(value for date, value in company["splits"] if event["ex"] <= date <= document["meta"]["as_of"])
                        expected_cash += event["cash10"] / 10 / factor
                assert math.isclose(annual["cash_current"], expected_cash, abs_tol=1e-12)
            assert (company["cash_cagr5"] is None) == (profile["count"] < 6)
            assert (company["cash_cagr10"] is None) == (profile["count"] < 11)
        assert len(company["years"]) == len(company["required_years"])
        assert all(row["cash_found"] for row in company["years"]), company["code"]
        assert company["missing_years"] == [], company["code"]
        if company["ready"]:
            assert company["dividend_crosschecked"]
            assert all(row["close"] is not None and row["profit"] is not None for row in company["years"]), company["code"]
            assert company["close"] > 0
            assert math.isclose(company["ttm_yield"], company["ttm_cash"] / company["close"] * 100)
            for year in company["years"]:
                assert year["price_date"] <= f"{year['year']}-12-31"
                assert math.isclose(year["yield"], year["cash"] / year["close"] * 100)
    assert summary["candidates"] + sum(not row["candidate"] for row in companies) == summary["universe"]
    assert sum(len(row["years"]) for row in companies if row["candidate"]) == summary["annual_rows"]
    print("DATA INVARIANTS PASSED", len(companies), "stocks", summary["annual_rows"], "candidate-years", flush=True)


def render(document):
    validate(document)
    template = (ROOT / "report_template.html").read_text(encoding="utf-8")
    markup = (ROOT / "report_markup.html").read_text(encoding="utf-8")
    script = "\n".join((ROOT / name).read_text(encoding="utf-8") for name in ["report_market.js", "report_app.js", "report_dividend.js", "report_profit.js", "report_navigation.js"])
    dataset = json.dumps(document, ensure_ascii=False, separators=(",", ":"), allow_nan=False).replace("<", "\\u003c")
    for mode, filename, title, description in MODES:
        content = template.replace("__MARKUP__", markup).replace("__SCRIPT__", script).replace("__MODE__", mode).replace("__DATASET__", dataset)
        assert "__DATASET__" not in content and "__SCRIPT__" not in content
        path = OUT / f"连续分红研究-{filename}.html"
        path.write_text(content, encoding="utf-8")
        if mode == "table":
            standalone = content.replace('<body class="mode-table">', '<body class="mode-table" data-initial-perspective="dividend">').replace('<title>A股连续分红全市场研究</title>', '<title>派息稳定与增长 · 离线完整版</title>')
            standalone = standalone.replace('<h1>A股连续分红全市场研究</h1>', '<h1>派息稳定与增长</h1>')
            standalone = re.sub(r'<nav class="views"[^>]*>.*?</nav>', '<nav class="views" aria-label="离线文件状态"><span class="view" data-view="table">独立离线完整版 · 数据已内嵌</span></nav>', standalone, count=1, flags=re.S)
            (OUT / "派息稳定与增长.html").write_text(standalone, encoding="utf-8")
        print("HTML", path.name, path.stat().st_size, flush=True)
    summary = document["meta"]["summary"]
    cards = []
    for mode, filename, title, description in MODES:
        screenshot = OUT / f"预览-{filename}.png"
        if screenshot.exists():
            image = '<img alt="' + title + '截图" src="data:image/png;base64,' + base64.b64encode(screenshot.read_bytes()).decode() + '">'
        else:
            image = f'<div class="drawing {mode}"><strong>{title}</strong><div class="wire"></div><div class="wire"></div><div class="wire"></div></div>'
        cards.append(f'<a class="card" href="连续分红研究-{filename}.html">{image}<div class="caption"><h2>{title}</h2><p>{description}</p><span>打开完整数据版本</span></div></a>')
    entry = f'''<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>开始查看：连续分红研究</title><style>*{{box-sizing:border-box}}body{{margin:0;background:#f2f5f8;color:#183148;font:16px/1.75 "Microsoft YaHei",system-ui,sans-serif}}main{{max-width:1360px;margin:auto;padding:46px 28px}}h1{{font-size:31px;margin:0 0 9px}}p{{color:#52687a;margin:8px 0}}.intro{{max-width:1000px}}.status{{background:#fff5df;border:1px solid #e2ca97;padding:13px 17px;margin:24px 0;color:#80500a;font-size:14px}}.cards{{display:grid;grid-template-columns:repeat(3,1fr);gap:22px;margin-top:28px}}.card{{display:block;background:white;border:1px solid #d2dce5;border-radius:7px;overflow:hidden;text-decoration:none;color:inherit}}.card:hover{{border-color:#087966;box-shadow:0 10px 30px #193c5315}}.card img{{width:100%;aspect-ratio:1.6;object-fit:cover;object-position:top;border-bottom:1px solid #d2dce5}}.caption{{padding:18px 21px}}h2{{font-size:21px;margin:0}}.caption p{{min-height:63px;font-size:14px}}.caption span{{display:inline-block;padding:10px 0;color:#087966;font-size:14px}}.files{{padding:20px 24px;background:#fff;border:1px solid #d2dce5;margin-top:30px}}.files a{{display:inline-block;margin:8px 25px 8px 0;color:#285b92}}.drawing{{padding:30px;background:#fff;height:240px}}.drawing.atlas{{background:#152635;color:#68d8b5}}.drawing.reading{{background:#e9eef4}}.wire{{height:26px;border:1px solid #cad6de;margin:12px 0;background:repeating-linear-gradient(90deg,transparent 0,transparent 39px,#cad6de 40px)}}details{{margin:25px 0;font-size:14px}}.backups{{display:grid;grid-template-columns:repeat(3,1fr);gap:14px;margin-top:15px}}.backup{{padding:17px;background:#fff;border:1px solid #d2dce5}}footer{{font-size:13px;color:#607080;margin-top:25px}}@media(max-width:800px){{main{{padding:24px 16px}}.cards,.backups{{grid-template-columns:1fr}}h1{{font-size:25px}}.caption p{{min-height:auto}}}}</style></head><body><main><h1>连续分红研究，选择适合你的查看方式</h1><p class="intro">已扫描 <strong>{summary['universe']:,}</strong> 家在市A股，按既定财年口径筛得 <strong>{summary['candidates']:,}</strong> 家候选；其中完整20年候选 <strong>{summary['full20']}</strong> 家。三个版本的数据完全相同，均可离线打开、搜索、筛选、查看图表及导出CSV。建议先打开表格工作台，再切换“完整20年”。</p><div class="status">价格与分红截点：2026年11月30日；名单日期：2026年12月1日。<strong>全量结构化筛查与候选跨源金额核对已完成，但并非全体公司逐条公告审计。</strong>净利润主要为东方财富单源；未入选公司尚未逐条公告独立复核。</div><section class="cards">{''.join(cards)}</section><section class="files"><h2>附属数据与证据</h2><a href="全部A股筛选底表.csv">全市场筛选底表 CSV</a><a href="入选候选逐年数据.csv">候选逐年数据 CSV</a><a href="完整数据.json">完整计算数据 JSON</a><a href="采集清单.json">来源与哈希清单</a><a href="数据证据与复现程序.zip">数据证据与复现程序 ZIP</a><a href="研究说明.md">研究说明</a></section><details><summary>另外三个布局备选（仅方向草图，尚未实现）</summary><div class="backups"><div class="backup"><h2>年份对照</h2><p>按单一财年并排比较公司价格、利润、分红，并保留前视口径提示。当前图谱版已提供基础横向对比。</p></div><div class="backup"><h2>事件时间线</h2><p>围绕除息日展开逐笔分红，区分归属财年与支付自然年。当前各公司页可展开事件列表。</p></div><div class="backup"><h2>公告核验台</h2><p>并列平台差异和公告原文。例如老百姓2023年分红包含基础分红与特别分红，不能简单多数表决。</p></div></div></details><footer>本项目的版式来自研究内容：排名需要密集表格，20年连续性需要年度矩阵，逐家公司核查需要阅读页。历史分红不保证未来分红，不构成投资建议。</footer></main></body></html>'''
    entry = entry.replace('<section class="cards">', '<section class="files"><h2>新增：派息稳定与增长</h2><p>不看股价，按统一送转股份口径研究每股派息；支持减派次数、最大减派幅度、5年/10年增长率与相对波动排序。原有三个版本也可切换这一研究视角。</p><a href="派息稳定与增长.html">直接打开／分享派息研究独立完整版 HTML</a><a href="派息稳定与增长汇总.csv">派息指标汇总 CSV</a><a href="派息稳定与增长逐年.csv">派息逐年数据 CSV</a></section><section class="cards">')
    (OUT / "开始查看.html").write_text(entry, encoding="utf-8")
    write_readme(document)


def write_readme(document):
    summary = document["meta"]["summary"]
    text = f'''# A股连续现金分红全市场研究

生成时间：{document['meta']['generated_at']}

## 打开方式
直接打开“开始查看.html”，选择表格、图谱或阅读版本。三个版本均为独立、完整、离线HTML。一般先用表格版，切换“完整20年”筛选。网页内搜索、切换公司、图表和导出不联网；点击来源需要联网。JSON约几十MB，HTML首次打开需要稍候。

## 页面导航与快捷搜索
- 市场支持勾选上海主板、上海科创板、深圳主板、深圳创业板、北京交易所中的任意多项；同一市场筛选内取并集，与搜索、年限、研究范围及派息条件取交集。默认全选，可一键全选或清空；清空后结果为0，重置恢复全选。切换研究视角保留已选市场，导出严格使用当前筛选结果。
- 点击排名中的公司（或按Enter/空格）自动定位并聚焦对应公司详情；桌面左右布局和手机上下布局均支持。自动选中默认公司或调整筛选时不强制滚动。
- 右上角默认只保留小“导航”入口，点击展开单行“搜索、列表、详情、顶部”；移除底部大浮层、重复公司信息行和额外底部留白，以数据可视面积优先。向下滚动自动收起，向上滚动可展开，点击跳转后也自动收起；页面内部表格滚动同样支持。键盘正在操作导航或搜索弹窗时不自动收起，Esc可手动收起。
- 返回列表保留原筛选、排序、分页与列表内部滚动位置。若筛选或屏幕尺寸已改变，则回到当前列表位置，避免使用过期位置。
- 快捷搜索覆盖全部在市底表，选中后进入详情，不修改原列表条件；支持Enter打开首个结果、方向键选择、Esc关闭，也可按/键唤起搜索。可由搜索弹窗直接前往原有完整筛选区。
- 跳转遵循系统减少动态效果设置，打印时隐藏工具栏及搜索弹窗。仍是离线文件，不新增网络依赖。

## 本次采集结果
- 在市A股底表：{summary['universe']}家（沪深交易所官方名单；北交所巨潮与东方财富交叉）。
- 连续现金分红候选：{summary['candidates']}家；满足主榜数据条件：{summary['ready']}家；数据条件待核：{summary['pending']}家。
- 完整20财年候选：{summary['full20']}家；其余从上市当年开始检查。
- 候选逐年记录：{summary['annual_rows']}条；价格缺失：{summary['historical_prices_missing']}项；归母净利润缺失：{summary['profits_missing']}项。
- 基准价接口校验：{summary['price_validation']['current_matched']}家公司与腾讯接口一致，其中{summary['price_validation']['current_independent_companies']}家为东方财富/腾讯跨供应方；其余同供应方不同接口。完整20年组比对{summary['price_validation']['historical_years_compared']}个年度点，其中{summary['price_validation']['historical_independent_years']}点为跨供应方，不将同供应方接口一致冒充独立来源。
- 源表原始分红记录：{summary['input_rows']['dividends']['actual']}条；源表年度利润记录：{summary['input_rows']['income']['actual']}条。源表包含部分底表范围以外证券，最终按A股底表匹配，不应将源表总数理解为入选公司事件数。

## 核心口径
1. 名单截至2026-12-01，价格与已实施分红截点2026-11-30，避免盘中价和昨收混用。
2. 检查2006—2025财年；上市不足20年从上市当年检查。按报告财年而非除息自然年归属。每年只需有现金分红，不要求金额递增。
3. 排序默认历史平均股息率：各有效财年“归属分红/当年末价格”的等权算术均值。仍可切换TTM（2025-12-01至2026-11-30已除息分红，换算到基准日送转股份口径，除以基准股价）及2025财年分红/基准价。
4. 逐年股息率：归属该财年的分红，按送转换算到年末股份口径，除以该年最后可得未复权价格。该口径可能包含下一年实施分红，具有前视性，不是回测可得收益率。
5. 净利润使用合并归母净利润，页面按亿元显示，CSV按元。亏损保留负值，缺值不补零。数据可能追溯调整。
6. 不等比例分红已发现的个案按公告核实，采用普通流通股/中小股东税前实得口径。只自动处理送股、转增，不自动处理配股、缩股和复杂重组。

## 新增：均值与标准差参考线
- 统计范围为每家公司的受检财年；不是所有公司都具有20年历史，可使用观察年限筛选。
- 均值 μ = Σx/N；总体标准差 σ = √[Σ(x−μ)²/N]，分母N，不使用N−1。这里的x为每年股息率、年末股价或年度归母净利润，三种序列分别计算。历史平均股息率不是“历史分红均值/当前股价”，也不是复合年化收益率。
- 三种逐年图表均增加历史均值、均值+1σ、均值−1σ水平线及区间阴影，年表底部同步列出三行统计值；每股分红列不在本次统计范围内。
- 缺失不补零，标注各序列有效年度数；没有有效年度不列均值，只有1年不列标准差及上下界，常数序列的标准差为0且三线重合。下界为负时如实保留。
- 股息率均值及上下界以%表示，标准差以百分点表示。例如均值5%、σ为2个百分点，上下界为3%和7%。
- 极端年份、特别分红、亏损均保留。均值±1σ仅描述历史数据的离散程度，不是置信区间、正态分布假设、未来收益承诺或买卖信号；不会消除原年度股息率的事后归属和信息前视性。未复权价格均值受送转等影响，不应视为估值锚。
- JSON的history_stats分别保留yield/close/profit的统计值；yield_mean、yield_std、yield_lower、yield_upper及yield_count供排序和导出使用。CSV统计字段均为该公司整个受检区间的统计量，逐年表中重复列示用于核对。

## 新增：归母与扣非归母同图对比
- 同一张年度图、同一个亿元纵轴：归母实线圆点，扣非归母虚线方点；点按、指向年份或键盘Tab查看两项利润及归母−扣非的差额。负利润保留，缺失断线，不补零。
- 默认显示归母均值和±1σ参考线，可切换扣非参考线，避免六线叠加；年表新增扣非归母列，表尾并排保留两项独立统计值。两项各用自身有效年度，覆盖不同时不得视为同样本均值比较。
- 数据来自原始缓存的东方财富RPT_DMSK_FN_INCOME年度合并利润表；PARENT_NETPROFIT为归母，DEDUCT_PARENT_NETPROFIT为扣非归母（扣除非经常性损益后归属于母公司股东的净利润）。原始/JSON/CSV单位为元，页面单位为亿元。
- 本次受检年度共{document['meta']['profit_comparison']['annual_rows']}条，扣非字段缺失{document['meta']['profit_comparison']['deduct_missing']}条，候选扣非缺失{document['meta']['profit_comparison']['candidate_deduct_missing']}条。完成字段映射、覆盖与缓存逐值检查，不等于完成逐份审计报告核验；两项财务数据仍是东方财富单源。可能包含追溯调整，不是历史时点快照。
- JSON新增deduct_profit、profit_gap、history_stats.deduct_profit及扣非缺失年清单；两份逐年CSV在原有列后附加扣非归母和差额（元），不改变旧列顺序。入榜资格、股息与派息排序口径不变。
- 差额仅是两项口径的算术差，不替代公告非经常性损益明细；扣非不等于现金流，也不能单凭该数值确认派息可持续性。

## 新增：派息稳定与增长（不看股价）
可单独发送“派息稳定与增长.html”，不依赖入口或任何其他文件。三个原有版本上方也有研究视角切换；切换保留搜索、年限、市场和公司选择，各视角分别记住排序。“重置”重置当前视角条件，不强制切走。

派息为归属财年、已实施的税前现金分红，按送股转增统一换算至2026-11-30股份口径；不用价格、不用原年度股份口径简单比较，避免送转造成假减派。未入选公司也展示已有金额、年表和图表，不再因为未入榜而隐藏。股份因子冲突时不输出换算值；未检出仍为空，只有存档官方公告明确确认未派息才记0。入榜资格与金额展示分开，主榜仍为原有跨源候选，不自动扩容。

- 全期不完整时：均值和标准差仅计算已有年度，图表在缺口断开；相邻年度均有效才比较同比，不跨缺口。全期减派次数、最大减派、CV和全期CAGR暂不输出；5/10年CAGR分别检查其自身区间，不因更早年度缺失而一并隐藏。
- 五粮液（000858）：存档巨潮《2008年年度报告摘要》第11页明确列示2007年度“不分配、不转增”，该年度记0并提供公告链接；其余已采集年度金额恢复展示。该公司因此不属于连续20年现金分红主榜，其他年度金额尚未逐条公告审计。

- 减派次数：相邻有效完整财年比较，少于2年不列示；同比金额在相对1e-6或绝对1e-8元容差内视为持平，避免浮点及来源四舍五入造成伪减派。
- 最大年度减派幅度：max(1−本年派息/上年派息)，按正百分比显示，不是股价回撤；至少2年且未减派时为0。
- 截至2025连续未减派年数：从期末向前数，含该段起点年；1年仅表示有1个观测值，不能证明稳定。
- 全观察期派息CAGR：(末年/首年)^(1/年度间隔)−1。5年为2020到2025，需要6个完整年度；10年为2015到2025，需要11个完整年度。整个区间须连续有效，起点须为正。
- 变异系数CV：总体标准差/正均值×100%，至少2年。用于观察相对离散程度，不是安全评级；持续增长的公司也可能有较高CV。
- 特别/一次性线索：只扫描已有方案文字及已核实公告理由，不穷尽所有公告；没有标记不等于没有。金额仍计入总派息，不凭关键词擅自拆分或剔除。
- 默认按减派次数从少到多，同值优先较长观察期；还可按最大减派、5年/10年/全期CAGR、CV、连续未减派年数或名义金额排序。缺失放末位；两年不减派不等同二十年不减派。
- 股利支付率、现金流覆盖、资本开支和债务尚未统一采集并复核，本版明确标注这些缺口，不输出可持续性评分。利润图仅作对照，不能当作现金覆盖率。派息绝对金额也不能替代股息率或估值。

文件“派息稳定与增长汇总.csv”和“派息稳定与增长逐年.csv”保留可复核的统计量及年度数据。JSON新增cash_current（统一股份口径派息）、cash_yoy、cash_direction、special_hint和dividend_profile；原年度cash字段保持原含义。

## 已处理的来源冲突
- 新浪对部分北交所股票返回分红金额0，改用同花顺按报告期核对，不把0直接当成未分红。
- 长江电力2015年度分红存在股份类别差异，公告确认普通流通股每股0.40元，不能套用特定认购股份0.12946元。
- 宝丰能源多次差异化分红，公告确认中小股东/无限售股每股实得与平均除息金额不同，逐笔保留公告依据。
- 老百姓2023年度公告确认每股基础0.50元加特别0.16元，共0.66元；新浪与同花顺仅列基础金额，不按平台多数表决覆盖公告。

## 可信范围与未完成事项
这是全市场结构化研究与候选跨源金额核对结果，不是“每一家公司、每一年、每份公告均已人工审计”的最终官方名单。
净利润主要为东方财富单源，尚未逐年逐公司与审计报告交叉核对。未入选公司的全部历史公告尚未独立逐条复核；“未检出连续记录”不等于官方确认中断。北交所官网接口未成功访问，名单未完成该官网独立复核。当前在市范围存在幸存者偏差。连续分红不等于分红额稳定或未来可持续，不能把短上市史与20年历史等同。

## 文件与复现
- 全部A股筛选底表.csv：所有公司、受检年份、未检出年份、状态及历史股息率统计量。
- 入选候选逐年数据.csv：每个候选公司每年的价格、归母利润、分红、股息率及对应公司区间统计量。
- 完整数据.json：HTML使用的完整计算结果与逐笔来源记录。
- 采集清单.json：每个证据文件的来源URL、时间与SHA-256。
- 数据证据与复现程序.zip：缓存、原始网页、官方上市名单、公告PDF、复核记录与代码。部分接口缓存为解析后JSON；response_sha256是原始HTTP响应摘要，file_sha256是实际存档文件摘要。

CSV证券代码应按文本列导入，以保留前导0。早期失败日志保留在证据包中，行情后来已通过备用接口补齐；最终完整性以dataset_summary.json、price_recovery_errors.json及enrichment_errors.json为准。

复现计算无需联网：把ZIP解压，在解压后的work目录同级建outputs目录，依次运行：python work/analyze.py、python work/build_dataset.py、python work/build_html.py。直接读取随包已有缓存与结果。重新采集则运行collect.py、enrich.py、retry_prices.py、check_ths.py、check_prices.py，再构建结果；依赖Python标准库，公告PDF提取需pypdf。

历史分红不能保证未来分红；本项目仅用于数据研究，不构成投资建议。
'''
    (OUT / "研究说明.md").write_text(text, encoding="utf-8")


def package_evidence():
    evidence = []
    included = ["cache", "sina_raw", "ths_raw", "pdf_sources", "quote_checks"]
    for folder in included:
        evidence.extend(path for path in (ROOT / folder).glob("*") if path.is_file())
    evidence.extend(path for path in ROOT.glob("*") if path.is_file() and path.suffix in {".py", ".json", ".html", ".js", ".cjs", ".xlsx", ".md"} and not path.name.startswith("probe_ak"))
    evidence.extend(ROOT / name for name in ["probe_cninfo.txt", "probe_sse.txt", "probe_sse_star.txt", "probe_szse.txt"])
    evidence = sorted(set(path for path in evidence if path.exists()))
    entries = []
    for path in evidence:
        raw = path.read_bytes()
        entry = {"path": "work/" + path.relative_to(ROOT).as_posix(), "bytes": len(raw), "file_sha256": hashlib.sha256(raw).hexdigest()}
        if path.suffix == ".json":
            try:
                record = json.loads(raw.decode("utf-8"))
                if isinstance(record, dict):
                    entry.update({key: record[key] for key in ["url", "fetched_at"] if key in record})
                    if "sha256" in record:
                        entry["response_sha256"] = record["sha256"]
            except (ValueError, UnicodeDecodeError):
                pass
        entries.append(entry)
    manifest = {"generated_at": dt.datetime.now().astimezone().isoformat(), "files": len(entries), "bytes": sum(row["bytes"] for row in entries), "note": "file_sha256验证存档文件；接口缓存为解析后JSON时，response_sha256与存档文件摘要不同。未保存API密钥、浏览器Cookie或用户凭证。", "entries": entries}
    (OUT / "采集清单.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    with zipfile.ZipFile(OUT / "数据证据与复现程序.zip", "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
        for path, entry in zip(evidence, entries):
            archive.write(path, entry["path"])
        for name in ["采集清单.json", "研究说明.md"]:
            archive.write(OUT / name, name)
    print("EVIDENCE", len(entries), "files", manifest["bytes"], "raw bytes", (OUT / "数据证据与复现程序.zip").stat().st_size, "zip bytes", flush=True)


if __name__ == "__main__":
    document = json.loads((OUT / "完整数据.json").read_text(encoding="utf-8"))
    render(document)
    import sys
    if "--package" in sys.argv:
        package_evidence()
