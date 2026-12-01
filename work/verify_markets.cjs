const fs=require('fs');
const path=require('path');
const assert=require('assert/strict');
const {pathToFileURL}=require('url');
const {chromium}=require('playwright');

const outputs=path.resolve(__dirname,'../outputs');
const screenshots=path.join(__dirname,'verification');
fs.mkdirSync(screenshots,{recursive:true});
const markets=['上海主板','上海科创板','深圳主板','深圳创业板','北京交易所'];
const variants=[['table','连续分红研究-表格版.html'],['atlas','连续分红研究-图谱版.html'],['reading','连续分红研究-阅读版.html'],['standalone','派息稳定与增长.html']];

async function assertExpected(page,selected,scope='ready',minimum=0){
 const valid=await page.evaluate(({selected,scope,minimum})=>{
  const expected=research.data.companies.filter(company=>(scope==='universe'||company.ready)&&selected.includes(company.market)&&company.required_years.length>=minimum).map(company=>company.code).sort();
  const actual=research.state.filtered.map(company=>company.code).sort();
  return JSON.stringify(expected)===JSON.stringify(actual);
 },{selected,scope,minimum});
 assert(valid,'Market union must intersect correctly with other filters');
 assert.deepEqual(await page.evaluate(()=>research.selectedMarkets()),markets.filter(market=>selected.includes(market)));
}

