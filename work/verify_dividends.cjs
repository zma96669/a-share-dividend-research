const fs=require('fs');
const path=require('path');
const assert=require('assert/strict');
const {pathToFileURL}=require('url');
const {chromium}=require('playwright');

const root=__dirname,out=path.resolve(root,'../outputs'),screenshots=path.join(root,'verification');
fs.mkdirSync(screenshots,{recursive:true});

async function verify(){
 const browser=await chromium.launch({headless:true,executablePath:'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'});
 const results=[];
 try{
  for(const [mode,label,file] of [['table','表格版','连续分红研究-表格版.html'],['atlas','图谱版','连续分红研究-图谱版.html'],['reading','阅读版','连续分红研究-阅读版.html'],['standalone','独立派息版','派息稳定与增长.html']]){
   const context=await browser.newContext({viewport:{width:1440,height:1000},acceptDownloads:true});
   const page=await context.newPage(),errors=[],requests=[];
   page.on('pageerror',error=>errors.push(error.message));
   page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
   await page.route('**/*',route=>{if(route.request().url().startsWith('file:'))return route.continue();requests.push(route.request().url());return route.abort();});
   await page.goto(pathToFileURL(path.join(out,file)).href,{waitUntil:'load',timeout:60000});
   await page.waitForFunction(()=>window.research?.state.filtered.length===2231);
   if(mode==='standalone'){
    assert.equal(await page.evaluate(()=>research.state.perspective),'dividend');
    assert.equal(await page.locator('a[href$=".html"]').evaluateAll(anchors=>anchors.filter(anchor=>!/^https?:/i.test(anchor.getAttribute('href'))).length),0,'Standalone has no navigation dependency on other local HTML files');
    assert.equal(await page.evaluate(()=>research.state.selected),await page.evaluate(()=>research.state.filtered[0].code));
    assert.match(await page.title(),/派息稳定与增长/);
   }
   else await page.click('[data-perspective="dividend"]');
   assert.equal(await page.locator('#sort').inputValue(),'cash_cuts');
   assert.equal(await page.locator('#cashFilters').isVisible(),true);
   assert.equal(await page.locator('.chart[data-series="cash_current"]').count(),1);
   assert.equal(await page.locator('.chart[data-series="close"]').count(),0);
   assert.equal(await page.locator('.chart[data-series="yield"]').count(),0);
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1));
   const independent=await page.evaluate(()=>{
    const near=(first,second)=>first===null||second===null?first===second:Math.abs(first-second)<=Math.max(1e-9,Math.abs(second)*1e-10);
    return research.data.companies.filter(company=>company.candidate).every(company=>{
     const records=company.years,values=records.map(annual=>annual.cash_current),profile=company.dividend_profile;
     if(!profile.available)return company.split_conflicts.length>0;
     const rates=values.slice(1).map((value,index)=>Math.abs(value-values[index])<=Math.max(1e-8,1e-6*Math.max(Math.abs(value),Math.abs(values[index])))?0:(value/values[index]-1)*100);
     const cuts=rates.filter(rate=>rate<0);
     if(profile.comparisons!==rates.length||profile.count!==values.length)return false;
     if(company.cash_cuts!==(rates.length?cuts.length:null))return false;
     if(!near(company.cash_max_cut,rates.length?Math.max(0,...cuts.map(rate=>-rate)):null))return false;
     let streak=1;
     for(let index=rates.length-1;index>=0&&rates[index]>=0;index--)streak++;
     if(company.cash_noncut_streak!==streak)return false;
     const mean=values.reduce((sum,value)=>sum+value,0)/values.length;
     const deviation=values.length>=2?Math.sqrt(values.reduce((sum,value)=>sum+(value-mean)**2,0)/values.length):null;
     if(!near(company.cash_mean,mean)||!near(company.cash_std,deviation))return false;
     if(!near(company.cash_cv,deviation===null?null:deviation/mean*100))return false;
     const cagr=period=>values.length>period?((values.at(-1)/values.at(-1-period))**(1/period)-1)*100:null;
     if(!near(company.cash_cagr5,cagr(5))||!near(company.cash_cagr10,cagr(10)))return false;
     if(!near(company.cash_cagr,values.length>1?cagr(values.length-1):null))return false;
     return records.slice(1).every((annual,index)=>near(annual.cash_yoy,rates[index]));
    });
   });
   assert(independent,'Independent checks of all candidate dividend profiles');
   const sorts=await page.locator('#sort option').evaluateAll(options=>options.map(option=>option.value));
   assert.equal(sorts.length,8);
   for(const key of sorts){
    await page.selectOption('#sort',key);
    assert(await page.evaluate(sort=>{
     const ascending=['cash_cuts','cash_max_cut','cash_cv'].includes(sort);
     return research.state.filtered.every((company,index,all)=>{
      if(index===0)return true;
      const previous=all[index-1][sort],current=company[sort];
      if(current===null)return true;
      if(previous===null)return false;
      return ascending?previous<=current:previous>=current;
     });
    },key),'Sort '+key);
   }
   await page.selectOption('#sort','cash_cuts');
   await page.selectOption('#history','20');
   assert.equal(await page.evaluate(()=>research.state.filtered.length),158);
   await page.fill('#search','600036');
   await page.waitForFunction(()=>research.state.filtered.length===1);
   const row=mode==='atlas'?'.heat-row[data-code="600036"]':'#rankBody tr[data-code="600036"]';
   await page.locator(row).click();
   assert.equal(await page.locator('.year-table tbody tr').count(),20);
   assert.equal(await page.locator('.year-table tfoot tr').count(),3);
   assert.equal(await page.locator('.chart[data-series="cash_current"] [data-reference]').count(),3);
   const references=await page.locator('.chart[data-series="cash_current"] svg').evaluate(svg=>{
    const stats=research.data.companies.find(company=>company.code==='600036').history_stats.cash_current;
    return [...svg.querySelectorAll('[data-reference]')].every(line=>Number(line.dataset.value)===stats[line.dataset.reference]&&Number(line.getAttribute('y1'))<=svg.viewBox.baseVal.height-29);
   });
   assert(references);
   const priceIndependent=await page.evaluate(()=>{
    const company=research.data.companies.find(entry=>entry.code==='600036'),before=document.querySelector('#detail .metrics').textContent,originalClose=company.close;
    company.close=999999;
    research.selectCompany(company.code);
    const result=document.querySelector('#detail .metrics').textContent===before;
    company.close=originalClose;
    return result;
   });
   assert(priceIndependent,'Dividend metrics do not use stock price');
   const downloadPromise=page.waitForEvent('download');
   await page.click('#export');
   const download=await downloadPromise;
   assert.match(download.suggestedFilename(),/派息稳定与增长/);
   const csvPath=path.join(screenshots,`dividends-filtered-${mode}.csv`);
   await download.saveAs(csvPath);
   const csv=fs.readFileSync(csvPath,'utf8');
   assert.match(csv,/减派次数/);assert.match(csv,/每股派息标准差元/);assert.match(csv,/600036/);
   assert.equal(csv.trim().split(/\r?\n/).length,2);
   await page.click('[data-perspective="yield"]');
   assert.equal(await page.locator('#history').inputValue(),'20');
   assert.equal(await page.locator('#search').inputValue(),'600036');
   assert.equal(await page.locator('.chart[data-series="yield"]').count(),1);
   assert.equal(await page.locator('.chart[data-series="cash_current"]').count(),0);
   assert.equal(await page.locator('#cashFilters').isVisible(),false);
   await page.click('[data-perspective="dividend"]');
   assert.equal(await page.locator('#sort').inputValue(),'cash_cuts');
   await page.click('#reset');
   assert.equal(await page.evaluate(()=>research.state.filtered.length),2231);
   assert.equal(await page.evaluate(()=>research.state.perspective),'dividend');
   await page.selectOption('#cashFilter','no_cuts');
   assert(await page.evaluate(()=>research.state.filtered.length>0&&research.state.filtered.every(company=>company.cash_cuts===0&&company.dividend_profile.count>=5)));
   await page.selectOption('#cashFilter','growth5');
   assert(await page.evaluate(()=>research.state.filtered.length>0&&research.state.filtered.every(company=>company.cash_cagr5>0&&company.dividend_profile.count>=6)));
   await page.selectOption('#cashFilter','special');
   assert(await page.evaluate(()=>research.state.filtered.length>0&&research.state.filtered.every(company=>company.special_hint_years>0)));
   await page.evaluate(()=>research.selectCompany('603883'));
   assert.match(await page.locator('.dividend-evidence').innerText(),/0\.16|特别/);
   assert(await page.evaluate(()=>research.data.companies.find(company=>company.code==='603883').years.some(annual=>annual.year===2023&&annual.special_hint)));
   await page.click('#reset');
   await page.evaluate(()=>research.selectCompany(research.data.companies.find(company=>company.candidate&&company.dividend_profile.count===1).code));
   assert.equal(await page.locator('.chart[data-series="cash_current"] [data-reference]').count(),1);
   assert.match(await page.locator('#detail .metrics').innerText(),/减派次数\s*—/);
   await page.click('[data-tab="universe"]');
   assert.equal(await page.evaluate(()=>research.state.filtered.length),5580);
   await page.evaluate(()=>research.selectCompany('000858'));
   assert.equal(await page.locator('.chart[data-series="cash_current"] [data-reference]').count(),3);
   assert.equal(await page.locator('.chart[data-series="cash_current"] circle').count(),20);
   assert.match(await page.locator('.dividend-context').innerText(),/未入选连续分红主榜.*已有年度记录仍完整展示/);
   assert.match(await page.locator('.detail-sub').innerText(),/公告确认未派息：2007/);
   assert.doesNotMatch(await page.locator('.detail-sub').innerText(),/未检出.*2007/);
   const zeroRow=page.locator('.year-table tbody tr').filter({has:page.locator('td:first-child',{hasText:'2007'})});
   assert.match(await zeroRow.innerText(),/0\.0000.*公告确认未派息/s);
   assert.equal(await zeroRow.locator('a').filter({hasText:'未派息公告'}).count(),1);
   assert.match(await page.locator('#detail .metrics').innerText(),/减派次数\s*4 次/);
   assert.match(await page.locator('#detail .metrics').innerText(),/最大年度减派幅度\s*100\.00%/);
   assert.equal(await page.evaluate(()=>research.data.companies.find(company=>company.code==='000858').ready),false);
   assert.equal(await page.evaluate(()=>research.data.companies.find(company=>company.code==='000858').candidate),false);
   assert.equal(await page.evaluate(()=>research.state.filtered.length),5580);
   if(mode==='standalone'){
    await page.evaluate(()=>scrollTo(0,document.getElementById('detail').getBoundingClientRect().top+scrollY-18));
    await page.screenshot({path:path.join(out,'预览-五粮液数据恢复.png')});
   }
   await page.evaluate(()=>research.selectCompany('600004'));
   const partial=await page.evaluate(()=>research.data.companies.find(company=>company.code==='600004'));
   assert.equal(partial.dividend_profile.count,18);
   assert.equal(partial.dividend_profile.available,false);
   assert.equal(partial.cash_cuts,null);
   assert(partial.years.filter(annual=>[2021,2022].includes(annual.year)).every(annual=>annual.cash_current===null));
   assert.equal(await page.locator('.chart[data-series="cash_current"] circle').count(),18);
   assert.equal(await page.locator('.chart[data-series="cash_current"] [data-reference]').count(),3);
   assert.match(await page.locator('.dividend-context').innerText(),/已有 18 \/ 20 年/);
   assert.match(await page.locator('#detail .metrics').innerText(),/已知年度平均每股派息/);
   assert.doesNotMatch(await page.locator('#detail .metrics').innerText(),/减派次数\s*0/);
   const observedAll=await page.evaluate(()=>research.data.companies.every(company=>company.years.every(annual=>{
    if(annual.cash_zero_verification)return annual.cash_current===0&&!annual.cash_found;
    if(!annual.cash_found||company.split_conflicts.length)return annual.cash_current===null;
    const cash=company.events.filter(event=>event.year===annual.year).reduce((sum,event)=>sum+event.cash10/10/company.splits.filter(([date])=>event.ex<=date&&date<=research.data.meta.as_of).reduce((factor,[,value])=>factor*value,1),0);
    return Math.abs(cash-annual.cash_current)<1e-9;
   })));
   assert(observedAll,'All companies retain available observations; unconfirmed gaps never become zero');
   await page.click('[data-tab="pending"]');
   assert.equal(await page.evaluate(()=>research.state.filtered.length),0);
   assert.equal(await page.locator('#empty').isVisible(),true);
   await page.click('#reset');
   await page.selectOption('#history','20');
   await page.evaluate(()=>research.selectCompany('600036'));
   if(mode==='standalone'){
    await page.screenshot({path:path.join(out,'预览-派息稳定与增长.png')});
    await page.locator('#detail .detail-body').screenshot({path:path.join(out,'预览-派息图表.png')});
   }
   await page.screenshot({path:path.join(screenshots,`dividends-${mode}-desktop.png`),fullPage:true});
   await page.setViewportSize({width:375,height:812});
   await page.reload({waitUntil:'load',timeout:60000});
   await page.waitForFunction(()=>window.research?.state.filtered.length===2231);
   if(mode!=='standalone')await page.click('[data-perspective="dividend"]');
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'Mobile no overflow');
   await page.selectOption('#history','20');
   await page.evaluate(()=>research.selectCompany('600036'));
   assert.equal(await page.locator('.chart[data-series="cash_current"] [data-reference]').count(),3);
   await page.selectOption('#sort','cash_cagr10');
   assert.equal(await page.evaluate(()=>research.state.filtered.length),158);
   await page.screenshot({path:path.join(screenshots,`dividends-${mode}-mobile.png`),fullPage:true});
   assert.equal(errors.length,0,errors.join('\n'));
   assert.equal(requests.length,0,'No external network required');
   results.push({mode,label,passed:true,console_errors:errors,network_requests:requests,checks:['independent_all_candidate_profiles','eight_sort_directions_and_missing_last','full20_filter','search_selection','share_normalized_cash_chart_and_sigma','annual_table_and_summary','price_independence','csv_download','perspective_state_preservation','reset_current_perspective','three_dividend_conditions','special_dividend_evidence','one_year_not_zero_cuts','all_company_observations_independently_recomputed','wuliangye_20_rows_chart_statistics_without_main_rank_admission','official_zero_source_vs_unknown_gap','partial_company_18_rows_and_missing_not_zero','universe_and_pending_tabs','desktop_mobile_layout','standalone_initial_perspective','offline_no_network']});
   await context.close();
   console.log('PASS DIVIDENDS',label);
  }
 }finally{await browser.close();}
 fs.writeFileSync(path.join(root,'dividend_browser_validation.json'),JSON.stringify({passed:true,results},null,2));
}
verify().catch(error=>{console.error(error);process.exit(1);});
