const dkReportColumns = {
  expiry:['위치','제품명','UPN','LOT','유효기간','잔여일수','현재고','상태'],
  pending:['거래일자','위치','제품명','UPN','LOT','유효기간','수량','사유','확정 유형','상태'],
  history:['일시','유형','내용','건수','변경 전','변경 후']
};

function dkTable(headings, key) {
  return '<div class="table-wrap"><table><thead><tr>' + headings.map(h => '<th>'+dkText(h)+'</th>').join('') +
    '</tr></thead><tbody id="' + key + 'Body"></tbody></table></div><div class="dk-pages" id="' + key + 'Pages"></div>';
}

function dkList(key, rows, render, actions) {
  const page = dkPage(key,rows,render);
  byId(key+'Body').innerHTML = page.map((row,i) => '<tr>' +
    row.map(v => '<td>'+dkText(v)+'</td>').join('') +
    (actions ? '<td>'+actions(i)+'</td>' : '') + '</tr>').join('') ||
    '<tr><td colspan="20" class="empty">조회 결과가 없습니다.</td></tr>';
}

function dkLabel(label, control) { return '<label class="dk-field"><span>'+label+'</span>'+control+'</label>'; }
function dkInput(id, type = 'text', extra = '') { return '<input id="'+id+'" type="'+type+'" '+extra+'>'; }
function dkSelect(id, options = '') { return '<select id="'+id+'">'+options+'</select>'; }
function dkDownloadButton() { return '<button type="button" class="btn" id="dkExport">엑셀 다운로드</button>'; }

let dkShown = [];
let dkPayloads = [];

function dkCanEditExpiry() {
  const role=window.DKCloud?.status?.profile?.role;
  return !window.DKCloud?.status?.configured || ['admin','inventory','sales'].includes(role);
}

function renderExpiry() {
  const all = dkLotRows(), location = byId('dkLocation'), selected = location.value;
  location.innerHTML = dkOptions(getLocations());
  location.value = selected || (new URLSearchParams(window.location.search).get('location') || '');
  byId('dkMetrics').innerHTML = dkExpiryCards(all);
  const min = byId('dkFrom').value, max = byId('dkTo').value;
  dkPayloads = all.filter(r => (!location.value || location.value === r.location) &&
    dkMatches(r.product,byId('dkQuery').value) &&
    (!byId('dkStatus').value || byId('dkStatus').value === r.status) &&
    (!min || r.expiry && r.expiry >= min) && (!max || r.expiry && r.expiry <= max));
  dkShown = dkPayloads.map(r => [r.location,r.product?.name,dkUpn(r.product),r.lot || '미지정',r.expiry,r.days,r.count,r.status]);
  dkList('expiry',dkShown,renderExpiry,i => dkCanEditExpiry() && dkPayloads[dkPageOffset('expiry')+i]?.lot ?
    '<button type="button" class="btn" onclick="dkEditExpiry('+ (dkPageOffset('expiry')+i) +')">수정</button>' : '—');
}

function dkPageOffset(key) { return (Number(byId(key+'Pages').dataset.page || 1)-1)*10; }

function dkEditExpiry(index) {
  if (!dkCanEditExpiry()) return;
  const row = dkPayloads[index];
  if (!row?.product || !row.lot) return;
  const input = prompt('유효기간을 YYYY-MM-DD 형식으로 입력하세요. 비워서 저장하면 미등록으로 표시됩니다.',row.expiry);
  if (input === null) return;
  if (input && !dkISO(input)) return alert('유효기간 형식을 확인하세요.');
  const change = dkSetExpiry(row.product,row.lot,input,row.location);
  addHistory(input ? '유효기간수정' : '유효기간삭제',row.product.name+' / '+row.lot,1,change);
  renderExpiry();
}

function dkPreparePending(values) {
  const product = productById(values.productId);
  if (!product || product.active === false || !getLocations().includes(values.location) ||
      !dkISO(values.date) || !Number.isInteger(values.qty) || values.qty <= 0 || !values.memo ||
      values.expiryDate && (!values.lotNo || !dkISO(values.expiryDate))) return null;
  return values;
}

