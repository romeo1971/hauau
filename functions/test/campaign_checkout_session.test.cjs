const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const vm=require('node:vm');
const {webcrypto}=require('node:crypto');
const code=file=>readFileSync(join(__dirname,'../../web/'+file+'.js'),'utf8').replace(/^import .*$/gm,'').replace(/^export /gm,'');
const client=code('promotion-client');
const login=client.slice(client.indexOf('function login('),client.indexOf('function adminSession('));
const store=()=>{
  const rows=new Map();
  return {getItem:key=>rows.get(key)??null,setItem:(key,value)=>rows.set(key,value),removeItem:key=>rows.delete(key)};
};
const labels={locale:'de','campaignShop.position':'Platz','campaignShop.creditUnit':'Credits','campaignShop.repeat':'Erneut?',
  'campaignShop.unavailable':'Fehler'};
const items=[1,2].map(position=>({position,avatarId:'artist',documentId:'file',mediaType:'image',mediaId:'file',
  name:'Bild',version:'a'.repeat(64),cents:70,currency:'eur',creditPriceEurCents:40,sellerDisclosure:{revision:1}}));
const quote={items:items.map((_,index)=>({index,amountMinor:70,chargeMinor:70,currency:'eur'})),quoteId:'quote',
  chargeTotalMinor:140,chargeCurrency:'eur',expiresAt:Date.now()+60000};
const lines=items.map(({position,version})=>({position,version,unit:40,currency:'credits',paidAt:Date.now(),confirmation:String(position).repeat(64)}));
const challenge=(pending=lines)=>Object.assign(Error('recent'),{details:{reason:'recent_purchase',lines:pending}});

async function checkout(user={uid:'buyer'}){
  const calls=[],redirects=[],prompts=[],auth={currentUser:user},sessionStorage=store(),localStorage=store();
  const {priceLabel}=await import('../../web/campaign-templates.js');
  const {isMediaSaleCurrency}=await import('../../web/campaign-euro-price.js');
  let show,session;
  const scope={crypto:webcrypto,sessionStorage,localStorage,auth,priceLabel,isMediaSaleCurrency,
    GoogleAuthProvider:class{setCustomParameters(){}},button:()=>({}),el:()=>({querySelector:()=>({}),append(){}}),status(){},
    onAuthStateChanged:(_,callback)=>{show=callback;},window:{confirm:text=>{prompts.push(text);return true;}},
    location:{origin:'http://127.0.0.1',assign:url=>redirects.push(url)},
    invoke:async(name,input)=>{
      assert.equal(name,'campaignMediaCheckout');
      calls.push(input);return scope.respond(input);
    }};
  vm.runInNewContext([login,code('campaign-cart'),code('campaign-storefront')].join('\n'),scope);
  scope.login((buyer,current)=>{session={uid:buyer?.uid??null,current};},{registration:true});
  await show(user);
  const {uid,current}=session;
  return {scope,calls,redirects,prompts,auth,show,current,sessionStorage,
    pay:scope.cartPayment(items,'campaign',uid,labels,current),quote:()=>scope.quoteCart(items,'campaign',uid,labels,false,current)};
}

test('checkout rejects a stale quote, repeat prompt or successful result even before the next auth callback',async()=>{
  for(const phase of ['quote','challenge','prompt','success']){
    const page=await checkout(),change=()=>{page.auth.currentUser={uid:'other'};};
    page.scope.respond=()=>{
      if(phase!=='prompt')change();
      if(phase==='quote')return quote;
      if(phase==='success')return {ok:true,order:'old'};
      throw challenge();
    };
    if(phase==='prompt')page.scope.window.confirm=()=>{page.prompts.push(1);change();return true;};
    if(phase==='quote')await assert.rejects(page.quote(),/Fehler/);
    else await page.pay('credits');
    assert.equal(page.calls.length,1);
    assert.equal(page.calls[0].expectedBuyer,'buyer');
    assert.equal(page.prompts.length,phase==='prompt'?1:0);
    assert.deepEqual(page.redirects,[]);
    assert.equal(page.sessionStorage.getItem('hauau.currentCartQuote'),null);
    assert.equal(page.sessionStorage.getItem('hauau.cart.return.old'),null);
  }
  const page=await checkout();
  await page.show(page.auth.currentUser);
  await page.pay('credits');
  assert.equal(page.calls.length,0);
});

