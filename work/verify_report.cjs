const fs=require('fs');
const path=require('path');
const assert=require('assert/strict');
const {pathToFileURL}=require('url');
const {chromium}=require('playwright');

const root=__dirname;
const out=path.resolve(root,'../outputs');
const screenshots=path.join(root,'verification');
fs.mkdirSync(screenshots,{recursive:true});

async function verify(){
 const browser=await chromium.launch({headless:true,executablePath:'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'});
 const results=[];
 try{
  for(const [mode,label] of [['table','表格版'],['atlas','图谱版'],['reading','阅读版']]){
   const context=await browser.newContext({viewport:{width:1440,height:1000},deviceScaleFactor:1,acceptDownloads:true});
   const page=await context.newPage();
   const errors=[];
   const networkRequests=[];
   page.on('pageerror',error=>errors.push(error.message));
   page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
   await page.route('**/*',route=>{if(route.request().url().startsWith('file:'))return route.continue();networkRequests.push(route.request().url());return route.abort();});
   const file=path.join(out,`连续分红研究-${label}.html`);
   const started=Date.now();
   await page.goto(pathToFileURL(file).href,{waitUntil:'load',timeout:60000});
   await page.waitForFunction(()=>window.research?.state.filtered.length>0,{timeout:30000});
   assert.equal(await page.evaluate(()=>research.state.filtered.length),2231);
   assert.equal(await page.locator('#sort').inputValue(),'yield_mean');
   assert(await page.evaluate(()=>research.state.filtered.every((company,index,all)=>index===0||all[index-1].yield_mean>=company.yield_mean)));
   assert.match(await page.locator('#rankHeading').innerText(),/历史平均股息率/);
   const statisticsValid=await page.evaluate(()=>research.data.companies.every(company=>Object.entries(company.history_stats).every(([key,stats])=>{
    const values=company.years.map(year=>year[key]).filter(value=>typeof value==='number'&&Number.isFinite(value));
    if(stats.count!==values.length)return false;
    if(!values.length)return stats.mean===null&&stats.std===null&&stats.lower===null&&stats.upper===null;
    const mean=values.reduce((sum,value)=>sum+value,0)/values.length;
    const near=(first,second)=>Math.abs(first-second)<=Math.max(1e-10,Math.abs(second)*1e-12);
    if(!near(stats.mean,mean))return false;
    if(values.length===1)return stats.std===null&&stats.lower===null&&stats.upper===null;
    const deviation=Math.sqrt(values.reduce((sum,value)=>sum+(value-mean)**2,0)/values.length);
    return near(stats.std,deviation)&&near(stats.lower,mean-deviation)&&near(stats.upper,mean+deviation);
   })));
   assert(statisticsValid,'Independent arithmetic check for all company statistics');
   await page.selectOption('#sort','ttm_yield');
   assert(await page.evaluate(()=>research.state.filtered.every((company,index,all)=>index===0||all[index-1].ttm_yield>=company.ttm_yield)));
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'Desktop horizontal overflow '+mode);
   await page.selectOption('#history','20');
   assert.equal(await page.evaluate(()=>research.state.filtered.length),158);
   await page.selectOption('#sort','fiscal_yield');
   assert(await page.evaluate(()=>research.state.filtered.every((company,index,all)=>index===0||all[index-1].fiscal_yield>=company.fiscal_yield)));
   await page.fill('#search','600036');
   await page.waitForFunction(()=>research.state.filtered.length===1);
   const row=mode==='atlas'?'.heat-row[data-code="600036"]':'#rankBody tr[data-code="600036"]';
   await page.locator(row).click();
   assert.match(await page.locator('#detail').innerText(),/招商银行/);
   assert.equal(await page.locator('.year-table tbody tr').count(),20);
   assert.equal(await page.locator('.year-table tfoot tr').count(),3);
   for(const key of ['yield','close','profit']){
    const chart=page.locator(`.chart[data-series="${key}"]`);
    assert.equal(await chart.locator('[data-reference]').count(),3);
    assert.equal(await chart.locator('.stat-band').count(),1);
    assert.match(await chart.locator('.stat-note').innerText(),/有效 20 \/ 20 年/);
    const referencesCorrect=await chart.locator('svg').evaluate((svg,series)=>{
     const stats=research.data.companies.find(company=>company.code==='600036').history_stats[series];
     return [...svg.querySelectorAll('[data-reference]')].every(line=>Number(line.dataset.value)===stats[line.dataset.reference]&&Number(line.getAttribute('y1'))>=0&&Number(line.getAttribute('y1'))<=svg.viewBox.baseVal.height-29);
    },key);
    assert(referencesCorrect,'Reference values and plotting bounds '+key);
   }
   const downloadPromise=page.waitForEvent('download');
   await page.click('#export');
   const download=await downloadPromise;
   await download.saveAs(path.join(screenshots,`filtered-${mode}.csv`));
   const csv=fs.readFileSync(path.join(screenshots,`filtered-${mode}.csv`),'utf8');
   assert(csv.includes('600036'));
   assert(csv.includes('历史平均股息率%')&&csv.includes('股息率总体标准差百分点')&&csv.includes('有效股息率年数'));
   assert.equal(csv.trim().split(/\r?\n/).length,2);
   await page.click('#reset');
   assert.equal(await page.locator('#sort').inputValue(),'yield_mean');
   await page.click('[data-tab="pending"]');
   assert.equal(await page.evaluate(()=>research.state.filtered.length),0);
   assert.equal(await page.locator('#empty').isVisible(),true);
   await page.click('[data-tab="universe"]');
   assert.equal(await page.evaluate(()=>research.state.filtered.length),5580);
   await page.evaluate(()=>research.selectCompany('600900'));
   const corrected=await page.evaluate(()=>research.data.companies.find(company=>company.code==='600900').events.find(event=>event.ex==='2016-07-19').cash10);
   assert.equal(corrected,4);
   assert.match(await page.locator('#detail').innerText(),/公告复核及差异化分红口径/);
   await page.evaluate(()=>research.selectCompany(research.data.companies.find(company=>company.candidate&&company.yield_count===1).code));
   assert.equal(await page.locator('.chart[data-series="yield"] [data-reference]').count(),1);
   assert.equal(await page.locator('.chart[data-series="yield"] .stat-band').count(),0);
   assert.match(await page.locator('.chart[data-series="yield"] .stat-note').innerText(),/仅1个有效年度/);
   await page.evaluate(()=>research.selectCompany(research.data.companies.find(company=>company.required_years.length===0).code));
   assert.equal(await page.locator('#detail [data-reference]').count(),0);
   assert.equal(await page.locator('#detail .chart-empty').count(),3);
   const negativeCode=await page.evaluate(()=>research.data.companies.find(company=>company.yield_lower<0)?.code);
   assert(negativeCode,'Dataset contains a negative statistical lower bound');
   await page.evaluate(code=>research.selectCompany(code),negativeCode);
   assert(Number(await page.locator('.chart[data-series="yield"] [data-reference="lower"]').getAttribute('data-value'))<0);
   const negativeVisible=await page.locator('.chart[data-series="yield"] svg').evaluate(svg=>Number(svg.querySelector('[data-reference="lower"]').getAttribute('y1'))<=svg.viewBox.baseVal.height-29);
   assert(negativeVisible,'Negative lower bound is visible, not clipped to zero');
   await page.evaluate(()=>{
    const company=research.data.companies.find(entry=>entry.code==='600036'),original={...company};
    company.years=company.years.slice(0,2).map(year=>({...year,yield:3}));
    company.history_stats={...company.history_stats,yield:{count:2,first_year:2006,last_year:2007,mean:3,std:0,lower:3,upper:3}};
    research.selectCompany(company.code);
    Object.assign(company,original);
   });
   assert.equal(await page.locator('.chart[data-series="yield"] [data-reference]').count(),3);
   assert.match(await page.locator('.chart[data-series="yield"] .stat-note').innerText(),/三条参考线重合/);
   await page.click('#reset');
   await page.evaluate(()=>research.selectCompany(research.state.filtered[0].code));
   await page.screenshot({path:path.join(out,`预览-${label}.png`)});
   await page.screenshot({path:path.join(screenshots,`${mode}-desktop-full.png`),fullPage:true});
   const desktopDuration=Date.now()-started;
   await page.setViewportSize({width:375,height:812});
   await page.reload({waitUntil:'load',timeout:60000});
   await page.waitForFunction(()=>window.research?.state.filtered.length===2231);
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'Mobile horizontal overflow '+mode);
   assert.equal(await page.locator('#history').isVisible(),true);
   await page.selectOption('#history','20');
   assert.equal(await page.evaluate(()=>research.state.filtered.length),158);
   await page.evaluate(()=>research.selectCompany('600036'));
   await page.screenshot({path:path.join(screenshots,`${mode}-mobile-full.png`),fullPage:true});
   assert.equal(errors.length,0,errors.join('\n'));
   assert.equal(networkRequests.length,0,'Report should remain self-contained and offline');
   results.push({mode,label,desktop_ms:desktopDuration,console_errors:errors,network_requests:networkRequests,checks:['initial_count','default_mean_sort','all_company_statistics_independent_check','descending_ttm','full_20_year_filter','descending_fiscal_yield','search','company_selection','annual_rows','chart_mean_and_sigma_lines','statistics_table_footer','csv_statistics_export','reset_mean_sort','zero_pending_empty_state','full_universe','official_correction','one_year_no_sigma','empty_series_no_statistics','negative_lower_bound_not_clipped','constant_series_overlapping_lines','desktop_layout','mobile_layout','mobile_filter','offline_self_contained']});
   await context.close();
   console.log('PASS',label,desktopDuration+'ms');
  }
 }finally{await browser.close();}
 fs.writeFileSync(path.join(root,'browser_validation.json'),JSON.stringify({passed:true,results},null,2));
}
verify().catch(error=>{console.error(error);process.exit(1);});