function dkRegisterPending(data) {
  const now = new Date().toISOString(), id = createEventId('overuse');
  const row = {...data,id,status:'미정리',createdAt:now,updatedAt:now};
  const tx = {...row,id:createEventId('tx'),overuseId:id,source:'overuse',type:'과사용'};
  state.overuses.unshift(row);
  state.transactions.unshift(tx);
  return row;
}

function dkSubmitPending(event) {
  event.preventDefault();
  const row = dkPreparePending({
    date:byId('dkDate').value,location:dkCustomer()||byId('dkPendingLocation').value,productId:byId('dkProduct').value,
    qty:Number(byId('dkQty').value),memo:byId('dkMemo').value.trim(),lotNo:byId('dkLot').value.trim(),expiryDate:byId('dkExpiry').value
  });
  if(dkTradeEnded(dkCustomer()||byId('dkPendingLocation').value))return alert('거래 종료된 거래처에는 신규 등록할 수 없습니다.');
  if (!row) return alert('품목, 위치, 날짜, 수량, 사유와 LOT 정보를 확인하세요.');
  if (!ensureMonthOpen(row.date,'미정리 재고를 등록')) return;
  const product = productById(row.productId), remaining = currentQty(product,row.location)-row.qty;
  if (remaining < 0 && !confirm('임시 반영 후 '+product.name+'의 현재고가 '+qty(remaining)+' EA입니다. 계속하시겠습니까?')) return;
  const added = dkRegisterPending(row);
  addHistory('미정리 재고 등록',product.name+' / '+added.location,1,{after:added});
  byId('dkPendingForm').reset();
  byId('dkDate').value = today();
  renderPending();
}

function dkPendingAction(index, action) {
  const row = dkPayloads[index];
  if (!row || row.status !== '미정리') return;
  const before = {...row}, tx = state.transactions.find(t => String(t.overuseId) === String(row.id) && t.type === '과사용');
  const now = new Date().toISOString();
  if (action === 'confirm') {
    const type = byId('dkPendingType'+index).value;
    if (!type) return alert('과사용 또는 청구를 선택하세요.');
    row.resolutionType = type;
    row.confirmedAt = now;
  } else {
    if (!tx || !ensureMonthOpen(tx.date,'미정리 재고를 처리')) {
      if (!tx) alert('연결된 임시 거래를 찾을 수 없습니다.');
      return;
    }
    if (action === 'cancel') {
      if (!confirm('임시 차감을 취소하고 재고를 되돌릴까요?')) return;
      state.deletedTransactionIds.push(String(tx.id));
      state.transactions = state.transactions.filter(t => t !== tx);
      row.status = '취소';
    } else {
      if (!row.resolutionType || !confirm('실제 사용이 확인되었습니까? 기존 임시 거래를 사용 거래로 전환합니다.')) return;
      tx.type = '사용';
      tx.updatedAt = now;
      row.status = '정리완료';
      row.resolvedAt = now;
      row.followupId = tx.id;
    }
  }
  row.updatedAt = now;
  addHistory({confirm:'미정리 유형 확정',cancel:'미정리 취소',resolve:'미정리 사용 처리·정리완료'}[action],
    (productById(row.productId)?.name || row.productId)+' / '+row.location,1,{before,after:row});
  renderPending();
}

function renderPending() {
  const location = byId('dkPendingLocation'), oldLocation = location.value;
  location.innerHTML = dkOptions(getLocations(),'선택');
  location.value = oldLocation;
  const products = byId('dkProduct'), oldProduct = products.value;
  if(dkCustomer())location.value=dkCustomer();
  const productList = state.products.filter(p => p.active !== false && dkMatches(p,byId('dkProductQuery').value));
  products.innerHTML = '<option value="">선택</option>'+productList.map(p =>
    '<option value="'+dkText(p.id)+'">'+dkText(dkUpn(p)+' · '+p.name)+'</option>').join('');
  products.value = oldProduct;
  const status = byId('dkStatus').value, start=byId('dkFrom').value, end=byId('dkTo').value;
  const query=byId('dkQuery').value;
  dkPayloads = state.overuses.filter(o => dkIncludesLocation(o.location) && (!status || o.status === status) && (!start || o.date>=start) && (!end || o.date<=end) &&
    (dkMatches(productById(o.productId),query) || dkLot(o).toLowerCase().includes(query.trim().toLowerCase()))).slice().sort((a,b) => String(b.date).localeCompare(String(a.date)));
  dkShown = dkPayloads.map(o => [o.date,o.location,productById(o.productId)?.name,dkUpn(productById(o.productId)),dkLot(o),o.expiryDate,o.qty,o.memo,o.resolutionType || '미확정',o.status]);
  dkList('pending',dkShown,renderPending,i => {
    const index = dkPageOffset('pending')+i, row = dkPayloads[index];
    if (row.status !== '미정리') return row.followupId ? '사용 거래 연결' : '—';
    return '<div class="pending-actions">'+dkSelect('dkPendingType'+index,'<option value="">유형 선택</option><option>과사용</option><option>청구</option>')+
      '<button class="btn" onclick="dkPendingAction('+index+',\'confirm\')">유형 확정</button>'+
      (row.resolutionType ? '<button class="btn primary" onclick="dkPendingAction('+index+',\'resolve\')">사용 처리</button>' : '')+
      '<button class="btn" onclick="dkPendingAction('+index+',\'cancel\')">임시 반영 취소</button></div>';
  });
}

