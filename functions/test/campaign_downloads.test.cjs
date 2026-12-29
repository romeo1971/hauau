const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const vm=require('node:vm');

const source=readFileSync(join(__dirname,'../../web/campaign-downloads.js'),'utf8')
  .replace(/^import .*$/gm,'').replace(/^export /gm,'');
const german=JSON.parse(readFileSync(join(__dirname,'../../assets/lang/de.json'),'utf8'));
const messages={...german,'campaignShop.cardAuthorizationDeclined':'declined','mediaTariff.saleUnavailable':'blocked'};
const offerView=readFileSync(join(__dirname,'../../web/campaign-invitation-view.js'),'utf8')
  .replace(/^import .*$/gm,'').replace(/^export /gm,'');
const localeMock={shopProject:'demo',openCart(){},localStorage:{getItem:()=>null},sessionStorage:{getItem:()=>null},
  preferredLandingLanguage:()=>'de',supportedLandingLocale:()=>null,landingDirection:()=>'ltr',landingCatalog:async()=>messages};
const failure=code=>Object.assign(Error(code),{code:'functions/'+code});

test('media_session resumes its receipt listener on a cached return and ignores prior visits and changed buyers',async()=>{
  const page=readFileSync(join(__dirname,'../../web/promotion-page.js'),'utf8').replace(/^import .*$/gm,'');
  const listeners=[],status=[],urls=[],window=new EventTarget();
  const event=type=>window.dispatchEvent(Object.assign(new Event(type),{persisted:true}));
  const node=()=>({append(){},replaceChildren(){},addEventListener(){},removeAttribute(){}});
  let render,current=true,landings=0;
  const scope={...localeMock,window,URLSearchParams,el:node,node,actionLink:node,status:text=>status.push(text),
    login:callback=>{render=callback;},watchLogin:callback=>{render=callback;},bindLandingMedia(){},
    location:{search:'?campaign=summer&media_session=cs_fixture',pathname:'/promotion.html'},
    history:{replaceState:(_,__,url)=>urls.push(url)},
    document:{body:{classList:{remove(){}}},documentElement:{classList:{contains:()=>false}},querySelector:()=>null,addEventListener(){},querySelectorAll:()=>[],createTextNode:node},
    call:async()=>{landings++;return {upcoming:true,start:Date.now()+10000,page:{title:'Summer'}};},
    watchMediaReceipt(uid,id,paid,error){
      const subscription={uid,id,paid,error,stopped:0};listeners.push(subscription);
      return ()=>subscription.stopped++;
    }};
  window.setTimeout=()=>{};
  vm.runInNewContext(offerView+'\n'+page,scope);
  const open=()=>render({uid:'buyer'},()=>current);
  await open();
  assert.equal(listeners.length,1);
  event('pagehide');
  assert.equal(listeners[0].stopped,1);
  event('pageshow');event('pageshow');
  assert.equal(listeners.length,2);
  assert.equal(landings,1);
  assert.deepEqual([listeners[1].uid,listeners[1].id],['buyer','cs_fixture']);
  const waiting=status.at(-1);
  listeners[0].paid();listeners[0].error();
  assert.equal(status.at(-1),waiting);
  assert.deepEqual(urls,[]);
  event('pagehide');event('pageshow');
  current=false;
  listeners[2].paid();
  assert.deepEqual(urls,[]);
  event('pagehide');event('pageshow');
  assert.equal(listeners.length,3);
  current=true;
  await open();
  listeners[3].paid('refundPending');
  assert.equal(listeners[3].stopped,0);
  assert.match(status.at(-1),/Erstattung läuft/);
  listeners[3].paid('refunded');
  assert.equal(listeners[3].stopped,1);
  assert.match(status.at(-1),/Erstattet/);
  assert.deepEqual(urls,[]);
  await open();
  listeners[4].paid();
  assert.deepEqual(urls,['/promotion.html?campaign=summer']);
  assert.match(status.at(-1),/Zahlung bestätigt/);
  event('pagehide');event('pageshow');
  assert.deepEqual(listeners.map(l=>l.stopped),[1,1,1,1,1]);
});

