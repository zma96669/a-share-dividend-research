const dividendSorts=[
 ['cash_cuts','减派次数（少 → 多）'],
 ['cash_max_cut','最大年度减派幅度（小 → 大）'],
 ['cash_cagr5','5年派息CAGR（高 → 低）'],
 ['cash_cagr10','10年派息CAGR（高 → 低）'],
 ['cash_cagr','全观察期派息CAGR（高 → 低）'],
 ['cash_cv','派息相对波动CV（小 → 大）'],
 ['cash_noncut_streak','截至2025连续未减派年数（长 → 短）'],
 ['cash_mean','平均每股派息金额（高 → 低，非收益率）']
];
const yieldPresentation={options:document.getElementById('sort').innerHTML,head:document.querySelector('#rankTable thead').innerHTML,legend:document.getElementById('heatLegend').innerHTML,notice:document.getElementById('notice').innerHTML};
const perspectiveSorts={yield:'yield_mean',dividend:'cash_cuts'};
const cashAmount=value=>number(value)?format(value,4)+' 元':'—';
const cashMetric=(company,key)=>!number(company[key])?'—':key==='cash_cuts'?format(company[key],0)+' 次':key==='cash_noncut_streak'?format(company[key],0)+' 年':key==='cash_mean'?cashAmount(company[key]):percent(company[key]);

function passesDividendFilters(company){
 const filter=document.getElementById('cashFilter').value;
 if(filter==='no_cuts')return company.dividend_profile.available&&company.dividend_profile.count>=5&&company.cash_cuts===0;
 if(filter==='growth5')return number(company.cash_cagr5)&&company.cash_cagr5>0;
 if(filter==='special')return company.special_hint_years>0;
 return true;
}

function setPerspective(perspective){
 if(!['yield','dividend'].includes(perspective))return;
 perspectiveSorts[state.perspective]=selectedSort();
 state.perspective=perspective;
 document.title=perspective==='dividend'?'派息稳定与增长 · 离线完整版':'A股连续分红全市场研究';
 document.body.classList.toggle('perspective-dividend',perspective==='dividend');
 document.getElementById('cashFilters').hidden=perspective!=='dividend';
 document.querySelectorAll('#perspectives [data-perspective]').forEach(button=>{
  button.classList.toggle('active',button.dataset.perspective===perspective);
  button.setAttribute('aria-pressed',String(button.dataset.perspective===perspective));
 });
 document.querySelector('label[for="sort"]').textContent=perspective==='dividend'?'排序指标（方向见选项）':'排序口径（降序）';
 document.getElementById('sort').innerHTML=perspective==='dividend'?dividendSorts.map(([key,label])=>`<option value="${key}">${label}</option>`).join(''):yieldPresentation.options;
 document.getElementById('sort').value=perspectiveSorts[perspective];
 document.querySelector('#rankTable thead').innerHTML=perspective==='dividend'?'<tr><th>排名</th><th>公司</th><th class="num" id="rankYieldLabel">减派次数</th><th class="num">最大减派</th><th class="num">5年CAGR</th><th class="num">波动CV</th><th class="num">有效年数</th><th>派息走势</th><th>核对状态</th></tr>':yieldPresentation.head;
 document.getElementById('heatLegend').innerHTML=perspective==='dividend'?'<span><i style="background:#287d68"></i>增派</span><span><i style="background:#66839a"></i>持平 / 起点</span><span><i style="background:#ae6b36"></i>减派</span><span><i style="background:#334454"></i>未统计 / 不在检查期</span>':yieldPresentation.legend;
 document.getElementById('perspectiveNote').textContent=perspective==='dividend'?'只研究派息金额：统一送转股份口径，比较减派、增长和相对波动；不使用股价，不提供自动买卖信号或可持续性评分。':'股息率同时受分红和股价影响；可切换至派息视角，单独观察分红金额的变化。';
 document.getElementById('notice').innerHTML=perspective==='dividend'?`派息截点与股份口径基准：<strong>${meta.as_of}</strong>。按归属财年合并税前现金分红，换算至同一送转股份口径；不依赖股价。<strong>未穷尽配股、缩股及复杂重组，也未完成逐条公告审计。</strong> <a href="#dividendMethod">查看派息口径</a>`:yieldPresentation.notice;
 applyFilters();
 if(state.selected)selectCompany(state.selected);
}

