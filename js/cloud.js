(function(){
  const cfg = window.DK_CLOUD_CONFIG || {};
  const configured = cfg.cloudEnabled !== false && cfg.supabaseUrl && !cfg.supabaseUrl.includes('YOUR_PROJECT') && cfg.supabaseKey && !cfg.supabaseKey.includes('YOUR_SUPABASE');
  let client = null;
  let recoveryUserId = null;
  const recoveryWaiters = new Set();
  function waitForRecoveryEvent(timeout=5000) {
    if(recoveryUserId) return Promise.resolve();
    return new Promise(resolve=>{
      const finish=()=>{clearTimeout(timer);recoveryWaiters.delete(finish);resolve();};
      const timer=setTimeout(finish,timeout);
      recoveryWaiters.add(finish);
    });
  }
  const callbackParams = new URLSearchParams(location.hash.slice(1));
  const callbackQuery = new URLSearchParams(location.search);
  const callbackFailed = callbackParams.has('error') || callbackQuery.has('error');
  let timer = null;
  let idleHandle = null;
  let pendingReason = '';
  let syncing = false;
  let lastError = '';
  let profileCache=null;
  let profileRequest=null;
  let sessionUserId=null;
  const status = { configured, authenticated:false, email:'', profile:null, online:navigator.onLine, syncing:false, lastSyncAt:'', lastError:'' };

  function resetProfile(userId=null){
    sessionUserId=userId;profileCache=null;profileRequest=null;
    status.profile=null;status.authenticated=false;status.email='';
  }

  function emit(){ window.dispatchEvent(new CustomEvent('dk-cloud-status',{detail:{...status}})); }
  function getClient(){
    if(!configured || !window.supabase) return null;
    if(!client) {
      client = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, {auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
      client.auth.onAuthStateChange((event, session) => {
        if(event === 'PASSWORD_RECOVERY') {
          recoveryUserId = session?.user?.id || null;
          recoveryWaiters.forEach(finish=>finish());
        }
        if(event === 'SIGNED_OUT') { recoveryUserId=null;resetProfile();emit(); }
      });
    }
    return client;
  }
  let sdkLoading=null;
  async function waitForClient(timeout=8000){
    let c=getClient(); if(c)return c;
    if(!window.supabase && !sdkLoading){
      sdkLoading=new Promise(resolve=>{
        const script=document.createElement('script');
        script.src='https://unpkg.com/@supabase/supabase-js@2';
        script.onload=()=>resolve(true); script.onerror=()=>resolve(false);
        document.head.appendChild(script);
      });
    }
    const started=Date.now();
    while(Date.now()-started<timeout){
      if(sdkLoading)await Promise.race([sdkLoading,new Promise(r=>setTimeout(r,250))]);
      c=getClient(); if(c)return c;
      await new Promise(r=>setTimeout(r,200));
    }
    return null;
  }
  async function session(){
    const c=await waitForClient(); if(!c) return null;
    const {data,error}=await c.auth.getSession();
    if(error) throw error;
    const s=data.session;
    const userId=s?.user?.id||null;
    if(sessionUserId!==userId)resetProfile(userId);
    if(!s||!userId){emit();return null;}
    if(!profileCache){
      const request=profileRequest||(profileRequest=Promise.resolve(c.from('profiles').select('id,username,display_name,role,is_active').eq('id',userId).maybeSingle()));
      let result;
      try{result=await request;}
      finally{if(profileRequest===request)profileRequest=null;}
      if(sessionUserId!==userId)return null;
      if(result.error)throw result.error;
      profileCache=result.data;
    }
    if(!profileCache?.is_active){await signOut({local:true,redirect:false});return null;}
    status.authenticated=true;status.profile=profileCache;status.email=profileCache.username||s.user.email||'';
    emit();
    return s;
  }
  function landingPage(){
    const page=localStorage.getItem('DK_LAST_PAGE_V10')||'';
    return /^[a-z0-9_]+\.html$/i.test(page)&&!/^login\.html$/i.test(page)?page:'index.html';
  }
  async function requireAuth(){
    if(!configured) return true;
    const s=await session();
    const page=(location.pathname.split('/').pop()||'index.html').toLowerCase();
    if(!s && page!=='login.html' && page!=='reset-password.html') { location.replace('login.html'); return false; }
    if(s && page==='login.html') { location.replace(landingPage()); return false; }
    return true;
  }
  async function signIn(username,password){
    const c=await waitForClient(); if(!c) throw new Error('Cloud 라이브러리를 불러오지 못했습니다. 잠시 후 새로고침하세요.');
    const loginBody={action:'login',op:'login',username,loginId:username,login_id:username,identifier:username,id:username,password};
    const response=await fetch(`${String(cfg.supabaseUrl).replace(/\/$/,'')}/functions/v1/auth-login`,{
      method:'POST',headers:{'Content-Type':'application/json','apikey':cfg.supabaseKey},body:JSON.stringify(loginBody)
    });
    let data={}; try{data=await response.json();}catch(e){}
    if(!response.ok) throw new Error(data?.error||data?.message||`로그인 서버 오류 (${response.status})`);
    if(!data?.access_token||!data?.refresh_token) throw new Error(data?.error||'로그인 응답을 확인할 수 없습니다.');
    const {data:sessionData,error:sessionError}=await c.auth.setSession({access_token:data.access_token,refresh_token:data.refresh_token});
    if(sessionError) throw sessionError;
    resetProfile(sessionData.session?.user?.id||null);
    if(!await session())throw new Error('이 계정으로 로그인할 수 없습니다. 관리자에게 문의하세요.');
    return Object.assign({},sessionData,{profile:profileCache});
  }
  async function signOut(options={}) {
    const c=await waitForClient();
    if(!c) throw new Error('인증 연결을 확인해 주세요.');
    const {error}=await c.auth.signOut(options.local ? {scope:'local'} : undefined);
    if(error) throw error;
    resetProfile();recoveryUserId=null;emit();
    if(options.redirect !== false) location.replace('login.html');
  }
  function recoveryRedirectUrl() {
    return new URL('reset-password.html', new URL('./', location.href)).href;
  }
  async function sendPasswordReset(email) {
    email=String(email||'').trim();
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('등록된 이메일 주소를 입력하세요.');
    if(/@daekyung\.local$/i.test(email)) throw new Error('이메일을 사용할 수 없는 계정은 관리자에게 초기화를 요청하세요.');
    const c=await waitForClient();
    if(!c) throw new Error('인증 연결을 확인해 주세요.');
    const {error}=await c.auth.resetPasswordForEmail(email,{redirectTo:recoveryRedirectUrl()});
    if(error) throw error;
  }
  async function preparePasswordRecovery() {
    const c=await waitForClient();
    if(!c) throw new Error('인증 연결을 확인해 주세요.');
    const {error:initError}=await c.auth.initialize();
    // The bundled SDK dispatches PASSWORD_RECOVERY in setTimeout after initialize resolves.
    if(!initError && !callbackFailed && !recoveryUserId) await waitForRecoveryEvent();
    if(initError || callbackFailed || !recoveryUserId) throw new Error('재설정 링크가 만료되었거나 유효하지 않습니다. 로그인 화면에서 새 링크를 요청하세요.');
    const {data,error}=await c.auth.getUser();
    if(error || !data.user || data.user.id!==recoveryUserId) throw new Error('재설정 링크를 다시 요청하세요.');
    // Remove credentials from the address bar; never store recovery tokens ourselves.
    history.replaceState(null,'',location.pathname);
    return true;
  }
  async function updateRecoveryPassword(password, confirmation) {
    if(password.length<8) throw new Error('비밀번호는 8자 이상 입력하세요.');
    if(password!==confirmation) throw new Error('비밀번호 확인이 일치하지 않습니다.');
    await preparePasswordRecovery();
    const c=await waitForClient();
    const {error}=await c.auth.updateUser({password});
    if(error) throw error;
    recoveryUserId=null;
    try { await signOut({local:true,redirect:false}); return {signedOut:true}; }
    catch { return {signedOut:false}; }
  }
  async function pullState(){
    const c=await waitForClient(); const s=await session(); if(!c||!s) return null;
    const {data,error}=await c.from('app_state').select('state_data,updated_at,last_reason').eq('workspace_id',cfg.workspaceId).maybeSingle();
    if(error) throw error;
    const {data:backups,error:backupError}=await c.from('app_state').select('workspace_id,state_data,updated_at,last_reason').like('workspace_id',`${cfg.workspaceId}:backup:%`).order('updated_at',{ascending:false}).limit(10);
    if(backupError)console.warn('Cloud backup lookup failed',backupError);
    status.lastSyncAt=new Date().toISOString(); status.lastError=''; emit();
    return data?Object.assign({},data,{backup_states:backups||[]}):null;
  }
  function mergeRows(base,incoming,keyFn){
    const map=new Map();
    (Array.isArray(base)?base:[]).forEach((row,index)=>map.set(keyFn(row,index),row));
    (Array.isArray(incoming)?incoming:[]).forEach((row,index)=>{const key=keyFn(row,index),old=map.get(key);map.set(key,old&&typeof old==='object'&&typeof row==='object'?Object.assign({},old,row):row);});
    return [...map.values()];
  }
  function eventSignature(row){
    if(!row||typeof row!=='object')return JSON.stringify(row);
    const copy=Object.assign({},row);delete copy.id;delete copy._id;delete copy.updatedAt;
    return JSON.stringify(copy);
  }
  function eventIdentitySignature(row){
    const value=row&&typeof row==='object'?row:{};
    return [value.date||'',value.location||'',value.type||'',value.productId||'',Number(value.qty||0),value.memo||'',value.status||''].join('\u001f');
  }
  function shortStableHash(value){
    let hash=2166136261;
    const text=String(value||'');
    for(let i=0;i<text.length;i++){hash^=text.charCodeAt(i);hash=Math.imul(hash,16777619);}
    return (hash>>>0).toString(36);
  }
  function normalizeEventIds(rows,prefix){
    const occurrences=new Map();
    return (Array.isArray(rows)?rows:[]).map(row=>{
      if(row&&row.id)return row;
      const signature=eventIdentitySignature(row);
      const occurrence=(occurrences.get(signature)||0)+1;
      occurrences.set(signature,occurrence);
      return Object.assign({},row,{id:`legacy-${prefix}-${shortStableHash(signature)}-${occurrence}`});
    });
  }
  function mergeEventRows(base,incoming,prefix='event'){
    const baseRows=normalizeEventIds(base,prefix);
    const incomingRows=normalizeEventIds(incoming,prefix);
    const newer = new Map();
    for (const row of [...baseRows,...incomingRows]) {
      const key=String(row?.id || eventSignature(row));
      const previous=newer.get(key);
      if (!previous || String(row.updatedAt || row.createdAt || '') >= String(previous.updatedAt || previous.createdAt || '')) {
        newer.set(key, row);
      }
    }
    return [...newer.values()].sort((a,b) => String(b.createdAt || b.date || '').localeCompare(String(a.createdAt || a.date || '')));

  }
  function normalizeProductName(value){
    return String(value||'').normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ');
  }
  function canonicalProductId(value,aliases){
    let id=String(value||''),guard=0;
    while(id&&aliases&&aliases[id]&&aliases[id]!==id&&guard<20){id=String(aliases[id]);guard++;}
    return id;
  }
  function remapProductRows(rows,aliases){
    return (Array.isArray(rows)?rows:[]).map(row=>row&&typeof row==='object'?Object.assign({},row,{productId:canonicalProductId(row.productId,aliases)}):row);
  }
  function safeMergeState(remote,incoming){
    if(!remote||typeof remote!=='object')return incoming;
    if(!incoming||typeof incoming!=='object')return remote;
    const out=Object.assign({},remote,incoming);
    const aliases=Object.assign({},remote.settings?.productIdAliases||{},incoming.settings?.productIdAliases||{});
    out.settings=Object.assign({},remote.settings||{},incoming.settings||{},{productIdAliases:aliases});
    const products=new Map();
    for(const row of [...(remote.products||[]),...(incoming.products||[])]){
      const key=canonicalProductId(row.id,aliases)||normalizeProductName(row.name);
      const previous=products.get(key);
      const preferred=previous && String(previous.masterUpdatedAt||'')>String(row.masterUpdatedAt||'')?previous:row;
      const other=preferred===row?previous:row;
      const stock={...previous?.stock};
      for(const [location,cell] of Object.entries(row.stock||{})){
        if(!stock[location]||String(cell.inventoryUpdatedAt||'')>=String(stock[location].inventoryUpdatedAt||''))stock[location]=cell;
      }
      const lotExpiry={...previous?.lotExpiry};
      for(const [lot,entry] of Object.entries(row.lotExpiry||{})){
        if(!lotExpiry[lot]||String(entry.updatedAt||'')>=String(lotExpiry[lot].updatedAt||''))lotExpiry[lot]=entry;
      }
      const merged={...other,...preferred,stock,lotExpiry};
      const priceSource=previous && String(previous.priceUpdatedAt||'')>String(row.priceUpdatedAt||'')?previous:row;
      for(const field of ['purchasePrice','defaultSalePrice','priceEffectiveDate','priceUpdatedAt','purchasePriceHistory','salePriceHistory']){
        if(Object.hasOwn(priceSource,field))merged[field]=priceSource[field];
      }
      if(row.id)merged.id=key;
      products.set(key,merged);
    }
    out.products=[...products.values()];
    out.hospitals=mergeRows(remote.hospitals,incoming.hospitals,(x,i)=>String(x?.code||x?.name||`hospital-${i}`));
    out.hospitalPrices=mergeRows(remapProductRows(remote.hospitalPrices,aliases),remapProductRows(incoming.hospitalPrices,aliases),(x,i)=>`${x?.hospitalName||''}::${x?.productId||i}`);
    out.monthlyClosings=mergeRows(remote.monthlyClosings,incoming.monthlyClosings,(x,i)=>String(x?.month||x?.id||`closing-${i}`)).map(closing=>Object.assign({},closing,{lines:remapProductRows(closing?.lines,aliases)}));
    out.deletedTransactionIds=[...new Set([...(remote.deletedTransactionIds||[]),...(incoming.deletedTransactionIds||[])].map(String))];
    out.transactions=mergeEventRows(remapProductRows(remote.transactions,aliases),remapProductRows(incoming.transactions,aliases),'tx').filter(row=>!out.deletedTransactionIds.includes(String(row?.id||'')));
    out.overuses=mergeEventRows(remapProductRows(remote.overuses,aliases),remapProductRows(incoming.overuses,aliases),'overuse');
    out.history=mergeEventRows(remote.history,incoming.history,'history');
    const remoteAudit=remote.audit||{},incomingAudit=incoming.audit||{};
    out.audit=Object.assign({},remoteAudit,incomingAudit);
    ['system','physical','result'].forEach(key=>{out.audit[key]=mergeRows(remapProductRows(remoteAudit[key],aliases),remapProductRows(incomingAudit[key],aliases),(x,i)=>String(x?.id||JSON.stringify(x)||`${key}-${i}`));});
    const inboundMappings=Object.assign({},remote.settings?.inboundMappings||{},incoming.settings?.inboundMappings||{});
    Object.keys(inboundMappings).forEach(key=>{inboundMappings[key]=canonicalProductId(inboundMappings[key],aliases);});
    out.settings.inboundMappings=inboundMappings;
    return out;
  }
  async function pushState(state,reason){
    const c=await waitForClient(); const s=await session(); if(!c||!s||!navigator.onLine) return false;
    if(syncing){ pendingReason=reason||pendingReason||'queued'; return false; }
    syncing=true; status.syncing=true; emit();
    try{
      const {data:current,error:currentError}=await c.from('app_state').select('state_data,updated_at,last_reason').eq('workspace_id',cfg.workspaceId).maybeSingle();
      if(currentError)throw currentError;
      const reasonText=String(reason||'');
      const destructiveReason=reasonText==='restore'||reasonText.startsWith('reset');
      const finalState=destructiveReason?state:safeMergeState(current?.state_data,state);
      if(current?.state_data && !destructiveReason){
        const slot=Math.floor(Date.now()/60000)%10;
        const backupPayload={workspace_id:`${cfg.workspaceId}:backup:${slot}`,state_data:current.state_data,updated_by:s.user.id,last_reason:`before-${reason||'auto'}`,updated_at:new Date().toISOString()};
        const {error:backupError}=await c.from('app_state').upsert(backupPayload,{onConflict:'workspace_id'});
        if(backupError)console.warn('Cloud backup save failed',backupError);
      }
      const payload={workspace_id:cfg.workspaceId,state_data:finalState,updated_by:s.user.id,last_reason:reason||'auto',updated_at:new Date().toISOString()};
      const {error}=await c.from('app_state').upsert(payload,{onConflict:'workspace_id'}); if(error) throw error;
      status.lastSyncAt=new Date().toISOString(); status.lastError='';
      window.dispatchEvent(new CustomEvent('dk-cloud-push-success',{detail:{updatedAt:status.lastSyncAt,reason:reason||'auto',stateData:finalState}}));
      return true;
    }catch(e){ lastError=e.message||String(e); status.lastError=lastError; console.error('Cloud sync failed',e); return false; }
    finally{
      syncing=false; status.syncing=false; emit();
      if(pendingReason){ const nextReason=pendingReason; pendingReason=''; queuePush(window.state||state,nextReason); }
    }
  }
  async function replaceAllState(state,reason='reset'){
    const c=await waitForClient(),s=await session();if(!c||!s||!navigator.onLine)return false;
    clearTimeout(timer);if(idleHandle&&window.cancelIdleCallback)cancelIdleCallback(idleHandle);pendingReason='';
    const started=Date.now();while(syncing&&Date.now()-started<15000)await new Promise(resolve=>setTimeout(resolve,120));
    if(syncing){status.lastError='기존 Cloud 동기화가 끝나지 않아 초기화를 중단했습니다.';emit();return false;}
    syncing=true;status.syncing=true;emit();
    try{
      const now=new Date().toISOString();
      const rows=[{workspace_id:cfg.workspaceId,state_data:state,updated_by:s.user.id,last_reason:reason,updated_at:now}];
      for(let slot=0;slot<10;slot++)rows.push({workspace_id:`${cfg.workspaceId}:backup:${slot}`,state_data:state,updated_by:s.user.id,last_reason:`${reason}-backup-clear`,updated_at:now});
      const {error}=await c.from('app_state').upsert(rows,{onConflict:'workspace_id'});if(error)throw error;
      status.lastSyncAt=now;status.lastError='';
      window.dispatchEvent(new CustomEvent('dk-cloud-push-success',{detail:{updatedAt:now,reason,stateData:state}}));
      return true;
    }catch(e){status.lastError=e.message||String(e);console.error('Cloud replacement failed',e);return false;}
    finally{syncing=false;status.syncing=false;pendingReason='';emit();}
  }
  function queuePush(state,reason){
    if(!configured) return;
    pendingReason=reason||pendingReason||'auto';
    clearTimeout(timer);
    if(idleHandle && window.cancelIdleCallback) cancelIdleCallback(idleHandle);
    timer=setTimeout(()=>{
      const run=()=>{ const nextReason=pendingReason; pendingReason=''; pushState(window.state||state,nextReason); };
      if(window.requestIdleCallback) idleHandle=requestIdleCallback(run,{timeout:2500});
      else run();
    },1500);
  }
  async function bootstrap(){
    status.online=navigator.onLine; emit();
    if(!configured) return {mode:'local'};
    const ok=await requireAuth(); if(!ok) return {mode:'redirect'};
    const remote=await pullState(); return {mode:'cloud',remote};
  }
  window.addEventListener('online',()=>{status.online=true;emit(); if(window.state) queuePush(window.state,'online');});
  window.addEventListener('offline',()=>{status.online=false;emit();});
  window.DKCloud={configured,status,getClient,waitForClient,session,requireAuth,landingPage,signIn,signOut,recoveryRedirectUrl,sendPasswordReset,preparePasswordRecovery,updateRecoveryPassword,pullState,pushState,replaceAllState,queuePush,bootstrap,safeMergeState};
})();
