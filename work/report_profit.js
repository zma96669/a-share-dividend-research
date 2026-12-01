function profitComparisonChart(company,referenceKey='profit'){
 const records=company.years,scale=1e8;
 const series=[{key:'profit',label:'归母净利润',color:mode==='atlas'?'#e5bf79':'#aa7640',dash:''},{key:'deduct_profit',label:'扣非归母净利润',color:mode==='atlas'?'#8bd2ed':'#2861a5',dash:'6 3'}];
 const selected=series.find(item=>item.key===referenceKey)||series[0],stats=company.history_stats[selected.key];
 const valid=records.flatMap(annual=>series.map(item=>annual[item.key]).filter(number));
 if(!valid.length)return '<section class="chart profit-comparison" data-series="profit"><div class="chart-heading"><h3>年度利润对比 <small>亿元</small></h3></div><div class="chart-empty">归母及扣非归母均无可绘制数据；缺失不补零，均值与标准差不列示。</div></section>';
 const detailWidth=document.getElementById('detail').getBoundingClientRect().width-40;
 const chartWidth=mode==='reading'&&window.innerWidth>1150&&state.perspective!=='dividend'?(detailWidth-40)/2:detailWidth;
 const width=Math.max(300,Math.min(740,chartWidth)),height=185,left=55,right=15,top=13,bottom=29,plotWidth=width-left-right,plotHeight=height-top-bottom;
 const extent=valid.concat([stats.mean,stats.lower,stats.upper].filter(number));
 let low=Math.min(0,...extent),high=Math.max(0,...extent);if(high===low)high=low+1;
 const padding=(high-low)*.06;if(low<0)low-=padding;high+=padding;
 const point=(value,index)=>[left+(records.length===1?plotWidth/2:index/(records.length-1)*plotWidth),top+plotHeight-(value-low)/(high-low)*plotHeight];
 const annualText=annual=>`${annual.year}年：归母 ${number(annual.profit)?format(annual.profit/scale,3)+'亿元':'未获取'}；扣非归母 ${number(annual.deduct_profit)?format(annual.deduct_profit/scale,3)+'亿元':'未获取'}；差额（归母−扣非）${number(annual.profit_gap)?format(annual.profit_gap/scale,3)+'亿元':'未获取'}`;
 const grids=[0,.5,1].map(ratio=>{const vertical=top+plotHeight-ratio*plotHeight;return `<line class="gridline" x1="${left}" x2="${width-right}" y1="${vertical}" y2="${vertical}"/><text class="axis" x="${left-7}" y="${vertical+4}" text-anchor="end">${format((low+ratio*(high-low))/scale,1)}</text>`;}).join('');
 const zeroLine=low<0?`<line class="gridline" x1="${left}" x2="${width-right}" y1="${point(0,0)[1]}" y2="${point(0,0)[1]}"/>`:'';
 const indexes=[...new Set([0,Math.round((records.length-1)*.25),Math.round((records.length-1)*.5),Math.round((records.length-1)*.75),records.length-1])];
 const labels=indexes.map(index=>`<text class="axis" x="${point(low,index)[0]}" y="${height-5}" text-anchor="middle">${records[index].year}</text>`).join('');
 const lines=series.map(item=>{
  let path='',started=false;
  const points=records.map((annual,index)=>{
   if(!number(annual[item.key])){started=false;return '';}
   const [horizontal,vertical]=point(annual[item.key],index);
   path+=(started?'L':'M')+horizontal.toFixed(2)+','+vertical.toFixed(2);started=true;
   const title=`<title>${escapeHtml(annualText(annual))}</title>`;
   return item.key==='profit'?`<circle data-profit-point="${item.key}" data-year="${annual.year}" data-value="${annual[item.key]}" cx="${horizontal}" cy="${vertical}" r="3" fill="${item.color}">${title}</circle>`:`<rect data-profit-point="${item.key}" data-year="${annual.year}" data-value="${annual[item.key]}" x="${horizontal-2.7}" y="${vertical-2.7}" width="5.4" height="5.4" fill="${item.color}">${title}</rect>`;
  }).join('');
  return `<path data-profit-series="${item.key}" d="${path}" fill="none" stroke="${item.color}" stroke-width="2.1" stroke-dasharray="${item.dash}"/>${points}`;
 }).join('');
 const band=number(stats.std)?`<rect class="stat-band" x="${left}" y="${point(stats.upper,0)[1]}" width="${plotWidth}" height="${point(stats.lower,0)[1]-point(stats.upper,0)[1]}"/>`:'';
 const references=[['mean','历史均值'],['upper','均值 +1σ'],['lower','均值 −1σ']].filter(([key])=>number(stats[key]));
 const referenceLines=references.map(([key,label])=>`<line class="stat-line stat-${key}" data-reference="${key}" data-value="${stats[key]}" x1="${left}" x2="${width-right}" y1="${point(stats[key],0)[1]}" y2="${point(stats[key],0)[1]}"><title>${selected.label}${label}：${format(stats[key]/scale,3)}亿元</title></line>`).join('');
 const referenceLegend=references.map(([key,label])=>`<span><i class="stat-${key}"></i>${label} <strong>${format(stats[key]/scale)}亿元</strong></span>`).join('');
 const targets=records.map((annual,index)=>{
  const horizontal=point(low,index)[0],previous=index?point(low,index-1)[0]:left,next=index<records.length-1?point(low,index+1)[0]:width-right;
  const start=index?(previous+horizontal)/2:left,end=index<records.length-1?(horizontal+next)/2:width-right;
  return `<rect class="profit-hit" data-profit-year="${annual.year}" data-readout="${escapeHtml(annualText(annual))}" x="${start}" y="${top}" width="${end-start}" height="${plotHeight}" fill="transparent" tabindex="0" role="button" aria-label="${escapeHtml(annualText(annual))}"><title>${escapeHtml(annualText(annual))}</title></rect>`;
 }).join('');
 const legend=series.map(item=>`<span><i style="border-color:${item.color};border-top-style:${item.dash?'dashed':'solid'}"></i>${item.label}<small> ${company.history_stats[item.key].count}/${records.length}年</small></span>`).join('');
 const deviationNote=number(stats.std)?`总体标准差 σ = ${format(stats.std/scale)}亿元${stats.std===0?'；三条参考线重合':''}`:stats.count?'仅1个有效年度，不列标准差及上下界':'无有效年度，不列均值、标准差及上下界';
 return `<section class="chart profit-comparison" data-series="profit" data-reference-series="${selected.key}"><div class="chart-heading"><h3>年度利润对比 <small>亿元 · 同一纵轴</small></h3><label class="profit-reference">参考线 <select data-profit-reference aria-label="利润图参考线口径">${series.map(item=>`<option value="${item.key}" ${item.key===selected.key?'selected':''}>${item.label}</option>`).join('')}</select></label></div><div class="profit-legend">${legend}</div><svg viewBox="0 0 ${width} ${height}" role="group" aria-label="${escapeHtml(company.name+'年度归母净利润与扣非归母净利润对比，同一亿元纵轴，参考线：'+selected.label)}">${grids}${zeroLine}${band}${labels}${referenceLines}${lines}${targets}</svg><p class="profit-readout" aria-live="polite">指向、点按年份或用Tab查看两项利润及差额。</p><div class="stat-legend">${referenceLegend}</div><p class="stat-note">参考线：${selected.label}；${stats.first_year??'—'}—${stats.last_year??'—'}，有效 ${stats.count} / ${records.length} 年；${deviationNote}。各序列独立统计；单源财务数据，缺失不补零，亏损保留。</p></section>`;
}

document.getElementById('detail').addEventListener('change',event=>{
 const selector=event.target.closest('[data-profit-reference]');if(!selector)return;
 const company=byCode.get(state.selected);if(!company)return;
 selector.closest('.profit-comparison').outerHTML=profitComparisonChart(company,selector.value);
 document.querySelector('[data-profit-reference]')?.focus({preventScroll:true});
});
for(const eventType of ['pointerover','focusin','click','keydown'])document.getElementById('detail').addEventListener(eventType,event=>{
 const target=event.target.closest('[data-profit-year]');if(!target)return;
 if(eventType==='keydown'&&!['Enter',' '].includes(event.key))return;
 if(eventType==='keydown')event.preventDefault();
 target.closest('.profit-comparison').querySelector('.profit-readout').textContent=target.dataset.readout;
});
