function renderHospital(){
  ensureV6State();
  ensureHospitalState();
  sortHospitalMaster();
  byId('hospitalTable').innerHTML=state.hospitals.map((h,i)=>!String(h?.name??'').trim()||!dkIncludesLocation(h.name)?'':`<tr>
    <td>${dkText(h.code)}</td><td>${dkText(h.name)}</td><td>${dkText(h.manager)}</td>
    <td>${dkText(h.phone)}</td><td>${dkText(h.address)}</td><td>${dkText(h.memo)}</td>
    <td>${h.tradeEnded===true?"거래 종료":"거래 중"}</td><td>${h.hideTopTab===true?"숨김":"표시"}</td><td>${dkCutoffLabel(h.salesCutoffDay)}</td>
    <td><button class="btn small-btn" onclick="editHospital(${i})">수정</button></td>
  </tr>`).join('')||'<tr><td colspan="10" class="empty">거래처 정보가 없습니다.</td></tr>';
}

let hospitalBeingEdited=null;

function editHospital(index){
  const hospital=state.hospitals[index];
  if(!hospital)return;
  hospitalBeingEdited={code:hospital.code,name:hospital.name};
  const values={Code:hospital.code,Name:hospital.name,Manager:hospital.manager,Phone:hospital.phone,
    Address:hospital.address,Memo:hospital.memo,Status:hospital.tradeEnded===true?'ended':'active',
    Tab:hospital.hideTopTab===true?'hidden':'visible',Cutoff:String(dkHospitalCutoffDay(hospital.name))};
  for(const [field,value] of Object.entries(values))byId('he'+field).value=value??'';
  byId('hospitalEditor').showModal();
}

function migrateHospitalReferences(oldName,newName){
  if(!oldName||oldName===newName)return;
  state.transactions.forEach(t=>{if(t.location===oldName)t.location=newName;});
  state.overuses.forEach(o=>{if(o.location===oldName)o.location=newName;});
  state.hospitalPrices.forEach(x=>{if(x.hospitalName===oldName)x.hospitalName=newName;});
  state.products.forEach(p=>{
    if(p.stock?.[oldName]){
      p.stock[newName]=Object.assign({},p.stock[oldName],p.stock[newName]||{});
      delete p.stock[oldName];
    }
    if(p.salePrices && Object.prototype.hasOwnProperty.call(p.salePrices,oldName)){
      p.salePrices[newName]=p.salePrices[oldName];
      delete p.salePrices[oldName];
    }
  });
  ['system','physical','result'].forEach(k=>(state.audit?.[k]||[]).forEach(x=>{
    if(x.location===oldName)x.location=newName;
  }));
}

function saveHospital(editing=false){
  ensureHospitalState();
  const field=name=>byId((editing?'he':'h')+name);
  const original=editing?hospitalBeingEdited:null;
  const code=field('Code').value.trim()||nextHospitalCode(new Set(state.hospitals.map(h=>h.code)));
  const name=field('Name').value.trim();
  if(!name)return alert('거래처명을 입력하세요.');
  let h=original?state.hospitals.find(item=>item.code===original.code&&item.name===original.name):null;
  if(editing&&!h)return alert('수정할 거래처 정보가 변경되었습니다. 목록에서 다시 열어 주세요.');
  if(state.hospitals.some(item=>item!==h&&(item.code===code||item.name===name))){
    return alert('이미 등록된 거래처 코드 또는 이름입니다.');
  }
  const oldName=h?.name||name;
  if(!h){h={code,name};state.hospitals.push(h);}
  const before={location:oldName,status:h.tradeEnded===true?'거래 종료':'거래 중',topTab:h.hideTopTab===true?'숨김':'표시',cutoff:dkCutoffLabel(h.salesCutoffDay)};
  migrateHospitalReferences(oldName,name);
  h.code=code;
  h.name=name;
  h.manager=field('Manager').value;
  h.phone=field('Phone').value;
  h.address=field('Address').value;
  h.memo=field('Memo').value;
  sortHospitalMaster();
  h.tradeEnded=field('Status').value==='ended';
  h.hideTopTab=field('Tab').value==='hidden';
  h.salesCutoffDay=Number(field('Cutoff').value||0);
  const after={location:name,status:h.tradeEnded?'거래 종료':'거래 중',topTab:h.hideTopTab?'숨김':'표시',cutoff:dkCutoffLabel(h.salesCutoffDay)};
  addHistory('병원저장',name,1,{before,after});
  if((h.hideTopTab||oldName!==name)&&sessionStorage.getItem('dkSelectedHospital')===oldName){
    sessionStorage.setItem('dkSelectedHospital',h.hideTopTab?'':name);
  }
  window.dispatchEvent(new CustomEvent('dk-state-updated',{detail:{source:'hospital-save'}}));
  renderHospital();
  if(editing){
    byId('hospitalEditor').close();
  }else{
    for(const name of ['Code','Name','Manager','Phone','Address','Memo'])field(name).value='';
    field('Status').value='active';
    field('Tab').value='visible';
  }
}

