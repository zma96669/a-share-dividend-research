'use strict';
const data=JSON.parse(document.getElementById('dataset').textContent);
const meta=data.meta,summary=meta.summary,companies=data.companies;
const byCode=new Map(companies.map(company=>[company.code,company]));
const mode='__MODE__';
const state={tab:'ready',perspective:'yield',page:0,size:mode==='reading'?30:50,selected:null,filtered:[]};
const escapeHtml=value=>String(value??'').replace(/[&<>"']/g,character=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));
const format=(value,digits=2)=>value===null||value===undefined?'—':Number(value).toLocaleString('zh-CN',{minimumFractionDigits:digits,maximumFractionDigits:digits});
const number=value=>typeof value==='number'&&Number.isFinite(value);
const percent=value=>number(value)?format(value)+'%':'—';
const tidy=value=>String(value??'').replace(/\s/g,'').toLowerCase();
const selectedSort=()=>document.getElementById('sort').value;
const yieldKey=()=>['ttm_yield','fiscal_yield'].includes(selectedSort())?selectedSort():'yield_mean';
const deviation=value=>number(value)?format(value)+' 个百分点':'—';
const sourceLink=(url,label)=>url?`<a href="${escapeHtml(url)}" target="_blank" rel="noopener">${label}</a>`:'';
document.querySelector(`[data-view="${mode}"]`).classList.add('active');
document.getElementById('scopeStrip').innerHTML=[['扫描A股',summary.universe],['连续分红候选',summary.candidates],['主榜可列示',summary.ready],['完整20年候选',summary.full20]].map(([label,count])=>`<div class="scope-item"><strong class="mono">${count.toLocaleString()}</strong><span>${label}</span></div>`).join('');
document.getElementById('notice').innerHTML=`统一价格基准 <strong>${meta.as_of}</strong>（避免混入12月1日盘中价）。${summary.pending} 家候选仍有待核事项，单列不混入主榜。<strong>“主榜”不等于逐条公告审计通过。</strong> <a href="#method">查看口径与边界</a>`;
document.getElementById('auditGrid').innerHTML=[['分红记录',summary.input_rows.dividends.actual,`${summary.input_rows.dividends.actual_pages} / ${summary.input_rows.dividends.expected_pages} 页采集完成`],['年度利润记录',summary.input_rows.income.actual,`${summary.input_rows.income.actual_pages} / ${summary.input_rows.income.expected_pages} 页采集完成`],['候选逐年记录',summary.annual_rows,`归母净利润缺失 ${summary.profits_missing} 项；历史价格缺失 ${summary.historical_prices_missing} 项`]].map(([label,count,note])=>`<div class="audit-cell"><span class="muted">${label}</span><strong class="mono">${count.toLocaleString()}</strong><small>${note}</small></div>`).join('');
document.getElementById('footer').textContent=`采集/生成时间：${meta.generated_at}。市场名单日期：${meta.universe_date}。分红与价格截点：${meta.as_of}。历史分红不能保证未来分红；不构成投资建议。`;
function renderTabs(){
 const tabs=[['ready','主榜',summary.ready],['candidates','全部候选',summary.candidates],['pending','待核对',summary.pending],['universe','全市场底表',summary.universe]];
 document.getElementById('tabs').innerHTML=tabs.map(([key,label,count])=>`<button type="button" class="${state.tab===key?'active':''}" data-tab="${key}" aria-pressed="${state.tab===key}">${label} <span class="mono">${count.toLocaleString()}</span></button>`).join('');
}
function sortValue(company,key){return key==='years'?company.required_years.length:company[key];}
function applyFilters(){
 const query=tidy(document.getElementById('search').value),minimum=Number(document.getElementById('history').value),markets=new Set(selectedMarkets()),sort=selectedSort();
 updateMarketSummary();
 state.filtered=companies.filter(company=>{
  if(state.tab==='ready'&&!company.ready)return false;
  if(state.tab==='candidates'&&!company.candidate)return false;
  if(state.tab==='pending'&&(!company.candidate||company.ready))return false;
  if(state.perspective==='dividend'&&!passesDividendFilters(company))return false;
  return company.required_years.length>=minimum&&markets.has(company.market)&&(!query||tidy(company.code+company.name).includes(query));
 }).sort((first,second)=>{
  const firstValue=sortValue(first,sort),secondValue=sortValue(second,sort);
  if(!number(firstValue)&&!number(secondValue))return first.code.localeCompare(second.code);
  if(!number(firstValue))return 1;if(!number(secondValue))return -1;
  const ascending=state.perspective==='dividend'&&['cash_cuts','cash_max_cut','cash_cv'].includes(sort);
  return (ascending?firstValue-secondValue:secondValue-firstValue)||second.required_years.length-first.required_years.length||first.code.localeCompare(second.code);
 });
 state.page=0;renderRank();if(!state.selected&&state.filtered.length)selectCompany(state.filtered[0].code);
}
function spark(company,key='yield'){
 const values=company.years.map(year=>year[key]),valid=values.filter(number);
 if(!valid.length)return '<span class="small">未采集行情</span>';
 const low=Math.min(0,...valid),high=Math.max(...valid,1),width=94,height=28;let path='',started=false;
 values.forEach((value,index)=>{if(!number(value)){started=false;return;}const horizontal=3+index/Math.max(values.length-1,1)*(width-6),vertical=height-3-(value-low)/(high-low||1)*(height-6);path+=(started?'L':'M')+horizontal.toFixed(1)+','+vertical.toFixed(1);started=true;});
 return `<svg class="spark" viewBox="0 0 94 28" aria-label="${key==='cash_current'?'逐年每股派息':'逐年股息率'}走势"><path d="${path}" fill="none" stroke="currentColor" stroke-width="1.7" style="color:var(--accent)"/></svg>`;
}
function statusTag(company){
 if(company.ready)return '<span class="tag good">分红核对通过</span>';
 if(company.candidate)return '<span class="tag warn">待核对 / 试算</span>';
 if(company.confirmed_zero_years?.length)return '<span class="tag warn">已确认存在未派息年度</span>';
 return `<span class="tag">${company.status==='观察期不足'?'观察期不足':'未检出连续记录'}</span>`;
}
function renderRank(){
 if(state.perspective==='dividend'){renderDividendRank();return;}
 const count=state.filtered.length,start=state.page*state.size,page=state.filtered.slice(start,start+state.size),key=yieldKey();
 document.getElementById('resultCount').textContent=`${count.toLocaleString()} 家`;
 const labels={yield_mean:'历史平均股息率',ttm_yield:'TTM股息率',fiscal_yield:'2025财年股息率'};
 const descriptions={yield_mean:'各有效财年股息率的等权算术均值（非历史分红均值 / 当前价）',ttm_yield:'TTM已实施分红 / 基准股价',fiscal_yield:'2025财年已实施分红 / 基准股价'};
 document.getElementById('rankHeading').textContent=state.tab==='universe'?'全市场筛选底表':selectedSort()==='last_profit'?'归母净利润排序':selectedSort()==='years'?'观察年数排序':labels[key]+'降序';
 document.getElementById('rankYieldLabel').textContent=labels[key];
 document.getElementById('rankSummary').textContent=`${descriptions[key]}；σ为历史年度股息率的总体标准差，单位为百分点。排名仅针对当前筛选。各公司观察期不同，建议配合“完整20年”筛选；短历史不代表长期稳定。`;
 document.getElementById('rankBody').innerHTML=page.map((company,index)=>`<tr data-code="${company.code}" tabindex="0" class="${company.code===state.selected?'selected':''}" aria-label="查看${escapeHtml(company.name)}"><td class="mono muted">${start+index+1}</td><td class="company-cell"><strong>${escapeHtml(company.name)}</strong><div class="mono">${company.code} <span class="small">${company.market}</span></div></td><td class="num yield-cell">${percent(company[key])}<div class="small">${key==='yield_mean'?'TTM '+percent(company.ttm_yield):'均值 '+percent(company.yield_mean)}</div>${company.candidate&&!company.ready?'<div class="small">试算</div>':''}</td><td class="num mono" title="总体标准差，分母N；少于2个有效年度不列示">${number(company.yield_std)?format(company.yield_std):'—'}</td><td class="num mono">${company.required_years.length}<div class="small">有效 ${company.yield_count} 年</div></td><td class="num mono">${format(company.close)}<div class="small">${company.price_date||'—'}</div></td><td class="num mono ${company.last_profit<0?'negative':''}">${number(company.last_profit)?format(company.last_profit/1e8):'—'}</td><td>${spark(company)}</td><td>${statusTag(company)}</td></tr>`).join('');
 renderHeatmap(page);document.getElementById('empty').hidden=count>0;
 document.getElementById('pageInfo').textContent=count?`${start+1}—${Math.min(start+state.size,count)} / ${count.toLocaleString()}`:'0 / 0';
 document.getElementById('prev').disabled=state.page===0;document.getElementById('next').disabled=start+state.size>=count;
}
function renderHeatmap(page){
 if(mode!=='atlas')return;document.getElementById('heatLegend').hidden=false;
 const years=Array.from({length:20},(_,index)=>2006+index),header='<div class="heat-head"><span>公司 / 股息率</span>'+years.map(year=>`<span>${String(year).slice(2)}</span>`).join('')+'</div>';
 document.getElementById('heatmap').innerHTML=header+page.map(company=>{
  const records=new Map(company.years.map(year=>[year.year,year]));
  return `<div class="heat-row ${company.code===state.selected?'selected':''}" data-code="${company.code}" tabindex="0"><div class="heat-name" title="历史均值 ${percent(company.yield_mean)}；σ ${deviation(company.yield_std)}；有效 ${company.yield_count} 年">${escapeHtml(company.name)}<span>${company.code}　${percent(company[yieldKey()])} · ${company.yield_count}年</span></div>`+years.map(year=>{
   const record=records.get(year);let color='#334454',title=`${year}：不在受检期`;
   if(record){if(!record.cash_found){color='#b77846';title=`${year}：该数据源未检出现金分红`;}else{const intensity=number(record.yield)?Math.min(record.yield/12,1):.28;color=`hsl(160 42% ${19+intensity*40}%)`;title=`${year}：股息率 ${percent(record.yield)}；股价 ${format(record.close)}；归母利润 ${number(record.profit)?format(record.profit/1e8):'—'}亿元`;}}
   return `<div class="heat-cell" title="${escapeHtml(title)}" style="background:${color}"></div>`;
  }).join('')+'</div>';
 }).join('');
}
function chart(company,key,label,unit,color){
 if(key==='profit')return profitComparisonChart(company);
 const records=company.years,valid=records.map(year=>year[key]).filter(number),stats=company.history_stats[key];
 if(!valid.length)return `<section class="chart" data-series="${key}"><div class="chart-heading"><h3>${label}</h3></div><div class="chart-empty">无可绘制数据；未获取的值不补零，均值与标准差不列示。</div></section>`;
 const detailWidth=document.getElementById('detail').getBoundingClientRect().width-40;
 const chartWidth=mode==='reading'&&window.innerWidth>1150&&key!=='yield'&&state.perspective!=='dividend'?(detailWidth-40)/2:detailWidth;
 const width=Math.max(300,Math.min(740,chartWidth)),height=185,left=key==='cash_current'?65:51,right=15,top=13,bottom=29,plotWidth=width-left-right,plotHeight=height-top-bottom;
 const extent=valid.concat([stats.mean,stats.lower,stats.upper].filter(number));
 let low=Math.min(0,...extent),high=Math.max(0,...extent);if(high===low)high=low+1;
 const padding=(high-low)*.06;if(low<0)low-=padding;high+=padding;
 const scale=key==='profit'?1e8:1;
 const digits=key==='cash_current'?4:2;
 const point=(value,index)=>[left+(records.length===1?plotWidth/2:index/(records.length-1)*plotWidth),top+plotHeight-(value-low)/(high-low)*plotHeight];
 let path='',started=false;
 records.forEach((year,index)=>{if(!number(year[key])){started=false;return;}const [horizontal,vertical]=point(year[key],index);path+=(started?'L':'M')+horizontal.toFixed(2)+','+vertical.toFixed(2);started=true;});
 const grids=[0,.5,1].map(ratio=>{const vertical=top+plotHeight-ratio*plotHeight;return `<line class="gridline" x1="${left}" x2="${width-right}" y1="${vertical}" y2="${vertical}"/><text class="axis" x="${left-7}" y="${vertical+4}" text-anchor="end">${format((low+ratio*(high-low))/scale,key==='profit'?1:digits)}</text>`;}).join('');
 const indexes=[...new Set([0,Math.round((records.length-1)*.25),Math.round((records.length-1)*.5),Math.round((records.length-1)*.75),records.length-1])];
 const labels=indexes.map(index=>{const [horizontal]=point(low,index);return `<text class="axis" x="${horizontal}" y="${height-5}" text-anchor="middle">${records[index].year}</text>`;}).join('');
 const points=records.map((year,index)=>{if(!number(year[key]))return '';const [horizontal,vertical]=point(year[key],index);return `<circle cx="${horizontal}" cy="${vertical}" r="3" fill="${color}"><title>${year.year}年：${format(year[key]/scale,key==='profit'?3:4)}${unit}${key==='close'?'；日期 '+year.price_date:''}</title></circle>`;}).join('');
 const references=[['upper','均值 +1σ'],['lower','均值 −1σ'],['mean','历史均值']].filter(([reference])=>number(stats[reference]));
 const band=number(stats.std)?`<rect class="stat-band" x="${left}" y="${point(stats.upper,0)[1]}" width="${plotWidth}" height="${point(stats.lower,0)[1]-point(stats.upper,0)[1]}"/>`:'';
 const referenceLines=references.map(([reference,title])=>{const vertical=point(stats[reference],0)[1];return `<line class="stat-line stat-${reference}" data-reference="${reference}" data-value="${stats[reference]}" x1="${left}" x2="${width-right}" y1="${vertical}" y2="${vertical}"><title>${title}：${format(stats[reference]/scale,4)}${unit}</title></line>`;}).join('');
 const legend=[['mean','历史均值'],['upper','均值 +1σ'],['lower','均值 −1σ']].filter(([reference])=>number(stats[reference])).map(([reference,title])=>`<span><i class="stat-${reference}"></i>${title} <strong>${format(stats[reference]/scale,digits)}${unit}</strong></span>`).join('');
 const note=key==='cash_current'?'税前，统一至基准日送转股份口径，不使用股价':key==='yield'?'财年归属分红 / 对应年末价，事后口径':key==='close'?'未复权，标注实际价格日期':'合并报表归属于母公司股东，亿元';
 const deviationNote=number(stats.std)?`总体标准差 σ = ${format(stats.std/scale,digits)}${key==='yield'?' 个百分点':unit}${stats.std===0?'；三条参考线重合':''}`:'仅1个有效年度，不列标准差及上下界';
 return `<section class="chart" data-series="${key}"><div class="chart-heading"><h3>${label} <small>${unit}</small></h3><small>${note}</small></div><svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(company.name+label+'，含历史均值及正负一个总体标准差参考线')}">${grids}${band}${labels}${referenceLines}<path d="${path}" fill="none" stroke="${color}" stroke-width="2.1"/>${points}</svg><div class="stat-legend">${legend}</div><p class="stat-note">${stats.first_year}—${stats.last_year}，有效 ${stats.count} / ${records.length} 年；${deviationNote}。${stats.count<5?'观察期较短，不能据此认定长期稳定。':''}</p></section>`;
}
function apiSource(company,report,year){
 const params=new URLSearchParams({reportName:report,columns:'ALL',pageSize:'100',pageNumber:'1',filter:`(SECURITY_CODE="${company.code}")${year?`(REPORT_DATE>='${year}-01-01')(REPORT_DATE<='${year}-12-31')`:''}`});
 return 'https://datacenter-web.eastmoney.com/api/data/v1/get?'+params.toString();
}
function selectCompany(code){
 const company=byCode.get(code);if(!company)return;state.selected=code;
 history.replaceState(null,'','#'+code);
 const required=company.required_years.length,observations=required===20?'完整20个财年':required?`上市以来 ${required} 个财年`:'尚无完整受检财年';
 const titles=['历史平均股息率','股息率标准差 σ','TTM股息率','基准股价','2025归母净利润','2025财年股息率'];
 const values=[percent(company.yield_mean),number(company.yield_std)?format(company.yield_std):'—',percent(company.ttm_yield),format(company.close),number(company.last_profit)?format(company.last_profit/1e8):'—',percent(company.fiscal_yield)];
 const feet=[`各财年等权；有效 ${company.yield_count} / ${required} 年`,number(company.yield_std)?'单位：百分点；总体标准差':'少于2个有效年度，不列示',`税前每股分红 ${format(company.ttm_cash,4)} 元`,company.price_date||'未采集候选外行情','亿元，单源财务数据','2025财年分红 / 同一基准价'];
 const name=escapeHtml(company.name);
 const yearRows=company.years.map(year=>`<tr><td class="mono">${year.year}</td><td class="num mono">${format(year.close)}<div class="small">${year.price_date||'—'}${year.stale?' 沿用旧价':''}</div></td><td class="num mono ${year.profit<0?'negative':''}">${number(year.profit)?format(year.profit/1e8,3):'—'}</td><td class="num mono ${year.deduct_profit<0?'negative':''}">${number(year.deduct_profit)?format(year.deduct_profit/1e8,3):'—'}</td><td class="num mono" title="归属该财年的税前每股分红，换算到年末股份口径；不是原始派息简单相加">${format(year.cash,4)}</td><td class="num mono">${percent(year.yield)}</td><td class="source-links">${sourceLink(apiSource(company,'RPT_DMSK_FN_INCOME',year.year),'利润含扣非')}${sourceLink(apiSource(company,'RPT_SHAREBONUS_DET',year.year),'分红')}</td></tr>`).join('');
 const eventRows=company.events.slice().reverse().map(event=>`<tr class="${event.ex>=meta.ttm_begin?'event-ttm':''}"><td class="mono">${event.report}</td><td class="mono">${event.ex}</td><td class="num mono">${format(event.cash10,5)}${event.official_verification?'<div class="small">公告口径</div>':''}</td><td class="num mono">${format(event.bonus10,3)}</td><td class="num mono">${format(event.transfer10,3)}</td><td>${escapeHtml(event.plan||'—')}</td></tr>`).join('');
 const financeLast=company.years.find(year=>year.year===2025);
 const audit=company.candidate?`<p>新浪：${company.sina_check.matched_dates} / ${company.sina_check.expected_dates} 个除息日金额匹配；同花顺：${company.ths_check.matched_periods} / ${company.ths_check.expected_periods} 个报告期金额匹配。${company.check_source==='ths'?'同花顺只验证报告期金额，不独立验证除息日。':''}</p>`:'<p>此公司不属于当前结构化入选候选，未进入逐家公司第二来源核对，亦未采集其历史行情。不能将“未检出”解读为官方确认未分红。</p>';
 const differences=company.candidate?`<pre style="font-size:11px;white-space:pre-wrap;max-height:280px;overflow:auto">${escapeHtml(JSON.stringify({sina:company.sina_check.differences,ths:company.ths_check.differences,missing_prices:company.price_missing_years,missing_profits:company.profit_missing_years,split_conflicts:company.split_conflicts},null,2))}</pre>`:'';
 document.getElementById('detail').innerHTML=`<div class="detail-head"><div class="detail-title"><h2>${name}<span class="mono">${company.code}</span></h2><button id="printCompany" title="打印当前公司">打印</button></div><p class="detail-sub">${company.market}　上市日期 ${company.listed}　${escapeHtml(company.industry)}<br>${observations}；受检范围 ${required?company.start_year+'—2025':'无'}。${company.missing_years.length?'未检出年份：'+company.missing_years.join('、'):''}</p><div class="quality-line">${statusTag(company)}<span class="tag">${escapeHtml(company.check_status)}</span>${required<5?'<span class="tag warn">观察期较短</span>':''}</div></div><div class="metrics">${titles.map((title,index)=>`<div><div class="metric-label">${title}</div><div class="metric-value ${index===0?'up':''}">${values[index]}</div><div class="metric-foot">${feet[index]}</div></div>`).join('')}</div><div class="flag-list">${company.flags.map(flag=>escapeHtml(flag)).join('；')}</div><div class="detail-body">${chart(company,'yield','逐年股息率','%','var(--accent)')}${chart(company,'close','年末股价','元','var(--blue)')}${chart(company,'profit','年度归母净利润','亿元',mode==='atlas'?'#e5bf79':'#aa7640')}<p class="mini-note">“逐年股息率”是事后归属口径，不是当年已实现回报。原始派息记录见下方；鼠标停在图上圆点查看数值。${!company.candidate?'本公司未入选，仅展示已获得的财年利润及分红检出结果。':''}</p></div><div class="table-scroll"><table class="year-table"><thead><tr><th>财年</th><th class="num">年末价 / 元</th><th class="num">归母净利润 / 亿</th><th class="num">扣非归母 / 亿</th><th class="num">每股分红 / 元</th><th class="num">年度股息率</th><th>来源</th></tr></thead><tbody>${yearRows||'<tr><td colspan="7" class="empty">暂无完整受检财年。</td></tr>'}</tbody></table></div><details class="expand"><summary>原始现金分红事件（${company.events.length}笔；浅色行为TTM期间）</summary><p>派息、送股与转增均按每10股列示；这里不做股份口径调整。计划文案为数据源原文。</p><div class="table-scroll"><table><thead><tr><th>报告期</th><th>除权除息日</th><th class="num">派息 / 元</th><th class="num">送股</th><th class="num">转增</th><th>方案原文</th></tr></thead><tbody>${eventRows}</tbody></table></div></details><details class="expand"><summary>交叉核对详情与待核事项</summary>${audit}${differences}<p>财年利润采用当前数据库可得口径；2025年利润公告日期：${financeLast?.profit_notice||'未获取'}。</p></details><details class="expand" open><summary>可追溯来源</summary><div class="source-list">${sourceLink(apiSource(company,'RPT_SHAREBONUS_DET'),'东方财富分红原始接口')}${sourceLink('https://data.eastmoney.com/yjfp/detail/'+company.code+'.html','东方财富分红页面')}${sourceLink(company.price_source,'未复权历史行情接口')}${sourceLink('https://money.finance.sina.com.cn/corp/go.php/vISSUE_ShareBonus/stockid/'+company.code+'.phtml','新浪历史分红')}${sourceLink('https://basic.10jqka.com.cn/'+company.code+'/bonus.html','同花顺分红融资')}${sourceLink('https://www.cninfo.com.cn/new/disclosure/stock?stockCode='+company.code+'&orgId='+encodeURIComponent(company.cninfo_org||''),'巨潮公司公告')}</div><p>上市名单依据：${escapeHtml(company.master_source)}。点击来源需要联网；页面正文已离线内嵌。</p></details>`;
 document.getElementById('printCompany').addEventListener('click',()=>window.print());
 const zeroYears=company.confirmed_zero_years||[],unknownYears=company.missing_years.filter(year=>!zeroYears.includes(year));
 document.querySelector('#detail .detail-sub').innerHTML=`${escapeHtml(company.market)}　上市日期 ${company.listed}　${escapeHtml(company.industry)}<br>${observations}；受检范围 ${required?company.start_year+'—2025':'无'}。${zeroYears.length?'公告确认未派息：'+zeroYears.join('、')+'。':''}${unknownYears.length?'未检出、待核年份：'+unknownYears.join('、'):' '}`;
 document.querySelector('#detail .mini-note').append(' 均值为各有效财年的等权算术均值；σ采用分母N的总体标准差，缺失不补零。阴影及±1σ仅描述历史离散程度，不是置信区间、未来收益承诺或买卖信号；下界为负时如实保留。未复权价格均值可能受送转等股本变化影响，不能作为估值锚。');
 if(company.years.length){
  const footer=document.querySelector('#detail .year-table').createTFoot();
  footer.innerHTML=[['mean','历史均值'],['upper','均值 +1σ'],['lower','均值 −1σ']].map(([reference,label])=>`<tr data-statistic="${reference}"><th scope="row">${label}</th><td class="num mono">${format(company.history_stats.close[reference])}</td><td class="num mono">${number(company.history_stats.profit[reference])?format(company.history_stats.profit[reference]/1e8,3):'—'}</td><td class="num mono">${number(company.history_stats.deduct_profit[reference])?format(company.history_stats.deduct_profit[reference]/1e8,3):'—'}</td><td class="num mono">—</td><td class="num mono">${percent(company.history_stats.yield[reference])}</td><td class="small">${reference==='mean'?'各列有效年度等权':'总体标准差；N≥2'}</td></tr>`).join('');
 }
 if(company.official_verifications.length){
  const section=document.createElement('details');section.className='expand';section.open=true;
  section.innerHTML='<summary>公告复核及差异化分红口径</summary>'+company.official_verifications.map(item=>`<p style="margin:10px 0"><strong>${item.ex}：每10股 ${format(item.cash10,5)} 元。</strong>${escapeHtml(item.reason)} ${sourceLink(item.url,'公告PDF')}</p>`).join('')+'<p>原始接口数值未被改写，仍保存在原始缓存及JSON事件的cash10_source字段；计算优先使用已核实的普通流通股/中小股东公告口径。</p>';
  document.getElementById('detail').appendChild(section);
 }
 if(state.perspective==='dividend')renderDividendDetail(company);
 document.querySelectorAll('[data-code]').forEach(element=>element.classList.toggle('selected',element.dataset.code===code));
 updateQuickNavigation();
}
function exportCurrent(){
 if(state.perspective==='dividend'){exportDividendCurrent();return;}
 const rows=[['代码','公司','市场','上市日期','检查年数','TTM股息率%','2025财年分红/基准价%','基准股价元','实际价格日期','2025归母净利润元','是否候选','是否满足主榜数据条件','金额核对状态','未检出现金分红年份','提示','历史平均股息率%','股息率总体标准差百分点','均值减1标准差%','均值加1标准差%','有效股息率年数']];
 state.filtered.forEach(company=>rows.push([company.code,company.name,company.market,company.listed,company.required_years.length,company.ttm_yield,company.fiscal_yield,company.close,company.price_date,company.last_profit,company.candidate,company.ready,company.check_status,company.missing_years.join(';'),company.flags.join(';'),company.yield_mean,company.yield_std,company.yield_lower,company.yield_upper,company.yield_count]));
 const content='\uFEFF'+rows.map(row=>row.map(value=>'"'+String(value??'').replace(/"/g,'""')+'"').join(',')).join('\r\n');
 const url=URL.createObjectURL(new Blob([content],{type:'text/csv;charset=utf-8;'})),anchor=document.createElement('a');anchor.href=url;anchor.download='连续分红-当前筛选.csv';document.body.appendChild(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),2000);
}
document.getElementById('tabs').addEventListener('click',event=>{const button=event.target.closest('[data-tab]');if(!button)return;state.tab=button.dataset.tab;renderTabs();applyFilters();});
document.querySelector('.rank-panel').addEventListener('click',event=>{const row=event.target.closest('[data-code]');if(row)openCompanyFromRank(row.dataset.code);});
document.querySelector('.rank-panel').addEventListener('keydown',event=>{if(event.key==='Enter'||event.key===' '){const row=event.target.closest('[data-code]');if(row){event.preventDefault();openCompanyFromRank(row.dataset.code);}}});
let debounce;document.getElementById('search').addEventListener('input',()=>{clearTimeout(debounce);debounce=setTimeout(applyFilters,120);});
['history','sort'].forEach(identifier=>document.getElementById(identifier).addEventListener('change',applyFilters));
document.getElementById('prev').addEventListener('click',()=>{if(state.page>0){state.page--;renderRank();}});
document.getElementById('next').addEventListener('click',()=>{if((state.page+1)*state.size<state.filtered.length){state.page++;renderRank();}});
document.getElementById('reset').addEventListener('click',()=>{document.getElementById('search').value='';document.getElementById('history').value='0';setMarketSelection(undefined,false);closeMarketMenu();document.getElementById('sort').value=state.perspective==='dividend'?'cash_cuts':'yield_mean';document.getElementById('cashFilter').value='';state.tab='ready';renderTabs();applyFilters();});
document.getElementById('export').addEventListener('click',exportCurrent);
const requestedCode=location.hash.slice(1);renderTabs();applyFilters();if(byCode.has(requestedCode))selectCompany(requestedCode);
window.research={data,state,selectCompany,applyFilters,selectedMarkets,setMarketSelection};
if(summary.price_validation){
 const proof=document.createElement('p'),check=summary.price_validation;
 proof.textContent=`行情校验：${check.current_matched}家候选的基准价与腾讯价格接口比对一致；${check.current_independent_companies}家为东方财富与腾讯跨供应方，其他为腾讯不同接口。完整20年组核对${check.historical_years_compared}个年度价格点，其中${check.historical_independent_years}点属于跨供应方比对。当天除权除息的${check.current_monthly_instead_of_quote}家公司改用11月30日未复权月K价格，不拿调整后的昨日参考价冒充原始昨收。`;
 document.getElementById('auditGrid').after(proof);
}
