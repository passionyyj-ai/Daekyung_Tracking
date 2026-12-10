let dkMasterRows=[];
const dkMasterColumns=['Franchise','카테고리','카테고리2','UPN','제품명','현재고','상태'];
function dkMasterValues(p){return [p.franchise,p.category,p.category2,dkUpn(p),p.name,currentQty(p,dkCustomer()),p.active===false?'사용 중지':'사용'];}
function renderMaster(){
  ensureV6State();
  const franchise=byId('masterFranchise'),category2=byId('masterCategory2');
  const category=byId('masterCat').value;
  for(const [select,values] of [[franchise,state.products.map(p=>p.franchise)],
    [category2,state.products.filter(p=>(!category||p.category===category)&&(!franchise.value||p.franchise===franchise.value)).map(p=>p.category2)]]){
    const previous=select.value;
    select.innerHTML=dkOptions(values);
    if([...select.options].some(o=>o.value===previous))select.value=previous;
  }
  const upn=byId('masterId').value.trim().toLowerCase(), stateFilter=byId('masterStatus').value;
  const all=state.products, active=all.filter(p=>p.active!==false).length;
  byId('masterMetrics').innerHTML=[['전체 품목',all.length],['사용 중',active],['사용 중지',all.length-active]].map(([label,n])=>
    '<div class="card dk-metric"><span>'+label+'</span><strong>'+qty(n)+'품목</strong></div>').join('');
  dkMasterRows=all.filter(p=>(!upn||dkUpn(p).toLowerCase().includes(upn))&&dkMatches(p,byId('masterSearch').value)&&
    (!category||p.category===category)&&(!franchise.value||p.franchise===franchise.value)&&(!category2.value||p.category2===category2.value)&&
    (!stateFilter||(p.active===false?'inactive':'active')===stateFilter));
  const visible=dkPage('master',dkMasterRows,renderMaster);
  byId('masterTable').innerHTML=visible.map((p,i)=>'<tr>'+dkMasterValues(p).map((v,j)=>'<td>'+dkText(j===5?qty(v)+' EA':v)+'</td>').join('')+
    '<td><button class="btn" data-product-index="'+i+'">수정</button> <a class="btn" href="hospital_price.html?productId='+encodeURIComponent(p.id)+'">단가</a></td></tr>').join('')||
    '<tr><td colspan="8" class="empty">품목이 없습니다.</td></tr>';
  byId('masterTable').querySelectorAll('[data-product-index]').forEach(button=>button.onclick=()=>editProductMaster(visible[button.dataset.productIndex].id));
}
function dkMasterFilter(){byId('masterPages').dataset.page=1;renderMaster();}
function dkMasterReset(){['masterId','masterCat','masterSearch','masterFranchise','masterCategory2','masterStatus'].forEach(id=>byId(id).value='');dkMasterFilter();}
function dkMasterExport(){dkExcel('품목 Master',dkMasterColumns,dkMasterRows.map(dkMasterValues));}
function editProductMaster(id){
  const p=productById(id); if(!p)return;
  byId('pmTitle').textContent='품목 수정';
  if(!byId('pmDialog').open)byId('pmDialog').showModal();
  const values={pmStableId:p.id,pmId:dkUpn(p),pmName:p.name,pmCat:p.category,pmCategory2:p.category2,pmFranchise:p.franchise,
    pmStatus:p.active===false?'inactive':'active',pmPurchase:p.purchasePrice||0,pmDefaultSale:defaultSalePrice(p)};
  for(const [key,value] of Object.entries(values))byId(key).value=value||'';
  byId('pmId').scrollIntoView({block:'center'});
  byId('pmId').focus();
}
function clearProductMasterForm(){
  ['pmStableId','pmId','pmCat','pmName','pmFranchise','pmCategory2'].forEach(id=>byId(id).value='');
  ['pmPurchase','pmDefaultSale'].forEach(id=>byId(id).value=0);
  byId('pmStatus').value='active';
}
function saveProductMaster(){
  const upn=byId('pmId').value.trim(), name=byId('pmName').value.trim(), id=byId('pmStableId').value;
  if(!upn||!name)return alert('UPN과 제품명을 입력하세요.');
  if(state.products.some(p=>p.id!==id&&dkUpn(p).toUpperCase()===upn.toUpperCase()))return alert('이미 등록된 UPN입니다.');
  const existing=id?productById(id):null;
  if(id&&!existing)return alert('수정할 품목을 찾을 수 없습니다.');
  const p=existing||{id:createEventId('product'),stock:{}};
  const fields={upn,name,category:byId('pmCat').value.trim()||'미분류',category2:byId('pmCategory2').value.trim(),franchise:byId('pmFranchise').value.trim(),
    active:byId('pmStatus').value==='active',purchasePrice:parseNumber(byId('pmPurchase').value),defaultSalePrice:parseNumber(byId('pmDefaultSale').value)};
  const before=existing?Object.fromEntries(Object.keys(fields).map(key=>[key,p[key]])):null;
  const now=new Date().toISOString();
  const {purchasePrice:newPurchase,defaultSalePrice:newSale,...masterFields}=fields;
  Object.assign(p,masterFields,{masterUpdatedAt:now});
  if(existing){setPurchasePrice(p,newPurchase,today());setDefaultSalePrice(p,newSale,today());}
  else Object.assign(p,{purchasePrice:newPurchase,defaultSalePrice:newSale,priceUpdatedAt:now});
  if(!existing)state.products.push(p);
  addHistory(existing?'품목 수정':'품목 등록',upn+' / '+name,1,{before,after:fields});
  categoryOptions(byId('masterCat'),true);
  byId("pmDialog").close();
  clearProductMasterForm();
  renderMaster();
}
document.addEventListener('DOMContentLoaded',()=>{ensureV6State();categoryOptions(byId('masterCat'),true);renderMaster();});

function resetMasterEditor(){
  const id=byId('pmStableId').value;
  if(id)editProductMaster(id);
  else clearProductMasterForm();
}
