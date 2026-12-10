let dkInventoryRows=[];
const dkInventoryColumns=['위치','Franchise','카테고리','카테고리2','UPN','제품명','기초재고','현재고','입고','출고','사용','선납','기준재고','상태'];

function dkStockStatus(current, base) {
  return dkStockLevel(current, base);
}

function dkStockFilter(row, filter){
  if(filter==='부족')filter='주의';
  if(filter==='긴급')return row.current<0 || row.p.active!==false && dkIsUrgentStock(row.status);
  return !filter || row.status===filter;
}

function renderInventory(){
  const loc=dkCustomer()||byId('invLoc').value, locations=loc ? [loc] : getLocations();
  const filters={franchise:'invFranchise',category:'invCat',category2:'invCategory2'};
  for(const [prop,id] of Object.entries(filters)){
    const select=byId(id), selected=select.value;
    const products=state.products.filter(p => (prop==='franchise'||!byId('invFranchise').value||p.franchise===byId('invFranchise').value)
      && (prop!=='category2'||!byId('invCat').value||p.category===byId('invCat').value));
    select.innerHTML=dkOptions(products.map(p=>p[prop]));
    if([...select.options].some(o=>o.value===selected)) select.value=selected;
  }
  const totals = new Map();
  for(const tx of state.transactions){
    for(const location of new Set([tx.location,'사무실'])){
      if(!locations.includes(location))continue;
      const key=JSON.stringify([location,tx.productId]);
      if(!totals.has(key))totals.set(key,{change:0,in:0,use:0,prepaid:0,out:0});
      const total=totals.get(key), q=Number(tx.qty||0);
      total.change+=transactionEffectForLocation(tx,location);
      if(tx.location===location){
        if(tx.type==='입고')total.in+=q;
        if(tx.type==='사용')total.use+=q;
        if(tx.type==='선납')total.prepaid+=q;
      }
      if((location==='사무실' && tx.type==='선납') || (location===tx.location && tx.type==='회수')) total.out+=q;
    }
  }
  const products = state.products.filter(p => dkMatches(p,byId('invSearch').value) &&
    Object.entries(filters).every(([prop,id])=>!byId(id).value||byId(id).value===p[prop]));
  dkInventoryRows = locations.flatMap(location => products.map(p=>{
    const cell=stockCell(p,location), t=totals.get(JSON.stringify([location,p.id])) || {};
    const stock=Number(cell.stock||0), base=Number(cell.base||0), current=stock+Number(t.change||0);
    const status=dkStockStatus(current,base);
    return {p,location,stock,current,base,t,status,values:[location,p.franchise,p.category,p.category2,dkUpn(p),p.name,stock,current,t.in||0,t.out||0,t.use||0,t.prepaid||0,base,status]};
  }).filter(row=> (!byId('invStockOnly').checked || row.current>0) && dkStockFilter(row,byId('invStatus').value)));
  const cards=[['전체 품목',new Set(dkInventoryRows.map(r=>r.p.id)).size,'품목'],['현재고',dkInventoryRows.reduce((n,r)=>n+r.current,0),'EA'],
    ['입고',dkInventoryRows.reduce((n,r)=>n+(r.t.in||0),0),'EA'],['출고 / 사용',dkInventoryRows.reduce((n,r)=>n+(r.t.out||0)+(r.t.use||0),0),'EA']];
  byId('inventoryMetrics').innerHTML=cards.map(([title,n,unit])=>'<div class="card dk-metric"><span>'+title+'</span><strong>'+qty(n)+' '+unit+'</strong></div>').join('');
  const pages=byId('inventoryPages'), size=Number(byId('invSize').value);
  const visible=dkPage('inventory',dkInventoryRows,renderInventory,size);
  const offset=(Number(pages.dataset.page)-1)*size;
  byId('inventoryTable').innerHTML=visible.map((r,i)=>{
    const index=offset+i, label={정상:'ok',주의:'warn',긴급:'danger',소진:'danger',음수:'danger'}[r.status];
    return '<tr>'+r.values.slice(0,-1).map((v,j)=>'<td>'+dkText(j>=6 ? qty(v)+' EA' : v)+'</td>').join('')+
      '<td><span class="pill '+label+'">'+r.status+'</span></td><td><button class="btn" onclick="dkEditBase('+index+')">수정</button> <button class="btn" onclick="dkStockLots('+index+')">LOT</button> <button class="btn" onclick="dkStockHistory('+index+')">이력</button></td></tr>';
  }).join('')||'<tr><td colspan="15" class="empty">조회 결과가 없습니다.</td></tr>';
  byId('inventoryResultCount').textContent=qty(dkInventoryRows.length)+'건';
}

