const fs=require('fs');
const path=require('path');
const assert=require('assert/strict');
const {pathToFileURL}=require('url');
const {chromium}=require('playwright');

const out=path.resolve(__dirname,'../outputs');
const document=JSON.parse(fs.readFileSync(path.join(out,'完整数据.json'),'utf8'));
const income=JSON.parse(fs.readFileSync(path.join(__dirname,'income.json'),'utf8'));
const original=new Map(income.map(row=>[row.SECURITY_CODE+':'+row.REPORT_DATE.slice(0,4),row]));
assert.equal(original.size,income.length,'Unique annual source records');
let checked=0,negative=0;
for(const company of document.companies){
 const missing=[];
 for(const annual of company.years){
  const source=original.get(company.code+':'+annual.year)||{};
  for(const [key,field] of [['profit','PARENT_NETPROFIT'],['deduct_profit','DEDUCT_PARENT_NETPROFIT']]){
   const expected=typeof source[field]==='number'&&Number.isFinite(source[field])?source[field]:null;
   assert.equal(annual[key],expected,company.code+':'+annual.year+':'+field);
  }
  assert.equal(annual.profit_gap,annual.profit===null||annual.deduct_profit===null?null:annual.profit-annual.deduct_profit);
  if(annual.deduct_profit===null)missing.push(annual.year);
  if(annual.deduct_profit<0)negative++;
  checked++;
 }
 assert.deepEqual(company.deduct_profit_missing_years,missing);
}
assert.equal(checked,61137);
assert.equal(negative,12921);
assert.equal(document.meta.profit_comparison.deduct_missing,0);
assert.equal(document.meta.summary.candidates,2231);
assert.equal(document.meta.summary.ready,2231);
console.log('SOURCE MATCH',checked,'annual records;',negative,'deducted losses preserved');

function csvRows(text){
 const rows=[];let row=[],field='',quoted=false;
 for(let index=0;index<text.length;index++){
  const character=text[index];
  if(character==='"'){
   if(quoted&&text[index+1]==='"'){field+='"';index++;}else quoted=!quoted;
  }else if(character===','&&!quoted){row.push(field);field='';}
  else if(character==='\n'&&!quoted){row.push(field.replace(/\r$/,''));rows.push(row);row=[];field='';}
  else field+=character;
 }
 if(field||row.length){row.push(field);rows.push(row);}
 return rows;
}
for(const filename of ['入选候选逐年数据.csv','派息稳定与增长逐年.csv']){
 const [headers,...rows]=csvRows(fs.readFileSync(path.join(out,filename),'utf8').replace(/^\uFEFF/,''));
 const deductIndex=headers.indexOf('扣非归母净利润元'),gapIndex=headers.indexOf('归母减扣非差额元');
 assert(deductIndex>=0&&gapIndex>=0);
 assert.equal(rows.length,17507);
 for(const row of rows){
  const source=original.get(row[0]+':'+row[2]);
  assert.equal(Number(row[deductIndex]),source.DEDUCT_PARENT_NETPROFIT);
  assert.equal(Number(row[gapIndex]),source.PARENT_NETPROFIT-source.DEDUCT_PARENT_NETPROFIT);
 }
}

async function checkPlot(page,key){
 const result=await page.locator('.profit-comparison').evaluate((section,reference)=>{
  const company=research.data.companies.find(item=>item.code===research.state.selected),stats=company.history_stats[reference];
  const near=(first,second)=>Math.abs(first-second)<=Math.max(1e-9,Math.abs(second)*1e-12);
  const svg=section.querySelector('svg'),width=svg.viewBox.baseVal.width,height=svg.viewBox.baseVal.height;
  const extent=company.years.flatMap(annual=>[annual.profit,annual.deduct_profit]).filter(Number.isFinite).concat([stats.mean,stats.lower,stats.upper].filter(Number.isFinite));
  let low=Math.min(0,...extent),high=Math.max(0,...extent);if(high===low)high=low+1;
  const padding=(high-low)*.06;if(low<0)low-=padding;high+=padding;
  const top=13,plotHeight=height-13-29;
  const correctPoints=[...section.querySelectorAll('[data-profit-point]')].every(point=>{
   const annual=company.years.find(row=>row.year===Number(point.dataset.year)),value=annual[point.dataset.profitPoint];
   const vertical=point.tagName==='circle'?Number(point.getAttribute('cy')):Number(point.getAttribute('y'))+2.7;
   return Number(point.dataset.value)===value&&near(vertical,top+plotHeight-(value-low)/(high-low)*plotHeight);
  });
  const correctReferences=[...section.querySelectorAll('[data-reference]')].every(line=>Number(line.dataset.value)===stats[line.dataset.reference]&&near(Number(line.getAttribute('y1')),top+plotHeight-(stats[line.dataset.reference]-low)/(high-low)*plotHeight));
  return {correctPoints,correctReferences,reference:section.dataset.referenceSeries,paths:section.querySelectorAll('[data-profit-series]').length,points:section.querySelectorAll('[data-profit-point]').length,refs:section.querySelectorAll('[data-reference]').length,band:section.querySelectorAll('.stat-band').length};
 },key);
 assert(result.correctPoints,'Both lines use the same raw-value to Y coordinate mapping');
 assert(result.correctReferences,'Selected reference lines use the same axis');
 assert.equal(result.reference,key);assert.equal(result.paths,2);assert.equal(result.points,40);assert.equal(result.refs,3);assert.equal(result.band,1);
}