async function verify(){
 const browser=await chromium.launch({headless:true,executablePath:'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'});
 const results=[];
 try{
  for(const [mode,file] of variants){
   for(const [size,width,height] of [['desktop',1440,1000],['mobile',375,812]]){
    const context=await browser.newContext({viewport:{width,height},acceptDownloads:true,reducedMotion:'reduce'});
    const page=await context.newPage(),errors=[],requests=[];
    page.on('pageerror',error=>errors.push(error.message));
    page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
    await page.route('**/*',route=>{
     if(route.request().url().startsWith('file:'))return route.continue();
     requests.push(route.request().url());return route.abort();
    });
    await page.goto(pathToFileURL(path.join(outputs,file)).href,{waitUntil:'load',timeout:60000});
    await page.waitForFunction(()=>window.research?.selectedMarkets&&research.state.filtered.length===2231);
    await assertExpected(page,markets);
    assert.equal(await page.locator('#marketSummary').innerText(),'沪深北全部');
    assert((await page.locator('#market').boundingBox()).width>=120,'Filter button remains usable on narrow screens');
    await page.click('#market');
    assert.equal(await page.locator('#market').getAttribute('aria-expanded'),'true');
    const menu=await page.locator('#marketOptions').boundingBox();
    assert(menu.x>=0&&menu.x+menu.width<=width&&menu.y>=0&&menu.y+menu.height<=height,'Dropdown fits viewport');
    await page.click('#clearMarkets');
    await assertExpected(page,[]);
    assert.equal(await page.locator('#empty').isVisible(),true);
    assert.equal(await page.locator('#marketSummary').innerText(),'未选择市场');
    await page.locator('input[name="markets"][value="上海主板"]').check();
    await assertExpected(page,['上海主板']);
    assert.equal(await page.locator('#marketSummary').innerText(),'上海主板');
    await page.locator('input[name="markets"][value="深圳主板"]').check();
    await assertExpected(page,['上海主板','深圳主板']);
    assert.equal(await page.locator('#marketSummary').innerText(),'已选 2 个市场');
    assert.equal(await page.locator('#marketOptions').isVisible(),true,'Checking an option does not close dropdown');
    assert.match(await page.locator('#market').getAttribute('title'),/上海主板、深圳主板/);
    if(mode==='standalone')await page.screenshot({path:path.join(outputs,`预览-市场多选${size==='mobile'?'-手机':''}.png`)});
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#marketOptions').isVisible(),false);
    assert.equal(await page.evaluate(()=>document.activeElement.id),'market');
    await page.selectOption('#history','20');
    await assertExpected(page,['上海主板','深圳主板'],'ready',20);
    const nextPerspective=await page.evaluate(()=>research.state.perspective==='yield'?'dividend':'yield');
    await page.click(`[data-perspective="${nextPerspective}"]`);
    await assertExpected(page,['上海主板','深圳主板'],'ready',20);
    await page.click('[data-tab="universe"]');
    await assertExpected(page,['上海主板','深圳主板'],'universe',20);
    await page.selectOption('#history','0');
    await page.fill('#search','600036');
    await page.waitForFunction(()=>research.state.filtered.length===1);
    assert.equal(await page.evaluate(()=>research.state.filtered[0].code),'600036');
    await page.fill('#search','300001');
    await page.waitForFunction(()=>research.state.filtered.length===0);
    await page.fill('#search','');
    await page.waitForFunction(()=>research.state.filtered.length>1);
    const expectedCodes=await page.evaluate(()=>research.state.filtered.map(company=>company.code));
    const downloadPromise=page.waitForEvent('download');
    await page.click('#export');
    const download=await downloadPromise;
    const csvPath=path.join(screenshots,`markets-${mode}-${size}.csv`);
    await download.saveAs(csvPath);
    const lines=fs.readFileSync(csvPath,'utf8').trim().split(/\r?\n/).slice(1);
    const rows=lines.map(line=>[...line.matchAll(/"((?:""|[^"])*)"/g)].map(match=>match[1].replace(/""/g,'"')));
    assert.deepEqual(rows.map(row=>row[0]),expectedCodes,'Export contains exactly the filtered rows');
    assert(rows.every(row=>['上海主板','深圳主板'].includes(row[2])),'Export contains no unselected markets');
    await page.click('#reset');
    await assertExpected(page,markets);
    const combinations=await page.evaluate(()=>{
     const choices=[...document.querySelectorAll('input[name="markets"]')].map(choice=>choice.value);
     for(let mask=0;mask<2**choices.length;mask++){
      const selected=choices.filter((value,index)=>mask&(1<<index));
      research.setMarketSelection(selected);
      const expected=research.data.companies.filter(company=>company.ready&&selected.includes(company.market)).map(company=>company.code).sort();
      const actual=research.state.filtered.map(company=>company.code).sort();
      if(JSON.stringify(expected)!==JSON.stringify(actual))return false;
     }
     return true;
    });
    assert(combinations,'All 32 market subsets match independent filtering');
    await page.click('#reset');
    await page.locator('#market').focus();
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.evaluate(()=>document.activeElement.value),'上海主板');
    await page.keyboard.press('Space');
    await assertExpected(page,markets.slice(1));
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.evaluate(()=>document.activeElement.value),'上海科创板');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#marketOptions').isVisible(),false);
    await page.click('#market');
    await page.click('#selectAllMarkets');
    await assertExpected(page,markets);
    await page.locator('#clearMarkets').focus();
    await page.keyboard.press('Tab');
    assert.equal(await page.locator('#marketOptions').isVisible(),false,'Tab outside closes picker');
    await page.click('#market');
    await page.click('#search');
    assert.equal(await page.locator('#marketOptions').isVisible(),false,'Outside click closes picker');
    await page.click('#market');
    await page.evaluate(()=>scrollTo(0,scrollY+40));
    await page.waitForFunction(()=>document.getElementById('marketOptions').hidden);
    await page.click('#market');
    await page.setViewportSize({width:width-10,height});
    await page.waitForFunction(()=>document.getElementById('marketOptions').hidden);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'No horizontal overflow');
    await page.emulateMedia({media:'print'});
    assert.equal(await page.locator('#marketPicker').isVisible(),false);
    assert.deepEqual(errors,[]);
    assert.deepEqual(requests,[]);
    results.push({mode,size,passed:true,combinations:32,checks:['default_all','empty_is_zero_results','checkbox_multi_select_union','visible_selection_summary','year_scope_search_intersection','perspective_preserves_selection','export_exact_filtered_rows','reset_all','all_32_subsets','keyboard_space_arrows_escape_tab','outside_click_scroll_resize_close','viewport_bounds','print_hidden','offline_no_errors']});
    console.log('PASS MARKET MULTISELECT',mode,size);
    await context.close();
   }
  }
 }finally{await browser.close();}
 fs.writeFileSync(path.join(__dirname,'market_browser_validation.json'),JSON.stringify({passed:true,results},null,2));
}
verify().catch(error=>{console.error(error);process.exit(1);});