function dkHistoryDate(row) {
  if (row.createdAt && Number.isFinite(Date.parse(row.createdAt))) return new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(new Date(row.createdAt));
  const date = String(row.time || '').match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
  return date ? [date[1],date[2].padStart(2,'0'),date[3].padStart(2,'0')].join('-') : '';
}

function dkHistoryChange(value,other){
  if(value===undefined||value===null)return '—';
  if(typeof value!=='object')return String(value);
  if(Array.isArray(value))return value.map(item=>dkHistoryChange(item)).join(' / ')||'—';
  const labels={date:'거래일',location:'위치',hospital:'거래처',productId:'제품',qty:'수량',memo:'사유·비고',status:'상태',topTab:'상단 버튼',resolutionType:'확정 유형',confirmedAt:'확정 일시',resolvedAt:'정리 일시',type:'구분',lotNo:'LOT',expiryDate:'유효기간',upn:'UPN',name:'제품명',franchise:'Franchise',category:'카테고리',category2:'카테고리2',active:'사용 상태',purchase:'매입단가',sale:'판매단가',purchasePrice:'매입단가',defaultSalePrice:'기본판매단가',effective:'적용일',stock:'재고',base:'기준재고',total:'전체',success:'성공',failed:'오류',duplicates:'중복',before:'변경 전',after:'변경 후',changes:'상세 변경'};
  const lines=[];
  for(const [key,label] of Object.entries(labels)){
    const v=value[key];
    if(v===undefined || v===null || v==='' || other && JSON.stringify(v)===JSON.stringify(other[key]))continue;
    let shown=dkHistoryChange(v);
    if(key==='productId')shown=productById(v)?.name||v;
    if(key==='active')shown=v?'사용':'사용 중지';
    if(key==='qty')shown=qty(v)+' EA';
    if(['confirmedAt','resolvedAt'].includes(key)&&Number.isFinite(Date.parse(v)))shown=new Date(v).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'});
    lines.push(label+' '+shown);
  }
  return lines.join(' · ')||'—';
}

function renderHistory() {
  const types = byId('dkType'), selected = types.value, query = byId('dkQuery').value.trim().toLowerCase();
  types.innerHTML = dkOptions(state.history.map(row => row.type));
  types.value = selected;
  const start = byId('dkFrom').value, end = byId('dkTo').value;
  dkShown = state.history.filter(row => {
    const date = dkHistoryDate(row);
    if(dkCustomer()){
      const d=row.details||{}, linked=[row.location,d.hospital,d.location,d.before?.location,d.after?.location,...(d.after?.changes||[]).map(v=>v.location||v.hospital)];
      if(!linked.includes(dkCustomer()))return false;
    }
    return (!start || date && date >= start) && (!end || date && date <= end) &&
      (!types.value || row.type === types.value) &&
      [row.content,row.type,JSON.stringify(row.details || '')].some(x => String(x || '').toLowerCase().includes(query));
  }).map(r => [r.time,r.type,r.content,r.count,dkHistoryChange(r.details?.before,r.details?.after),dkHistoryChange(r.details?.after,r.details?.before)]);
  dkList('history',dkShown,renderHistory);
}

