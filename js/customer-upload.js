const dkUploadLayouts = {
  '품목 Master':['UPN','제품명','Franchise','카테고리','카테고리2','상태'],
  '거래처 Master':['거래처코드','거래처명','담당자','연락처','주소','비고','매출마감일'],
  '재고수량':['UPN','위치','LOT','유효기간','재고수량','기준재고'],
  '입출고':['거래일자','위치','구분','UPN','LOT','유효기간','수량','비고'],
  '단가':['UPN','거래처','매입단가','판매단가','적용일'],
  '유효기간':['UPN','위치','LOT','유효기간'],
  '미정리 재고':['거래일자','위치','UPN','LOT','유효기간','수량','사유']
};
// 화면에 보이는 이름 (값은 기존 이력·링크와 맞추기 위해 그대로 둔다)
const dkUploadLabels = {'재고수량':'기초재고','단가':'단가 (매입·기본판매·거래처별)'};
// 예전 개별 업로드 양식의 열 이름도 받아들인다.
const dkUploadAliases = {
  '거래일자':['날짜','일자','거래일'],
  '위치':['병원','병원명','거래처','거래처명'],
  '거래처':['병원명','병원','거래처명'],
  '판매단가':['병원판매단가','기본판매단가'],
  '거래처코드':['병원코드','병원 코드','거래처 코드','code','Code','CODE'],
  '거래처명':['병원명','병원 명','거래처 명','name','Name','NAME'],
  '담당자':['담당자명'],
  '연락처':['전화번호'],
  '비고':['메모'],
  '매출마감일':['매출 마감일','마감일']
};
function dkUploadRow(row) {
  const out = {...row};
  for (const [key,aliases] of Object.entries(dkUploadAliases)) {
    if (String(out[key] ?? '').trim()) continue;
    const found = aliases.find(a => String(row[a] ?? '').trim());
    if (found) out[key] = row[found];
  }
  return out;
}
function dkUploadCutoff(text) {
  text = String(text ?? '').trim();
  if (!text) return undefined;
  let day = text === '말일' ? 0 : Number(text.replace(/[^0-9]/g,''));
  if (day === 31) day = 0;
  return Number.isInteger(day) && day >= 0 && day <= 30 && /[0-9]|말일/.test(text) ? day : NaN;
}
// 샘플양식에 넣는 예시 1행. 등록된 품목·거래처가 있으면 그 값을 써서 바로 검증을 통과하게 한다.
function dkUploadSampleRow(type) {
  const product = state.products.find(p => p.active !== false && dkUpn(p)) || state.products[0];
  const upn = product ? dkUpn(product) || product.id : 'UPN0001';
  const name = product?.name || '샘플 제품';
  const hospital = (state.hospitals || []).find(h => h.name && h.tradeEnded !== true)?.name || '샘플거래처';
  const day = today();
  const samples = {
    '품목 Master':[upn,name,product?.franchise || '',product?.category || '미분류',product?.category2 || '',product?.active === false ? '사용 중지' : '사용'],
    '거래처 Master':['H999','샘플거래처','홍길동','010-0000-0000','대구광역시 중구','예시 행입니다','말일'],
    '재고수량':[upn,'사무실','LOT0001','2027-12-31',10,5],
    '입출고':[day,hospital,'선납',upn,'LOT0001','2027-12-31',1,'예시 행입니다'],
    '단가':[upn,hospital,10000,15000,day],
    '유효기간':[upn,'사무실','LOT0001','2027-12-31'],
    '미정리 재고':[day,hospital,upn,'LOT0001','2027-12-31',1,'청구 대기']
  };
  return samples[type] || [];
}
let dkUploadSource = null;

