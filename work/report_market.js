'use strict';
const marketChoices=[...document.querySelectorAll('input[name="markets"]')];
let marketAnchor=null;

function selectedMarkets(){
 return marketChoices.filter(choice=>choice.checked).map(choice=>choice.value);
}

function updateMarketSummary(){
 const values=selectedMarkets();
 document.getElementById('marketSummary').textContent=values.length===marketChoices.length?'沪深北全部':values.length===1?values[0]:values.length?`已选 ${values.length} 个市场`:'未选择市场';
 document.getElementById('market').title=values.length?values.join('、'):'未选择市场，不显示公司';
}

function setMarketSelection(values=marketChoices.map(choice=>choice.value),apply=true){
 const selected=new Set(values);
 marketChoices.forEach(choice=>{choice.checked=selected.has(choice.value);});
 updateMarketSummary();
 if(apply)applyFilters();
}

function positionMarketMenu(){
 const menu=document.getElementById('marketOptions'),bounds=document.getElementById('market').getBoundingClientRect();
 marketAnchor={top:bounds.top,left:bounds.left};
 const width=Math.min(260,window.innerWidth-24),below=window.innerHeight-bounds.bottom-12,above=bounds.top-12;
 const useAbove=below<320&&above>below;
 menu.style.width=width+'px';
 menu.style.maxHeight=Math.max(80,Math.min(340,(useAbove?above:below)-6))+'px';
 menu.style.left=Math.max(12,Math.min(bounds.right-width,window.innerWidth-width-12))+'px';
 menu.style.top=(useAbove?Math.max(12,bounds.top-menu.getBoundingClientRect().height-6):bounds.bottom+6)+'px';
}

function closeMarketMenu(focus=false){
 document.getElementById('marketOptions').hidden=true;
 document.getElementById('market').setAttribute('aria-expanded','false');
 if(focus)document.getElementById('market').focus({preventScroll:true});
}

function openMarketMenu(){
 document.getElementById('marketOptions').hidden=false;
 document.getElementById('market').setAttribute('aria-expanded','true');
 positionMarketMenu();
}

document.getElementById('market').addEventListener('click',()=>{
 if(document.getElementById('marketOptions').hidden)openMarketMenu();else closeMarketMenu();
});
document.getElementById('marketOptions').addEventListener('change',applyFilters);
document.getElementById('selectAllMarkets').addEventListener('click',()=>setMarketSelection());
document.getElementById('clearMarkets').addEventListener('click',()=>setMarketSelection([]));
document.getElementById('marketPicker').addEventListener('keydown',event=>{
 if(event.key==='Escape'&&!document.getElementById('marketOptions').hidden){event.preventDefault();event.stopPropagation();closeMarketMenu(true);return;}
 if(!['ArrowDown','ArrowUp'].includes(event.key))return;
 event.preventDefault();openMarketMenu();
 const controls=[...document.querySelectorAll('#marketOptions input,#marketOptions button')];
 const current=controls.indexOf(event.target);
 const next=current<0?(event.key==='ArrowDown'?0:controls.length-1):(current+(event.key==='ArrowDown'?1:-1)+controls.length)%controls.length;
 controls[next].focus({preventScroll:true});
 const menu=document.getElementById('marketOptions'),bounds=controls[next].getBoundingClientRect(),viewport=menu.getBoundingClientRect();
 if(bounds.top<viewport.top+8)menu.scrollTop-=viewport.top+8-bounds.top;
 else if(bounds.bottom>viewport.bottom-8)menu.scrollTop+=bounds.bottom-viewport.bottom+8;
});
document.addEventListener('pointerdown',event=>{if(!document.getElementById('marketPicker').contains(event.target))closeMarketMenu();});
document.getElementById('marketPicker').addEventListener('focusout',event=>{if(event.relatedTarget&&!event.currentTarget.contains(event.relatedTarget))closeMarketMenu();});
document.addEventListener('scroll',event=>{
 const menu=document.getElementById('marketOptions');
 if(menu.hidden||menu.contains(event.target)||!marketAnchor)return;
 const bounds=document.getElementById('market').getBoundingClientRect();
 if(Math.abs(bounds.top-marketAnchor.top)>1||Math.abs(bounds.left-marketAnchor.left)>1)closeMarketMenu();
},{capture:true,passive:true});
window.addEventListener('resize',()=>closeMarketMenu());
updateMarketSummary();
