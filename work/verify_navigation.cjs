const fs=require('fs');
const path=require('path');
const assert=require('assert/strict');
const {pathToFileURL}=require('url');
const {chromium}=require('playwright');

const outputs=path.resolve(__dirname,'../outputs');
const screenshots=path.join(__dirname,'verification');
fs.mkdirSync(screenshots,{recursive:true});
const variants=[['table','连续分红研究-表格版.html'],['atlas','连续分红研究-图谱版.html'],['reading','连续分红研究-阅读版.html'],['standalone','派息稳定与增长.html']];
const sizes=[['desktop',1440,1000],['stacked',1000,850],['mobile',375,812]];

async function settle(page){
 await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
}

async function clickNavigation(page,selector){
 if(await page.locator('#navigationActions').isHidden())await page.click('#toggleNavigation');
 await page.click(selector);
}

async function assertCompactNavigation(page,width,height,mode,size){
 const dock=page.locator('.navigation-dock');
 const collapsed=await dock.boundingBox();
 assert(collapsed.y>=0&&collapsed.y<16&&collapsed.width<=60&&collapsed.height<=34,'Small top-edge entry');
 assert(collapsed.width*collapsed.height<width*height*.01,'Collapsed navigation covers less than 1% of the viewport');
 assert.equal(await page.locator('#navigationActions').isVisible(),false);
 assert.equal(await page.locator('#navigationContext').evaluate(element=>element.getBoundingClientRect().height),1,'No redundant company information row');
 assert.equal(await page.evaluate(()=>getComputedStyle(document.body).paddingBottom),'0px','No artificial bottom whitespace');
 await page.click('#toggleNavigation');
 assert.equal(await page.locator('#toggleNavigation').getAttribute('aria-expanded'),'true');
 const expanded=await dock.boundingBox();
 assert(expanded.height<=44&&expanded.width<300,'Expanded navigation remains one compact row');
 assert(expanded.width*expanded.height<width*height*.05,'Expanded navigation covers less than 5% of the viewport');
 if(mode==='standalone')await page.screenshot({path:path.join(screenshots,`navigation-expanded-${size}.png`)});
 await page.evaluate(()=>scrollTo(0,300));
 await settle(page);
 assert.equal(await page.locator('#navigationActions').isVisible(),false,'Downward page scrolling collapses navigation');
 await page.evaluate(()=>scrollTo(0,220));
 await settle(page);
 assert.equal(await page.locator('#navigationActions').isVisible(),true,'Upward page scrolling reveals navigation');
 const area=mode==='atlas'?'.rank-panel .heatmap':'.rank-panel .table-scroll';
 await page.locator(area).evaluate(element=>{element.scrollTop=80;});
 await settle(page);
 await page.locator(area).evaluate(element=>{element.scrollTop=200;});
 await settle(page);
 assert.equal(await page.locator('#navigationActions').isVisible(),false,'Nested downward scrolling collapses navigation');
 await page.locator(area).evaluate(element=>{element.scrollTop=100;});
 await settle(page);
 assert.equal(await page.locator('#navigationActions').isVisible(),true,'Nested upward scrolling reveals navigation');
 await page.locator('#openQuickSearch').focus();
 await page.keyboard.press('Tab');
 await page.evaluate(()=>scrollTo(0,450));
 await settle(page);
 assert.equal(await page.locator('#navigationActions').isVisible(),true,'Keyboard navigation is never auto-hidden');
 await page.keyboard.press('Escape');
 assert.equal(await page.locator('#navigationActions').isVisible(),false,'Escape collapses navigation');
 assert.equal(await page.evaluate(()=>document.activeElement.id),'toggleNavigation');
 await page.keyboard.press('Enter');
 assert.equal(await page.locator('#navigationActions').isVisible(),true,'Keyboard can expand navigation');
 await page.keyboard.press('Tab');
 assert.equal(await page.evaluate(()=>document.activeElement.id),'openQuickSearch');
 await page.keyboard.press('Escape');
 await page.evaluate(()=>{
  document.activeElement.blur();
  document.querySelectorAll('.rank-panel .table-scroll,.rank-panel .heatmap').forEach(element=>{element.scrollTop=0;});
  scrollTo(0,0);
 });
 await settle(page);
 if(await page.locator('#navigationActions').isVisible())await page.click('#toggleNavigation');
}

