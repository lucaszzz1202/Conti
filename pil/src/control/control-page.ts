export function renderControlPage(csrfToken: string): string {
  const safeToken = JSON.stringify(csrfToken);
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light">
  <meta name="pil-csrf" content=${safeToken}>
  <title>PIL Control Plane</title>
  <style>
    :root{--ink:#14202b;--muted:#64717d;--line:#dbe2e6;--paper:#f7f7f3;--card:#fff;--navy:#102a43;--blue:#176b87;--mint:#dff4ec;--amber:#fff0c7;--red:#a33a3a;--shadow:0 12px 35px rgba(17,42,64,.08)}
    *{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink);font:14px/1.55 ui-sans-serif,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
    button,input,select,textarea{font:inherit}button{cursor:pointer}a{color:inherit}
    .shell{min-height:100vh;display:grid;grid-template-columns:236px 1fr}
    aside{background:var(--navy);color:#fff;padding:28px 18px;position:sticky;top:0;height:100vh}
    .brand{display:flex;align-items:center;gap:12px;padding:0 10px 26px}.mark{width:40px;height:40px;border:1px solid #79c7c5;border-radius:13px;display:grid;place-items:center;color:#79c7c5;font-weight:800;letter-spacing:.08em}.brand b{font-size:15px}.brand small{display:block;color:#9fb4c5;margin-top:1px}
    nav{display:grid;gap:6px}.nav{border:0;background:transparent;color:#aec0cf;text-align:left;padding:11px 12px;border-radius:10px}.nav.active,.nav:hover{background:#1b3b57;color:#fff}.privacy{position:absolute;left:28px;right:28px;bottom:28px;color:#a9bdc9;font-size:12px}.dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:#63d8ad;margin-right:7px}
    main{padding:38px 42px 70px;max-width:1420px;width:100%;margin:auto}.top{display:flex;justify-content:space-between;align-items:flex-start;gap:24px;margin-bottom:30px}.eyebrow{text-transform:uppercase;letter-spacing:.13em;color:var(--blue);font-size:11px;font-weight:800}.top h1{font:700 clamp(28px,3vw,42px)/1.1 ui-serif,Georgia,serif;margin:7px 0 8px}.top p{margin:0;color:var(--muted);max-width:650px}.primary,.quiet,.danger{border-radius:10px;padding:10px 14px;font-weight:700}.primary{border:0;background:var(--navy);color:#fff}.quiet{border:1px solid var(--line);background:#fff;color:var(--ink)}.danger{border:1px solid #e7b8b8;background:#fff;color:var(--red)}button:disabled{opacity:.45;cursor:not-allowed}
    .view{display:none}.view.active{display:block}.grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px}.stat{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:20px;box-shadow:var(--shadow)}.stat span{color:var(--muted)}.stat strong{display:block;font:700 31px/1 ui-serif,Georgia,serif;margin-top:13px}.stat em{font-style:normal;font-size:11px;color:var(--blue)}
    .section{margin-top:28px}.section-head{display:flex;align-items:end;justify-content:space-between;gap:16px;margin-bottom:12px}.section h2{font:700 21px/1.2 ui-serif,Georgia,serif;margin:0}.section-head p{margin:3px 0 0;color:var(--muted)}
    .panel{background:var(--card);border:1px solid var(--line);border-radius:16px;box-shadow:var(--shadow);overflow:hidden}.row{padding:17px 19px;border-bottom:1px solid var(--line);display:grid;grid-template-columns:minmax(0,1fr) auto;gap:20px;align-items:center}.row:last-child{border-bottom:0}.title{font-weight:750}.meta{font-size:12px;color:var(--muted);margin-top:4px}.summary{margin-top:7px;max-width:850px}.actions{display:flex;gap:8px;align-items:center}.pill{display:inline-flex;align-items:center;border-radius:999px;padding:3px 8px;background:#edf1f3;color:#4d5d68;font-size:11px;font-weight:750}.pill.active,.pill.approved,.pill.helpful{background:var(--mint);color:#17634e}.pill.observed,.pill.provisional,.pill.used{background:var(--amber);color:#745a13}.pill.rejected,.pill.incorrect{background:#fde4e1;color:#8b3333}.empty{padding:42px;text-align:center;color:var(--muted)}
    .filters{display:flex;gap:8px;flex-wrap:wrap}.filter{border:1px solid var(--line);background:#fff;padding:7px 10px;border-radius:999px;color:var(--muted)}.filter.active{background:var(--navy);color:#fff;border-color:var(--navy)}
    dialog{border:0;border-radius:18px;padding:0;width:min(590px,calc(100% - 28px));box-shadow:0 28px 90px rgba(10,30,45,.28)}dialog::backdrop{background:rgba(11,28,40,.48)}.modal{padding:25px}.modal-head{display:flex;justify-content:space-between;align-items:center}.modal h2{margin:0;font:700 22px ui-serif,Georgia,serif}.close{border:0;background:transparent;font-size:25px}.form{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-top:20px}.field{display:grid;gap:6px}.field.full{grid-column:1/-1}.field label{font-size:12px;font-weight:750}.field input,.field select,.field textarea{width:100%;border:1px solid #cdd6db;border-radius:9px;padding:10px;background:#fff;color:var(--ink)}.field textarea{min-height:88px;resize:vertical}.modal-actions{display:flex;justify-content:flex-end;gap:9px;margin-top:20px}
    .toast{position:fixed;right:24px;bottom:24px;background:var(--navy);color:#fff;padding:12px 16px;border-radius:10px;box-shadow:var(--shadow);display:none;z-index:10}.toast.show{display:block}.skeleton{opacity:.55;animation:pulse 1s infinite alternate}@keyframes pulse{to{opacity:.25}}
    @media(max-width:900px){.shell{display:block}aside{position:static;height:auto;padding:16px}.brand{padding:0 4px 13px}.privacy{position:static;margin:12px 4px 0}nav{display:flex;overflow:auto}.nav{white-space:nowrap}main{padding:25px 18px 60px}.grid{grid-template-columns:repeat(2,1fr)}.top{align-items:center}.row{grid-template-columns:1fr}.actions{justify-content:flex-start}}
    @media(max-width:520px){.grid{grid-template-columns:1fr}.top{display:block}.top .primary{margin-top:18px;width:100%}.form{grid-template-columns:1fr}.field.full{grid-column:auto}}
  </style>
</head>
<body>
<div class="shell">
  <aside>
    <div class="brand"><div class="mark">PIL</div><div><b>Control Plane</b><small>Personal intelligence</small></div></div>
    <nav>
      <button class="nav active" data-view="overview">总览</button>
      <button class="nav" data-view="contexts">Context</button>
      <button class="nav" data-view="candidates">待确认</button>
      <button class="nav" data-view="activity">使用反馈</button>
    </nav>
    <div class="privacy"><span class="dot"></span>仅通过本地隧道访问</div>
  </aside>
  <main>
    <header class="top"><div><div class="eyebrow">Your intelligence, under your control</div><h1>你的个人智能层</h1><p>查看系统记住了什么、为什么形成这些判断，以及它们在 Claude Code 和 Codex 中是否真正有用。</p></div><button class="primary" id="add">＋ 添加 Context</button></header>
    <section class="view active" id="overview">
      <div class="grid" id="stats"><div class="stat skeleton">正在读取…</div></div>
      <div class="section"><div class="section-head"><div><h2>需要你确认</h2><p>系统推断出的候选不会自动变成永久事实。</p></div></div><div class="panel" id="review"></div></div>
      <div class="section"><div class="section-head"><div><h2>最近使用</h2><p>Context 被检索和反馈的真实轨迹。</p></div></div><div class="panel" id="recent"></div></div>
    </section>
    <section class="view" id="contexts"><div class="section-head"><div><h2>Context</h2><p>管理已批准、临时和历史 Context。</p></div><div class="filters" id="context-filters"></div></div><div class="panel" id="context-list"></div></section>
    <section class="view" id="candidates"><div class="section-head"><div><h2>候选判断</h2><p>观察次数、置信度和最终决定都在这里。</p></div></div><div class="panel" id="candidate-list"></div></section>
    <section class="view" id="activity"><div class="section-head"><div><h2>使用反馈</h2><p>检索曝光和后续结果，不只依赖 Brief 邮件。</p></div></div><div class="panel" id="activity-list"></div></section>
  </main>
</div>
<dialog id="context-dialog"><form class="modal" id="context-form"><div class="modal-head"><h2>添加 Context</h2><button class="close" type="button" aria-label="关闭">×</button></div><div class="form">
  <div class="field"><label for="type">类型</label><select id="type" name="contextType"><option>project</option><option>goal</option><option>preference</option><option>constraint</option><option>decision</option><option>interest</option><option>identity</option><option>state</option></select></div>
  <div class="field"><label for="key">唯一标识</label><input id="key" name="key" required maxlength="160" placeholder="例如 pil-product"></div>
  <div class="field full"><label for="summary">人类可读描述</label><textarea id="summary" name="summary" required maxlength="4000" placeholder="这条 Context 应该告诉 Agent 什么？"></textarea></div>
  <div class="field full"><label for="value">结构化值（可选 JSON）</label><textarea id="value" name="value" placeholder='{"scope":"work"}'></textarea></div>
  <div class="field"><label for="confidence">置信度</label><input id="confidence" name="confidence" type="number" min="0" max="1" step=".05" value="1"></div>
</div><div class="modal-actions"><button class="quiet close" type="button">取消</button><button class="primary" type="submit">保存</button></div></form></dialog>
<div class="toast" id="toast"></div>
<script>
const csrf=document.querySelector('meta[name="pil-csrf"]').content;
let data=null,contextFilter='current';
const $=s=>document.querySelector(s), all=s=>[...document.querySelectorAll(s)];
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const dt=v=>v?new Intl.DateTimeFormat('zh-CN',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}).format(new Date(v)):'—';
const pct=v=>Math.round(Number(v||0)*100)+'%';
const pill=v=>'<span class="pill '+esc(v)+'">'+esc(v)+'</span>';
function toast(message){const el=$('#toast');el.textContent=message;el.classList.add('show');setTimeout(()=>el.classList.remove('show'),2600)}
async function api(path,options={}){const response=await fetch(path,{...options,headers:{'content-type':'application/json','x-pil-control-csrf':csrf,...options.headers}});const body=await response.json();if(!response.ok)throw new Error(body.message||'请求失败');return body.data}
function empty(message){return '<div class="empty">'+esc(message)+'</div>'}
function candidateRow(c,actions=true){const canDecide=['active','observed'].includes(c.status);return '<div class="row"><div><div class="title">'+esc(c.summary)+' '+pill(c.status)+'</div><div class="meta">'+esc(c.candidateType)+' · '+c.occurrenceCount+' 次观察 / '+c.distinctDayCount+' 天 · 置信度 '+pct(c.confidence)+' · 更新 '+dt(c.updatedAt)+'</div></div>'+(actions&&canDecide?'<div class="actions"><button class="quiet decision" data-id="'+esc(c.id)+'" data-action="reject">拒绝</button><button class="primary decision" data-id="'+esc(c.id)+'" data-action="approve">批准</button></div>':'')+'</div>'}
function exposureRow(e){const outcomes=e.outcomes.map(o=>pill(o.outcome)).join(' ');return '<div class="row"><div><div class="title">'+esc(e.runtime)+' '+(e.projectRef?'<span class="pill">'+esc(e.projectRef)+'</span>':'')+'</div><div class="summary">返回 '+e.resultCount+' 条 Context'+(outcomes?' · 结果 '+outcomes:' · 暂无后续反馈')+'</div><div class="meta">'+dt(e.createdAt)+' · trace '+esc(e.id.slice(0,8))+'</div></div></div>'}
function render(){
  const s=data.stats;
  $('#stats').innerHTML=[
    ['当前 Context',s.activeContexts,'可被 Agent 检索'],
    ['临时 Context',s.provisionalContexts,'仍可自动过期'],
    ['待确认',s.reviewCandidates,'需要你的判断'],
    ['7 天检索',s.exposures7d,s.outcomes7d+' 条结果反馈']
  ].map(x=>'<div class="stat"><span>'+x[0]+'</span><strong>'+x[1]+'</strong><em>'+x[2]+'</em></div>').join('');
  const review=data.candidates.filter(c=>['active','observed'].includes(c.status));
  $('#review').innerHTML=review.length?review.slice(0,5).map(c=>candidateRow(c)).join(''):empty('当前没有需要确认的候选。');
  $('#recent').innerHTML=data.exposures.length?data.exposures.slice(0,5).map(exposureRow).join(''):empty('Agent 尚未检索到 Context。');
  const filters=['current','all','approved','provisional','revoked'];
  $('#context-filters').innerHTML=filters.map(f=>'<button class="filter '+(f===contextFilter?'active':'')+'" data-filter="'+f+'">'+({current:'当前',all:'全部',approved:'已批准',provisional:'临时',revoked:'已撤销'}[f])+'</button>').join('');
  let contexts=data.contexts;
  if(contextFilter==='current')contexts=contexts.filter(c=>['active','pending'].includes(c.status));
  else if(contextFilter!=='all')contexts=contexts.filter(c=>contextFilter==='revoked'?c.status==='revoked':c.approvalStatus===contextFilter);
  $('#context-list').innerHTML=contexts.length?contexts.map(c=>'<div class="row"><div><div class="title">'+esc(c.summary)+' '+pill(c.approvalStatus)+'</div><div class="meta">'+esc(c.contextType)+' / '+esc(c.key)+' · '+pct(c.confidence)+' · '+esc(c.sourceType)+' · '+dt(c.updatedAt)+'</div></div>'+(['active','pending'].includes(c.status)?'<button class="danger revoke" data-id="'+esc(c.id)+'">撤销</button>':pill(c.status))+'</div>').join(''):empty('这个筛选条件下没有 Context。');
  $('#candidate-list').innerHTML=data.candidates.length?data.candidates.map(c=>candidateRow(c)).join(''):empty('尚未形成候选。');
  $('#activity-list').innerHTML=data.exposures.length?data.exposures.map(exposureRow).join(''):empty('还没有检索曝光记录。');
}
async function load(){try{data=await api('/v1/control/snapshot');render()}catch(error){toast(error.message);$('#stats').innerHTML=empty(error.message)}}
document.addEventListener('click',async event=>{
  const nav=event.target.closest('.nav');if(nav){all('.nav,.view').forEach(x=>x.classList.remove('active'));nav.classList.add('active');$('#'+nav.dataset.view).classList.add('active')}
  const filter=event.target.closest('.filter');if(filter){contextFilter=filter.dataset.filter;render()}
  const decision=event.target.closest('.decision');if(decision){const action=decision.dataset.action;if(!confirm(action==='approve'?'批准后会成为永久 Context，继续吗？':'拒绝后候选及其临时 Context 将被关闭，继续吗？'))return;decision.disabled=true;try{await api('/v1/control/candidates/'+decision.dataset.id+'/decision',{method:'POST',body:JSON.stringify({action})});toast(action==='approve'?'已批准':'已拒绝');await load()}catch(error){toast(error.message)}}
  const revoke=event.target.closest('.revoke');if(revoke&&confirm('撤销后 Agent 将不再使用这条 Context，继续吗？')){revoke.disabled=true;try{await api('/v1/control/contexts/'+revoke.dataset.id,{method:'DELETE'});toast('Context 已撤销');await load()}catch(error){toast(error.message)}}
});
$('#add').onclick=()=>$('#context-dialog').showModal();all('.close').forEach(x=>x.onclick=()=>$('#context-dialog').close());
$('#context-form').onsubmit=async event=>{event.preventDefault();const form=new FormData(event.target);let value={};if(form.get('value').trim()){try{value=JSON.parse(form.get('value'))}catch{toast('结构化值不是有效 JSON');return}}const payload={contextType:form.get('contextType'),key:form.get('key'),summary:form.get('summary'),value,confidence:Number(form.get('confidence'))};try{await api('/v1/control/contexts',{method:'POST',body:JSON.stringify(payload)});$('#context-dialog').close();event.target.reset();toast('Context 已添加');await load()}catch(error){toast(error.message)}};
load();
</script>
</body>
</html>`;
}