function dkEditBase(index){
  const {p,location,base}=dkInventoryRows[index];
  const value=prompt(p.name+' / '+location+' 기준재고 (EA)',String(base));
  if(value===null)return;
  if(!/^\d+$/.test(value.trim())||!Number.isSafeInteger(Number(value)))return alert('0 이상의 정수를 입력하세요.');
  p.stock ||= {};
  p.stock[location] ||= {};
  p.stock[location].base=Number(value);
  p.stock[location].inventoryUpdatedAt=new Date().toISOString();
  addHistory('기준재고 수정',p.name+' / '+location,1,{before:base,after:Number(value)});
  renderInventory();
}

function dkStockHistory(index){
  const {p,location}=dkInventoryRows[index];
  const rows=state.transactions.filter(t=>t.productId===p.id && transactionEffectForLocation(t,location)).slice()
    .sort((a,b)=>String(b.date).localeCompare(String(a.date)));
  byId('invHistoryTitle').textContent=p.name+' / '+location+' · 재고 변동 내역';
  byId('invHistoryRows').innerHTML=rows.map(t=>'<tr>'+[t.date,t.type,dkLotLabel(dkLot(t)),qty(transactionEffectForLocation(t,location))+' EA',t.memo]
    .map(v=>'<td>'+dkText(v)+'</td>').join('')+'</tr>').join('')||'<tr><td colspan="5" class="empty">기록이 없습니다.</td></tr>';
  byId('invHistory').showModal();
}

function dkStockLots(index){
  const {p,location,current}=dkInventoryRows[index];
  const rows=dkLotRows().filter(r=>r.productId===p.id&&r.location===location&&r.count!==0)
    .sort((a,b)=>(!a.lot)-(!b.lot)||String(a.expiry||'9999').localeCompare(String(b.expiry||'9999'))||a.lot.localeCompare(b.lot));
  const total=rows.reduce((n,r)=>n+r.count,0);
  byId('invLotsTitle').textContent=p.name+' / '+location+' · LOT별 재고';
  byId('invLotsRows').innerHTML=(rows.map(r=>'<tr>'+[dkLotLabel(r.lot),r.expiry||'—',r.lot?r.status:'—',qty(r.count)+' EA']
    .map(v=>'<td>'+dkText(v)+'</td>').join('')+'</tr>').join('')||'<tr><td colspan="4" class="empty">재고가 없습니다.</td></tr>')+
    '<tr class="total-row"><td colspan="3"><strong>합계</strong>'+(total!==current?' <span class="pill warn">현재고 '+qty(current)+' EA와 다름</span>':'')+'</td><td><strong>'+qty(total)+' EA</strong></td></tr>';
  byId('invLots').showModal();
}

function exportInventoryCSV(){
  dkExcel('재고 목록',dkInventoryColumns,dkInventoryRows.map(r=>r.values));
}

document.addEventListener('DOMContentLoaded',()=>{
  const select=byId('invLoc');
  locationOptions(select,true);
  select.value=new URLSearchParams(window.location.search).get('location')||'';
  byId('invStatus').value=new URLSearchParams(window.location.search).get('status')||'';
  const update=()=>{byId('inventoryPages').dataset.page=1;renderInventory();};
  byId('invFilters').onsubmit=e=>{e.preventDefault();update();};
  byId('invFilters').onreset=()=>setTimeout(update,0);
  byId('invSize').onchange=update;
  for(const id of ['invLoc','invFranchise','invCat','invCategory2','invStatus','invStockOnly'])byId(id).onchange=update;
  renderInventory();
});