function renderDividendRank(){
 const count=state.filtered.length,start=state.page*state.size,page=state.filtered.slice(start,start+state.size),sort=selectedSort();
 const label=dividendSorts.find(([key])=>key===sort)?.[1]||'派息稳定与增长';
 document.getElementById('resultCount').textContent=`${count.toLocaleString()} 家`;
 document.getElementById('rankHeading').textContent=state.tab==='universe'?'派息研究 · 全市场底表':label;
 document.getElementById('rankYieldLabel').textContent=label.split('（')[0];
 document.getElementById('rankSummary').textContent='不使用股价；每股派息统一换算至2026-11-30送转股份口径。缺失排末位，少于2年不列减派次数与波动；同值优先较长观察期。5年CAGR需要2020—2025共6个年度，10年需要2015—2025共11个年度。不同年限不要直接等同；建议先选“完整20年”。';
 document.getElementById('rankBody').innerHTML=page.map((company,index)=>`<tr data-code="${company.code}" tabindex="0" class="${company.code===state.selected?'selected':''}" aria-label="查看${escapeHtml(company.name)}"><td class="mono muted">${start+index+1}</td><td class="company-cell"><strong>${escapeHtml(company.name)}</strong><div class="mono">${company.code} <span class="small">${company.market}</span></div>${company.special_hint_years?'<span class="cash-rank-extra">含特别／一次性分红线索</span>':''}</td><td class="num yield-cell">${cashMetric(company,sort)}<span class="cash-rank-extra">${company.dividend_profile.comparisons} 次同比比较</span></td><td class="num mono">${percent(company.cash_max_cut)}</td><td class="num mono">${percent(company.cash_cagr5)}</td><td class="num mono" title="总体标准差÷均值，数值越大表示相对离散程度越大；低波动不等于更安全">${percent(company.cash_cv)}</td><td class="num mono">${company.dividend_profile.count}<span class="cash-rank-extra">受检 ${company.required_years.length} 年</span></td><td>${spark(company,'cash_current')}</td><td>${statusTag(company)}</td></tr>`).join('');
 renderDividendHeatmap(page);
 document.getElementById('empty').hidden=count>0;
 document.getElementById('pageInfo').textContent=count?`${start+1}—${Math.min(start+state.size,count)} / ${count.toLocaleString()}`:'0 / 0';
 document.getElementById('prev').disabled=state.page===0;
 document.getElementById('next').disabled=start+state.size>=count;
}

function renderDividendHeatmap(page){
 if(mode!=='atlas')return;
 document.getElementById('heatLegend').hidden=false;
 const years=Array.from({length:20},(_,index)=>2006+index);
 const header='<div class="heat-head"><span>公司 / 派息变化</span>'+years.map(year=>`<span>${String(year).slice(2)}</span>`).join('')+'</div>';
 document.getElementById('heatmap').innerHTML=header+page.map(company=>{
  const annuals=new Map(company.years.map(annual=>[annual.year,annual]));
  const cells=years.map(year=>{
   const annual=annuals.get(year),valid=annual&&number(annual.cash_current);
   const direction=valid?(annual.cash_direction||'起点'):null;
   const color=direction==='减派'?'#ae6b36':direction==='增派'?'#287d68':valid?'#66839a':'#334454';
   const title=valid?`${year}：每股派息 ${cashAmount(annual.cash_current)}；${direction}；同比 ${percent(annual.cash_yoy)}${annual.special_hint?'；含特别／一次性线索':''}`:`${year}：未统计或不在检查期，不补零`;
   return `<div class="heat-cell" title="${escapeHtml(title)}" style="background:${color}"></div>`;
  }).join('');
  return `<div class="heat-row ${company.code===state.selected?'selected':''}" data-code="${company.code}" tabindex="0"><div class="heat-name" title="${escapeHtml(company.name)}">${escapeHtml(company.name)}<span>${company.code}　${cashMetric(company,selectedSort())}</span></div>${cells}</div>`;
 }).join('');
}