async function verify(){
 const browser=await chromium.launch({headless:true,executablePath:'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'});
 const results=[];
 try{
  for(const filename of ['派息稳定与增长.html','连续分红研究-表格版.html','连续分红研究-图谱版.html','连续分红研究-阅读版.html']){
   for(const viewport of [{width:1440,height:1000},{width:375,height:812}]){
    const context=await browser.newContext({viewport,deviceScaleFactor:1});
    const page=await context.newPage(),errors=[],requests=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/*',route=>{if(route.request().url().startsWith('file:'))return route.continue();requests.push(route.request().url());return route.abort();});
    await page.goto(pathToFileURL(path.join(out,filename)).href,{waitUntil:'load',timeout:60000});
    await page.waitForFunction(()=>window.research?.state.filtered.length>0);
    for(const perspective of ['yield','dividend']){
     await page.evaluate(value=>{research.setPerspective(value);research.selectCompany('600036');},perspective);
     const chart=page.locator('.profit-comparison');
     assert.match(await chart.innerText(),/归母净利润/);assert.match(await chart.innerText(),/扣非归母净利润/);
     await checkPlot(page,'profit');
     await page.selectOption('[data-profit-reference]','deduct_profit');
     await checkPlot(page,'deduct_profit');
     assert.equal(await page.locator('[data-profit-reference]').evaluate(element=>element===document.activeElement),true);
     const target=chart.locator('[data-profit-year="2025"]');
     await target.focus();
     assert.match(await chart.locator('.profit-readout').innerText(),/2025年：归母 1,501\.810亿元；扣非归母 1,500\.070亿元；差额（归母−扣非）1\.740亿元/);
     await target.press('Enter');
     await target.click();
     const table=await page.locator('.year-table').evaluate(table=>{
      const headers=[...table.tHead.rows[0].cells].map(cell=>cell.textContent),profit=headers.findIndex(value=>value.includes('归母净利润')),deduct=headers.findIndex(value=>value.includes('扣非'));
      const rows=[...table.tBodies[0].rows];
      const company=research.data.companies.find(item=>item.code==='600036');
      const display=value=>value===null?'—':(value/1e8).toLocaleString('zh-CN',{minimumFractionDigits:3,maximumFractionDigits:3});
      return profit>=0&&deduct===profit+1&&rows.every((row,index)=>row.cells[profit].textContent===display(company.years[index].profit)&&row.cells[deduct].textContent===display(company.years[index].deduct_profit))&&[...table.tFoot.rows].every((row,index)=>row.cells[deduct].textContent===display(company.history_stats.deduct_profit[['mean','upper','lower'][index]]));
     });
     assert(table,'Adjacent annual table fields and independent footer statistics');
     assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'No page-level horizontal overflow');
     const bounds=await chart.boundingBox();assert(bounds.width<=viewport.width,'Chart fits viewport');
     if(perspective==='dividend'){
      await page.evaluate(()=>window.scrollTo({top:document.querySelector('.profit-comparison').getBoundingClientRect().top+scrollY-30,behavior:'instant'}));
      await chart.screenshot({path:path.join(__dirname,'verification',`profit-${filename.includes('派息')?'standalone':filename.includes('表格')?'table':filename.includes('图谱')?'atlas':'reading'}-${viewport.width}.png`)});
     }
    }
    await page.evaluate(()=>research.selectCompany(research.data.companies.find(company=>company.required_years.length===1).code));
    assert.equal(await page.locator('.profit-comparison [data-reference]').count(),1);
    await page.selectOption('[data-profit-reference]','deduct_profit');
    assert.equal(await page.locator('.profit-comparison [data-reference]').count(),1);
    assert.equal(await page.locator('.profit-comparison .stat-band').count(),0);
    await page.evaluate(()=>research.selectCompany(research.data.companies.find(company=>company.required_years.length===0).code));
    assert.equal(await page.locator('.profit-comparison .chart-empty').count(),1);
    await page.evaluate(()=>research.selectCompany('000858'));
    assert.equal(await page.locator('.profit-comparison [data-profit-point="deduct_profit"]').count(),20,'Noncandidate profits retained');
    if(filename==='派息稳定与增长.html'&&viewport.width===1440){
     const fixtures=await page.evaluate(()=>{
      const original=research.data.companies.find(company=>company.code==='600036');
      const statistics=(rows,key)=>{
       const valid=rows.filter(row=>Number.isFinite(row[key])),values=valid.map(row=>row[key]);
       const mean=values.length?values.reduce((sum,value)=>sum+value,0)/values.length:null;
       const std=values.length>=2?Math.sqrt(values.reduce((sum,value)=>sum+(value-mean)**2,0)/values.length):null;
       return {count:values.length,mean,std,lower:std===null?null:mean-std,upper:std===null?null:mean+std,first_year:valid[0]?.year??null,last_year:valid.at(-1)?.year??null};
      };
      const draw=(profitValues,deductedValues,key)=>{
       const company=structuredClone(original);
       company.years=profitValues.map((value,index)=>({year:2021+index,profit:value,deduct_profit:deductedValues[index],profit_gap:value===null||deductedValues[index]===null?null:value-deductedValues[index]}));
       company.history_stats={profit:statistics(company.years,'profit'),deduct_profit:statistics(company.years,'deduct_profit')};
       const host=document.createElement('div');host.innerHTML=profitComparisonChart(company,key);return host;
      };
      const gaps=draw([1e8,null,3e8],[null,-2e8,0],'deduct_profit');
      const missing=draw([1e8,2e8],[null,null],'deduct_profit');
      const zero=draw([0,0],[0,0],'deduct_profit');
      return {
       path:gaps.querySelector('[data-profit-series="profit"]').getAttribute('d'),
       deductPoints:gaps.querySelectorAll('[data-profit-point="deduct_profit"]').length,
       negative:gaps.querySelector('[data-profit-point="deduct_profit"]').dataset.value,
       zero:[...gaps.querySelectorAll('[data-profit-point="deduct_profit"]')].at(-1).dataset.value,
       missingRefs:missing.querySelectorAll('[data-reference]').length,
       missingPaths:[...missing.querySelectorAll('[data-profit-series]')].map(element=>element.getAttribute('d')),
       missingLabel:missing.textContent,
       zeroFinite:!zero.innerHTML.includes('NaN')&&!zero.innerHTML.includes('Infinity'),
       zeroValues:[...zero.querySelectorAll('[data-reference]')].map(element=>Number(element.dataset.value))
      };
     });
     assert.equal((fixtures.path.match(/M/g)||[]).length,2,'Gaps create separate path segments');assert(!fixtures.path.includes('L'));
     assert.equal(fixtures.deductPoints,2);assert.equal(Number(fixtures.negative),-2e8);assert.equal(Number(fixtures.zero),0);
     assert.equal(fixtures.missingRefs,0);assert(fixtures.missingPaths[0].length>0);assert.equal(fixtures.missingPaths[1],'');
     assert.match(fixtures.missingLabel,/无有效年度/);assert(fixtures.zeroFinite);assert.deepEqual(fixtures.zeroValues,[0,0,0]);
    }
    assert.deepEqual(errors,[]);assert.deepEqual(requests,[],'Offline functionality makes no network requests');
    results.push({filename,width:viewport.width,perspectives:2,source_rows:checked,status:'passed'});
    console.log('PASS PROFITS',filename,viewport.width);
    await context.close();
   }
  }
 }finally{await browser.close();}
 fs.writeFileSync(path.join(__dirname,'profit_browser_validation.json'),JSON.stringify({generated_at:new Date().toISOString(),annual_source_rows:checked,negative_deduct_profit:negative,results},null,2));
}
verify().catch(error=>{console.error(error);process.exit(1);});
