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
  const status = { configured, authenticated:false, email:'', profile:null, online:navigator.onLine, syncing:false, lastSyncAt:'', lastError:'', clockOffsetMs:0, clockSource:'local' };
  // 서버 시각과 PC 시계의 차이. 이력·수정 시각을 PC 시계가 아니라 서버 시각 기준으로 기록하기 위해 쓴다.
  let clockSyncedAt=0, clockSyncing=null;
  function serverNow(){return new Date(Date.now()+Number(status.clockOffsetMs||0));}
  async function syncServerClock(c){
    if(clockSyncing)return clockSyncing;
    if(status.clockSource==='server'&&Date.now()-clockSyncedAt<30*60*1000)return;
    clockSyncing=(async()=>{
      try{
        const t0=Date.now();const {data,error}=await c.rpc('dk_server_now');const t1=Date.now();
        const server=Date.parse(data);
        if(error||!Number.isFinite(server))throw error||new Error('no server time');
        status.clockOffsetMs=Math.round(server-(t0+t1)/2);status.clockSource='server';clockSyncedAt=Date.now();
        try{localStorage.setItem('DK_CLOCK_OFFSET',String(status.clockOffsetMs));}catch(e){}
      }catch(e){/* 서버 함수가 없으면 마지막으로 받은 값 또는 PC 시계를 쓴다 */}
      finally{clockSyncing=null;}
    })();
    return clockSyncing;
  }
  try{const saved=Number(localStorage.getItem('DK_CLOCK_OFFSET'));if(Number.isFinite(saved)&&saved){status.clockOffsetMs=saved;status.clockSource='saved';}}catch(e){}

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
    syncServerClock(c);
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

  /* ===== v13 행 단위 동기화 (거래 · 미정리 재고 · 이력) =====
     settings.tableSync === true 인 워크스페이스에서만 동작합니다(이전 도구가 설정).
     DK_CLOUD_CONFIG.tableSync === false 이면 강제로 끕니다(되돌리기용 스위치). */
  const ROW_TABLES={
    transactions:{table:'dk_transactions',columns:r=>({tx_date:r.date||null,location:r.location||null,tx_type:r.type||null,product_id:r.productId||null,qty:Number.isFinite(Number(r.qty))?Number(r.qty):null})},
    overuses:{table:'dk_overuses',columns:r=>({occurred_on:r.date||null,location:r.location||null,product_id:r.productId||null,qty:Number.isFinite(Number(r.qty))?Number(r.qty):null,status:r.status||null})},
    history:{table:'dk_history',columns:r=>({event_type:r.type||null,content:r.content==null?null:String(r.content),...(isIsoTime(r.createdAt)?{created_at:r.createdAt}:{})})}
  };
  const ROW_DELETED='__deleted__';
  const ROW_PAGE=1000,ROW_CHUNK=500;
  const rowSync={loaded:false,cursor:'',sigs:{transactions:new Map(),overuses:new Map(),history:new Map()}};
  function isIsoTime(v){return typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T/.test(v)&&Number.isFinite(Date.parse(v));}
  function stableStringify(value){
    if(value===null||typeof value!=='object')return JSON.stringify(value===undefined?null:value);
    if(Array.isArray(value))return '['+value.map(stableStringify).join(',')+']';
    return '{'+Object.keys(value).filter(k=>value[k]!==undefined).sort().map(k=>JSON.stringify(k)+':'+stableStringify(value[k])).join(',')+'}';
  }
  function tableSyncEnabled(stateData){
    if(cfg.tableSync===false)return false;
    if(cfg.tableSync===true)return true;
    const s=stateData?.settings||{};
    // 되돌리기 이후에는 오래된 브라우저가 tableSync:true를 다시 올려도 켜지지 않도록 해제 시각을 우선합니다.
    if(s.tableSyncDisabledAt&&String(s.tableSyncDisabledAt)>String(s.tableSyncMigratedAt||''))return false;
    return s.tableSync===true;
  }
  function stripRowArrays(stateData){
    if(!stateData||typeof stateData!=='object')return stateData;
    return Object.assign({},stateData,{transactions:[],overuses:[],history:[],deletedTransactionIds:[]});
  }
  function ensureRowId(kind,row){
    if(row.id)return String(row.id);
    row.id=`${kind==='history'?'history':kind==='overuses'?'overuse':'tx'}-legacy-${shortStableHash(stableStringify(row))}`;
    return row.id;
  }
  function trackCursor(rows){for(const r of rows){if(r.updated_at&&r.updated_at>rowSync.cursor)rowSync.cursor=r.updated_at;}}
  async function fetchRows(c,table,since){
    const out=[];
    for(let from=0;;from+=ROW_PAGE){
      let q=c.from(table).select('id,data,updated_at,deleted_at').eq('workspace_id',cfg.workspaceId).order('updated_at',{ascending:true}).range(from,from+ROW_PAGE-1);
      if(since)q=q.gt('updated_at',since);
      const {data,error}=await q;if(error)throw error;
      out.push(...(data||[]));
      if(!data||data.length<ROW_PAGE)break;
    }
    return out;
  }
  // 전체 행을 읽어 state_data 배열을 채우고, 서버 기준 서명을 기록합니다.
  async function pullAllRows(c,stateData){
    const result=Object.assign({},stateData);
    rowSync.cursor='';
    for(const [key,def] of Object.entries(ROW_TABLES)){
      const rows=await fetchRows(c,def.table,'');trackCursor(rows);
      const sigs=new Map();
      const live=[];
      for(const r of rows){
        const deleted=!!r.deleted_at;
        sigs.set(String(r.id),deleted?ROW_DELETED:stableStringify(r.data));
        if(!deleted)live.push(r.data);
      }
      rowSync.sigs[key]=sigs;
      if(key==='transactions')result.deletedTransactionIds=rows.filter(r=>r.deleted_at).map(r=>String(r.id));
      if(key==='history')live.sort((a,b)=>String(b.createdAt||'').localeCompare(String(a.createdAt||'')));
      result[key]=live;
    }
    rowSync.loaded=true;
    return result;
  }
  // 마지막 동기화 이후 다른 사용자가 바꾼 행을 현재 state에 반영합니다. 아직 올리지 않은 로컬 수정은 유지합니다.
  async function pullRowChanges(c,stateData){
    if(!rowSync.loaded)return 0;
    let changed=0;
    const since=rowSync.cursor;
    for(const [key,def] of Object.entries(ROW_TABLES)){
      const rows=await fetchRows(c,def.table,since);trackCursor(rows);
      if(!rows.length)continue;
      const list=Array.isArray(stateData[key])?stateData[key]:[];
      const byId=new Map(list.map(r=>[String(r?.id||''),r]));
      const sigs=rowSync.sigs[key];
      for(const r of rows){
        const id=String(r.id),local=byId.get(id),known=sigs.get(id);
        if(local&&known!==undefined&&known!==ROW_DELETED&&stableStringify(local)!==known)continue;
        if(r.deleted_at){
          sigs.set(id,ROW_DELETED);
          if(key==='history'){if(local){byId.set(id,r.data);changed++;}continue;}
          if(byId.delete(id))changed++;
          if(key==='transactions'){stateData.deletedTransactionIds=[...new Set([...(stateData.deletedTransactionIds||[]),id])];}
        }else{
          const sig=stableStringify(r.data);sigs.set(id,sig);
          if(!local||stableStringify(local)!==sig){byId.set(id,r.data);changed++;}
        }
      }
      let next=[...byId.values()];
      if(key==='history')next.sort((a,b)=>String(b.createdAt||'').localeCompare(String(a.createdAt||'')));
      stateData[key]=next;
    }
    return changed;
  }
  // 바뀐 행만 올립니다. destructive(초기화·복원)일 때만 로컬에서 사라진 행을 삭제 표시합니다.
  async function pushRows(c,stateData,destructive){
    if(!rowSync.loaded)return {upserted:0,deleted:0};
    let upserted=0,deleted=0;
    for(const [key,def] of Object.entries(ROW_TABLES)){
      const sigs=rowSync.sigs[key],rows=Array.isArray(stateData[key])?stateData[key]:[];
      const pending=[],present=new Set(),drop=new Set();
      for(const row of rows){
        if(!row||typeof row!=='object')continue;
        const id=ensureRowId(key,row);present.add(id);
        const sig=stableStringify(row);
        // 서버에서 삭제 표시된 행은 오래된 로컬 사본으로 되살리지 않습니다(복원·초기화 제외).
        if(!destructive&&sigs.get(id)===ROW_DELETED){drop.add(id);continue;}
        if(sigs.get(id)!==sig)pending.push({id,sig,payload:Object.assign({workspace_id:cfg.workspaceId,id,data:JSON.parse(JSON.stringify(row)),deleted_at:null},def.columns(row))});
      }
      for(let i=0;i<pending.length;i+=ROW_CHUNK){
        const chunk=pending.slice(i,i+ROW_CHUNK);
        const {data,error}=await c.from(def.table).upsert(chunk.map(x=>x.payload),{onConflict:'workspace_id,id'}).select('id,updated_at');
        if(error)throw error;trackCursor(data||[]);
        chunk.forEach(x=>sigs.set(x.id,x.sig));upserted+=chunk.length;
      }
      if(drop.size)stateData[key]=rows.filter(r=>!drop.has(String(r?.id||'')));
      let removeIds=[];
      if(key==='transactions')removeIds=(stateData.deletedTransactionIds||[]).map(String).filter(id=>sigs.has(id)&&sigs.get(id)!==ROW_DELETED);
      if(destructive)removeIds=[...new Set([...removeIds,...[...sigs].filter(([id,s])=>s!==ROW_DELETED&&!present.has(id)).map(([id])=>id)])];
      for(let i=0;i<removeIds.length;i+=ROW_CHUNK){
        const ids=removeIds.slice(i,i+ROW_CHUNK);
        const {data,error}=await c.from(def.table).update({deleted_at:serverNow().toISOString()}).eq('workspace_id',cfg.workspaceId).in('id',ids).select('id,updated_at');
        if(error)throw error;trackCursor(data||[]);
        ids.forEach(id=>sigs.set(id,ROW_DELETED));deleted+=ids.length;
      }
    }
    return {upserted,deleted};
  }
  function withRowArrays(appState,rowsSource){
    return Object.assign({},appState,{transactions:rowsSource.transactions||[],overuses:rowsSource.overuses||[],history:rowsSource.history||[],deletedTransactionIds:rowsSource.deletedTransactionIds||[]});
  }
  async function pollRowChanges(){
    try{
      if(!configured||syncing||document.visibilityState!=='visible'||!navigator.onLine||!rowSync.loaded)return;
      const live=window.state;if(!tableSyncEnabled(live))return;
      const c=await waitForClient(),s=await session();if(!c||!s)return;
      const changed=await pullRowChanges(c,live);
      if(changed)window.dispatchEvent(new CustomEvent('dk-cloud-rows-updated',{detail:{changed}}));
    }catch(e){console.warn('Row sync poll failed',e);}
  }
  setInterval(pollRowChanges,60000);
  async function pullState(){
    const c=await waitForClient(); const s=await session(); if(!c||!s) return null;
    const {data,error}=await c.from('app_state').select('state_data,updated_at,last_reason').eq('workspace_id',cfg.workspaceId).maybeSingle();
    if(error) throw error;
    const {data:backups,error:backupError}=await c.from('app_state').select('workspace_id,state_data,updated_at,last_reason').like('workspace_id',`${cfg.workspaceId}:backup:%`).order('updated_at',{ascending:false}).limit(10);
    if(backupError)console.warn('Cloud backup lookup failed',backupError);
    let result=data?Object.assign({},data,{backup_states:backups||[]}):null;
    if(result&&tableSyncEnabled(result.state_data)){
      // 행 단위 동기화 중에는 백업 슬롯의 옛 배열이 다시 합쳐지지 않도록 배열을 비우고, 거래·미정리·이력은 테이블에서 읽습니다.
      result.backup_states=(result.backup_states||[]).map(row=>Object.assign({},row,{state_data:stripRowArrays(row.state_data)}));
      result.state_data=await pullAllRows(c,stripRowArrays(result.state_data));
      result.table_sync=true;
    }
    status.lastSyncAt=serverNow().toISOString(); status.lastError=''; emit();
    return result;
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
      // 저장 방식은 서버 상태를 기준으로 판단합니다(되돌리기 후 오래된 브라우저가 다시 켜지 않도록).
      const rowMode=current?.state_data?tableSyncEnabled(current.state_data):tableSyncEnabled(state);
      if(rowMode&&!rowSync.loaded)await pullAllRows(c,{});
      if(rowMode){await pushRows(c,state,destructiveReason);await pullRowChanges(c,state);}
      const finalState=rowMode
        ?(destructiveReason?stripRowArrays(state):stripRowArrays(safeMergeState(stripRowArrays(current?.state_data),stripRowArrays(state))))
        :(destructiveReason?state:safeMergeState(current?.state_data,state));
      if(current?.state_data && !destructiveReason){
        const slot=Math.floor(Date.now()/60000)%10;
        const backupPayload={workspace_id:`${cfg.workspaceId}:backup:${slot}`,state_data:current.state_data,updated_by:s.user.id,last_reason:`before-${reason||'auto'}`,updated_at:serverNow().toISOString()};
        const {error:backupError}=await c.from('app_state').upsert(backupPayload,{onConflict:'workspace_id'});
        if(backupError)console.warn('Cloud backup save failed',backupError);
      }
      const payload={workspace_id:cfg.workspaceId,state_data:finalState,updated_by:s.user.id,last_reason:reason||'auto',updated_at:serverNow().toISOString()};
      const {error}=await c.from('app_state').upsert(payload,{onConflict:'workspace_id'}); if(error) throw error;
      status.lastSyncAt=serverNow().toISOString(); status.lastError='';
      window.dispatchEvent(new CustomEvent('dk-cloud-push-success',{detail:{updatedAt:status.lastSyncAt,reason:reason||'auto',stateData:rowMode?withRowArrays(finalState,state):finalState}}));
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
      const now=serverNow().toISOString();
      const {data:currentMain}=await c.from('app_state').select('state_data').eq('workspace_id',cfg.workspaceId).maybeSingle();
      const rowMode=currentMain?.state_data?tableSyncEnabled(Object.assign({},currentMain.state_data,{settings:Object.assign({},currentMain.state_data.settings||{},state?.settings||{},{tableSyncDisabledAt:currentMain.state_data.settings?.tableSyncDisabledAt||state?.settings?.tableSyncDisabledAt})})):tableSyncEnabled(state);
      if(rowMode){if(!rowSync.loaded)await pullAllRows(c,{});await pushRows(c,state,true);}
      const appState=rowMode?stripRowArrays(state):state;
      const rows=[{workspace_id:cfg.workspaceId,state_data:appState,updated_by:s.user.id,last_reason:reason,updated_at:now}];
      for(let slot=0;slot<10;slot++)rows.push({workspace_id:`${cfg.workspaceId}:backup:${slot}`,state_data:appState,updated_by:s.user.id,last_reason:`${reason}-backup-clear`,updated_at:now});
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
  window.DKCloud={serverNow,syncServerClock,tableSyncEnabled,pullAllRows,pushRows,stripRowArrays,configured,status,getClient,waitForClient,session,requireAuth,landingPage,signIn,signOut,recoveryRedirectUrl,sendPasswordReset,preparePasswordRecovery,updateRecoveryPassword,pullState,pushState,replaceAllState,queuePush,bootstrap,safeMergeState};
})();