function renderDividendDetail(company){
 const profile=company.dividend_profile,stats=company.history_stats.cash_current;
 const items=[
  ['减派次数',number(company.cash_cuts)?format(company.cash_cuts,0)+' 次':'—',profile.available?`${profile.comparisons} 次相邻财年比较`:'全期数据不完整，不输出全期减派次数'],
  ['最大年度减派幅度',percent(company.cash_max_cut),'相对上年减少的比例，非股价回撤'],
  ['5年派息CAGR',percent(company.cash_cagr5),'2020→2025，需要6个年度'],
  ['10年派息CAGR',percent(company.cash_cagr10),'2015→2025，需要11个年度'],
  ['派息相对波动 CV',percent(company.cash_cv),'总体标准差 / 正均值'],
  ['截至2025连续未减派',number(company.cash_noncut_streak)?format(company.cash_noncut_streak,0)+' 年':'—','含起点年；只有1年不能证明稳定'],
  [profile.available?'平均每股派息':'已知年度平均每股派息',cashAmount(company.cash_mean),`基准日送转股份口径，有效 ${profile.count} 年${profile.available?'':'，不是完整观察期均值'}`],
  ['每股派息标准差',cashAmount(company.cash_std),'至少2年；单位为元，不是百分点'],
  ['全观察期派息CAGR',percent(company.cash_cagr),profile.count?`${stats.first_year}→${stats.last_year}，${Math.max(0,profile.count-1)}个年度间隔`:'暂无有效区间']
 ];
 const visibleItems=company.candidate?items:[['年度数据覆盖',`${profile.count} / ${company.required_years.length} 年`,`含公告确认零派息 ${(company.confirmed_zero_years||[]).length} 年；不是连续分红年数`],...items.filter(([,value])=>value!=='—')];
 document.querySelector('#detail .metrics').innerHTML=visibleItems.map(([label,value,note])=>`<div><div class="metric-label">${label}</div><div class="metric-value">${value}</div><div class="metric-foot">${note}</div></div>`).join('');
 const context=document.createElement('section');context.className='dividend-context';
 context.innerHTML=`<p><strong>派息稳定与增长 · 不使用股价</strong></p><p>税前每股派息统一至 ${meta.as_of} 送转股份口径。${company.candidate?'':'<strong>本公司未入选连续分红主榜，但已有年度记录仍完整展示；除单独链接的公告外，金额尚未进入候选跨源核对。</strong>'}</p><p>${profile.available?`统计覆盖 ${profile.count} 个财年，${profile.comparisons} 次同比比较；包含已核实的零派息年度，不等于连续派息 ${profile.count} 年。${profile.count<5?'观察期少于5年，不能据此认定长期稳定。':''}`:`已有 ${profile.count} / ${company.required_years.length} 年可用金额；缺失或股本冲突不补零，图表断开，不输出全期减派、CV和全期CAGR；5/10年增长仅在各自区间完整时计算。`}</p>`;
 document.querySelector('#detail .metrics').before(context);
 document.querySelector('#detail .detail-body').innerHTML=chart(company,'cash_current','逐年每股现金派息','元','var(--accent)')+chart(company,'profit','年度归母净利润','亿元',mode==='atlas'?'#e5bf79':'#aa7640')+'<p class="mini-note">均值与±1σ描述历史派息金额的离散程度，不是预测或买卖线。持续增长也会提高标准差，请同时看增长方向。CV为相对波动指标，不是安全评级；不同公司的每股面额、股份结构不同，名义派息金额不能直接替代收益率。特别／一次性分红计入总额，未做未经核实的剔除。</p>';
 const table=document.querySelector('#detail .year-table');
 const rows=company.years.map((annual,index)=>`<tr><td class="mono">${annual.year}</td><td class="num mono">${format(annual.cash_current,4)}${annual.cash_zero_verification?'<div class="small">公告确认未派息</div>':''}</td><td class="num mono">${percent(annual.cash_yoy)}</td><td class="cash-direction ${annual.cash_direction==='减派'?'cash-cut':annual.cash_direction==='增派'?'cash-growth':''}">${annual.cash_direction||(!number(annual.cash_current)?annual.cash_found?'股份口径待核':'未检出，待核':index===0?'起点年':'前一年缺失，未比较')}</td><td class="num mono ${annual.profit<0?'negative':''}">${number(annual.profit)?format(annual.profit/1e8,3):'—'}</td><td class="num mono ${annual.deduct_profit<0?'negative':''}">${number(annual.deduct_profit)?format(annual.deduct_profit/1e8,3):'—'}</td><td>${annual.special_hint?'特别／一次性线索':'—'}</td><td class="source-links">${sourceLink(apiSource(company,'RPT_SHAREBONUS_DET',annual.year),'分红')}${sourceLink(apiSource(company,'RPT_DMSK_FN_INCOME',annual.year),'利润含扣非')}${sourceLink(annual.cash_zero_verification?.url,'未派息公告')}</td></tr>`).join('');
 const footer=company.years.length?'<tfoot>'+[['mean','历史均值'],['upper','均值 +1σ'],['lower','均值 −1σ']].map(([key,label])=>`<tr><th scope="row">${label}</th><td class="num mono">${format(stats[key],4)}</td><td>—</td><td>—</td><td class="num mono">${number(company.history_stats.profit[key])?format(company.history_stats.profit[key]/1e8,3):'—'}</td><td class="num mono">${number(company.history_stats.deduct_profit[key])?format(company.history_stats.deduct_profit[key]/1e8,3):'—'}</td><td colspan="2" class="small">各列分别计算，缺失不补零</td></tr>`).join('')+'</tfoot>':'';
 table.innerHTML='<thead><tr><th>财年</th><th class="num">每股派息 / 元¹</th><th class="num">同比变化</th><th>变化方向</th><th class="num">归母净利润 / 亿</th><th class="num">扣非归母 / 亿</th><th>特别派息线索²</th><th>来源</th></tr></thead><tbody>'+ (rows||'<tr><td colspan="8" class="empty">暂无完整受检财年。</td></tr>')+'</tbody>'+footer;
 const evidence=document.createElement('section');evidence.className='dividend-evidence';
 const specials=company.events.filter(event=>event.special_hint&&company.required_years.includes(event.year));
 evidence.innerHTML='<h3>口径与证据边界</h3><p>¹ 金额统一至基准日送转股份口径；不自动处理配股、缩股及复杂重组。归属财年分红可能在下一年实施，不能当作当年已知的回测收入。</p><p>² 线索来自现有方案文字和已核实公告理由，未穷尽所有特别分红。没有线索不等于没有特别分红；平台方案可能把基础和特别分红合写。</p>'+ (specials.length?specials.map(event=>`<p><strong>${event.year}财年 / 除息 ${event.ex}</strong>：${escapeHtml(event.official_verification?.reason||event.plan||'方案文字提示')} ${sourceLink(event.official_verification?.url,'公告PDF')}</p>`).join(''):'<p>当前文本未识别明确的特别／一次性派息线索；尚未对全部公告逐条排查。</p>')+'<p><strong>尚不能判断派息可持续性：</strong>现金分红总额、股利支付率、经营现金流、资本开支和债务尚未完成统一采集及复核，因此不填造数据，也不输出可持续性评分。归母净利润图仅供对照，不构成现金覆盖率。</p>';
 table.closest('.table-scroll').after(evidence);
 const confirmations=company.years.filter(annual=>annual.cash_zero_verification);
 if(confirmations.length)evidence.insertAdjacentHTML('afterbegin','<h3>已核实的未派息年度</h3>'+confirmations.map(annual=>`<p><strong>${annual.year}财年：0元。</strong>${escapeHtml(annual.cash_zero_verification.reason)} ${sourceLink(annual.cash_zero_verification.url,'公告PDF（第'+annual.cash_zero_verification.page+'页）')}</p>`).join(''));
}

