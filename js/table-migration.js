// v13 테이블 분리: 이전 · 되돌리기 도구 (환경설정, 관리자 전용)
(function(){
  const $=id=>document.getElementById(id);
  const cfg=window.DK_CLOUD_CONFIG||{};
  const TABLES=[['transactions','dk_transactions'],['overuses','dk_overuses'],['history','dk_history']];
  const ARCHIVE_ID=()=>`${cfg.workspaceId}:legacy-v12`;
  function say(text){const el=$('tableSyncMessage');if(el)el.textContent=text;}
  function isAdmin(){return window.DKCloud?.status?.profile?.role==='admin';}
  async function client(){
    if(!window.DKCloud?.configured)throw new Error('Cloud가 설정되지 않은 환경입니다.');
    const c=await DKCloud.waitForClient(),s=await DKCloud.session();
    if(!c||!s)throw new Error('로그인 세션을 확인할 수 없습니다.');
    if(!isAdmin())throw new Error('관리자만 실행할 수 있습니다.');
    return {c,s};
  }
  async function readMain(c){
    const {data,error}=await c.from('app_state').select('state_data,updated_at').eq('workspace_id',cfg.workspaceId).maybeSingle();
    if(error)throw error;
    if(!data?.state_data)throw new Error('Cloud에 저장된 업무 데이터가 없습니다.');
    return data.state_data;
  }
  function rowsFor(key,stateData){
    const deleted=new Set((stateData.deletedTransactionIds||[]).map(String));
    let rows=(Array.isArray(stateData[key])?stateData[key]:[]).filter(r=>r&&typeof r==='object');
    if(key==='transactions')rows=rows.filter(r=>!deleted.has(String(r.id||'')));
    return rows;
  }
  function tableRow(key,row){
    const id=String(row.id),qty=Number.isFinite(Number(row.qty))?Number(row.qty):null;
    const base={workspace_id:cfg.workspaceId,id,data:row,deleted_at:null};
    if(key==='transactions')return Object.assign(base,{tx_date:row.date||null,location:row.location||null,tx_type:row.type||null,product_id:row.productId||null,qty});
    if(key==='overuses')return Object.assign(base,{occurred_on:row.date||null,location:row.location||null,product_id:row.productId||null,qty,status:row.status||null});
    const created=typeof row.createdAt==='string'&&Number.isFinite(Date.parse(row.createdAt))?{created_at:row.createdAt}:{};
    return Object.assign(base,{event_type:row.type||null,content:row.content==null?null:String(row.content)},created);
  }
  function assignIds(key,rows){
    const seen=new Map();
    for(const row of rows){
      if(row.id)continue;
      const sig=JSON.stringify([row.time,row.createdAt,row.type,row.content,row.date,row.location,row.productId,row.qty]);
      const n=(seen.get(sig)||0)+1;seen.set(sig,n);
      row.id=`${key==='history'?'history':key==='overuses'?'overuse':'tx'}-legacy-${shortStableHash(sig)}-${n}`;
    }
    // 같은 id가 여러 번 있으면 마지막 것만 남깁니다.
    return [...new Map(rows.map(r=>[String(r.id),r])).values()];
  }
  async function liveCounts(c){
    const data=await DKCloud.pullAllRows(c,{});
    return Object.fromEntries(TABLES.map(([key])=>[key,(data[key]||[]).length]));
  }
  async function renderTableSyncStatus(){
    const el=$('tableSyncStatus');if(!el)return;
    const on=window.DKCloud?.tableSyncEnabled?.(window.state);
    const s=window.state?.settings||{};
    el.textContent=on?`행 단위 테이블 (이전 ${String(s.tableSyncMigratedAt||'').replace('T',' ').slice(0,16)})`:'단일 JSON (app_state 한 행)';
    if($('tableSyncMigrateBtn'))$('tableSyncMigrateBtn').disabled=!!on;
    if($('tableSyncRollbackBtn'))$('tableSyncRollbackBtn').disabled=!on;
  }
  async function migrateToTables(){
    try{
      const {c,s}=await client();
      const main=await readMain(c);
      if(DKCloud.tableSyncEnabled(main))return alert('이미 테이블 방식으로 이전되었습니다.');
      const counts=Object.fromEntries(TABLES.map(([key])=>[key,rowsFor(key,main).length]));
      if(!confirm(`업무 데이터를 테이블로 이전할까요?\n\n거래 ${qty(counts.transactions)}건 · 미정리 ${qty(counts.overuses)}건 · 이력 ${qty(counts.history)}건\n\n이전하는 동안 다른 사용자는 입력을 멈춰 주세요. 실행 직전에 JSON 백업이 자동으로 다운로드됩니다.`))return;
      if(prompt('계속하려면 "이전"을 입력하세요.')!=='이전')return say('취소했습니다.');
      download(`daekyung_before_table_migration_${today()}.json`,JSON.stringify(main,null,2),'application/json;charset=utf-8');
      say('원본 보관 중...');
      const now=new Date().toISOString();
      let r=await c.from('app_state').upsert({workspace_id:ARCHIVE_ID(),state_data:main,updated_by:s.user.id,last_reason:'table-migration-archive',updated_at:now},{onConflict:'workspace_id'});
      if(r.error)throw r.error;
      for(const [key,table] of TABLES){
        const rows=assignIds(key,rowsFor(key,main));
        for(let i=0;i<rows.length;i+=500){
          say(`${table} 복사 중... ${qty(Math.min(i+500,rows.length))}/${qty(rows.length)}`);
          const {error}=await c.from(table).upsert(rows.slice(i,i+500).map(row=>tableRow(key,row)),{onConflict:'workspace_id,id'});
          if(error)throw error;
        }
        counts[key]=rows.length;
      }
      say('건수 대조 중...');
      const live=await liveCounts(c);
      const mismatch=TABLES.filter(([key])=>live[key]<counts[key]).map(([key])=>`${key}: 원본 ${counts[key]} / 테이블 ${live[key]}`);
      if(mismatch.length)throw new Error('건수가 맞지 않아 전환하지 않았습니다. '+mismatch.join(', '));
      const settings=Object.assign({},main.settings||{},{tableSync:true,tableSyncMigratedAt:new Date().toISOString(),tableSyncMigratedBy:s.user.id});
      const next=DKCloud.stripRowArrays(Object.assign({},main,{settings}));
      const at=new Date().toISOString();
      const rows=[{workspace_id:cfg.workspaceId,state_data:next,updated_by:s.user.id,last_reason:'table-migration',updated_at:at}];
      for(let slot=0;slot<10;slot++)rows.push({workspace_id:`${cfg.workspaceId}:backup:${slot}`,state_data:next,updated_by:s.user.id,last_reason:'table-migration-backup-clear',updated_at:at});
      r=await c.from('app_state').upsert(rows,{onConflict:'workspace_id'});if(r.error)throw r.error;
      const logAt=new Date();
      await c.from('dk_history').upsert({workspace_id:cfg.workspaceId,id:`history-migration-${logAt.getTime()}`,event_type:'테이블 이전',content:`거래 ${live.transactions}건 · 미정리 ${live.overuses}건 · 이력 ${live.history}건`,created_at:logAt.toISOString(),deleted_at:null,
        data:{id:`history-migration-${logAt.getTime()}`,time:logAt.toLocaleString('ko-KR',{timeZone:'Asia/Seoul'}),createdAt:logAt.toISOString(),type:'테이블 이전',content:`거래 ${live.transactions}건 · 미정리 ${live.overuses}건 · 이력 ${live.history}건`,count:1,details:{after:live}}},{onConflict:'workspace_id,id'});
      localStorage.removeItem(STORE_KEY);
      for(let slot=0;slot<10;slot++)localStorage.removeItem(`${LOCAL_SNAPSHOT_PREFIX}${slot}`);
      alert(`이전이 완료되었습니다.\n거래 ${qty(live.transactions)}건 · 미정리 ${qty(live.overuses)}건 · 이력 ${qty(live.history)}건\n\n다른 사용자는 Ctrl+F5로 새로고침해야 합니다.`);
      location.reload();
    }catch(e){console.error(e);say('이전 실패: '+(e.message||e));alert('이전에 실패했습니다. 기존 방식은 그대로 유지됩니다.\n'+(e.message||e));}
  }
  async function rollbackToJson(){
    try{
      const {c,s}=await client();
      const main=await readMain(c);
      if(!DKCloud.tableSyncEnabled(main))return alert('현재 테이블 방식이 아닙니다.');
      if(!confirm('테이블 방식을 끄고 단일 JSON 방식으로 되돌릴까요?\n\n테이블의 현재 거래·미정리·이력을 app_state로 다시 합칩니다. 테이블 자료는 지우지 않습니다.'))return;
      if(prompt('계속하려면 "되돌리기"를 입력하세요.')!=='되돌리기')return say('취소했습니다.');
      say('테이블 읽는 중...');
      const all=await DKCloud.pullAllRows(c,{});
      download(`daekyung_before_table_rollback_${today()}.json`,JSON.stringify(Object.assign({},main,all),null,2),'application/json;charset=utf-8');
      const settings=Object.assign({},main.settings||{},{tableSync:false,tableSyncDisabledAt:new Date().toISOString()});
      const next=Object.assign({},main,{settings,transactions:all.transactions,overuses:all.overuses,history:all.history,deletedTransactionIds:all.deletedTransactionIds});
      const {error}=await c.from('app_state').upsert({workspace_id:cfg.workspaceId,state_data:next,updated_by:s.user.id,last_reason:'table-rollback',updated_at:new Date().toISOString()},{onConflict:'workspace_id'});
      if(error)throw error;
      localStorage.removeItem(STORE_KEY);
      alert('단일 JSON 방식으로 되돌렸습니다. 다른 사용자는 Ctrl+F5로 새로고침해야 합니다.');
      location.reload();
    }catch(e){console.error(e);say('되돌리기 실패: '+(e.message||e));alert('되돌리기에 실패했습니다.\n'+(e.message||e));}
  }
  window.DKTableMigration={migrateToTables,rollbackToJson,renderTableSyncStatus};
  window.addEventListener('dk-state-updated',renderTableSyncStatus);
  document.addEventListener('DOMContentLoaded',()=>setTimeout(renderTableSyncStatus,700));
})();
