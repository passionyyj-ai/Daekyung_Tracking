(function(){
  const $=id=>document.getElementById(id); let rows=[]; let loading=false; let emailSupported=false;
  const loginRequired='로그인 세션을 확인할 수 없습니다. 다시 로그인한 뒤 시도하세요.';
  const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  async function invoke(body){
    const c=await DKCloud.waitForClient(),cfg=window.DK_CLOUD_CONFIG||{};
    if(!c)throw new Error('Cloud 라이브러리를 불러오지 못했습니다. 잠시 후 새로고침하세요.');
    const {data:sessionData,error:sessionError}=await c.auth.getSession();
    if(sessionError)throw new Error(loginRequired);
    const s=sessionData?.session;
    if(!s?.access_token)throw new Error(loginRequired);
    const send=token=>fetch(`${String(cfg.supabaseUrl||'').replace(/\/$/,'')}/functions/v1/admin-users`,{
      method:'POST',
      headers:{'Content-Type':'application/json','apikey':cfg.supabaseKey,'Authorization':`Bearer ${token}`},
      body:JSON.stringify(body)
    });
    let response=await send(s.access_token);
    if(response.status===401){
      const {data,error}=await c.auth.refreshSession();
      const refreshed=data?.session;
      if(error||!s.user?.id||!refreshed?.access_token||refreshed.user?.id!==s.user.id)throw new Error(loginRequired);
      response=await send(refreshed.access_token);
      if(response.status===401)throw new Error(loginRequired);
    }
    let data={}; try{data=await response.json();}catch(e){}
    if(!response.ok)throw new Error(data?.error||data?.message||`사용자 서버 오류 (${response.status})`);
    if(data?.error)throw new Error(data.error);
    return data;
  }
  function render(){const body=$('userTable');if(!body)return;body.innerHTML=rows.map((u,i)=>`<tr><td>${escape(u.username)}</td><td>${escape(u.display_name)}</td><td>${escape(u.email||'미등록')}</td><td>${escape(window.DK_ROLE_LABELS?.[u.role]||u.role)}</td><td>${u.is_active?'사용':'중지'}</td><td><button class="btn small-btn" onclick="DKUsers.edit(${i})">수정</button></td></tr>`).join('')||'<tr><td colspan="6" class="empty">등록된 사용자가 없습니다.</td></tr>';}
  async function load(){
    if(loading)return;
    loading=true;
    try{const data=await invoke({action:'list'});rows=data.users||[];emailSupported=data.recovery_email_supported===true;render();renderHistoryManager();$('userMessage').textContent=emailSupported?'':'이메일 등록을 사용하려면 Supabase admin-users 함수를 최신본으로 배포하세요.';}
    catch(e){if(!rows.length&&$('userMessage'))$('userMessage').textContent='사용자 조회 실패: '+(e.message||e);}
    finally{loading=false;}
  }
  function edit(i){const u=rows[i];if(!u)return;$('userId').value=u.id||'';$('userUsername').value=u.username||'';$('userName').value=u.display_name||'';$('userEmail').value=u.email||'';$('userRole').value=u.role||'viewer';$('userActive').checked=!!u.is_active;$('userPassword').value='';}
  function clear(){['userId','userUsername','userName','userEmail','userPassword'].forEach(id=>$(id).value='');$('userRole').value='viewer';$('userActive').checked=true;}
  async function save(){
    const id=$('userId').value,password=$('userPassword').value;
    if(id&&password){$('userMessage').textContent='기존 계정의 비밀번호를 바꾸려면 비밀번호 변경 버튼을 누르세요.';return;}
    if(!emailSupported){$('userMessage').textContent='Supabase admin-users 함수 업데이트 후 다시 시도하세요.';return;}
    if(!$('userEmail').reportValidity())return;
    const email=$('userEmail').value.trim();
    const previousEmail=rows.find(user=>user.id===id)?.email||'';
    const payload={action:id?'update':'create',id:id||undefined,username:$('userUsername').value.trim(),display_name:$('userName').value.trim(),email:id&&email.toLowerCase()===previousEmail.toLowerCase()?'':email,role:$('userRole').value,is_active:$('userActive').checked};
    if(!id&&!payload.email)return alert('신규 사용자의 복구 이메일을 입력하세요.');
    if(!payload.username)return alert('아이디를 입력하세요.');
    if(!id&&!password)return alert('신규 사용자의 비밀번호를 입력하세요.');
    if(!id)payload.password=password;
    try{await invoke(payload);$('userMessage').textContent='저장되었습니다.';clear();await load();}catch(e){$('userMessage').textContent='저장 실패: '+(e.message||e);}
  }
  async function resetPassword(){const id=$('userId').value,password=$('userPassword').value;if(!id)return alert('사용자를 먼저 선택하세요.');if(!password)return alert('새 비밀번호를 입력하세요.');try{await invoke({action:'reset-password',id,password});$('userMessage').textContent='비밀번호를 변경했습니다.';$('userPassword').value='';}catch(e){$('userMessage').textContent='변경 실패: '+(e.message||e);}}
  function renderHistoryManager(){
    const select=$('historyManagerSelect');if(!select)return;
    const current=state.settings?.historyManager||null;
    const admins=rows.filter(u=>u.role==='admin'&&u.is_active);
    if(current&&!admins.some(u=>String(u.id)===String(current.id)))admins.push({id:current.id,username:current.username,display_name:(current.displayName||current.username)+' (현재 지정, 관리자 아님 또는 중지)'});
    select.innerHTML='<option value="">지정 안 함 (전원 조회 전용)</option>'+admins.map(u=>`<option value="${escape(u.id)}">${escape(u.display_name||u.username)} (${escape(u.username)})</option>`).join('');
    select.value=current?String(current.id):'';
    $('historyManagerMessage').textContent=current?`현재 이력 관리자: ${current.displayName||current.username}`:'이력 관리자가 지정되지 않아 모든 사용자가 조회만 할 수 있습니다.';
  }
  function saveHistoryManager(){
    const select=$('historyManagerSelect');if(!select)return;
    const before=state.settings?.historyManager||null;
    const u=rows.find(x=>String(x.id)===select.value);
    if(select.value&&(!u||u.role!=='admin'||!u.is_active))return alert('사용 중인 관리자 계정만 지정할 수 있습니다.');
    const profile=window.DKCloud?.status?.profile;
    const next=u?{id:u.id,username:u.username,displayName:u.display_name||u.username,assignedAt:new Date().toISOString(),assignedBy:profile?.username||''}:null;
    if(String(before?.id||'')===String(next?.id||''))return;
    state.settings=state.settings||{};
    state.settings.historyManager=next;
    recordHistory('이력 관리자 지정',next?`${next.displayName} (${next.username})`:'지정 해제',1,{before:{manager:before?before.displayName:'지정 안 함'},after:{manager:next?next.displayName:'지정 안 함'},actor:profile?{id:profile.id,username:profile.username}:null});
    saveState('history-manager');renderHistoryManager();
  }
  function renderRoleAccess(){
    const target=$('roleAccessTable');if(!target||!window.DK_MENU_DEFS)return;
    const head=$('roleAccessHead');if(head)head.innerHTML='<th>권한</th>'+DK_MENU_DEFS.map(([,label])=>`<th>${escape(label)}</th>`).join('');
    const roles=['admin','inventory','sales','viewer'];
    target.innerHTML=roles.map(role=>{
      const allowed=new Set(getRoleAccess(role));
      return `<tr><th>${DK_ROLE_LABELS[role]}</th>${DK_MENU_DEFS.map(([key,label])=>`<td><label class="role-access-check" title="${label}"><input type="checkbox" data-role="${role}" data-menu="${key}" ${allowed.has(key)?'checked':''} ${role==='admin'||key==='settings'?'disabled':''}><span>${label}</span></label></td>`).join('')}</tr>`;
    }).join('');
  }
  function saveRoleAccess(){
    state.settings=state.settings||{};state.settings.roleMenuAccess={};
    ['inventory','sales','viewer'].forEach(role=>{state.settings.roleMenuAccess[role]=[...document.querySelectorAll(`#roleAccessTable input[data-role="${role}"]:checked`)].map(x=>x.dataset.menu).filter(x=>x!=='settings');});
    state.settings.roleMenuAccess.admin=[...DK_DEFAULT_ROLE_ACCESS.admin];
    saveState('role-access');$('roleAccessMessage').textContent='권한별 메뉴 접근 설정을 저장했습니다.';renderRoleAccess();
  }
  function resetRoleAccess(){if(!confirm('권한별 메뉴 접근 설정을 기본값으로 되돌릴까요?'))return;state.settings=state.settings||{};delete state.settings.roleMenuAccess;saveState('role-access-reset');renderRoleAccess();$('roleAccessMessage').textContent='기본 권한 설정으로 되돌렸습니다.';}
  window.DKUsers={load,edit,save,clear,resetPassword,renderHistoryManager,saveHistoryManager,renderRoleAccess,saveRoleAccess,resetRoleAccess};
  document.addEventListener('DOMContentLoaded',()=>{setTimeout(load,500);setTimeout(renderRoleAccess,650);});
})();