function exportDividendCurrent(){
 const rows=[['代码','公司','市场','有效金额年度数_含公告确认零派息','同比比较次数','减派次数','最大年度减派幅度%','截至2025连续未减派年数','2020至2025五年CAGR%','2015至2025十年CAGR%','全观察期CAGR%','派息CV%','每股派息均值元_20261130送转股份','每股派息标准差元','特别一次性线索年数_未穷尽','是否满足主榜数据条件','分红核对状态']];
 state.filtered.forEach(company=>rows.push([company.code,company.name,company.market,company.dividend_profile.count,company.dividend_profile.comparisons,company.cash_cuts,company.cash_max_cut,company.cash_noncut_streak,company.cash_cagr5,company.cash_cagr10,company.cash_cagr,company.cash_cv,company.cash_mean,company.cash_std,company.special_hint_years,company.ready,company.check_status]));
 const content='\uFEFF'+rows.map(row=>row.map(value=>'"'+String(value??'').replace(/"/g,'""')+'"').join(',')).join('\r\n');
 const url=URL.createObjectURL(new Blob([content],{type:'text/csv;charset=utf-8;'}));
 const anchor=document.createElement('a');anchor.href=url;anchor.download='派息稳定与增长-当前筛选.csv';document.body.appendChild(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),2000);
}

document.getElementById('perspectives').addEventListener('click',event=>{const button=event.target.closest('[data-perspective]');if(button)setPerspective(button.dataset.perspective);});
document.getElementById('cashFilter').addEventListener('change',applyFilters);
window.research.setPerspective=setPerspective;
if(document.body.dataset.initialPerspective==='dividend'){
 setPerspective('dividend');
 if(!requestedCode&&state.filtered.length)selectCompany(state.filtered[0].code);
}
