function txSalePrice(t){ return getHospitalPriceOn(t.productId, t.location, t.date); }
function txAmount(t){ return Number(t.qty||0) * txSalePrice(t); }
function txImpactText(t){const q=qty(t.qty);if(t.type==='선납')return `사무실 -${q} / ${t.location} +${q}`;if(t.type==='회수')return `사무실 +${q} / ${t.location} -${q}`;if(t.type==='사용')return `${t.location} -${q}`;if(t.type==='입고')return `${t.location} +${q}`;if(t.type==='조정(+)')return `${t.location} +${q}`;if(t.type==='조정(-)'||t.type==='과사용')return `${t.location} -${q}`;return '';}

let editingTransactionId='';

function resetManualTxForm(){
  editingTransactionId='';
  byId('mDate').value=today();
  byId('mLoc').selectedIndex=0;
  if(dkCustomer())byId('mLoc').value=dkCustomer();
  byId('mType').value='입고';
  byId('mProd').value='';
  byId('mQty').value=1;
  byId('mMemo').value='';
  byId('mLot').value='';
  byId('mExpiry').value='';
  dkRefreshTransactionLots();
  const saveButton=byId('manualTxSaveBtn');
  if(saveButton)saveButton.textContent='등록';
  byId('manualTxCancelBtn')?.classList.add('hidden');
  saveCurrentPageDraft();
}

function confirmManualTxStock(tx, previous){
  const warnings=[];
  const productIds=new Set([tx.productId,previous?.productId]);
  const locations=new Set(['사무실',tx.location,previous?.location]);
  for(const productId of productIds){
    const product=state.products.find(row=>row.id===productId);
    if(!product)continue;
    for(const location of locations){
      if(!location)continue;
      const added=tx.productId===productId?transactionEffectForLocation(tx,location):0;
      const removed=previous?.productId===productId?transactionEffectForLocation(previous,location):0;
      const change=added-removed;
      if(change>=0)continue;
      const projected=currentQty(product,location)+change;
      if(projected<0)warnings.push(`${product.name} (${location}): ${qty(projected)}개`);
    }
  }
  if(!warnings.length)return true;
  const action=previous?'수정':'등록';
  return confirm(`거래 ${action} 후 현재고가 음수가 됩니다.\n\n${warnings.join('\n')}\n\n그래도 ${action}하시겠습니까?`);
}

