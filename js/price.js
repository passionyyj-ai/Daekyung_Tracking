let visiblePriceRows = [];
function dkPriceSale(p,hospital){return hospital?getHospitalPrice(p.id,hospital):defaultSalePrice(p);}
function dkPriceMeta(p,hospital){
  return hospital?state.hospitalPrices.find(r=>r.productId===p.id&&r.hospitalName===hospital)||{}:p;
}

function dkPriceScheduleText(r){
  const sale=dkFuturePrices(r.hospitalName?r.meta.history:r.p.salePriceHistory).map(x=>`판매 ${x.effective} ${money(x.price)}`);
  const pur=dkFuturePrices(r.p.purchasePriceHistory).map(x=>`매입 ${x.effective} ${money(x.price)}`);
  const items=[...sale,...pur];
  return items.length?`<div class="hint price-schedule">예정: ${dkText(items.join(' / '))}</div>`:'';
}
function selectedHospitals(){
  ensureV6State();
  const h = dkCustomer() || byId('priceHospital')?.value || '';
  return state.hospitals.filter(x=>String(x?.name??'').trim() && (!h || x.name===h));
}
function buildPriceRows(){
  ensureV6State();
  const cat=byId('priceCat')?.value || '';
  const kw=String(byId('priceSearch')?.value||'').toLowerCase().trim();
  const hospitals=selectedHospitals();
  if(!dkCustomer()&&!byId('priceHospital').value)hospitals.unshift({name:''});
  const products=state.products.filter(p=>(!cat || (p.category||'미분류')===cat) && dkMatches(p,kw));
  const pricesByHospital=new Map();
  for(const entry of state.hospitalPrices){
    if(!pricesByHospital.has(entry.hospitalName))pricesByHospital.set(entry.hospitalName,new Map());
    const entries=pricesByHospital.get(entry.hospitalName);
    if(!entries.has(entry.productId))entries.set(entry.productId,entry);
  }
  const unregisteredOnly=byId('priceUnregistered').checked;
  const rows=[];
  for(const {name:hospitalName} of hospitals){
    const prices=pricesByHospital.get(hospitalName);
    for(const p of products){
      const meta=hospitalName?prices?.get(p.id):p;
      const sale=hospitalName&&meta?Number(meta.salePrice||0):defaultSalePrice(p);
      const pur=purchasePrice(p);
      if(unregisteredOnly&&sale&&pur)continue;
      rows.push({hospitalName,productId:p.id,p,meta:meta||{},sale,pur,margin:sale-pur});
    }
  }
  const sort=byId('priceSort')?.value || 'name';
  const sortKey={saleDesc:'sale',marginDesc:'margin',purchaseDesc:'pur'}[sort];
  const compare=new Intl.Collator('ko').compare;
  rows.sort(sortKey?(a,b)=>b[sortKey]-a[sortKey]:(a,b)=>compare(a.p.name,b.p.name)||compare(a.hospitalName,b.hospitalName));
  return rows;
}
function renderPrice(){
  visiblePriceRows=buildPriceRows();
  renderPricePage();
}
function renderPricePage(){
  const saleAvg=visiblePriceRows.reduce((a,r)=>a+r.sale,0)/(visiblePriceRows.length||1);
  const purAvg=visiblePriceRows.reduce((a,r)=>a+r.pur,0)/(visiblePriceRows.length||1);
  const marginRate=saleAvg?((saleAvg-purAvg)/saleAvg*100):0;
  byId('priceCount').textContent=qty(visiblePriceRows.length);
  byId('avgSalePrice').textContent=money(Math.round(saleAvg));
  byId('avgPurchasePrice').textContent=money(Math.round(purAvg));
  byId('avgMarginRate').textContent=marginRate.toFixed(1)+'%';
  byId('priceTable').innerHTML=dkPage('prices',visiblePriceRows,renderPricePage).map(r=>{
    const {p,sale,pur,margin,meta}=r;
    const rate=sale?(margin/sale*100):0;
    const rowKey=`${r.hospitalName}__${r.productId}`;
    return `<tr>
      <td>${dkText(r.hospitalName||'기본')}</td><td>${dkText(p.franchise)}</td><td>${dkText(p.category)}</td><td>${dkText(p.category2)}</td><td>${dkText(dkUpn(p))}</td><td>${dkText(p.name)}</td>
      <td><input type="number" min="0" value="${sale}" data-key="${dkText(rowKey)}" data-hospital="${dkText(r.hospitalName)}" data-product="${dkText(p.id)}" class="price-sale-input" oninput="recalcPriceRow(this)"></td>
      <td><input type="number" min="0" value="${pur}" data-key="${dkText(rowKey)}" data-product="${dkText(p.id)}" class="price-purchase-input" oninput="recalcPriceRow(this)"></td>
      <td class="price-margin" data-key="${dkText(rowKey)}">${money(margin)}</td><td class="price-rate" data-key="${dkText(rowKey)}">${rate.toFixed(1)}%</td>
      <td><input type="date" class="price-date-input" data-key="${dkText(rowKey)}" value="${dkISO(meta.priceEffectiveDate)}"></td>
      <td>${dkText(String(meta.priceUpdatedAt||'').slice(0,10))}${dkPriceScheduleText(r)}</td>
      <td><button type="button" class="btn small-btn" data-price-edit="${dkText(rowKey)}">저장</button></td>
    </tr>`;
  }).join('')||'<tr><td colspan="13" class="empty">단가 데이터가 없습니다.</td></tr>';
  byId('priceTable').querySelectorAll('[data-price-edit]').forEach(b=>b.onclick=()=>dkSavePrices([b.dataset.priceEdit]));
}
function recalcPriceRow(input){
  const key=input.dataset.key;
  const sale=Number(document.querySelector(`.price-sale-input[data-key="${CSS.escape(key)}"]`)?.value||0);
  const pur=Number(document.querySelector(`.price-purchase-input[data-key="${CSS.escape(key)}"]`)?.value||0);
  const margin=sale-pur;
  const rate=sale?(margin/sale*100):0;
  const m=document.querySelector(`.price-margin[data-key="${CSS.escape(key)}"]`);
  const r=document.querySelector(`.price-rate[data-key="${CSS.escape(key)}"]`);
  if(m)m.textContent=money(margin);
  if(r)r.textContent=rate.toFixed(1)+'%';
}
function dkReadPriceRow(key){
  const read=className=>document.querySelector('.'+className+'[data-key="'+CSS.escape(key)+'"]');
  const input=read('price-sale-input'), product=productById(input.dataset.product);
  return {product,hospital:input.dataset.hospital,sale:Number(input.value),purchase:Number(read('price-purchase-input').value),effective:read('price-date-input').value};
}
function dkSavePrices(keys){
  const rows=keys.map(dkReadPriceRow);
  if(!rows.length)return;
  if(rows.some(r=>![r.sale,r.purchase].every(n=>Number.isSafeInteger(n)&&n>=0)||!dkISO(r.effective)))return alert('단가와 적용일을 확인하세요.');
  const changes=rows.map(({product,hospital,sale,purchase,effective})=>{
    const before={sale:dkPriceSale(product,hospital),purchase:product.purchasePrice,effective:dkPriceMeta(product,hospital).priceEffectiveDate};
    if(hospital)setHospitalPrice(product.id,hospital,sale,effective);
    else setDefaultSalePrice(product,sale,effective);
    setPurchasePrice(product,purchase,effective);
    return {upn:dkUpn(product),hospital,before,after:{sale,purchase,effective}};
  });
  const details=changes.length===1?changes[0]:{after:changes};
  addHistory('단가 수정',changes.length===1?changes[0].upn+' / '+(changes[0].hospital||'기본'):'표시 목록 단가 수정',changes.length,details);
  const future=rows.filter(r=>dkISO(r.effective)>today()).length;
  byId('priceResult').textContent=qty(changes.length)+'건 저장'+(future?` · 적용일이 미래인 ${qty(future)}건은 해당 일자 거래부터 반영됩니다.`:'');
  renderPrice();
}
function saveAllVisiblePrices(){
  dkSavePrices([...document.querySelectorAll('.price-sale-input')].map(input=>input.dataset.key));
}
function exportPriceCSV(){
  const rows=buildPriceRows().map(r=>{
    const {p,meta,sale,pur}=r;
    return [r.hospitalName||'기본',p.franchise,p.category,p.category2,dkUpn(p),p.name,sale,pur,meta.priceEffectiveDate,meta.priceUpdatedAt];
  });
  dkExcel('단가 목록',['위치','Franchise','카테고리','카테고리2','UPN','제품명','판매단가','매입단가','적용일','수정일시'],rows);
}
document.addEventListener('DOMContentLoaded',()=>{ensureV6State();hospitalOptions(byId('priceHospital'),true);categoryOptions(byId('priceCat'),true);renderPrice();});
