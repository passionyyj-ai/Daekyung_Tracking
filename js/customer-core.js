function dkText(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

function dkUpn(product) {
  return product?.upn || product?.id || '';
}

function dkMatches(product, query) {
  return [dkUpn(product), product?.name, product?.id].some(value =>
    String(value || '').toLowerCase().includes(String(query || '').trim().toLowerCase()));
}

function dkExcel(name, columns, rows) {
  const book = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([columns, ...rows]);
  XLSX.utils.book_append_sheet(book, sheet, '데이터');
  XLSX.writeFile(book, name + '.xlsx');
}

function dkOptions(values, first = '전체') {
  return '<option value="">' + dkText(first) + '</option>' +
    [...new Set(values.filter(Boolean))].sort().map(v => '<option>' + dkText(v) + '</option>').join('');
}

function dkPage(key, rows, render, size = 10) {
  const controls = byId(key + 'Pages');
  if (!controls) return rows.slice(0, size);
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const current = Math.min(Number(controls.dataset.page || 1), pages);
  controls.dataset.page = current;
  controls.innerHTML = '<button type="button" class="btn" data-step="-1">이전</button><span>' +
    current + ' / ' + pages + ' · ' + qty(rows.length) +
    '건</span><button type="button" class="btn" data-step="1">다음</button>';
  for (const button of controls.querySelectorAll('button')) {
    const next = current + Number(button.dataset.step);
    button.disabled = next < 1 || next > pages;
    button.onclick = () => { controls.dataset.page = next; render(); };
  }
  return rows.slice((current - 1) * size, current * size);
}

function dkLot(tx) {
  return String(tx.lotNo || tx.lot || '').trim();
}

// LOT 없이 들어온 수량(기초재고, LOT 없는 거래)을 모든 화면에서 같은 이름으로 보여 준다.
const DK_NO_LOT = 'LOT 미지정';
function dkLotLabel(lot) {
  return String(lot || '').trim() || DK_NO_LOT;
}

function dkISO(value) {
  if (typeof value === 'number') {
    const parsed = XLSX.SSF.parse_date_code(value);
    if (!parsed) return '';
    value = [parsed.y, String(parsed.m).padStart(2,'0'), String(parsed.d).padStart(2,'0')].join('-');
  }
  const string = String(value || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(string)) return '';
  const date = new Date(string + 'T00:00:00Z');
  return Number.isFinite(+date) && date.toISOString().slice(0,10) === string ? string : '';
}

function dkLotKey(productId, lot) {
  return JSON.stringify([productId, lot]);
}

function dkExpiryCatalog() {
  const dates = new Map();
  for (const tx of state.transactions.slice().sort((a,b) => String(a.updatedAt || a.createdAt || a.date).localeCompare(String(b.updatedAt || b.createdAt || b.date)))) {
    const expiry = dkISO(tx.expiryDate);
    if (dkLot(tx) && expiry) dates.set(dkLotKey(tx.productId, dkLot(tx)), expiry);
  }
  for (const product of state.products) {
    for (const entry of Object.values(product.lotExpiry || {})) {
      dates.set(dkLotKey(product.id, entry.lot), entry.expiryDate);
    }
  }
  return dates;
}

function dkLotRows() {
  const dates = dkExpiryCatalog(), rows = new Map();
  for (const tx of state.transactions) {
    const lot = dkLot(tx);
    const locations = new Set([tx.location, '사무실']);
    for (const location of locations) {
      const count = transactionEffectForLocation(tx, location);
      if (!location || !count) continue;
      const key = JSON.stringify([location, tx.productId, lot]);
      if (!rows.has(key)) rows.set(key, {location, productId:tx.productId, lot, count:0, expiry:dates.get(dkLotKey(tx.productId,lot)) || ''});
      rows.get(key).count += count;
    }
  }
  for (const product of state.products) {
    for (const [location, cell] of Object.entries(product.stock || {})) {
      // 기초재고 중 LOT가 지정된 수량은 그 LOT로, 나머지는 LOT 미지정으로 잡는다.
      let rest = Number(cell?.stock || 0);
      const parts = [];
      for (const [lot, count] of Object.entries(cell?.lots || {})) {
        if (!String(lot).trim() || !Number(count)) continue;
        parts.push([String(lot).trim(), Number(count)]);
        rest -= Number(count);
      }
      if (rest) parts.push(['', rest]);
      for (const [lot, count] of parts) {
        const key = JSON.stringify([location, product.id, lot]);
        if (!rows.has(key)) rows.set(key, {location, productId:product.id, lot, count:0, expiry:lot ? dates.get(dkLotKey(product.id,lot)) || '' : ''});
        rows.get(key).count += count;
      }
    }
    for (const entry of Object.values(product.lotExpiry || {})) {
      if (!entry.location) continue;
      const key = JSON.stringify([entry.location, product.id, entry.lot]);
      if (!rows.has(key)) rows.set(key, {location:entry.location, productId:product.id, lot:entry.lot, count:0, expiry:entry.expiryDate});
    }
  }
  return [...rows.values()].filter(r=>dkIncludesLocation(r.location)).filter(r => r.count !== 0 || r.lot).map(r => {
    const product = productById(r.productId);
    return {...r, product, status:dkExpiryStatus(r.expiry), days:r.expiry ? Math.round((Date.parse(r.expiry) - Date.parse(today())) / 86400000) : null};
  }).sort((a,b) => (a.days ?? Infinity) - (b.days ?? Infinity));
}

function dkExpiryStatus(expiry, asOf = today()) {
  if (!expiry) return '미등록';
  if (expiry < asOf) return '만료';
  const limit = months => {
    const [year, month, day] = asOf.split('-').map(Number);
    const lastDay = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
    return new Date(Date.UTC(year, month - 1 + months, Math.min(day, lastDay))).toISOString().slice(0,10);
  };
  if (expiry <= limit(3)) return '3개월 이내';
  if (expiry <= limit(6)) return '3~6개월';
  if (expiry <= limit(12)) return '6~12개월';
  return '12개월 초과';
}

function dkSetExpiry(product, lot, expiryDate, location) {
  product.lotExpiry ||= {};
  const key = dkLotKey('', lot);
  const before = dkExpiryCatalog().get(dkLotKey(product.id,lot)) || '';
  product.lotExpiry[key] = {lot, expiryDate, location, updatedAt:new Date().toISOString()};
  return {before, after:expiryDate};
}

function dkExpiryCards(rows, moneyView = false) {
  return ['만료','3개월 이내','3~6개월','6~12개월'].map((status,i) => {
    const active = rows.filter(r => r.status === status && r.count > 0);
    const units = active.reduce((n,r) => n + r.count,0);
    const value = active.reduce((n,r) => n + r.count * Number(r.product?.purchasePrice || 0),0);
    return '<div class="card dk-metric dk-expiry-card tone-' + i + '"><span>' + status + '</span><strong>' + qty(units) +
      ' <small>EA</small></strong><small>' + (moneyView ? money(value) + '원' : qty(active.length) + '건') + '</small></div>';
  }).join('');
}
function dkCustomerBar(){
  const main=document.querySelector('main.main');
  if(!main)return;
  let nav=byId('dkCustomerBar');
  if(!nav){nav=document.createElement('nav');nav.id='dkCustomerBar';nav.setAttribute('aria-label','납품 거래처 선택');main.prepend(nav);}
  const selected=dkCustomer();
  const hidden=new Set((state.hospitals||[]).filter(h=>h.hideTopTab===true).map(h=>h.name));
  const names=[...new Set([...getLocations(),...(state.transactions||[]).map(t=>t.location),selected])].filter(n=>n&&n!=='사무실'&&!hidden.has(n));
  nav.replaceChildren();
  for(const name of ['',...names]){
    const button=document.createElement('button');
    button.type='button';button.textContent=name||'전체';button.setAttribute('aria-pressed',String(name===selected));
    button.onclick=()=>{if(selected!==name){sessionStorage.setItem('dkSelectedHospital',name);location.reload();}};
    nav.append(button);
  }
  if(!selected)return;
  for(const id of ['mLoc','invLoc','dkLocation','dkPendingLocation','priceHospital','hpHospital','closeLocation','auditLoadLoc']){
    const field=byId(id);if(!field)continue;
    if(![...field.options].some(o=>o.value===selected))field.add(new Option(selected,selected));
    const changed=field.value!==selected;field.value=selected;field.disabled=true;
    if(changed && ['hpHospital','closeLocation','invLoc'].includes(id))field.dispatchEvent(new Event('change'));
  }
}
document.addEventListener('DOMContentLoaded',()=>setTimeout(dkCustomerBar,0));
window.addEventListener('dk-state-updated',()=>setTimeout(dkCustomerBar,0));