test('direct media return keeps its landing page and observes declines and delayed refunds for this buyer',async()=>{
  const page=readFileSync(join(__dirname,'../../web/promotion-page.js'),'utf8').replace(/^import .*$/gm,'');
  const client=readFileSync(join(__dirname,'../../web/promotion-client.js'),'utf8');
  const watch=client.slice(client.indexOf('export function watchMediaReceipt'),client.indexOf('const previewPort=')).replace('export ','');
  const window=new EventTarget(),node=()=>({append(){},replaceChildren(){},addEventListener(){},removeAttribute(){}});
  const status=[],urls=[];
  let render,receive,stopped=0;
  const scope={...localeMock,window,URLSearchParams,el:node,node,actionLink:node,status:text=>status.push(text),app:{},getFirestore(){},doc(){},
    onSnapshot(_,send){receive=data=>send({data:()=>data});return ()=>stopped++;},
    login:callback=>{render=callback;},watchLogin:callback=>{render=callback;},bindLandingMedia(){},
    location:{search:'?campaign=summer&media_session=cs_test&order=direct',pathname:'/promotion.html'},
    history:{replaceState:(_,__,url)=>urls.push(url)},
    document:{body:{classList:{remove(){}}},documentElement:{classList:{contains:()=>false}},querySelector:()=>null,addEventListener(){},querySelectorAll:()=>[],createTextNode:node},
    call:async action=>{assert.equal(action,'landing');return {upcoming:true,start:Date.now()+10000,page:{title:'Summer'}};}};
  window.setTimeout=()=>{};
  vm.runInNewContext(watch+'\n'+offerView+'\n'+page,scope);
  const open=()=>render({uid:'buyer'},()=>true);
  const row={userId:'buyer',stripeSessionId:'cs_test',type:'media_payment_declined'};
  await open();receive({...row,userId:'other',status:'card_authorization_declined'});assert.equal(stopped,0);
  receive({...row,status:'card_authorization_declined'});assert.equal(status.at(-1),'declined');assert.equal(stopped,1);
  await open();receive({...row,status:'seller_tax_review'});assert.equal(status.at(-1),'blocked');assert.equal(stopped,2);
  await open();receive({...row,type:'media_purchase_refund',status:'refund_review',refundStatus:'requires_action'});
  assert.equal(stopped,2);assert.match(status.at(-1),/Erstattung läuft/);
  receive({...row,type:'media_purchase_refund',status:'refunded'});assert.equal(stopped,3);
  await open();receive({...row,type:'media_purchase',status:'completed'});
  assert.deepEqual(urls,['/promotion.html?campaign=summer']);
});

test('editorial receipts keep a second payment identifiable and override legacy paid labels after refund',async()=>{
  const page=readFileSync(join(__dirname,'../../web/promotion-page.js'),'utf8').replace(/^import .*$/gm,'');
  const window=new EventTarget(),urls=[],node=(tag,text)=>({tag,text,children:[],
    append(...items){this.children.push(...items);},replaceChildren(...items){this.children=items;}});
  const content=node('main'),texts=parent=>parent.children.map(c=>c.text).filter(Boolean).join(' ');
  const proof={sessionId:'cs_test_duplicate',offerId:'owner',state:'refundPending',duplicate:true};
  let render;
  window.hauauOwnerShell={ready(){}};
  const scope={...localeMock,window,URLSearchParams,el:()=>content,node,actionLink:node,money:String,button:node,
    login:callback=>{render=callback;},watchLogin:callback=>{render=callback;},bindLandingMedia(){},
    location:{search:'?offer=owner&session_id=cs_test_duplicate',pathname:'/promotion.html'},
    history:{replaceState:(_,__,url)=>urls.push(url)},
    document:{body:{classList:{remove(){}}},documentElement:{classList:{contains:()=>false}},querySelector:()=>null,addEventListener(){}},
    call:async(action,data)=>{
      assert.equal(action,'confirmReturn');assert.equal(data.offer,'owner');assert.equal(data.sessionId,proof.sessionId);return proof;
    }};
  vm.runInNewContext(offerView+'\n'+page,scope);
  scope.observeInvitations=()=>{};
  const open=()=>render({uid:'owner'},()=>true);
  await open();assert.match(texts(content.children[0]),/Weitere Zahlung.*Erstattung läuft/);
  proof.state='refunded';await open();assert.match(texts(content.children[0]),/Weitere Zahlung.*Erstattet/);
  assert.deepEqual(urls,[]);
  const card={page:{title:'Title'},paid:true,confirmedByMe:true,items:[{name:'Title',owner:'Artist'}],status:'closed',
    ownerBudget:200,ownerFee:20,net:220,seatLimit:1,deadline:100,start:200,end:300};
  for(const seat of [undefined,{state:'paid'}]){
    const show=props=>texts(scope.offerCard({...card,seat,...props},messages,()=>{},node));
    assert.match(show({paymentState:'refunded'}),/Erstattet/);
    const paid=messages[seat?'offer.paid':'offer.legacyPaid'];
    assert.equal(show({paymentState:'refunded'}).includes(paid),false);
    assert.match(show({}),/Erstattung wird geprüft/);
    assert.ok(show({status:'funded',paymentState:'paid'}).includes(paid));
  }
  proof.offerId='another';await assert.rejects(open(),/Zahlungsbeleg/);
  proof.offerId='owner';proof.duplicate=false;proof.state='paid';await open();
  assert.deepEqual(urls,['/promotion.html?offer=owner']);
});

