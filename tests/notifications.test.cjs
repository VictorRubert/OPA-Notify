const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
function setup() {
  const local = {}, session = {}, messages = [], notifications = [], injections = [], actions = [];
  const area = data => ({
    get: async keys => Object.fromEntries((typeof keys === 'string' ? [keys] : keys).filter(k => k in data).map(k => [k, data[k]])),
    set: async values => Object.assign(data, values),
    remove: async keys => { for (const k of typeof keys === 'string' ? [keys] : keys) delete data[k]; }
  });
  const tabs = [{id: 1, windowId: 3, url: 'https://suporte.ixcsoft.com.br/'}, {id: 2, url: 'https://example.com/'}, {id: 4, url: 'https://blocked.example/'}];
  let clicked, alarmListener, installedListener;
  const alarms = {};
  const chrome = {
    alarms: { get: async name => alarms[name], create: async (name, options) => { alarms[name] = options; }, onAlarm: { addListener(fn) { alarmListener = fn; } } },
    storage: {local: area(local), session: area(session)},
    runtime: {onInstalled:{addListener(fn){installedListener=fn;}},onStartup:{addListener(){}},onMessage:{addListener(){}}},
    tabs: {
      onUpdated: {addListener(){}},
      query: async () => tabs,
      get: async id => { const tab = tabs.find(t => t.id === id); if (!tab) throw Error('Tab closed'); return tab; },
      update: async (...args) => actions.push(['tab', ...args]),
      sendMessage: async (id, message) => {
        if (id === 4) throw Error('Protected page');
        messages.push({id, ...message}); return {ready:true,success:true,version:'2.1.0'};
      }
    },
    scripting: {executeScript:async args => {injections.push(args); throw Error('Protected page');}},
    windows: {update:async (...args) => actions.push(['window', ...args])},
    notifications: {
      create:async (id, options) => notifications.push({id,...options}), clear:async()=>{},
      onClicked:{addListener(fn){clicked=fn;}},onClosed:{addListener(){}}
    }
  };
  const ctx = vm.createContext({chrome, console, setTimeout, clearTimeout, URL});
  ctx.importScripts = file => vm.runInContext(fs.readFileSync(path.join(__dirname,'..',file),'utf8'),ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../background.js'),'utf8'),ctx);
  const attendance = {protocol:'OPA2026123123',company:'Telecom south america'};
  return {alarms, alarm: name => alarmListener({name}),installed: () => installedListener(),ctx,local,session,messages,notifications,injections,actions,chrome,attendance, click:id=>clicked(id),
    announce:async (flags={},event='received')=>{ ctx.args=[attendance,{tab:tabs[0]},{visualEnabled:true,otherTabsEnabled:true,systemNotificationsEnabled:true,soundEnabled:false,toastDuration:6000,...flags},event]; await vm.runInContext('announceAttendance(...args)',ctx); }
  };
}
test('Updating removes settings and saved modals from the discontinued Dev Tools', async()=>{
  const s=setup();
  s.local.opaDevToolsEnabled=true;
  s.local.fixedModals=[{domain:'ixc.example',modalId:'123'}];
  s.local.enabled=true;
  s.installed();
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal('opaDevToolsEnabled' in s.local,false);
  assert.equal('fixedModals' in s.local,false);
  assert.equal(s.local.enabled,true);
});
test('Both events reach source and other tabs and system; protected tab does not block delivery', async()=>{
  for (const event of ['received','finished']) {
    const s=setup(); await s.announce({},event);
    assert(s.messages.some(m=>m.id===1 && m.type==='SHOW_ATTENDANCE_EVENT'));
    assert(s.messages.some(m=>m.id===2 && m.sourceTabId===1 && m.eventType===event));
    assert.equal(s.notifications.length,1);
    assert.equal(s.notifications[0].title,event==='received'?'Um atendimento novo foi recebido!':'Um atendimento acabou de sair da sua fila!');
    assert.equal(s.notifications[0].message,'OPA2026123123 - Telecom south america');
  }
});
test('Independent switches preserve the Opa visual channel', async()=>{
  const s=setup(); await s.announce({otherTabsEnabled:false,systemNotificationsEnabled:false});
  assert.equal(s.notifications.length,0); assert.equal(s.injections.length,0);
  assert.deepEqual(s.messages.filter(m=>m.type==='SHOW_ATTENDANCE_EVENT').map(m=>m.id),[1]);
  const t=setup(); await t.announce({visualEnabled:false,otherTabsEnabled:false});
  assert.equal(t.notifications.length,1); assert.equal(t.messages.filter(m => m.type === 'SHOW_ATTENDANCE_EVENT').length,0);
});
test('Message cards are silent even when alert sounds are enabled', async()=>{
  const s=setup();
  s.ctx.soundCalls=0;
  vm.runInContext('playConfiguredSound = async () => { soundCalls++; }',s.ctx);
  await s.announce({soundEnabled:true},'message');
  assert.equal(s.ctx.soundCalls,0);
  await s.announce({soundEnabled:true},'received');
  await s.announce({soundEnabled:true},'finished');
  assert.equal(s.ctx.soundCalls,2);
});
test('Notification click restores Opa tab and window and opens the attendance',async()=>{
  const s=setup(); await s.announce(); await s.click(s.notifications[0].id);
  assert.equal(s.actions[0][0],'tab'); assert.equal(s.actions[0][1],1);
  assert.equal(s.actions[1][0],'window'); assert.equal(s.actions[1][1],3);
  assert(s.messages.some(m=>m.type==='FOCUS_ATTENDANCE' && m.attendance.protocol===s.attendance.protocol));
  assert.equal(Object.keys(s.session).filter(key=>key.startsWith('notification:')).length,0);
});
test('Opening a source rejects non-Opa tabs',async()=>{
  const s=setup(); s.ctx.target=s.attendance;
  await assert.rejects(vm.runInContext('openSourceAttendance(2,target)',s.ctx));
  assert.equal(s.actions.length,0);
});
test('New settings defaults preserve existing disabled choices',async()=>{
  const s=setup(); s.local.otherTabsEnabled=false;
  await vm.runInContext('initializeDefaults()',s.ctx);
  assert.equal(s.local.otherTabsEnabled,false); assert.equal(s.local.systemNotificationsEnabled,true);
});

test('Background alarm is created once and scans tabs without requiring an active tab', async()=>{
  const s=setup();
  await vm.runInContext('ensureBackgroundAlarm()',s.ctx);
  assert.equal(s.alarms['opa-background-scan'].periodInMinutes,1);
  let requested;
  s.chrome.tabs.query=async filter=>{ requested=filter; return [{id:1,active:false}, {id:5,discarded:true}]; };
  await vm.runInContext('scanOpenSupportTabs()',s.ctx);
  assert.deepEqual(Array.from(requested.url),['https://suporte.ixcsoft.com.br/*','https://opasuiteapi.ixcsoft.com.br/*']);
  assert.equal(requested.active,undefined);
  assert(s.messages.some(m=>m.id===1 && m.type==='BACKGROUND_ATTENDANCE_SCAN'));
  assert(!s.messages.some(m=>m.id===5));
});
test('Background scanning respects the master toggle', async()=>{
  const s=setup(); s.local.enabled=false;
  await vm.runInContext('scanOpenSupportTabs()',s.ctx);
  assert.equal(s.messages.length,0);
});
test('Duration and corner reach both Opa and other tabs', async()=>{
  const s=setup();
  await s.announce({toastDuration:30000,toastPosition:'bottom-right'});
  const cards=s.messages.filter(m=>m.type==='SHOW_ATTENDANCE_EVENT');
  assert.deepEqual(cards.map(m=>m.id),[1,2]);
  for(const card of cards){
    assert.equal(card.duration,30000);
    assert.equal(card.position,'bottom-right');
  }
});

test('Both exact Opa origins are accepted, lookalike and unrelated URLs rejected',()=>{
 const s=setup();
 for(const url of ['https://suporte.ixcsoft.com.br/', 'https://opasuiteapi.ixcsoft.com.br/customer-service/in-progress']){
  s.ctx.url=url; assert.equal(vm.runInContext('isSupportUrl(url)',s.ctx),true);
 }
 for(const url of ['https://opasuiteapi.ixcsoft.com.br.evil.example/', 'http://opasuiteapi.ixcsoft.com.br/', 'https://example.com/', 'invalid']){
  s.ctx.url=url; assert.equal(vm.runInContext('isSupportUrl(url)',s.ctx),false);
 }
});
test('Notification click opens the new-domain source tab',async()=>{
 const s=setup(); s.chrome.tabs.get=async()=>({id:1,windowId:3,url:'https://opasuiteapi.ixcsoft.com.br/customer-service/in-progress'});
 s.ctx.target=s.attendance;
 await vm.runInContext('openSourceAttendance(1,target)',s.ctx);
 assert(s.messages.some(m=>m.type==='FOCUS_ATTENDANCE'));
});

test('Visual simulations report delivery failures instead of claiming success',async()=>{
 const s=setup();
 s.chrome.tabs.sendMessage=async(id,message)=>message.type==='OPA_NOTIFY_CONTENT_PING'?{ready:true,version:'2.1.0'}:{success:false,error:'Card render failed'};
 s.ctx.args=[s.attendance,{tab:{id:1}},{visualEnabled:true,soundEnabled:false},'received',true];
 await assert.rejects(vm.runInContext('announceAttendance(...args)',s.ctx),/Card render failed/);
});
test('An outdated page monitor produces an explicit reload instruction',async()=>{
 const s=setup();s.chrome.tabs.sendMessage=async()=>({ready:true});
 await assert.rejects(vm.runInContext('ensureContentScript(1)',s.ctx),/Recarregue a aba/);
});

test('Simulation chooses the active new-domain tab without relying on the native URL filter',async()=>{
 const s=setup();
 s.chrome.tabs.query=async filter=>filter.active?[{id:7,url:'https://opasuiteapi.ixcsoft.com.br/customer-service/in-progress'}]:[];
 s.local.soundEnabled=false;s.local.systemNotificationsEnabled=false;s.local.otherTabsEnabled=false;
 await vm.runInContext('testAlert("received")',s.ctx);
 assert(s.messages.some(m=>m.id===7 && m.type==='SHOW_ATTENDANCE_EVENT'));
});
test('Missing Opa tab diagnostic includes running version and host, without URL parameters',async()=>{
 const s=setup();s.chrome.tabs.query=async filter=>filter.active?[{id:9,url:'https://other.example/path?secret=private'}]:[];
 const result=await vm.runInContext('testAlert("received")',s.ctx);
 assert.equal(result.success,false);assert.match(result.error,/2.1.0/);assert.match(result.error,/other.example/);assert(!result.error.includes('private'));
});
function queueScenario(){
 const s=setup();let time=1000000;
 s.ctx.Date=class extends Date {static now(){return time;}};
 s.local.soundEnabled=false;s.local.otherTabsEnabled=false;
 return {...s,advance:ms=>{time+=ms;},scan:async (items, options = {})=>{s.ctx.scanItems=items;s.ctx.scanOptions=options;return vm.runInContext('processAttendanceScan(scanItems,{tab:{id:1}},scanOptions)',s.ctx);}};
}
test('Last attendance leaving an empty queue is confirmed after one confirmation interval',async()=>{
 const s=queueScenario();await s.scan([s.attendance]);s.advance(11000);
 const first=await s.scan([]);assert.equal(first.finishedCount,0);
 assert.equal(first.nextScanIn,8000);
 s.advance(8000);
 const confirmed=await s.scan([]);assert.equal(confirmed.finishedCount,1);
 assert.equal(s.notifications.filter(n=>n.id.includes(':finished:')).length,1);
 s.advance(16000);assert.equal((await s.scan([])).finishedCount,0);
});
test('A confirmed departure can be notified again if that protocol reenters and leaves',async()=>{
 const s=queueScenario();await s.scan([s.attendance]);s.advance(11000);await s.scan([]);s.advance(8000);await s.scan([]);
 s.advance(1000);await s.scan([s.attendance]);s.advance(1000);await s.scan([]);s.advance(8000);
 assert.equal((await s.scan([])).finishedCount,1);
 assert.equal(s.notifications.filter(n=>n.id.includes(':finished:')).length,2);
});
test('A transient disappearance cancels its pending departure',async()=>{
 const s=queueScenario();await s.scan([s.attendance]);s.advance(11000);await s.scan([]);s.advance(4000);
 const restored=await s.scan([s.attendance]);assert.equal(restored.finishedCount,0);
 s.advance(10000);assert.equal((await s.scan([s.attendance])).finishedCount,0);
 assert.equal(s.notifications.filter(n=>n.id.includes(':finished:')).length,0);
});

test('Reload creates a silent baseline even when the stored queue was empty',async()=>{
 const s=queueScenario();await s.scan([]);s.advance(20000);
 const result=await s.scan([s.attendance],{initialRead:true});
 assert.equal(result.newCount,0);assert.equal(result.baselineCreated,true);
 assert.equal(s.notifications.length,0);
 s.advance(11000);assert.equal((await s.scan([s.attendance])).newCount,0);
});
test('Reload does not reannounce a protocol previously marked as departed',async()=>{
 const s=queueScenario();await s.scan([s.attendance]);s.advance(11000);await s.scan([]);s.advance(8000);await s.scan([]);
 const before=s.notifications.length;
 const result=await s.scan([s.attendance],{initialRead:true});
 assert.equal(result.newCount,0);assert.equal(s.notifications.length,before);
 s.advance(11000);assert.equal((await s.scan([s.attendance])).newCount,0);
});

test('Departure cards are delivered to other Opa tabs as well as ordinary sites',async()=>{
 const s=setup();s.chrome.tabs.query=async()=>[{id:1,url:'https://opasuiteapi.ixcsoft.com.br/customer-service/in-progress'},{id:8,url:'https://suporte.ixcsoft.com.br/'}];
 await s.announce({},'finished');
 assert(s.messages.some(m=>m.id===8 && m.type==='SHOW_ATTENDANCE_EVENT' && m.eventType==='finished'));
 assert.equal(s.session['lastDelivery:finished'].sourceVisual,'delivered');
 assert.equal(s.session['lastDelivery:finished'].otherTabs.delivered,1);
 assert.equal(s.session['lastDelivery:finished'].system,'delivered');
});
test('Delivery diagnostics distinguish visual failure from successful system notification',async()=>{
 const s=setup();s.chrome.tabs.sendMessage=async(id,message)=>message.type==='OPA_NOTIFY_CONTENT_PING'?{ready:true,version:'2.1.0'}:{success:false,error:'Render failed'};
 s.ctx.console={...console,warn(){}};
 await s.announce({otherTabsEnabled:false},'finished');
 const delivery=s.session['lastDelivery:finished'];assert.equal(delivery.sourceVisual,'failed');assert.equal(delivery.system,'delivered');
 assert(!JSON.stringify(delivery).includes(s.attendance.protocol));assert(!JSON.stringify(delivery).includes(s.attendance.company));
});

test('Previously opened destination tabs can still receive cards after an extension update',async()=>{
 const s=setup();const originalSend=s.chrome.tabs.sendMessage;
 s.chrome.tabs.sendMessage=async(id,message)=>{
  if(id===2 && message.type==='OPA_NOTIFY_CONTENT_PING')return {ready:true,version:'1.5.3'};
  return originalSend(id,message);
 };
 await s.announce({},'finished');
 assert(s.messages.some(m=>m.id===2 && m.type==='SHOW_ATTENDANCE_EVENT' && m.eventType==='finished'));
 assert.equal(s.session['lastDelivery:finished'].otherTabs.delivered,1);
});
test('Copied diagnostics expose counts and delivery results without queue/customer data',async()=>{
 const s=setup();s.local.pendingRemovals={[s.attendance.protocol]:{attendance:s.attendance}};
 s.local.lastDetectedCount=1;
 await s.announce({otherTabsEnabled:false},'finished');
 const diagnostic=await vm.runInContext('getDiagnostics()',s.ctx);
 assert.equal(diagnostic.pendingRemovalCount,1);assert.equal(diagnostic.deliveries.finished.system,'delivered');
 const text=JSON.stringify(diagnostic);assert(!text.includes(s.attendance.protocol));assert(!text.includes(s.attendance.company));
});

test('A full snapshot changing membership during the initial grace window announces only the arrival', async () => {
  const s = queueScenario();
  const item = { ...s.attendance, id: 'second' };
  await s.scan([{ ...item, protocol: 'OPA100000', id: 'first' }], { initialRead: true, completeSnapshot: true });
  s.advance(1000);
  s.local.recentlyNotified = { [item.protocol]: 999000 }; // stale 1.5.x state
  const changed = await s.scan([item], { completeSnapshot: true });
  assert.equal(changed.newCount, 1);
  assert.equal(changed.finishedCount, 0);
  assert.equal((await s.scan([item], { completeSnapshot: true })).newCount, 0);
});

test('A visible arrival opens by ID before the protocol is available and reconciles once', async () => {
  const s = queueScenario();
  await s.scan([], { initialRead: true, completeSnapshot: true });
  const item = { ...s.attendance, id: 'visible-id' };
  s.ctx.signal = { type: 'VISIBLE_ARRIVAL', attendance: { ...item, protocol: '' } };
  const signal = () => vm.runInContext('processQueueSignal(signal,{tab:{id:1}})',s.ctx);
  await signal(); await signal();
  await s.click(s.notifications[0].id);
  assert.equal(s.messages.find(m => m.type === 'FOCUS_ATTENDANCE').attendance.id, item.id);
  assert.equal((await s.scan([], { completeSnapshot: true })).finishedCount, 0);
  await s.scan([item], { completeSnapshot: true });
  await signal();
  assert.equal(s.notifications.length, 1);
  assert.equal(s.local.attendanceHistory[0].protocol, item.protocol);
});

test('Client messages stay in Chrome cards, carry the text and respect opt-out', async () => {
  const s = queueScenario();
  const item = { ...s.attendance, id: 'my-chat' };
  s.ctx.signal = { type: 'CLIENT_MESSAGE', attendance: item, tags: ['VIP'], cursor: 'first', text: 'Mensagem de teste' };
  const signal = () => vm.runInContext('processQueueSignal(signal,{tab:{id:1}})',s.ctx);
  const cards = () => s.messages.filter(m => m.type === 'SHOW_ATTENDANCE_EVENT' && m.eventType === 'message');
  await signal();
  assert.equal(cards().length, 1);
  assert.equal(cards()[0].attendance.messageText, 'Mensagem de teste');
  assert.equal(s.notifications.length, 0);
  assert.equal(s.session['lastDelivery:message'].system, 'disabled');
  s.ctx.signal.cursor = 'after-default';
  s.local.notifyClientMessages = false;
  await signal();
  assert.equal(cards().length, 1);
  s.local.notifyClientMessages = true;
  s.local.messageScope = 'priority';
  await signal();
  assert.equal(cards().length, 1);
  s.local.priorityTags = ['vip'];
  s.local.otherTabsEnabled = true;
  await signal(); await signal();
  assert.equal(cards().length, 3);
  assert(cards().some(m => m.id === 2 && m.sourceTabId === 1 && m.attendance.messageText === 'Mensagem de teste'));
  s.ctx.signal.cursor = 'second';
  await signal();
  assert.equal(cards().length, 5);
  s.local.enabled = false;
  s.ctx.signal.cursor = 'third'; await signal();
  assert.equal(cards().length, 5);
  assert.equal(s.notifications.length, 0);
});

test('Only ASSUMIDO AGENTE SMITH suppresses arrival, departure, message and new highlight', async () => {
  const s = queueScenario();
  const green = {...s.attendance,id:'green-chat',silent:true};
  const active = {id:'active-chat',protocol:'OPA2026123124',company:'Outro atendimento'};
  const classify = tags => {s.ctx.tags=tags;return vm.runInContext('OpaTagSettings.isAssumedOnly(tags)',s.ctx);};
  assert.equal(classify(['ASSUMIDO AGENTE SMITH','SMITH V2','Cadu Autônomo']),true);
  assert.equal(classify(['assumido  agente smith','AJUDA AGENTE SMITH']),false);
  assert.equal(classify(['ASSUMIDO AGENTE SMITH','PAUSA AGENTE SMITH']),false);
  assert.equal(classify(['ASSUMIDO AGENTE SMITH','ASSUMIDO OUTRO AGENTE']),false);
  await s.scan([], {initialRead:true,completeSnapshot:true});
  s.advance(1000);
  const arrived = await s.scan([green,active], {completeSnapshot:true});
  assert.equal(arrived.newCount,1);
  assert.deepEqual(s.notifications.map(n=>n.message),[active.protocol+' - '+active.company]);
  assert.equal(s.local.attendanceHistory.length,1);
  assert.equal(s.local.attendanceHistory[0].protocol,active.protocol);
  assert.equal(s.local.highlightedAttendanceProtocol,active.protocol);
  assert.equal(s.local.attendanceSnapshot.find(item=>item.id===green.id).silent,true);
  s.ctx.signal={type:'CLIENT_MESSAGE',attendance:green,tags:['ASSUMIDO AGENTE SMITH','SMITH V2'],cursor:'green-message',text:'Olá'};
  const signal=()=>vm.runInContext('processQueueSignal(signal,{tab:{id:1}})',s.ctx);
  await signal();
  assert(!s.messages.some(message=>message.eventType==='message'));
  s.ctx.signal.tags.push('AJUDA AGENTE SMITH');
  s.ctx.signal.cursor='active-message';
  await signal();
  assert(s.messages.some(message=>message.eventType==='message'));
  s.ctx.signal={type:'VISIBLE_ARRIVAL',attendance:{...green,id:'green-visible',protocol:'',tags:['ASSUMIDO AGENTE SMITH']}};
  await signal();
  assert.equal(s.notifications.length,1);
  assert.equal(s.session.visibleArrivals,undefined);
  s.advance(10000);
  await s.scan([], {completeSnapshot:true});
  s.advance(8000);
  const departed=await s.scan([], {completeSnapshot:true});
  assert.equal(departed.finishedCount,1);
  assert.equal(s.notifications.filter(n=>n.id.includes(':finished:')).length,1);
  const previousHighlight=queueScenario();
  previousHighlight.local.highlightedAttendanceProtocol=green.protocol;
  await previousHighlight.scan([green],{initialRead:true,completeSnapshot:true});
  assert.equal(previousHighlight.local.highlightedAttendanceProtocol,undefined);
});

test('Upgrade seeds the five tag rules once and keeps saved preferences', async () => {
  const preset = ['AJUDA','FINALIZADO','AJUDANDO','PAUSA','ASSUMIDO'].map(status => status+' AGENTE SMITH');
  const selected = ['ASSUMIDO','AJUDA','PAUSA','FINALIZADO','AJUDANDO'].map(status => status+' AGENTE SMITH');
  const s = setup();
  Object.assign(s.local,{groupByTag:false,tagMode:'exclude',groupTags:[],priorityTags:[]});
  const init = () => vm.runInContext('initializeDefaults()',s.ctx);
  await init();
  assert.deepEqual(Array.from(s.local.priorityTags),preset);
  assert.deepEqual(Array.from(s.local.groupTags),selected);
  assert.equal(s.local.tagMode,'include');
  assert.equal(s.local.groupByTag,false);
  Object.assign(s.local,{tagMode:'exclude',groupTags:[],priorityTags:[]});
  await init();
  assert.equal(s.local.priorityTags.length,0);
  const v162 = setup();
  const previous = ['AJUDA','FINALIZADO','AJUDANDO','PAUSADO','ASSUMIDO'];
  Object.assign(v162.local,{tagDefaultsVersion:1,groupByTag:true,tagMode:'include',groupTags:previous,priorityTags:previous});
  await vm.runInContext('initializeDefaults()',v162.ctx);
  assert.equal(v162.local.groupByTag,false);
  assert.deepEqual(Array.from(v162.local.groupTags),selected);
  assert.deepEqual(Array.from(v162.local.priorityTags),preset);
  v162.local.groupByTag=true;
  await vm.runInContext('initializeDefaults()',v162.ctx);
  assert.equal(v162.local.groupByTag,true);
  const custom = setup();
  Object.assign(custom.local,{tagMode:'exclude',groupTags:['Teste'],priorityTags:['VIP']});
  await vm.runInContext('initializeDefaults()',custom.ctx);
  assert.deepEqual(custom.local.groupTags,['Teste']);
  assert.deepEqual(custom.local.priorityTags,['VIP']);
});


test('The open attendance is tracked without received, finished or message alerts', async () => {
  const s = queueScenario();
  const active = { ...s.attendance, id: 'active-chat' };
  const other = { id: 'other-chat', protocol: 'OPA2026123124', company: 'Outra empresa' };
  await s.scan([], { initialRead: true, completeSnapshot: true });
  s.advance(1000);
  const first = await s.scan([active, other], { completeSnapshot: true, openAttendance: { id: active.id } });
  assert.equal(first.newCount, 2);
  assert.equal(s.notifications.length, 1);
  assert.equal(s.notifications[0].message, other.protocol + ' - ' + other.company);
  assert.equal(s.local.attendanceSnapshot.length, 2);
  s.advance(9000);
  await s.scan([other], { completeSnapshot: true, openAttendance: { id: active.id } });
  s.advance(8000);
  const gone = await s.scan([other], { completeSnapshot: true, openAttendance: { id: active.id } });
  assert.equal(gone.finishedCount, 1);
  assert.equal(s.notifications.length, 1);
  s.ctx.signal = { type:'CLIENT_MESSAGE', attendance:active, cursor:'msg-1', text:'Olá', openAttendance:{id:active.id} };
  const signal = () => vm.runInContext('processQueueSignal(signal,{tab:{id:1}})',s.ctx);
  await signal();
  assert.equal(s.notifications.length, 1);
  s.ctx.signal = { type:'VISIBLE_ARRIVAL', attendance:{...active, id:'active-new', protocol:''}, openAttendance:{id:'active-new'} };
  await signal();
  assert.equal(s.notifications.length, 1);
});


test('Opening a conversation before delivery suppresses every alert channel', async () => {
  const s = setup();
  const originalSend = s.chrome.tabs.sendMessage;
  s.chrome.tabs.sendMessage = async (id, message) => message.type === 'CHECK_ATTENDANCE_ACTIVE'
    ? { success:true, active:true }
    : originalSend(id, message);
  await s.announce();
  assert.equal(s.notifications.length, 0);
  assert.equal(s.messages.filter(m => m.type === 'SHOW_ATTENDANCE_EVENT').length, 0);
  assert.equal(s.session['lastDelivery:received'], undefined);
});

test('Developer commands accept all combinations and reject the entire invalid command', async()=>{
 const s=setup();
 for (const [command,expected] of [['test 1',['received']],['test 2',['finished']],['test 3',['message']],['test 1 2',['received','finished']],['test 1 3',['received','message']],['test 2 3',['finished','message']],['test 1 2 3',['received','finished','message']],['test 3 1 1',['message','received']]]) {
  s.ctx.command=command;
  assert.deepEqual(Array.from(vm.runInContext('parseTestCommand(command)',s.ctx)),expected);
 }
 for(const command of ['', 'test', 'test 4', 'test 1 4', 'test 12', 'test 1 extra', null]) {
  s.ctx.command=command;assert.equal(vm.runInContext('parseTestCommand(command)',s.ctx),null);
 }
 Object.assign(s.local,{soundEnabled:false});
 s.ctx.command='test 1 2 3';
 assert.equal((await vm.runInContext('runTestCommand(command)',s.ctx)).success,true);
 assert.deepEqual(s.messages.filter(m=>m.id===1&&m.type==='SHOW_ATTENDANCE_EVENT').map(m=>m.eventType),['received','finished','message']);
 assert.equal(s.notifications.length,2);
 assert(s.messages.find(m=>m.eventType==='message').attendance.messageText);
 assert.equal(s.local.attendanceHistory,undefined);
});

test('Status commands parse independently from notification tests and reject invalid levels',()=>{
 const s=setup();
 for(const value of ['read','0','1','2','3','4','5']){
  s.ctx.command='status '+value;
  assert.equal(vm.runInContext('parseStatusCommand(command)',s.ctx),value);
 }
 for(const value of ['status','status 6','status 1 2','status reading','test 1']){
  s.ctx.command=value;
  assert.equal(vm.runInContext('parseStatusCommand(command)',s.ctx),null);
 }
});