function initCustomerPage() {
  const page = document.body.dataset.customerPage, root = byId('customerPage');
  if (!root) return;
  if (page === 'upload') return initCustomerUpload();
  const dateFilters = dkLabel('시작일',dkInput('dkFrom','date'))+dkLabel('종료일',dkInput('dkTo','date'));
  const filters = '<button class="btn primary">조회</button><button type="reset" class="btn">초기화</button>';
  if (page === 'expiry') {
    root.innerHTML = '<div class="dk-metrics" id="dkMetrics"></div><form class="card dk-controls" id="dkFilters">'+
      dkLabel('위치',dkSelect('dkLocation'))+dkLabel('품목',dkInput('dkQuery','search','placeholder="UPN 또는 제품명 검색"'))+dateFilters+
      dkLabel('상태',dkSelect('dkStatus',dkOptions(['만료','3개월 이내','3~6개월','6~12개월','12개월 초과','미등록'])))+filters+
      '</form><div class="card"><div class="section-heading-row"><h3>유효기간 목록</h3>'+dkDownloadButton()+'</div>'+
      dkTable([...dkReportColumns.expiry,'관리'],'expiry')+'</div>';
  } else if (page === 'pending') {
    root.innerHTML = '<form class="card" id="dkPendingForm"><h3>미정리 재고 등록</h3><div class="dk-controls">'+
      dkLabel('거래일자',dkInput('dkDate','date','required'))+dkLabel('위치',dkSelect('dkPendingLocation'))+
      dkLabel('품목 검색',dkInput('dkProductQuery','search','placeholder="UPN 또는 제품명 검색"'))+dkLabel('제품명 · UPN',dkSelect('dkProduct'))+
      dkLabel('LOT',dkInput('dkLot'))+dkLabel('유효기간',dkInput('dkExpiry','date'))+
      dkLabel('수량 (EA)',dkInput('dkQty','number','min="1" step="1" value="1" required'))+dkLabel('사유',dkInput('dkMemo','text','required'))+
      '<button class="btn primary">임시 반영</button></div></form><div class="card"><div class="section-heading-row"><h3>처리 내역</h3>'+
      dkDownloadButton()+'</div><form class="dk-controls" id="dkFilters">'+dateFilters+
      dkLabel('상태',dkSelect('dkStatus',dkOptions(['미정리','정리완료','취소'])))+
      dkLabel('품목 또는 LOT',dkInput('dkQuery','search','placeholder="UPN, 제품명 또는 LOT"'))+filters+'</form>'+
      dkTable([...dkReportColumns.pending,'처리'],'pending')+'</div>';
    byId('dkDate').value = today();
    byId('dkPendingForm').onsubmit = dkSubmitPending;
    byId('dkProductQuery').oninput = renderPending;
    for (const id of ['dkProduct','dkLot']) byId(id).onchange = () => {
      byId('dkExpiry').value = dkExpiryCatalog().get(dkLotKey(byId('dkProduct').value,byId('dkLot').value.trim())) || '';
    };
    byId('dkStatus').onchange = renderPending;
  } else {
    root.innerHTML = '<form class="card dk-controls" id="dkFilters">'+dateFilters+dkLabel('유형',dkSelect('dkType'))+
      dkLabel('내용',dkInput('dkQuery','search','placeholder="내용, 제품명, LOT 검색"'))+filters+
      '</form><div class="card"><div class="section-heading-row"><h3>변경 및 처리 이력</h3>'+dkDownloadButton()+'</div>'+
      dkTable(dkReportColumns.history,'history')+'</div>';
  }
  const render = {expiry:renderExpiry,pending:renderPending,history:renderHistory}[page];
  const form = byId('dkFilters');
  if (form) {
    form.onsubmit = event => {event.preventDefault(); byId(page+'Pages').dataset.page = 1; render();};
    form.onreset = () => setTimeout(() => { byId(page+'Pages').dataset.page = 1; render(); },0);
  }
  byId('dkExport').onclick = () => dkExcel({expiry:'유효기간',pending:'미정리 재고',history:'처리 이력'}[page],dkReportColumns[page],dkShown);
  window.addEventListener('dk-state-updated',render);
  if (page==='expiry') window.addEventListener('dk-cloud-status',render);
  render();
}

document.addEventListener('DOMContentLoaded',initCustomerPage);