test('direct and basket checkout returns agree on running, cancelled and completed refunds',async()=>{
  for(const basket of [false,true]){
    const node=(tag,textContent)=>({tag,textContent,children:[],
      append(...items){this.children.push(...items);},replaceChildren(...items){this.children=items;}});
    const out=node('main'),heading=node('h1'),releases=[];
    let refundStatus;
    const client=readFileSync(join(__dirname,'../../web/promotion-client.js'),'utf8');
    const button=client.slice(client.indexOf('export function button'),client.indexOf('export function actionLink')).replace('export ','');
    const scope={window:new EventTarget(),URL,node,el:id=>id==='content'?out:heading,sessionStorage:{getItem:()=>null},
      history:{state:null},status(){},updateBasketSelection(){},
      releaseCartAttempt:id=>releases.push(id),invoke:async(_,input)=>{
        assert.equal(input.action,basket?'basketNext':'return');
        return {basket:'b',state:'review',review:true,totalGroups:1,paidOrders:[],paidItemIndexes:[],purchasePages:[],refundStatus};
      }};
    vm.runInNewContext(button+'\n'+source,scope);
    const query=new URLSearchParams({order:'receipt',checkout:'cs_card',...(basket&&{basket:'b'})});
    await scope.downloadPage(null,query,()=>true,{'campaignShop.paymentReview':'Review','campaignShop.checkStatus':'Check',
      'creatorAd.refundPending':'Pending','creatorAd.refundReview':'Refund review','creatorAd.refunded':'Refunded'});
    assert.equal(out.children[0].textContent,'Review');
    for(const [status,label] of [['pending','Pending'],['requires_action','Pending'],['canceled','Refund review'],
      ['failed','Refund review'],['succeeded','Refunded']]){
      refundStatus=status;
      assert.equal(out.children[1].textContent,'Check');
      await out.children[1].onclick();
      assert.equal(out.children[0].textContent,label);
    }
    assert.equal(out.children.length,1);
    assert.deepEqual(releases,basket?[]:['receipt']);
  }
});