function addManualTx(){
  const now=new Date().toISOString();
  const tx = {
    date: byId('mDate').value || today(),
    location: dkCustomer() || byId('mLoc').value,
    type: byId('mType').value,
    productId: byId('mProd').value,
    qty: Number(byId('mQty').value),
    lotNo: byId('mLot').value.trim(),
    expiryDate: byId('mExpiry').value,
    memo: byId('mMemo').value.trim(),
    updatedAt:now
  };
  if(!productById(tx.productId) || !getLocations().includes(tx.location) || !dkISO(tx.date) || !Number.isSafeInteger(tx.qty) || tx.qty<=0) return alert('날짜, 위치, 품목과 수량을 확인하세요.');
  if(tx.expiryDate && !tx.lotNo) return alert('유효기간을 입력할 때는 LOT를 입력하세요.');
  if(productById(tx.productId).active===false && !editingTransactionId) return alert('사용 중지 품목입니다.');
  if(!ensureMonthOpen(tx.date,editingTransactionId?'거래를 수정':'거래를 등록'))return;
  if(tx.type === '선납' && tx.location === '사무실') return alert('선납은 병원에 재고가 입고되는 거래입니다. 위치를 병원으로 선택하세요.');
  if(tx.type === '회수' && tx.location === '사무실') return alert('회수는 병원 재고를 사무실로 회수하는 거래입니다. 위치를 병원으로 선택하세요.');
  if(editingTransactionId){
    const index=state.transactions.findIndex(row=>String(row.id)===String(editingTransactionId));
    if(index<0)return alert('수정할 거래를 찾을 수 없습니다. 화면을 새로고침한 뒤 다시 시도하세요.');
    if(state.transactions[index].location!==tx.location&&dkTradeEnded(tx.location))return alert('거래 종료된 거래처로 이동할 수 없습니다.');
    if(!ensureMonthOpen(state.transactions[index].date,'기존 거래를 수정'))return;
    if(!confirmManualTxStock(tx,state.transactions[index]))return;
    tx.id=state.transactions[index].id;
    tx.createdAt=state.transactions[index].createdAt||now;
    const before=state.transactions[index];
    state.transactions[index]=Object.assign({},before,tx);
    addHistory('거래수정', `${productById(tx.productId).name} / ${tx.location} / ${tx.type}`, 1,{before,after:state.transactions[index]});
  }else{
    if(dkTradeEnded(tx.location))return alert('거래 종료된 거래처에는 새 거래를 등록할 수 없습니다.');
    if(!confirmManualTxStock(tx))return;
    tx.id=createEventId('tx');
    tx.createdAt=now;
    state.transactions.unshift(tx);
    addHistory('거래등록', `${productById(tx.productId).name} / ${tx.location} / ${tx.type}`, 1,{after:tx});
  }
  resetManualTxForm();
  renderTx();
}
function editTransaction(id){
  const tx=state.transactions.find(row=>String(row.id)===String(id));
  if(!tx)return alert('수정할 거래를 찾을 수 없습니다.');
  if(!ensureMonthOpen(tx.date,'거래를 수정'))return;
  if(tx.type==='과사용'||tx.overuseId)return alert('미정리 재고관리에서 처리한 거래입니다.');
  editingTransactionId=String(tx.id);
  byId('mDate').value=tx.date||today();
  byId('mLoc').value=tx.location||'';
  byId('mType').value=tx.type||'입고';
  if(![...byId('mProd').options].some(option=>option.value===tx.productId))byId('mProd').add(new Option(productById(tx.productId)?.name||tx.productId,tx.productId));
  byId('mProd').value=tx.productId||'';
  byId('mLot').value=dkLot(tx);
  byId('mExpiry').value=tx.expiryDate||'';
  dkRefreshTransactionLots();
  byId('mQty').value=Number(tx.qty||1);
  byId('mMemo').value=tx.memo||'';
  byId('manualTxSaveBtn').textContent='수정 저장';
  byId('manualTxCancelBtn')?.classList.remove('hidden');
  saveCurrentPageDraft();
  document.querySelector('.main')?.scrollTo?.({top:0,behavior:'smooth'});
  window.scrollTo({top:0,behavior:'smooth'});
}
function cancelTransactionEdit(){resetManualTxForm();}
function deleteTransaction(id){
  const index=state.transactions.findIndex(row=>String(row.id)===String(id));
  if(index<0)return alert('삭제할 거래를 찾을 수 없습니다.');
  const tx=state.transactions[index];
  if(!ensureMonthOpen(tx.date,'거래를 삭제'))return;
  if(tx.type==='과사용'||tx.overuseId)return alert('미정리 재고관리에서 처리한 거래입니다.');
  const product=productById(tx.productId);
  if(!confirm(`${tx.date||''} / ${tx.location||''} / ${product?.name||tx.productId||''} 거래를 삭제할까요?\n삭제하면 재고에도 즉시 반영됩니다.`))return;
  state.transactions.splice(index,1);
  if(!Array.isArray(state.deletedTransactionIds))state.deletedTransactionIds=[];
  if(tx.id&&!state.deletedTransactionIds.includes(String(tx.id)))state.deletedTransactionIds.push(String(tx.id));
  addHistory('거래삭제',`${product?.name||tx.productId} / ${tx.location} / ${tx.type}`,1,{before:tx});
  if(String(editingTransactionId)===String(id))resetManualTxForm();
  renderTx();
}
function transactionDuplicateSignature(tx){
  return [tx.date||'',tx.location||'',tx.type||'',tx.productId||'',Number(tx.qty||0),dkLot(tx),tx.memo||''].join('\u001f');
}
function removeDuplicateTransactions(){
  const seen=new Set(),duplicates=[];
  state.transactions.forEach(tx=>{
    if(tx.type==='과사용'||tx.overuseId||isMonthClosed(tx.date))return;
    const signature=transactionDuplicateSignature(tx);
    if(seen.has(signature))duplicates.push(tx);else seen.add(signature);
  });
  if(!duplicates.length)return alert('동일하게 반복 등록된 거래가 없습니다.');
  if(!confirm(`내용이 완전히 같은 중복 거래 ${duplicates.length}건을 정리할까요?\n각 조합에서 가장 최근에 표시된 1건은 유지합니다.`))return;
  const duplicateIds=new Set(duplicates.map(tx=>String(tx.id)));
  state.transactions=state.transactions.filter(tx=>!duplicateIds.has(String(tx.id)));
  if(!Array.isArray(state.deletedTransactionIds))state.deletedTransactionIds=[];
  duplicateIds.forEach(id=>{if(id&&!state.deletedTransactionIds.includes(id))state.deletedTransactionIds.push(id);});
  addHistory('중복거래정리','동일 거래 중복 제거',duplicates.length);
  renderTx();
}
const dkTxHeadings=['일자','위치','구분','UPN','제품명','LOT','유효기간','수량','판매단가','거래금액','재고반영','비고'];
function dkFilteredTransactions(){
  const start=byId('txFrom').value,end=byId('txTo').value,query=byId('txQuery').value;
  return state.transactions.filter(t=>dkIncludesLocation(t.location)&&(!start||t.date>=start)&&(!end||t.date<=end)&&dkMatches(productById(t.productId),query))
    .slice().sort((a,b)=>String(b.date).localeCompare(String(a.date)));
}
function dkTransactionValues(t, catalog){
  const p=productById(t.productId);
  return [t.date,t.location,t.type==='과사용'?'미정리 임시 차감':t.type,dkUpn(p)||t.productId,p?.name,dkLot(t),
    catalog.get(dkLotKey(t.productId,dkLot(t))) ?? t.expiryDate,t.qty,txSalePrice(t),txAmount(t),txImpactText(t),t.memo];
}
function renderTx(){
  const catalog=dkExpiryCatalog();
  const page=dkPage('tx',dkFilteredTransactions(),renderTx);
  byId('txTable').innerHTML=page.map((t,i)=>{
    const actions=t.type==='과사용'||t.overuseId?'<a href="pending.html">미정리 재고관리</a>':
      '<button type="button" class="btn" data-edit="'+i+'">수정</button> <button type="button" class="btn danger" data-delete="'+i+'">삭제</button>';
    return '<tr>'+dkTransactionValues(t,catalog).map((v,j)=>'<td>'+dkText(j===7?qty(v)+' EA':j===8||j===9?money(v)+'원':v)+'</td>').join('')+'<td>'+actions+'</td></tr>';
  }).join('')||'<tr><td colspan="13" class="empty">거래 내역이 없습니다.</td></tr>';
  byId('txTable').querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>editTransaction(page[b.dataset.edit].id));
  byId('txTable').querySelectorAll('[data-delete]').forEach(b=>b.onclick=()=>deleteTransaction(page[b.dataset.delete].id));
  dkRefreshTransactionLots();
}
function dkFilterTransactions(){byId('txPages').dataset.page=1;renderTx();}
function dkResetTransactions(){['txFrom','txTo','txQuery'].forEach(id=>byId(id).value='');dkFilterTransactions();}
function dkExportTransactions(){
  const catalog=dkExpiryCatalog();
  dkExcel('입출고 내역',dkTxHeadings,dkFilteredTransactions().map(t=>dkTransactionValues(t,catalog)));
}
function dkRefreshTransactionLots(fill=false){
  const id=byId('mProd').value,loc=byId('mLoc').value,type=byId('mType').value;
  const source=type==='선납'?'사무실':loc;
  const lots=[...new Set(dkLotRows().filter(r=>r.productId===id&&r.lot&&r.location===source&&r.count>0).map(r=>r.lot))];
  byId('mLotOptions').innerHTML=lots.map(lot=>'<option value="'+dkText(lot)+'"></option>').join('');
  if(fill)byId('mExpiry').value=dkExpiryCatalog().get(dkLotKey(id,byId('mLot').value.trim()))||'';
}
function handleTxUpload(e){
  const file = e.target.files[0];
  if(!file) return;
  readWorkbook(file, rows => {
    let ok = 0, skip = 0, closedSkip = 0;
    rows.forEach(r => {
      const productId = String(r['ID'] || r['품목ID'] || '').trim();
      const name = r['품목명'];
      const p = productId ? state.products.find(x => String(x.id) === productId) : state.products.find(x => x.name === name);
      const type = r['구분'] || '사용';
      const location = r['병원'] || r['위치'] || '사무실';
      const qtyValue = parseNumber(r['수량']);
      const txDate=normalizeDate(r['날짜']);
      if(isMonthClosed(txDate)){closedSkip++;return;}
      if(!p || !qtyValue) { skip++; return; }
      if(['선납','회수'].includes(type) && location === '사무실') { skip++; return; }

      const now=new Date().toISOString();
      state.transactions.unshift({
        id:createEventId('tx'),
        date: txDate,
        location,
        type,
        productId: p.id,
        qty: qtyValue,
        memo: r['비고'] || '',
        createdAt:now,
        updatedAt:now
      });
      ok++;
    });
    addHistory('거래업로드', file.name, ok);
    byId('txUploadResult').innerHTML = `<span class="pill ok">${ok}건 반영</span>` + (skip ? ` <span class="pill warn">${skip}건 제외</span>` : '') + (closedSkip ? ` <span class="pill warn">마감월 ${closedSkip}건 제외</span>` : '');
    renderTx();
  });
}
document.addEventListener('DOMContentLoaded',()=>{
  byId('mDate').value=today();locationOptions(byId('mLoc'));productOptions(byId('mProd'));byId('mProd').value='';
  for(const id of ['mProd','mLoc','mType','mLot'])byId(id).addEventListener('change',()=>dkRefreshTransactionLots(true));
  renderTx();
});