test('credits require every placement and reuse the exact attempt after cancellation and a lost response',async()=>{
  const page=await checkout();
  let lost=true;
  page.scope.respond=input=>{
    if(!input.repeatConfirmations.length)throw challenge();
    if(lost){lost=false;throw Error('offline');}
    return {ok:true,order:'paid'};
  };
  const confirm=page.scope.window.confirm;
  page.scope.window.confirm=text=>confirm(text)&&page.prompts.length!==2;
  await page.pay('credits');
  assert.equal(page.calls.length,1);
  assert.match(page.prompts[0],/Platz 1 · Bild · 40 Credits/);
  assert.match(page.prompts[1],/Platz 2 · Bild · 40 Credits/);
  assert.ok(page.prompts[0].includes(new Date(lines[0].paidAt).toLocaleString('de')));
  page.scope.window.confirm=confirm;
  await assert.rejects(page.pay('credits'),/offline/);
  await page.pay('credits');
  assert.equal(new Set(page.calls.map(c=>c.requestId)).size,1);
  assert.deepEqual([...page.calls.at(-1).repeatConfirmations],lines.map(l=>l.confirmation));
  assert.equal(page.redirects.length,1);
});

test('a different price or file version cannot be confirmed on the old form',async()=>{
  for(const change of [{unit:41},{version:'other'}]){
    const page=await checkout();
    page.scope.respond=()=>{throw challenge([{...lines[0],...change}]);};
    await assert.rejects(page.pay('credits'),/Fehler/);
    assert.equal(page.prompts.length,0);
    assert.equal(page.calls.length,1);
  }
});

test('guest Stripe returns warn on every matching placement, including anonymous Firebase sessions',async()=>{
  const page=await checkout({uid:'anonymous',isAnonymous:true}),basket='b'.repeat(64);
  page.scope.rememberCartOrder('first','attempt',[items[0]],true,'campaign');
  page.scope.updateBasketSelection('first',[0],'paid');
  assert.equal(page.scope.recentGuestPurchase({...items[0],version:'new'}),undefined);
  page.scope.respond=()=>({basket});
  await page.pay('stripe',quote);
  assert.equal(page.prompts.length,2);
  assert.match(page.prompts[1],/Platz 2 · Bild · 0,70/);
  assert.deepEqual(page.redirects,['/promotion.html?basket='+basket]);
  assert.equal(page.calls[0].expectedBuyer,null);
  assert.equal(page.calls[0].action,'basketStart');
  assert.equal(page.sessionStorage.getItem('hauau.basket.resume.'+basket),page.calls[0].resumeToken);
});

test('a late Stripe response after confirmation cannot publish the previous buyer’s basket',async()=>{
  const page=await checkout(),basket='c'.repeat(64);
  page.scope.respond=input=>{
    if(!input.repeatConfirmations.length)throw challenge(lines.map(line=>({...line,currency:'eur',unit:70})));
    page.auth.currentUser=null;
    return {basket};
  };
  await page.pay('stripe',quote);
  assert.equal(page.prompts.length,2);
  assert.equal(page.calls.length,2);
  assert.equal(page.calls[0].requestId,page.calls[1].requestId);
  assert.equal(page.calls[0].resumeToken,page.calls[1].resumeToken);
  assert.deepEqual(page.redirects,[]);
  assert.equal(page.sessionStorage.getItem('hauau.cart.activeBasket.campaign'),null);
  assert.equal(page.sessionStorage.getItem('hauau.basket.resume.'+basket),null);
});