test('a basket restored before its first status arrives checks again without following stale redirects',async()=>{
  const window=new EventTarget(),requests=[],redirects=[],updates=[];
  const event=(type,persisted)=>window.dispatchEvent(Object.assign(new Event(type),{persisted}));
  const restore=()=>{event('pagehide',true);event('pageshow',true);};
  const node=(tag,textContent)=>({tag,textContent,children:[],
    append(...items){this.children.push(...items);},replaceChildren(...items){this.children=items;}});
  const out=node('main'),heading=node('h1'),basket='basket';
  const scope={window,URL,node,el:id=>id==='content'?out:heading,sessionStorage:{getItem:()=>null},
    history:{state:null,replaceState(){}},location:{assign:url=>redirects.push(url)},
    button:(label,click)=>({...node('button',label),click}),
    updateBasketSelection:(_,indexes,state)=>{updates.push(state);},
    invoke:(_,input)=>new Promise((resolve,reject)=>requests.push({input,resolve,reject}))};
  vm.runInNewContext(source,scope);
  const first=scope.downloadPage(null,new URLSearchParams({basket}),()=>true,
    {'campaignShop.payStripe':'Resume','campaignShop.paymentReview':'Review',
      'creatorAd.refundPending':'Pending','creatorAd.refunded':'Refunded'});
  const open={basket,state:'open',url:'https://checkout.stripe.com/test',totalGroups:1,
    paidOrders:[],paidItemIndexes:[],purchasePages:[]};
  event('pageshow',false);
  assert.equal(requests.length,1);
  restore();
  assert.deepEqual(requests.map(r=>r.input.action),['basketNext','basketNext']);
  requests[1].resolve(open);
  await new Promise(setImmediate);
  const resume=out.children[0];
  assert.equal(resume.textContent,'Resume');
  requests[0].resolve(open);
  await first;
  assert.equal(out.children[0],resume);
  assert.deepEqual(redirects,[]);
  assert.deepEqual(updates,['open']);
  restore();restore();
  assert.equal(requests.length,4);
  requests[3].resolve({...open,state:'review'});
  requests[2].reject(failure('unavailable'));
  await new Promise(setImmediate);
  resume.click();
  assert.equal(out.children[0].textContent,'Review');
  assert.deepEqual(redirects,[]);
  assert.deepEqual(updates,['open','review']);
  const pending=out.children[1].click();
  requests[4].resolve({...open,state:'review',refundStatus:'pending'});
  await pending;
  assert.equal(out.children[0].textContent,'Pending');
  const done=out.children[1].click();
  requests[5].resolve({...open,state:'review',refundStatus:'succeeded'});
  await done;
  assert.equal(out.children[0].textContent,'Refunded');
  assert.equal(out.children.length,1);
  assert.deepEqual(updates,['open','review','review','refunded']);
  assert.deepEqual(redirects,[]);
  event('pagehide',false);event('pageshow',true);
  assert.equal(requests.length,6);
});

async function purchase(finish,{db,uid='buyer',secret}={}) {
  const window=new EventTarget(),calls=[],saved=[],urls=new Map(),revoked=[];
  let observer,current=true,attempt=0;
  const node=(tag,text='')=>({
    tagName:tag.toUpperCase(),isConnected:true,children:[],textContent:text,
    append(...items){this.children.push(...items);},setAttribute(){},
    replaceChildren(...items){this.children=items;}
  });
  const content=node('main');
  const scope={window,atob,btoa,Blob,node,el:id=>id==='content'?content:node('h1'),
    cartItemLabel:()=>'File',button:(label,click)=>({...node('button',label),click}),
    actionLink:(label,href)=>({...node('a',label),href,click(){saved.push(urls.get(href));}}),
    URL:{
      createObjectURL(blob){const url='blob:'+attempt;urls.set(url,blob);return url;},
      revokeObjectURL(url){revoked.push(url);urls.delete(url);}
    },
    MutationObserver:class {
      constructor(callback){observer=callback;}
      observe(){}
      disconnect(){observer=null;}
    },
    async invoke(name,input){
      if(name==='campaignMediaCheckout')return {order:'purchase',items:[{index:0}]};
      calls.push(input.action);
      if(input.action==='begin')return {attempt:++attempt,size:1,chunkSize:1,name:'file',recoveryKey:secret};
      if(input.action==='chunk')return {bytes:btoa(String(input.attempt))};
      return finish(input);
    }
  };
  if(db)Object.assign(scope,{shopProject:'demo',crypto:require('node:crypto').webcrypto,TextEncoder,TextDecoder,indexedDB:{}});
  vm.runInNewContext(source,scope);
  if(db)scope.pendingDelivery=db;
  await scope.downloadPage({uid},new URLSearchParams('order=purchase'),()=>current,messages);
  const row=content.children[0],[,control,feedback]=row.children;
  const event=(type,persisted)=>window.dispatchEvent(Object.assign(new Event(type),{persisted}));
  return {calls,saved,urls,revoked,download:control.click,link:()=>feedback.children.at(-1),
    restore(){event('pagehide',true);event('pageshow',true);},
    leave(){event('pagehide',false);},
    signOut(){current=false;row.isConnected=false;observer?.();}};
}

