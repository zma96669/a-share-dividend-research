let rankReturnPoint=null;
let navigationFrame=null;
let navigationRevealAfter=0;
const navigationScrollPositions=new WeakMap();
navigationScrollPositions.set(document,{position:window.scrollY,travel:0});

function setNavigationExpanded(expanded){
 const toggle=document.getElementById('toggleNavigation');
 const actions=document.getElementById('navigationActions');
 if(!expanded&&actions.contains(document.activeElement))toggle.focus({preventScroll:true});
 document.querySelector('.navigation-dock').classList.toggle('is-collapsed',!expanded);
 actions.hidden=!expanded;
 toggle.setAttribute('aria-expanded',String(expanded));
 toggle.setAttribute('aria-label',expanded?'收起快捷导航':'展开快捷导航');
 toggle.textContent=expanded?'收起':'导航';
}

function handleNavigationScroll(event){
 const target=event.target;
 if(target!==document&&!(target instanceof HTMLElement))return;
 if(target!==document&&target.closest('.quick-search'))return;
 const position=target===document?window.scrollY:target.scrollTop;
 const previous=navigationScrollPositions.get(target)||{position,travel:0};
 const delta=position-previous.position;
 const travel=Math.sign(delta)===Math.sign(previous.travel)?previous.travel+delta:delta;
 navigationScrollPositions.set(target,{position,travel});
 if(performance.now()<navigationRevealAfter||document.getElementById('quickSearchDialog').open)return;
 if(document.activeElement.closest('.navigation-dock')&&document.activeElement.matches(':focus-visible'))return;
 if(travel>=48)setNavigationExpanded(false);
 else if(travel<=-24)setNavigationExpanded(true);
}

function updateQuickNavigation(){
 const company=byCode.get(state.selected);
 document.getElementById('navigationContext').textContent=company?`当前：${company.name}（${company.code}）`:'当前：尚未选择公司';
 document.getElementById('goToDetail').disabled=!company;
 document.getElementById('goToDetail').title=company?`查看${company.name}（${company.code}）详情`:'尚未选择公司';
 if(company)document.getElementById('detail').setAttribute('aria-label',`${company.name} ${company.code} 公司详情`);
}

function rankNavigationKey(){
 return JSON.stringify([state.tab,state.perspective,state.page,state.filtered.length,state.filtered[state.page*state.size]?.code,selectedMarkets(),...['search','history','sort','cashFilter'].map(identifier=>document.getElementById(identifier).value)]);
}

function queuePageNavigation(resolve){
 if(navigationFrame!==null)cancelAnimationFrame(navigationFrame);
 navigationFrame=requestAnimationFrame(()=>{
  navigationFrame=null;
  const destination=resolve();
  if(!destination)return;
  navigationRevealAfter=performance.now()+1000;
  setNavigationExpanded(false);
  if(destination.target){
   if(!destination.target.hasAttribute('tabindex')&&!destination.target.matches('input,button,a,select,textarea'))destination.target.setAttribute('tabindex','-1');
   destination.target.focus({preventScroll:true});
  }
  const behavior=window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth';
  window.scrollTo({top:Math.max(0,destination.top),left:window.scrollX,behavior});
 });
}

function navigateToCompanyDetail(){
 if(!byCode.has(state.selected))return;
 queuePageNavigation(()=>{
  const detail=document.getElementById('detail');
  const anchor=getComputedStyle(detail).position==='sticky'?document.querySelector('.workspace'):detail;
  return {top:window.scrollY+anchor.getBoundingClientRect().top-18,target:detail};
 });
}

function openCompanyFromRank(code){
 if(!byCode.has(code))return;
 const areas=[...document.querySelectorAll('.rank-panel .table-scroll,.rank-panel .heatmap')].map(element=>({element,top:element.scrollTop,left:element.scrollLeft}));
 rankReturnPoint={key:rankNavigationKey(),width:window.innerWidth,windowTop:window.scrollY,areas,code};
 selectCompany(code);
 navigateToCompanyDetail();
}

function returnToRankPosition(){
 queuePageNavigation(()=>{
  const panel=document.querySelector('.rank-panel');
  if(rankReturnPoint&&rankReturnPoint.key===rankNavigationKey()&&rankReturnPoint.width===window.innerWidth){
   rankReturnPoint.areas.forEach(area=>{area.element.scrollTop=area.top;area.element.scrollLeft=area.left;});
   const row=[...panel.querySelectorAll(`[data-code="${rankReturnPoint.code}"]`)].find(element=>element.getClientRects().length>0);
   return {top:rankReturnPoint.windowTop,target:row||panel};
  }
  return {top:window.scrollY+panel.getBoundingClientRect().top-18,target:panel};
 });
}