function hospitalUploadValue(row, keys){
  for(const key of keys){
    const value=row?.[key];
    if(value!==undefined && value!==null)return String(value).trim();
  }
  return '';
}

function nextHospitalCode(usedCodes){
  let n=1,code='';
  do{code=`H${String(n++).padStart(3,'0')}`;}while(usedCodes.has(code));
  return code;
}

function uploadHospitalExcel(event){
  const input=event?.target;
  const file=input?.files?.[0];
  const message=byId('hospitalUploadMessage');
  if(!file)return;
  if(!window.XLSX){
    if(message)message.textContent='엑셀 처리 모듈을 불러오지 못했습니다. Ctrl+F5 후 다시 시도하세요.';
    input.value='';
    return;
  }
  if(!/\.(xlsx|xls)$/i.test(file.name)){
    if(message)message.textContent='xlsx 또는 xls 파일을 선택하세요.';
    input.value='';
    return;
  }
  if(message)message.textContent='파일을 확인하는 중입니다...';
  readWorkbook(file,rows=>{
    ensureV6State();
    ensureHospitalState();
    const valid=[];
    const errors=[];
    const usedCodes=new Set(state.hospitals.map(h=>String(h.code||'').trim()).filter(Boolean));
    rows.forEach((row,index)=>{
      let code=hospitalUploadValue(row,['거래처코드','거래처 코드','병원코드','병원 코드','code','Code','CODE']);
      const name=hospitalUploadValue(row,['거래처명','거래처 명','병원명','병원 명','name','Name','NAME']);
      if(!name){errors.push(`${index+2}행: 거래처명 누락`);return;}
      if(!code)code=nextHospitalCode(usedCodes);
      usedCodes.add(code);
      valid.push({
        code,
        name,
        manager:hospitalUploadValue(row,['담당자','담당자명','manager','Manager']),
        phone:hospitalUploadValue(row,['연락처','전화번호','phone','Phone']),
        address:hospitalUploadValue(row,['주소','address','Address']),
        memo:hospitalUploadValue(row,['비고','메모','memo','Memo']),
        cutoff:hospitalUploadValue(row,['매출마감일','매출 마감일','마감일']),
        row:index+2,
      });
    });
    if(!valid.length){
      if(message)message.textContent=errors.length?`등록할 수 있는 행이 없습니다. ${errors.slice(0,3).join(' / ')}`:'업로드 파일에 데이터가 없습니다.';
      input.value='';
      return;
    }
    let addCount=0,updateCount=0;
    valid.forEach(item=>{
      const found=state.hospitals.find(h=>String(h.code||'').trim()===item.code)||state.hospitals.find(h=>String(h.name||'').trim()===item.name);
      if(found)updateCount++;else addCount++;
    });
    const errorNotice=errors.length?`\n제외 ${errors.length}건: ${errors.slice(0,3).join(', ')}`:'';
    if(!confirm(`거래처 정보를 업로드할까요?\n신규 ${addCount}건 / 수정 ${updateCount}건${errorNotice}`)){
      if(message)message.textContent='업로드를 취소했습니다.';
      input.value='';
      return;
    }
    valid.forEach(item=>{
      let hospital=state.hospitals.find(h=>String(h.code||'').trim()===item.code)||state.hospitals.find(h=>String(h.name||'').trim()===item.name);
      if(!hospital){hospital={};state.hospitals.push(hospital);}
      const oldName=String(hospital.name||'').trim();
      migrateHospitalReferences(oldName,item.name);
      Object.assign(hospital,{code:item.code,name:item.name,manager:item.manager,phone:item.phone,address:item.address,memo:item.memo});
      const cutoffText=String(item.cutoff||'').trim();
      if(cutoffText){let day=cutoffText==='말일'?0:Number(cutoffText.replace(/[^0-9]/g,''));if(day===31)day=0;if(Number.isInteger(day)&&day>=0&&day<=30)hospital.salesCutoffDay=day;}
    });
    sortHospitalMaster();
    state.history.unshift({time:new Date().toLocaleString('ko-KR'),type:'병원엑셀업로드',content:`신규 ${addCount}건, 수정 ${updateCount}건`,count:valid.length});
    state.history=state.history.slice(0,300);
    saveState('hospital-excel-upload');
    renderHospital();
    window.dispatchEvent(new CustomEvent('dk-state-updated',{detail:{source:'hospital-excel-upload'}}));
    if(message)message.textContent=`업로드 완료: 신규 ${addCount}건, 수정 ${updateCount}건${errors.length?`, 제외 ${errors.length}건`:''}`;
    input.value='';
  });
}

document.addEventListener('DOMContentLoaded',()=>{
  const dialog=byId('hospitalEditor');
  dialog.addEventListener('close',()=>{hospitalBeingEdited=null;});
  byId('hospitalEditForm').addEventListener('submit',event=>{event.preventDefault();saveHospital(true);});
  renderHospital();
});
