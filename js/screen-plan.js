const pptPages = new Set(['index','transaction','inventory','pending','expiry','master','price','uploads','history']);
function applyScreenPlan(){
  const page=(location.pathname.split('/').pop()||'index.html').replace('.html','');
  if(!pptPages.has(page))return;
  document.body.classList.add('ppt-workspace','ppt-'+page);
  const main=document.querySelector('main.main'), top=main.querySelector('.top');
  const tools=document.createElement('div');
  tools.className='ppt-tools';
  top.append(tools);
  const move=(selector,destination=tools)=>{
    const element=main.querySelector(selector);
    if(element)destination.append(element);
  };
  if(page==='index')move('.dk-dashboard-tools');
  else {
    move('#dkExport');
    for(const handler of ['exportInventoryCSV','dkMasterExport','exportPriceCSV','dkExportTransactions']){
      move('[onclick="'+handler+'()"]');
    }
    move('a[href^="uploads.html?type="]');
    const types={pending:'미정리 재고',expiry:'유효기간'};
    if(types[page]){
      const upload=document.createElement('a');upload.className='btn';upload.textContent='엑셀 업로드';
      upload.href='uploads.html?type='+encodeURIComponent(types[page]);tools.append(upload);
    }
    const backup=document.createElement('button'),restore=document.createElement('button'),file=document.createElement('input');
    backup.className=restore.className='btn';backup.textContent='JSON 백업';restore.textContent='JSON 복원';
    file.type='file';file.accept='.json';file.hidden=true;
    const allowed=()=>!window.DKCloud?.configured||window.DKCloud?.status?.profile?.role==='admin';
    const refresh=()=>{backup.hidden=restore.hidden=!allowed();};
    backup.onclick=()=>{if(allowed())exportBackup();};restore.onclick=()=>{if(allowed())file.click();};
    file.onchange=e=>{if(allowed())restoreBackup(e);};
    tools.append(backup,restore,file);refresh();window.addEventListener('dk-cloud-status',refresh);
  }
  if(page==='master'){
    move('[onclick*="showModal"]');
    const bar=byId('masterFranchise').closest('.dk-controls');
    const filter=byId('masterCat').closest('.card');
    const row=filter.querySelector('.row-4');
    filter.replaceChildren(bar);
    bar.prepend(byIdFrom(row,'masterCat').parentElement);
    bar.insertBefore(row.querySelector('#masterSearch').parentElement,bar.querySelector('button'));
    bar.insertBefore(row.querySelector('button'),bar.querySelector('button'));
    const oldId=row.querySelector('#masterId');oldId.hidden=true;bar.append(oldId);
    bar.prepend(bar.querySelector('#masterFranchise').parentElement);
  }
  if(page==='uploads'){
    const apply=byId('dkApply'), clear=byId('dkClear'), panel=apply.closest('.card');
    const footer=document.createElement('div');footer.className='ppt-upload-footer';footer.append(clear,apply);panel.append(footer);
  }
  if(page==='transaction'){
    const panel=byId('mDate').closest('.card');
    const grid=panel.querySelector('.row');
    const fields=[...grid.children], extra=panel.querySelector('.dk-controls');
    if(fields.length===6&&extra){
      grid.classList.add('ppt-entry-grid');
      grid.replaceChildren(fields[2],fields[0],fields[1],fields[3],...extra.children,fields[4],fields[5]);extra.remove();
    }
  }
  const nav=document.querySelector('.side .nav');
  if(nav){
    const extra=document.createElement('details');extra.className='ppt-extra';
    const title=document.createElement('summary');title.textContent='기타 업무';extra.append(title);
    for(const link of [...nav.querySelectorAll('a.page-link')]){
      const target=link.pathname.split('/').pop().replace('.html','');
      if(!pptPages.has(target))extra.append(link);
    }
    nav.append(extra);
  }
}
function byIdFrom(root,id){return root.querySelector('#'+id);}
document.addEventListener('DOMContentLoaded',applyScreenPlan);