function renderQuickSearch(){
 const query=tidy(document.getElementById('quickSearch').value);
 let matches=query?companies.filter(company=>tidy(company.code+company.name).includes(query)):state.filtered.length?state.filtered:companies;
 if(query)matches=matches.slice().sort((first,second)=>Number(tidy(second.code)===query||tidy(second.name)===query)-Number(tidy(first.code)===query||tidy(first.name)===query));
 const limit=query?20:12;
 const page=matches.slice(0,limit);
 document.getElementById('quickSearchCount').textContent=query?`找到 ${matches.length.toLocaleString()} 家，显示前 ${page.length} 家。`:state.filtered.length?`当前列表的前 ${page.length} 家；输入后搜索全市场。`:`全市场的前 ${page.length} 家；输入名称或代码查找。`;
 document.getElementById('quickSearchResults').innerHTML=page.length?page.map(company=>`<li><button type="button" data-quick-code="${company.code}"><span><strong>${escapeHtml(company.name)}</strong><small class="mono">${company.code} · ${escapeHtml(company.market)}</small></span><span class="small">${company.ready?'主榜公司':company.candidate?'候选待核':'全市场底表'} → 详情</span></button></li>`).join(''):'<li class="quick-search-empty">没有找到匹配的公司，请尝试其他名称或代码。</li>';
}

function showQuickSearch(){
 setNavigationExpanded(true);
 const dialog=document.getElementById('quickSearchDialog');
 const input=document.getElementById('quickSearch');
 if(!input.value)input.value=document.getElementById('search').value;
 renderQuickSearch();
 if(!dialog.open)dialog.showModal();
 input.focus({preventScroll:true});
 input.select();
}

function openQuickSearchCompany(code){
 if(!byCode.has(code))return;
 document.getElementById('quickSearchDialog').close();
 selectCompany(code);
 navigateToCompanyDetail();
}

document.getElementById('openQuickSearch').addEventListener('click',showQuickSearch);
document.getElementById('toggleNavigation').addEventListener('click',()=>setNavigationExpanded(document.getElementById('navigationActions').hidden));
document.querySelector('.navigation-dock').addEventListener('keydown',event=>{
 if(event.key==='Escape'){event.preventDefault();setNavigationExpanded(false);}
});
document.addEventListener('scroll',handleNavigationScroll,{capture:true,passive:true});
document.getElementById('closeQuickSearch').addEventListener('click',()=>document.getElementById('quickSearchDialog').close());
document.getElementById('quickSearchDialog').addEventListener('keydown',event=>{
 if(event.key==='Escape'){event.preventDefault();event.currentTarget.close();}
});
document.getElementById('quickSearch').addEventListener('input',renderQuickSearch);
document.getElementById('quickSearch').addEventListener('keydown',event=>{
 if(event.key==='ArrowDown'){
  const first=document.querySelector('#quickSearchResults [data-quick-code]');
  if(first){event.preventDefault();first.focus();}
 }
});
document.getElementById('quickSearchForm').addEventListener('submit',event=>{
 event.preventDefault();
 const first=document.querySelector('#quickSearchResults [data-quick-code]');
 if(first)openQuickSearchCompany(first.dataset.quickCode);
});
document.getElementById('quickSearchResults').addEventListener('click',event=>{
 const button=event.target.closest('[data-quick-code]');
 if(button)openQuickSearchCompany(button.dataset.quickCode);
});
document.getElementById('quickSearchResults').addEventListener('keydown',event=>{
 if(!['ArrowDown','ArrowUp'].includes(event.key))return;
 const buttons=[...document.querySelectorAll('#quickSearchResults [data-quick-code]')];
 const current=buttons.indexOf(event.target.closest('[data-quick-code]'));
 if(current<0)return;
 event.preventDefault();
 const next=event.key==='ArrowDown'?Math.min(current+1,buttons.length-1):current-1;
 if(next<0)document.getElementById('quickSearch').focus();else buttons[next].focus();
});
document.getElementById('quickSearchDialog').addEventListener('click',event=>{
 if(event.target!==event.currentTarget)return;
 const bounds=event.currentTarget.getBoundingClientRect();
 if(event.clientX<bounds.left||event.clientX>bounds.right||event.clientY<bounds.top||event.clientY>bounds.bottom)event.currentTarget.close();
});
document.getElementById('returnToRank').addEventListener('click',returnToRankPosition);
document.getElementById('goToDetail').addEventListener('click',navigateToCompanyDetail);
document.getElementById('backToTop').addEventListener('click',()=>queuePageNavigation(()=>({top:0,target:document.querySelector('.mast h1')})));
document.getElementById('goToFilters').addEventListener('click',()=>{
 document.getElementById('quickSearchDialog').close();
 queuePageNavigation(()=>({top:window.scrollY+document.querySelector('.filters').getBoundingClientRect().top-18,target:document.getElementById('search')}));
});
document.addEventListener('keydown',event=>{
 if(event.key!=='/'||event.ctrlKey||event.metaKey||event.altKey||document.getElementById('quickSearchDialog').open)return;
 if(event.target.closest('input,textarea,select,[contenteditable]')||event.target.isContentEditable)return;
 event.preventDefault();showQuickSearch();
});
window.research.navigation={showQuickSearch,navigateToCompanyDetail,returnToRankPosition,openCompanyFromRank};
updateQuickNavigation();