test('the last encrypted delivery survives a real document replacement, isolates buyers and reuses the saved file',async()=>{
  const rows=new Map(),secret=Buffer.alloc(32,7).toString('base64');
  let full=true,receipt;
  const db=(slot,mode,entry)=>{
    if(mode==='read')return rows.get(slot);
    if(mode==='add'){
      if(full)throw Error('quota');
      assert.ok(!JSON.stringify(entry).includes(secret));
      assert.ok(!JSON.stringify(entry).includes('file'));
      assert.equal(entry.parts.length,2);
      rows.set(slot,structuredClone(entry));
    }else if(rows.get(slot)?.attempt===entry.attempt)rows.delete(slot);
  };
  const page=await purchase(input=>{
    assert.equal(rows.size,1);
    receipt=JSON.stringify(input);throw failure('unavailable');
  },{db,secret});
  await page.download();
  assert.deepEqual(page.calls,['begin','chunk']);
  full=false;
  await page.download();page.leave();
  assert.deepEqual(page.calls,['begin','chunk','finish']);
  const other=await purchase(()=>({ok:true}),{db,uid:'other'});
  await other.download();
  assert.deepEqual(other.calls,['begin','chunk','finish']);
  assert.equal(rows.size,1);
  const reopened=await purchase(input=>{
    assert.equal(JSON.stringify(input),receipt);return {ok:true,recoveryKey:secret};
  },{db,secret});
  await reopened.download();
  assert.equal(await reopened.saved[0].text(),'1');
  assert.equal(reopened.link().download,'file');
  assert.equal(rows.size,0);
  await reopened.download();
  assert.equal(reopened.saved.length,2);
  assert.deepEqual(reopened.calls,['finish']);
});

test('unavailable browser storage blocks consumption only on the final delivery',async()=>{
  const db=()=>{throw Error('storage blocked');};
  const page=await purchase(()=>({ok:true}),{db});
  await page.download();
  assert.deepEqual(page.calls,['begin','chunk','finish']);
  const last=await purchase(()=>({ok:true}),{db,secret:'final'});
  await last.download();
  assert.deepEqual(last.calls,['begin']);
  assert.equal(last.saved.length,0);
});

test('a rejected attempt is discarded after a lost response and the next click starts a fresh transfer',async()=>{
  let offline=true;
  const page=await purchase(({attempt})=>{
    if(offline){offline=false;throw failure('unavailable');}
    if(attempt===1)throw failure('permission-denied');
    return {ok:true};
  });
  await page.download();
  await page.download();
  assert.equal(page.saved.length,0);
  await page.download();
  assert.deepEqual(page.calls,['begin','chunk','finish','finish','begin','chunk','finish']);
  assert.equal(await page.saved[0].text(),'2');
});

test('an uncertain acknowledgement retries the same receipt and bytes across a history restore',async()=>{
  const confirmations=[];
  const page=await purchase(({attempt,crc32c})=>{
    confirmations.push([attempt,crc32c]);
    if(confirmations.length===1)throw failure('deadline-exceeded');
    return {ok:confirmations.length===3};
  });
  await page.download();
  page.restore();
  await page.download();
  assert.equal(page.saved.length,0);
  await page.download();
  assert.deepEqual(page.calls,['begin','chunk','finish','finish','finish']);
  assert.deepEqual(confirmations,[confirmations[0],confirmations[0],confirmations[0]]);
  assert.equal(await page.saved[0].text(),'1');
});

test('the confirmed save link survives repeated history restores and is released on sign-out or final exit',async()=>{
  for(const end of ['signOut','leave']){
    const page=await purchase(()=>({ok:true}));
    await page.download();
    page.restore();page.restore();
    assert.deepEqual(page.revoked,[]);
    page.link().click();
    assert.equal(page.saved[1],page.saved[0]);
    assert.deepEqual(page.calls,['begin','chunk','finish']);
    page[end]();page.leave();
    assert.deepEqual(page.revoked,['blob:1']);
    assert.equal(page.urls.size,0);
  }
});

test('a rejected replacement releases the previous URL once its save link disappears',async()=>{
  const page=await purchase(({attempt})=>{
    if(attempt===2)throw failure('permission-denied');
    return {ok:true};
  });
  await page.download();
  await page.download();
  assert.deepEqual(page.revoked,['blob:1']);
  await page.download();
  assert.equal(await page.saved[1].text(),'3');
  page.leave();
  assert.deepEqual(page.revoked,['blob:1','blob:3']);
});

test('an acknowledgement arriving after final exit cannot recreate a released download',async()=>{
  let confirm;
  const started=new Promise(resolve=>{confirm=resolve;});
  let complete;
  const page=await purchase(()=>new Promise(resolve=>{complete=resolve;confirm();}));
  const pending=page.download();
  await started;
  page.leave();
  complete({ok:true});
  await pending;
  assert.equal(page.saved.length,0);
  assert.equal(page.urls.size,0);
});