async function assertDetailPosition(page,code){
 await page.waitForFunction(expected=>research.state.selected===expected&&document.activeElement.id==='detail',code);
 await settle(page);
 const position=await page.locator('#detail').boundingBox();
 assert(position.y>=0&&position.y<40,`Detail header not visible: ${position.y}`);
 assert.equal(await page.evaluate(()=>location.hash),'#'+code);
 assert.match(await page.locator('#detail').getAttribute('aria-label'),new RegExp(code));
}

async function verify(){
 const browser=await chromium.launch({headless:true,executablePath:'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'});
 const results=[];
 try{
  for(const [mode,filename] of variants){
   for(const [size,width,height] of sizes){
    const context=await browser.newContext({viewport:{width,height},reducedMotion:'reduce'});
    const page=await context.newPage();
    const errors=[];
    const requests=[];
    page.on('pageerror',error=>errors.push(error.message));
    page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
    await page.route('**/*',route=>{
     if(route.request().url().startsWith('file:'))return route.continue();
     requests.push(route.request().url());return route.abort();
    });
    await page.goto(pathToFileURL(path.join(outputs,filename)).href,{waitUntil:'load',timeout:60000});
    await page.waitForFunction(()=>window.research?.navigation&&research.state.filtered.length===2231);
    assert.equal(await page.evaluate(()=>scrollY),0,'Initial render must not jump');
    await assertCompactNavigation(page,width,height,mode,size);
    await page.evaluate(()=>research.selectCompany('600036'));
    await settle(page);
    assert.equal(await page.evaluate(()=>scrollY),0,'Programmatic selection must not jump');
    await page.evaluate(()=>{
     document.getElementById('history').value='5';
     research.setMarketSelection(['上海主板'],false);
     research.applyFilters();
     document.getElementById('next').click();
    });
    assert.equal(await page.evaluate(()=>scrollY),0,'Filter setup must not jump');
    const before=await page.evaluate(()=>{
     const panel=document.querySelector('.rank-panel');
     scrollTo(0,scrollY+panel.getBoundingClientRect().top-30);
     const areas=[...panel.querySelectorAll('.table-scroll,.heatmap')];
     areas.forEach(element=>{element.scrollTop=180;element.scrollLeft=80;});
     const bounds=panel.getBoundingClientRect();
     const row=[...panel.querySelectorAll('[data-code]')].find(element=>{
      const rectangle=element.getBoundingClientRect();
      const x=Math.max(bounds.left+140,rectangle.left+140),y=rectangle.top+rectangle.height/2;
      return rectangle.height>0&&rectangle.top>Math.max(bounds.top+150,170)&&rectangle.bottom<innerHeight-170&&document.elementFromPoint(x,y)?.closest('[data-code]')===element;
     });
     if(!row)throw Error('No visible ranking row');
     const rectangle=row.getBoundingClientRect();
     return {code:row.dataset.code,top:scrollY,page:research.state.page,areas:areas.map(element=>({top:element.scrollTop,left:element.scrollLeft})),x:Math.max(bounds.left+140,rectangle.left+140),y:rectangle.top+rectangle.height/2};
    });
    const hit=await page.evaluate(point=>document.elementFromPoint(point.x,point.y)?.closest('[data-code]')?.dataset.code,before);
    assert.equal(hit,before.code,`${mode} ${size}: ranking hit target`);
    await page.mouse.click(before.x,before.y);
    await assertDetailPosition(page,before.code);
    await page.evaluate(()=>scrollTo(0,scrollY+1600));
    const dock=await page.locator('.navigation-dock').boundingBox();
    assert(dock.y>0&&dock.y+dock.height<=height,'Dock remains in viewport');
    await clickNavigation(page,'#backToTop');
    await page.waitForFunction(()=>scrollY===0);
    assert.equal(await page.evaluate(()=>research.state.selected),before.code);
    await clickNavigation(page,'#goToDetail');
    await assertDetailPosition(page,before.code);
    await clickNavigation(page,'#returnToRank');
    await settle(page);
    const restored=await page.evaluate(()=>({top:scrollY,page:research.state.page,code:document.activeElement.dataset.code,areas:[...document.querySelectorAll('.rank-panel .table-scroll,.rank-panel .heatmap')].map(element=>({top:element.scrollTop,left:element.scrollLeft}))}));
    assert(Math.abs(restored.top-before.top)<=1,'Restore document scroll position');
    assert.equal(restored.page,before.page,'Restore pagination');
    assert.equal(restored.code,before.code,'Restore row keyboard focus');
    assert.deepEqual(restored.areas,before.areas,'Restore nested scroll positions');
    assert.equal(await page.locator('#history').inputValue(),'5');
    assert.deepEqual(await page.evaluate(()=>research.selectedMarkets()),['上海主板']);
    await page.keyboard.press('Enter');
    await assertDetailPosition(page,before.code);
    await page.evaluate(()=>{
     document.getElementById('search').value='603565';
     research.applyFilters();
    });
    await clickNavigation(page,'#returnToRank');
    await settle(page);
    const fallback=await page.locator('.rank-panel').boundingBox();
    assert(Math.abs(fallback.y-18)<=1,'Changed filters invalidate old return coordinates');
    await clickNavigation(page,'#openQuickSearch');
    assert.equal(await page.locator('#quickSearchDialog').evaluate(element=>element.open),true);
    assert.equal(await page.locator('#quickSearch').inputValue(),'603565');
    await page.fill('#quickSearch','600036');
    await page.waitForFunction(()=>document.querySelectorAll('[data-quick-code]').length===1);
    if(mode==='standalone')await page.screenshot({path:path.join(screenshots,`navigation-search-${size}.png`)});
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.evaluate(()=>document.activeElement.dataset.quickCode),'600036');
    await page.keyboard.press('Enter');
    await assertDetailPosition(page,'600036');
    assert.equal(await page.locator('#quickSearchDialog').evaluate(element=>element.open),false);
    assert.equal(await page.locator('#search').inputValue(),'603565','Quick search keeps list query');
    assert.equal(await page.evaluate(()=>research.state.filtered.length),1);
    assert.equal(await page.evaluate(()=>research.state.filtered[0].code),'603565');
    assert.equal(await page.locator('#history').inputValue(),'5');
    assert.deepEqual(await page.evaluate(()=>research.selectedMarkets()),['上海主板']);
    await clickNavigation(page,'#openQuickSearch');
    await page.fill('#quickSearch','no-such-company-zz');
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#quickSearchDialog').evaluate(element=>element.open),true,'Empty search does not navigate');
    await page.keyboard.press('Escape');
    await page.waitForFunction(()=>!document.getElementById('quickSearchDialog').open);
    assert.equal(await page.locator('#quickSearchDialog').evaluate(element=>element.open),false);
    assert.equal(await page.evaluate(()=>document.activeElement.id),'openQuickSearch');
    await page.keyboard.press('/');
    assert.equal(await page.locator('#quickSearchDialog').evaluate(element=>element.open),true);
    await page.click('#goToFilters');
    await settle(page);
    assert.equal(await page.evaluate(()=>document.activeElement.id),'search');
    assert(Math.abs((await page.locator('.filters').boundingBox()).y-18)<=1);
    await clickNavigation(page,'#goToDetail');
    await assertDetailPosition(page,'600036');
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'No document overflow');
    if(mode==='standalone')await page.screenshot({path:path.join(screenshots,`navigation-detail-${size}.png`)});
    if(mode==='standalone'&&size==='desktop'){
     await page.emulateMedia({reducedMotion:'no-preference'});
     await clickNavigation(page,'#backToTop');
     await page.waitForFunction(()=>scrollY===0);
     await clickNavigation(page,'#goToDetail');
     await page.waitForFunction(()=>{
      const position=document.getElementById('detail').getBoundingClientRect();
      return position.top>=0&&position.top<40&&document.activeElement.id==='detail';
     });
     await page.emulateMedia({reducedMotion:'reduce'});
     await page.evaluate(()=>{
      document.getElementById('search').value='';research.applyFilters();
      research.navigation.openCompanyFromRank(research.state.filtered[0].code);
     });
     await settle(page);
     await page.setViewportSize({width:width-20,height});
     await clickNavigation(page,'#returnToRank');
     await settle(page);
     assert(Math.abs((await page.locator('.rank-panel').boundingBox()).y-18)<=1,'Viewport change invalidates return coordinates');
     console.log('PASS NAVIGATION smooth scrolling and resized viewport');
    }
    await page.emulateMedia({media:'print'});
    assert.equal(await page.locator('.navigation-dock').isVisible(),false,'No dock in print output');
    assert.deepEqual(errors,[]);
    assert.deepEqual(requests,[],'Standalone navigation requires no network');
    results.push({mode,size,passed:true,checks:['compact_top_entry_under_1_percent_area','single_row_expanded_under_5_percent_area','no_company_row_or_bottom_whitespace','page_and_nested_direction_auto_collapse_reveal','keyboard_focus_not_auto_hidden','manual_toggle_escape_keyboard','initial_and_programmatic_no_scroll','rank_click_detail_anchor','row_keyboard_navigation','top_and_current_detail','return_window_nested_scroll_page_filters_focus','filter_change_invalidates_return_point','global_search_keeps_list_context','dialog_focus_keyboard_empty_escape','search_shortcut_and_filter_anchor','print_hidden','no_horizontal_overflow','offline_no_errors']});
    console.log('PASS NAVIGATION',mode,size);
    await context.close();
   }
  }
  const zoomed=await browser.newContext({viewport:{width:925,height:370},deviceScaleFactor:2,reducedMotion:'reduce'});
  const page=await zoomed.newPage();
  await page.goto(pathToFileURL(path.join(outputs,'派息稳定与增长.html')).href,{waitUntil:'load',timeout:60000});
  await page.waitForFunction(()=>window.research?.navigation);
  await page.evaluate(()=>{
   research.selectCompany('000937');
   const table=document.querySelector('.year-table');
   scrollTo(0,scrollY+table.getBoundingClientRect().top-50);
  });
  await settle(page);
  const compact=await page.locator('.navigation-dock').boundingBox();
  assert(compact.width<=60&&compact.height<=34&&compact.y<16,'Compact even in short, zoomed viewport');
  const rowsUncovered=await page.locator('.year-table tbody tr').evaluateAll(rows=>rows.filter(row=>{
   const bounds=row.getBoundingClientRect();
   if(bounds.top<50||bounds.bottom>innerHeight)return false;
   const cell=row.lastElementChild,rectangle=cell.getBoundingClientRect();
   return document.elementFromPoint(rectangle.left+rectangle.width/2,rectangle.top+rectangle.height/2)?.closest('tr')===row;
  }).length);
  assert(rowsUncovered>=3,'At least three complete annual data rows unobscured in short viewport');
  await page.screenshot({path:path.join(outputs,'预览-紧凑导航.png')});
  await page.click('#toggleNavigation');
  const rail=await page.locator('.navigation-dock').boundingBox();
  assert(rail.height<=44&&rail.width<300,'One compact row even when zoomed');
  await zoomed.close();
  results.push({mode:'standalone',size:'zoomed-short-viewport',passed:true,checks:['small_top_entry','visible_annual_rows_uncovered','compact_expanded_row']});
  console.log('PASS NAVIGATION zoomed short viewport and annual data visibility');
 }finally{await browser.close();}
 fs.writeFileSync(path.join(__dirname,'navigation_browser_validation.json'),JSON.stringify({passed:true,results},null,2));
}
verify().catch(error=>{console.error(error);process.exit(1);});