// 품목명 검색 팝업: 카테고리 필터 + 품목명 LIKE(부분 일치) 검색
let activeProductSelectId = 'mProd';

function openProductSearchPopup(targetSelectId='mProd'){
  activeProductSelectId = targetSelectId;
  const modal = byId('productSearchModal');
  if(!modal) return;
  categoryOptions(byId('psCat'), true);
  const selectedId = byId(targetSelectId)?.value;
  const selectedProduct = productById(selectedId);
  if(selectedProduct && byId('psCat')) byId('psCat').value = selectedProduct.category || '';
  if(byId('psKeyword')) byId('psKeyword').value = '';
  modal.classList.remove('hidden');
  renderProductSearchResults();
  setTimeout(()=>byId('psKeyword')?.focus(), 0);
}

function closeProductSearchPopup(){
  byId('productSearchModal')?.classList.add('hidden');
}

function normalizeSearchText(value){
  return String(value || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function renderProductSearchResults(){
  const tbody = byId('psResults');
  if(!tbody) return;
  const category = byId('psCat')?.value || '';
  const keyword = normalizeSearchText(byId('psKeyword')?.value || '');
  const rows = state.products
    .filter(p => p.active!==false)
    .filter(p => !category || (p.category || '미분류') === category)
    .filter(p => !keyword || dkMatches(p,keyword) || normalizeSearchText(p.category).includes(keyword))
    .sort((a,b) => String(a.category||'').localeCompare(String(b.category||''), 'ko') || String(a.name||'').localeCompare(String(b.name||''), 'ko'))
    .slice(0, 300);

  tbody.innerHTML = rows.map(p => `
    <tr class="click-row" ondblclick="selectProductFromPopup('${p.id}')">
      <td><button type="button" class="btn small-btn primary" onclick="selectProductFromPopup('${p.id}')">선택</button></td>
      <td>${dkText(dkUpn(p))}</td>
      <td>${dkText(p.category || '미분류')}</td>
      <td>${dkText(p.name)}</td>
      <td>${qty(currentQty(p))}</td>
    </tr>`).join('') || '<tr><td colspan="5" class="empty">검색 결과가 없습니다.</td></tr>';
}

function selectProductFromPopup(productId){
  const select = byId(activeProductSelectId);
  if(select){select.value=productId;select.dispatchEvent(new Event('change'));}
  closeProductSearchPopup();
}

document.addEventListener('keydown', (e)=>{
  if(e.key === 'Escape' && !byId('productSearchModal')?.classList.contains('hidden')) closeProductSearchPopup();
});

function downloadTxSample(){
  const p=state.products[0]||{};
  const rows=[['날짜','병원','구분','ID','품목명','수량','비고'],[today(),'경북대','선납',p.id||'',p.name||'',1,'사무실 → 병원'],[today(),'경북대','사용',p.id||'',p.name||'',1,'병원 사용'],[today(),'경북대','회수',p.id||'',p.name||'',1,'병원 → 사무실']];
  if(window.XLSX){
    const ws=XLSX.utils.aoa_to_sheet(rows);
    const wb=XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '거래업로드');
    XLSX.writeFile(wb, 'Transaction_upload.xlsx');
  } else {
    download('Transaction_upload.csv',toCSV(rows),'text/csv;charset=utf-8');
  }
}