test('library pagination keeps earlier rows, retries the same cursor and ignores a late page on sign-out',async()=>{
  const calls=[],node=(tag,text='')=>({
    tagName:tag.toUpperCase(),children:[],textContent:text,setAttribute(){},
    append(...items){this.children=this.children.filter(child=>!items.includes(child));this.children.push(...items);},
    replaceChildren(...items){this.children=items;}
  });
  const content=node('main');
  let current=true;
  const scope={node,URL,el:()=>content,cartItemLabel:item=>item.name,
    actionLink:(label,href)=>({...node('a',label),href}),button:(label,click)=>({...node('button',label),click}),
    async invoke(name,input){
      assert.equal(name,'campaignMediaCheckout');
      assert.equal(input.expectedBuyer,'buyer');
      assert.equal(input.action,'library');
      calls.push(input.after);
      if(calls.length===1)return {orders:[],after:'empty'};
      if(calls.length===3)throw failure('unavailable');
      if(calls.length===5)current=false;
      return {orders:[{order:'order',items:[{index:0,name:'row '+calls.length,externalUrl:'https://example.invalid/file'}]}],after:'page'+calls.length};
    }
  };
  vm.runInNewContext(source,scope);
  await scope.downloadPage({uid:'buyer'},new URLSearchParams('purchases'),()=>current,
    {'timelineAd.more':'More','campaignShop.retryClaim':'Retry','campaignShop.noPurchases':'None'});
  const footer=content.children.at(-1),more=()=>footer.children[0].click();
  assert.equal(footer.children[0].textContent,'More');
  await more();
  const first=content.children[0];
  assert.equal(first.children[0].textContent,'row 2');
  await more();
  assert.equal(footer.children[1].textContent,'Retry');
  await footer.children[1].click();
  assert.equal(content.children[1].children[0].textContent,'row 4');
  await more();
  assert.deepEqual(calls,[null,'empty','page2','page2','page4']);
  assert.equal(content.children[0],first);
  assert.equal(content.children.length,3);
});

test('library invoices wait for visibility and only poll after a retry, while a direct receipt starts immediately',async()=>{
  const documents=readFileSync(join(__dirname,'../../web/campaign-payment-documents.js'),'utf8').replace(/^export /gm,'');
  const calls=[],timers=[],waiting=new Set();
  const node=tag=>({tag,isConnected:true,children:[],
    append(...items){this.children.push(...items);},replaceChildren(...items){this.children=items;},
    querySelector(tag){return this.children.find(item=>item.tag===tag);}});
  const content=node('main'),group=order=>({stripeDocuments:true,order,items:[]});
  let visible,current=true;
  const scope={node,el:()=>content,actionLink:()=>node('a'),button:()=>node('button'),
    document:{createElement:node,createDocumentFragment:()=>node('fragment')},
    setTimeout:(_,ms)=>timers.push(ms),clearTimeout(){},
    IntersectionObserver:class{
      constructor(callback){visible=callback;}
      observe(item){waiting.add(item);}
      unobserve(item){waiting.delete(item);}
      disconnect(){waiting.clear();}
    },
    async invoke(_,input){
      if(input.action==='library')return {orders:[group('one'),group('two'),group('three')]};
      if(input.action==='claim')return group(input.order);
      assert.equal(input.action,'documents');
      calls.push(input.order);
      return {pending:true};
    }
  };
  vm.runInNewContext(documents+'\n'+source,scope);
  const open=query=>scope.downloadPage({uid:'buyer'},new URLSearchParams(query),()=>current,{});
  await open('purchases');
  assert.deepEqual(calls,[]);
  const [first,second,third]=waiting;
  assert.equal(waiting.size,3);
  visible([{target:first,isIntersecting:true},{target:second,isIntersecting:false}]);
  await new Promise(setImmediate);
  assert.deepEqual(calls,['one']);
  assert.deepEqual(timers,[]);
  await first.querySelector('button').onclick();
  assert.deepEqual(calls,['one','one']);
  assert.deepEqual(timers,[1000]);
  current=false;
  visible([{target:third,isIntersecting:true}]);
  assert.equal(waiting.size,0);
  assert.deepEqual(calls,['one','one']);
  current=true;
  await open('order=direct');
  assert.deepEqual(calls,['one','one','direct']);
  assert.deepEqual(timers,[1000,1000]);
});
