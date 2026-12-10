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


document.addEventListener('DOMContentLoaded',()=>{
  const dialog=byId('hospitalEditor');
  dialog.addEventListener('close',()=>{hospitalBeingEdited=null;});
  byId('hospitalEditForm').addEventListener('submit',event=>{event.preventDefault();saveHospital(true);});
  renderHospital();
});