function dkUploadNumber(value) {
  const text = String(value ?? '').trim();
  return text && /^-?(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(text) ? Number(text.replaceAll(',','')) : NaN;
}

function dkUploadExistingKey(type, item) {
  return JSON.stringify([type,item.date,item.location,item.type || '',item.productId,dkLot(item),Number(item.qty),item.memo || '']);
}

function dkUploadValidate(type, sources, mode) {
  const seen = new Set();
  const existing = new Set([
    ...state.transactions.map(t => dkUploadExistingKey('입출고',t)),
    ...state.overuses.map(t => dkUploadExistingKey('미정리 재고',{...t,type:''})),
    ...state.history.flatMap(h => h.details?.uploadKeys || [])
  ]);
  const byUpn = new Map(state.products.map(p => [dkUpn(p).toUpperCase(),p]));
  const byProductId = new Map(state.products.map(p => [String(p.id).toUpperCase(),p]));
  const locations = new Set(getLocations());
  return sources.map((raw,i) => {
    const row = dkUploadRow(raw);
    const get = key => String(row[key] ?? '').trim();
    const legacyId = get('ID') || get('품목ID');
    const product = byUpn.get(get('UPN').toUpperCase()) || (type !== '품목 Master' && legacyId ? byProductId.get(legacyId.toUpperCase()) : undefined);
    const upn = get('UPN') || (product ? dkUpn(product) : legacyId);
    const item = {productId:product?.id, location:get('위치'), lotNo:get('LOT'), type:get('구분'),
      qty:dkUploadNumber(row['수량']), date:dkISO(row['거래일자']), expiryDate:dkISO(row['유효기간']), memo:get(type === '미정리 재고' ? '사유' : '비고')};
    let issue = '', duplicate = false, key = '';
    if (type === '거래처 Master') {
      Object.assign(item,{code:get('거래처코드'),name:get('거래처명'),manager:get('담당자'),phone:get('연락처'),address:get('주소'),memo:get('비고'),cutoff:dkUploadCutoff(get('매출마감일'))});
      if (!item.name) issue = '거래처명을 입력하세요.';
      else if (Number.isNaN(item.cutoff)) issue = '매출마감일은 말일 또는 1~30으로 입력하세요.';
      key = item.code ? 'code:'+item.code : 'name:'+item.name;
      if (!issue && seen.has(key)) duplicate = true;
      if (!issue) seen.add(key);
      return {line:i+2,product:null,item,upn:item.code,issue,duplicate,key};
    }
    if (!upn || (!product && type !== '품목 Master')) issue = '등록된 UPN을 확인하세요.';
    if (!issue && type === '품목 Master') {
      const status = get('상태');
      if (!get('제품명') || status && !['사용','사용 중지'].includes(status)) issue = '제품명 및 상태 형식을 확인하세요.';
      Object.assign(item,{upn,name:get('제품명'),franchise:get('Franchise'),category:get('카테고리') || '미분류',category2:get('카테고리2'),active:status ? status === '사용' : product?.active !== false});
      key = upn.toUpperCase();
    }
    if (!issue && dkCustomer() && item.location && !dkIncludesLocation(item.location)) issue='선택한 거래처와 위치가 다릅니다.';
    if (!issue && ['재고수량','유효기간','입출고','미정리 재고'].includes(type) && !locations.has(item.location)) issue = '등록된 위치를 확인하세요.';
    if (!issue && type === '재고수량') {
      item.stock = dkUploadNumber(row['재고수량']);
      item.base = get('기준재고') ? dkUploadNumber(row['기준재고']) : undefined;
      if (!Number.isSafeInteger(item.stock) || mode === 'replace' && item.stock < 0 || item.base !== undefined && (!Number.isSafeInteger(item.base) || item.base < 0)) issue = '재고수량 또는 기준재고를 확인하세요.';
      else if (get('유효기간') && (!item.expiryDate || !item.lotNo)) issue = '유효기간을 넣을 때는 LOT도 입력하고 날짜 형식을 확인하세요.';
      key = JSON.stringify([upn.toUpperCase(),item.location,item.lotNo]);
    }
    if (!issue && type === '단가') {
      item.hospital = get('거래처');
      if(dkCustomer() && item.hospital!==dkCustomer())issue='선택한 거래처와 단가 거래처가 다릅니다.';
      item.purchase = get('매입단가') ? dkUploadNumber(row['매입단가']) : null;
      item.sale = dkUploadNumber(row['판매단가']);
      item.effective = get('적용일') ? dkISO(row['적용일']) : today();
      if (![item.sale,...(item.purchase === null ? [] : [item.purchase])].every(n => Number.isSafeInteger(n) && n >= 0) || !item.effective) issue = '단가와 적용일을 확인하세요.';
      if (item.hospital && !state.hospitals.some(h=>h.name===item.hospital)) issue = '등록된 거래처를 확인하세요.';
      key = JSON.stringify([upn.toUpperCase(),item.hospital]);
    }
    if (!issue && type === '유효기간') {
      if (!item.lotNo || !item.expiryDate) issue = 'LOT와 유효기간을 확인하세요.';
      key = JSON.stringify([upn.toUpperCase(),item.lotNo]);
    }
    if (!issue && ['입출고','미정리 재고'].includes(type)) {
      if (product.active === false || !item.date || !Number.isSafeInteger(item.qty) || item.qty <= 0 ||
          get('유효기간') && (!item.expiryDate || !item.lotNo)) issue = '사용 상태, 거래일자, 수량, LOT·유효기간을 확인하세요.';
      else if (dkTradeEnded(item.location)) issue = '거래 종료된 거래처입니다.';
      else if (isMonthClosed(item.date)) issue = '마감된 월입니다.';
      else if (type === '미정리 재고' && !dkPreparePending(item)) issue = '미정리 사유를 입력하세요.';
      else if (type === '입출고' && (!['입고','사용','선납','회수','조정(+)','조정(-)'].includes(item.type) ||
        ['선납','회수'].includes(item.type) && item.location === '사무실')) issue = '거래 유형과 이동 위치를 확인하세요.';
      key = dkUploadExistingKey(type,item);
      if (!issue && existing.has(key)) duplicate = true;
    }
    if (!issue && seen.has(key)) duplicate = true;
    if (!issue) seen.add(key);
    return {line:i+2,product,item,upn,issue,duplicate,key};
  });
}

function dkUploadCommit(type, ready, mode) {
  const now = new Date().toISOString(), changes = [], keys = [], touched = new Set();
  for (const {item,product,key} of ready) {
    if (type === '거래처 Master') {
      ensureV6State();
      ensureHospitalState();
      const used = new Set(state.hospitals.map(h => String(h.code || '').trim()).filter(Boolean));
      let hospital = item.code && state.hospitals.find(h => String(h.code || '').trim() === item.code) || state.hospitals.find(h => String(h.name || '').trim() === item.name);
      const before = hospital ? {...hospital} : null;
      if (!hospital) { hospital = {}; state.hospitals.push(hospital); }
      migrateHospitalReferences(String(hospital.name || '').trim(),item.name);
      Object.assign(hospital,{code:item.code || hospital.code || nextHospitalCode(used),name:item.name,manager:item.manager,phone:item.phone,address:item.address,memo:item.memo});
      if (item.cutoff !== undefined) hospital.salesCutoffDay = item.cutoff;
      sortHospitalMaster();
      changes.push({code:hospital.code,before,after:{...hospital}});
    } else if (type === '품목 Master') {
      const p = product || {id:createEventId('product'),stock:{},purchasePrice:0,defaultSalePrice:0};
      if (!product) state.products.push(p);
      const props = ['upn','name','franchise','category','category2','active'];
      const before = product ? Object.fromEntries(props.map(k => [k,product[k]])) : null;
      for (const field of props) p[field] = item[field];
      p.masterUpdatedAt = now;
      changes.push({upn:p.upn,before,after:Object.fromEntries(props.map(k => [k,p[k]]))});
    } else if (type === '재고수량') {
      product.stock ||= {};
      const cell = product.stock[item.location] ||= {};
      const before = {...cell, lots:{...(cell.lots || {})}};
      // 덮어쓰기: 같은 파일 안의 같은 품목·위치 행(LOT별)을 합쳐 기초재고로 삼는다.
      const cellKey = product.id+'\u001f'+item.location;
      if (mode === 'replace' && !touched.has(cellKey)) { cell.stock = 0; cell.lots = {}; touched.add(cellKey); }
      cell.stock = Number(cell.stock || 0)+item.stock;
      if (item.lotNo) {
        cell.lots ||= {};
        cell.lots[item.lotNo] = Number(cell.lots[item.lotNo] || 0)+item.stock;
        if (!cell.lots[item.lotNo]) delete cell.lots[item.lotNo];
        if (item.expiryDate) dkSetExpiry(product,item.lotNo,item.expiryDate,item.location);
      }
      if (cell.lots && !Object.keys(cell.lots).length) delete cell.lots;
      if (item.base !== undefined) cell.base = item.base;
      cell.inventoryUpdatedAt = now;
      changes.push({upn:dkUpn(product),location:item.location,before,after:{...cell}});
    } else if (type === '단가') {
      const existing = item.hospital ? state.hospitalPrices.find(row=>row.productId===product.id&&row.hospitalName===item.hospital) : product;
      const before = {purchase:product.purchasePrice,sale:item.hospital?existing?.salePrice:product.defaultSalePrice,effective:existing?.priceEffectiveDate};
      if(item.hospital)setHospitalPrice(product.id,item.hospital,item.sale,item.effective);
      else setDefaultSalePrice(product,item.sale,item.effective);
      if (item.purchase !== null) setPurchasePrice(product,item.purchase,item.effective);
      changes.push({upn:dkUpn(product),hospital:item.hospital,before,after:{purchase:item.purchase,sale:item.sale,effective:item.effective}});
    } else if (type === '유효기간') {
      changes.push({upn:dkUpn(product),lot:item.lotNo,...dkSetExpiry(product,item.lotNo,item.expiryDate,item.location)});
    } else if (type === '미정리 재고') {
      changes.push(dkRegisterPending(item));
      keys.push(key);
    } else {
      const tx = {...item,id:createEventId('tx'),source:'validated-upload',createdAt:now,updatedAt:now};
      state.transactions.unshift(tx);
      changes.push(tx);
      keys.push(key);
    }
  }
  return {changes,keys};
}

function renderCustomerUpload() {
  const type = byId('dkUploadType').value;
  byId('dkStockMode').hidden = type !== '재고수량';
  const rows = dkUploadSource ? dkUploadValidate(type,dkUploadSource.rows,byId('dkMode').value) : [];
  const count = (status, total) => '<div class="card dk-metric"><span>'+status+'</span><strong>'+qty(total)+'건</strong></div>';
  const errors = rows.filter(r => r.issue).length, duplicates = rows.filter(r => r.duplicate).length;
  byId('dkUploadMetrics').innerHTML = count('전체',rows.length)+count('반영 가능',rows.length-errors-duplicates)+count('오류',errors)+count('중복',duplicates);
  dkList('uploads',rows.map(r => [r.line,r.upn,type === '거래처 Master' ? r.item.name : type === '단가' ? (r.item.hospital || '기본 판매단가') : r.item.location,r.issue || (r.duplicate ? '중복 · 제외' : '반영 가능')]),renderCustomerUpload);
  byId('dkApply').disabled = !dkUploadSource || rows.length-errors-duplicates <= 0;
}

function initCustomerUpload() {
  byId('customerPage').innerHTML = '<div class="card"><h3>업로드 유형 선택</h3><div class="dk-controls">'+
    dkLabel('유형',dkSelect('dkUploadType',Object.keys(dkUploadLayouts).map(v => '<option value="'+dkText(v)+'">'+dkText(dkUploadLabels[v] || v)+'</option>').join('')))+
    '<div id="dkStockMode">'+dkLabel('기초재고 반영 방식',dkSelect('dkMode','<option value="replace">기초재고 덮어쓰기</option><option value="delta">기초재고 증감</option>'))+'</div>'+
    '<button type="button" class="btn" id="dkSample">샘플양식 다운로드</button></div>'+
    '<label class="dk-upload-drop"><strong>업로드할 엑셀 파일 선택</strong><input id="dkFile" type="file" accept=".xlsx,.xls"></label></div>'+
    '<div class="dk-metrics" id="dkUploadMetrics"></div><div class="card"><div class="section-heading-row"><h3>데이터 미리보기</h3>'+
    '<div><button class="btn" id="dkClear">초기화</button> <button class="btn primary" id="dkApply">정상 행 최종 반영</button></div></div>'+
    '<p id="dkUploadResult" aria-live="polite"></p>'+dkTable(['엑셀 행','UPN·코드','위치·거래처','검증 결과'],'uploads')+'</div>'+
    '<div class="card"><h3>공급사 양식</h3><a class="btn" href="transaction.html?tab=inbound">입고·회수 양식</a> <a class="btn" href="transaction.html?tab=outbound">출고 양식</a></div>';
  const hint = document.createElement('p'); hint.className='hint';
  const hints = {
    '재고수량':'LOT·유효기간은 선택 입력입니다. LOT를 비운 수량은 LOT 미지정으로 표시합니다. 같은 품목·위치를 LOT별로 여러 행 입력할 수 있습니다.',
    '단가':'거래처를 비우면 기본 판매단가를 반영합니다. 매입단가를 비우면 매입단가는 바꾸지 않고, 적용일을 비우면 오늘 날짜로 반영합니다. 식별코드와 LOT의 앞자리 0을 유지하려면 엑셀에서 텍스트 형식으로 입력하세요.'
  };
  byId('dkFile').closest('.card').append(hint);
  const selectTypeHint = () => { const text = hints[byId('dkUploadType').value]; hint.hidden = !text; hint.textContent = text || ''; };
  const reset = () => {
    selectTypeHint();
    dkUploadSource = null;
    byId('dkFile').value = '';
    byId('uploadsPages').dataset.page = 1;
    byId('dkUploadResult').textContent = '';
    renderCustomerUpload();
  };
  const requested = new URLSearchParams(window.location.search).get('type');
  if (Object.hasOwn(dkUploadLayouts,requested)) byId('dkUploadType').value = requested;
  byId('dkUploadType').onchange = reset;
  byId('dkMode').onchange = renderCustomerUpload;
  byId('dkClear').onclick = reset;
  byId('dkSample').onclick = () => {
    const type = byId('dkUploadType').value;
    dkExcel((dkUploadLabels[type] || type).replace(/ \(.*\)/,'')+' 업로드 양식',dkUploadLayouts[type],[dkUploadSampleRow(type)]);
  };
  byId('dkFile').onchange = async event => {
    const file = event.target.files[0], type = byId('dkUploadType').value;
    dkUploadSource = null;
    renderCustomerUpload();
    if (!file) return;
    try {
      const bytes = await file.arrayBuffer();
      if (event.target.files[0] !== file || byId('dkUploadType').value !== type) return;
      const workbook = XLSX.read(bytes,{type:'array'});
      const sources = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]],{defval:''});
      if (!sources.length) throw new Error('빈 파일입니다.');
      const fingerprint = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n => n.toString(16).padStart(2,'0')).join('');
      if (event.target.files[0] !== file || byId('dkUploadType').value !== type) return;
      dkUploadSource = {file:file.name,rows:sources,fingerprint};
      byId('dkUploadResult').textContent = file.name;
      byId('uploadsPages').dataset.page = 1;
      renderCustomerUpload();
    } catch (error) {
      byId('dkUploadResult').textContent = '미리보기를 열지 못했습니다. 엑셀 양식과 입력 행을 확인하세요.';
    }
  };
  byId('dkApply').onclick = () => {
    if (!dkUploadSource) return;
    const type = byId('dkUploadType').value, mode = byId('dkMode').value;
    const uploadId = type+'::'+dkUploadSource.fingerprint;
    if (state.history.some(h => h.details?.uploadId === uploadId)) return alert('이미 반영한 파일입니다.');
    const rows = dkUploadValidate(type,dkUploadSource.rows,mode), ready = rows.filter(r => !r.issue && !r.duplicate);
    if (!ready.length || !confirm(ready.length+'건을 최종 반영할까요? 오류 및 중복 행은 제외됩니다.')) return;
    const {file} = dkUploadSource;
    const {changes,keys} = dkUploadCommit(type,ready,mode);
    const failed = rows.filter(r => r.issue).length, duplicates = rows.filter(r => r.duplicate).length;
    addHistory('엑셀 업로드',type+' / '+file,ready.length,{uploadId,uploadKeys:keys,after:{total:rows.length,success:ready.length,failed,duplicates,changes}});
    reset();
    byId('dkUploadResult').textContent = '반영 '+qty(ready.length)+'건 · 오류 '+qty(failed)+'건 · 중복 '+qty(duplicates)+'건';
  };
  selectTypeHint();
  window.addEventListener('dk-state-updated',renderCustomerUpload);
  renderCustomerUpload();
}