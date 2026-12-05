const {test} = require('node:test');
const assert = require('node:assert/strict');
const {execFile} = require('node:child_process');
const fs = require('node:fs/promises');
const {existsSync} = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const {tmpdir} = require('node:os');
const {promisify} = require('node:util');
const chrome = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const web = path.join(__dirname, '../../web');
const authSDK = `
const account={uid:'local-buyer',email:'test@example.invalid',emailVerified:true};
const auth={currentUser:sessionStorage.getItem('test.buyer')?account:null}; let observer;
function signedIn(){sessionStorage.setItem('test.buyer','1');auth.currentUser=account;observer(account);return Promise.resolve({user:account});}
export const initializeApp=()=>({}),getAuth=()=>auth,getFirestore=()=>({app:{options:{projectId:'hauau-dev'}}}),getFunctions=()=>({});
export const doc=(_db,...parts)=>parts,collection=doc,onSnapshot=(ref,options,next)=>window.testInbox?.(ref,typeof options==='function'?options:next)||(()=>{});
export const onAuthStateChanged=(_auth,fn)=>{observer=fn;queueMicrotask(()=>fn(auth.currentUser));return ()=>{}};
export class GoogleAuthProvider{setCustomParameters(){}}
export const signInWithPopup=signedIn,signInWithEmailAndPassword=signedIn,createUserWithEmailAndPassword=signedIn;
export const sendEmailVerification=async()=>{},reload=async()=>{},signOut=async()=>{sessionStorage.removeItem('test.buyer');auth.currentUser=null;observer(null);};
`;
const sdk = authSDK + `
const items=['Küste','Wald'].map((name,i)=>({avatarId:'local-seller',documentId:'item'+i,mediaId:'item'+i,mediaType:'image',name,
  thumbnail:'campaign-art/'+(i?'theme-3.png':'neon-coast.png'),cents:29,currency:'eur',creditPriceEurCents:19,sellerReady:true,publicName:'Test-Avatar',
  explicitContent:i===0,questions:[{id:'q',question:'Was siehst du?',answer:'Den Wald.',audio:true,revision:2}],
  sellerDisclosure:{kind:'private',name:'Test-Avatar',revision:'local-v1'}}));
export const httpsCallable=(_,name)=>async input=>{
 if(name==='promotionAction'&&input.action==='landing')return {data:{id:'local-test',published:true,pageKind:'creator',creatorName:'Test-Avatar',page:{title:'Lokale Testauswahl',language:'fr'},
   items:[items[0],items[0],items[1],items[1]].map((item,index)=>({...item,position:index+1,version:item.documentId})),seatLimit:4}};
 if(name==='promotionAction'&&input.action==='landingTranslation'){
   if(input.language==='de')return {data:{translations:input.texts}};
   const strings={'Lokale Testauswahl':'Sélection locale','Was siehst du?':'Que vois-tu ?','Den Wald.':'La forêt.'};
   return {data:{translations:input.texts.map(s=>strings[s])}};
 }
 if(name==='promotionAction'&&input.action==='productView')return {data:{}};
 if(input.action==='basketQuote')return {data:{quoteId:'price-v1',chargeCurrency:'eur',chargeTotalMinor:input.expectedTotals.eur,
   expiresAt:Date.now()+600000,items:input.items.map((row,index)=>({index,currency:row.currency,amountMinor:row.amount,chargeMinor:row.amount}))}};
 if(name==='campaignMediaCheckout'&&input.action==='start'){
   const calls=JSON.parse(sessionStorage.getItem('test.orders')||'[]');
   calls.push({method:input.method,items:input.items,uid:auth.currentUser?.uid});
   sessionStorage.setItem('test.orders',JSON.stringify(calls));
   throw Error('Lokaler Zahlungsprüfstand');
 }
 throw Error('Lokaler Browserprüfstand');
};
`;
function storefrontScenario(){
  const frame=document.querySelector('iframe'),screen=()=>frame.contentDocument;
  const button=(scope,text)=>[...scope.querySelectorAll('button')].find(b=>b.textContent.trim()===text&&!b.closest('[hidden]'));
  const until=async(fn,message)=>{for(let i=0;i<180;i++){const result=fn();if(result)return result;await new Promise(r=>setTimeout(r,30));}throw Error(message);};
  const click=async(scope,text)=>(await until(()=>button(scope,text),text)).click();
  (async()=>{
    const firstPage=await until(()=>screen()?.querySelector('.scene-shop')&&screen(),'shop');
    const shop=firstPage.querySelector('.scene-shop');
    const flag=shop.querySelector('.shop-language select');
    await until(()=>flag.value==='fr'&&shop.querySelector('.shop-byline')?.textContent==='Par Test-Avatar','Initial creator language and identity');
    flag.value='de';flag.dispatchEvent(new Event('change'));
    await until(()=>shop.querySelector('.shop-byline').textContent==='Von Test-Avatar','German creator byline');
    const advisories=[...shop.querySelectorAll('.shop-media-meta strong')];
    if(advisories.length!==4||advisories.some((badge,i)=>badge.hidden!==(i>=2)||badge.textContent!=='Parental Advisory – Explicit Content'))throw Error('Wrong product advisory');
    const interview=shop.querySelector('.shop-questions');
    if(interview.querySelector('h2').textContent!=='Wusstest Du das schon?'||
       interview.querySelector('p').textContent!=='Hier kannst Du ein paar Hintergrundinfos direkt von Test-Avatar hören.')throw Error('Released interview name');
    await click(shop,'Anmelden / Registrieren');
    const login=firstPage.querySelector('#campaignAccount');
    if(!login.open)throw Error('Account dialog');
    await click(login,'Konto registrieren');
    if(login.querySelector('input[name=password]').autocomplete!=='new-password')throw Error('Registration');
    await click(login,'Zur Anmeldung');await click(login,'Schließen');
    const basket=shop.querySelector('.shop-basket'),cart=shop.querySelector('.shop-cart-indicator');
    if(basket.hidden||cart.tabIndex>=0||cart.closest('button,a')||cart.querySelector('.shop-cart-count').textContent!=='0')throw Error('Empty cart indicator');
    if(!basket.querySelector('.basket-checkout').hidden)throw Error('Empty checkout');
    await click(shop,'In den Warenkorb');
    if(basket.hidden||basket.querySelectorAll('li').length!==1)throw Error('Basket did not open on add');
    const slots=shop.querySelectorAll('.shop-tab');slots[1].click();
    await click(shop,'In den Warenkorb');
    const names=()=>Array.from(basket.querySelectorAll('.cart-name'),n=>n.textContent);
    if(names().join('|')!=='Platz 1 · Küste|Platz 2 · Küste')throw Error('Two placements of same file');
    basket.querySelector('.shop-drop').click();
    const remove=basket.querySelector('.shop-remove-dialog');
    if(!remove.open||!remove.textContent.includes('Platz 1 · Küste'))throw Error('Wrong removal target');
    await click(remove,'Abbrechen');
    if(names().length!==2)throw Error('Cancelling removal lost item');
    basket.querySelector('.shop-drop').click();await click(remove,'Entfernen');
    if(names().join()!=='Platz 2 · Küste')throw Error('Removal changed another placement');
    slots[0].click();await click(shop,'In den Warenkorb');slots[3].click();
    if(!button(shop,'In den Warenkorb')||names().length!==2)throw Error('Viewing changed cart');
    const question=shop.querySelector('.shop-answer');question.open=false;
    flag.value='fr';flag.dispatchEvent(new Event('change'));
    await until(()=>shop.querySelector('h1').textContent==='Sélection locale'&&question.textContent.includes('La forêt.'),'French product text');
    if(!interview.querySelector('p').textContent.includes('Test-Avatar'))throw Error('Translated interview lost its speaker');
    if(!question.textContent.includes('Que vois-tu ?')||question.open||!question.parentNode.querySelector('.shop-listen').getAttribute('aria-label').includes('original'))throw Error('Interview state');
    if(!shop.querySelector('.shop-cart-indicator').textContent.includes('Panier 2')||slots[3].getAttribute('aria-pressed')!=='true'||basket.hidden)throw Error('Language lost selection');
    flag.value='de';flag.dispatchEvent(new Event('change'));
    await until(()=>question.textContent.includes('Den Wald.'),'Original interview');
    if(question!==shop.querySelector('.shop-answer')||question.open)throw Error('Interview was rebuilt');
    if(cart.querySelector('.shop-cart-count').textContent!=='2')throw Error('Missing second product');

    const orders=()=>JSON.parse(sessionStorage.getItem('test.orders')||'[]');
    const checkoutDocument=async(previous)=>{
      const doc=await until(()=>screen()!==previous&&screen()?.querySelector('#purchaseDialog .checkout-form')&&screen(),'Separate checkout document');
      if(doc.location.pathname!=='/kasse.html'||doc.location.search!=='?campaign=local-test'||
         doc.querySelector('.scene-shop,dialog[open]'))throw Error('Checkout location or overlay');
      const review=doc.querySelector('#purchaseDialog');
      if(review.tagName!=='DIV'||review.querySelector('h1')?.textContent!=='Kasse'||
         !review.querySelector('.checkout-total').textContent.includes('0,58'))throw Error('Checkout title or total');
      const lines=[...review.querySelectorAll('.checkout-line-name')].map(line=>[...line.children].map(n=>n.textContent).join(' · '));
      if(lines.join('|')!=='Platz 1 · Küste · Parental Advisory – Explicit Content|Platz 2 · Küste · Parental Advisory – Explicit Content')throw Error('Wrong items or advisory at checkout');
      const logo=doc.querySelector('header img');
      if(logo?.getAttribute('src')!=='/assets/assets/logo/logo_hauau.png'||logo.alt!=='hauau')throw Error('Missing hauau checkout logo');
      await until(()=>logo.complete&&logo.naturalWidth>0,'Checkout logo not loaded');
      for(const href of ['/#/legal-imprint','/#/legal-terms','/vertrag.html?aktion=widerrufen','/#/legal-privacy']){
        const links=doc.querySelectorAll('a[href="'+href+'"]');
        if(links.length!==1||!links[0].closest('footer')||links[0].target!=='_blank'||!links[0].relList.contains('noopener'))throw Error('Checkout footer '+href);
      }
      return doc;
    };
    const restoredShop=async(previous)=>{
      const doc=await until(()=>screen()!==previous&&screen()?.querySelector('.scene-shop .shop-tab')&&screen(),'Return to landing page');
      const page=doc.querySelector('.scene-shop');
      if(doc.location.pathname!=='/promotion.html'||doc.location.search!=='?campaign=local-test'||
         page.querySelectorAll('.shop-tab')[3].getAttribute('aria-pressed')!=='true'||
         page.querySelector('.shop-cart-count').textContent!=='2'||
         [...page.querySelectorAll('.cart-name')].map(n=>n.textContent).sort().join('|')!=='Platz 1 · Küste|Platz 2 · Küste'){
        throw Error('Return did not restore selected slot and cart');
      }
      return page;
    };

    await click(shop,'Zur Kasse →');
    const firstCheckout=await checkoutDocument(firstPage);
    const firstReview=firstCheckout.querySelector('#purchaseDialog');
    if(!button(firstReview,'Kostenpflichtig kaufen').disabled||firstReview.querySelector('input[name=payment]:checked'))throw Error('Unexpected default purchase');
    firstReview.querySelector('input[value=stripe]').click();
    await until(()=>!firstReview.querySelector('input[type=checkbox]').disabled,'Confirmed cart quote');
    if(!button(firstReview,'Kostenpflichtig kaufen').disabled||!firstReview.textContent.includes('Du bestätigst den angezeigten Gesamtpreis bei Stripe.')||firstReview.textContent.includes('Kartenaufschlag'))throw Error('Unexpected card hint or consent state');
    firstCheckout.querySelector('#checkoutBack').click();
    const returned=await restoredShop(firstCheckout);
    if(orders().length)throw Error('Checking or leaving checkout submitted payment');

    await click(returned,'Zur Kasse →');
    const secondCheckout=await checkoutDocument(returned.ownerDocument);
    const review=secondCheckout.querySelector('#purchaseDialog');
    review.querySelector('input[value=credits]').click();
    await click(review,'Anmelden / Registrieren');
    const signin=await until(()=>{const form=secondCheckout.querySelector('#checkoutAccount #signin');return form&&!form.closest('[hidden]')&&form;},'Inline checkout sign-in');
    await click(signin,'Konto registrieren');
    if(signin.querySelector('[name=password]').autocomplete!=='new-password')throw Error('Checkout registration mode');
    await click(signin,'Zur Anmeldung');await click(signin,'Mit Google anmelden');
    await until(()=>review.querySelector('input[value=credits]:checked')&&review.querySelector('a[href="/#/credits-shop"]'),'Credits selected after authentication');
    if(screen()!==secondCheckout||!signin.closest('[hidden]')||!review.textContent.includes('Mit 38 Credits bezahlen')||
       !review.textContent.includes('Mit Stripe bezahlen · 0,58')||!review.querySelector('.checkout-total').textContent.includes('38 Credits')||
       review.querySelector('.checkout-order > small:not([hidden])'))throw Error('Both methods after checkout authentication');
    const creditShop=review.querySelector('a[href="/#/credits-shop"]');
    if(creditShop.textContent!=='Credits kaufen'||creditShop.target!=='_blank'||!creditShop.relList.contains('noopener'))throw Error('Creditshop target');
    creditShop.click();
    await until(()=>localStorage.getItem('test.creditshop')==='opened','Creditshop did not open separately');
    if(screen()!==secondCheckout||!review.querySelector('input[value=credits]:checked')||orders().length)throw Error('Opening Creditshop disturbed checkout');
    const disclosure=review.querySelector('input[type=checkbox]');
    if(disclosure.checked||!button(review,'Kostenpflichtig kaufen').disabled)throw Error('Consent required before buying');
    disclosure.click();
    const pay=button(review,'Kostenpflichtig kaufen');pay.click();pay.click();
    await until(()=>review.textContent.includes('Lokaler Zahlungsprüfstand'),'Simulated purchase attempt');
    const attempts=orders();
    if(attempts.length!==1||attempts[0].method!=='credits'||attempts[0].uid!=='local-buyer'||
       attempts[0].items.length!==2||!attempts[0].items.every(i=>i.amount===29&&i.expectedCredits===19&&i.deliveryConsent))throw Error('Explicit single credit purchase');
    secondCheckout.querySelector('#checkoutBack').click();
    const signedInPage=await restoredShop(secondCheckout);
    if(button(signedInPage,'Anmelden / Registrieren')||button(signedInPage,'Konto')||
       signedInPage.ownerDocument.querySelector('#account button')||!signedInPage.ownerDocument.querySelector('#campaignAccountEntry').hidden)throw Error('Signed-in landing page shows session controls');
    // Confirmed checkout clears only purchased files; later items and other campaigns survive.
    const {rememberCartOrder,completeCartOrder,restoreCartSelection,recentGuestItem}=await import('./campaign-cart.js');
    const item={avatarId:'a',documentId:'paid',mediaType:'image'};
    const purchased=JSON.stringify(['a','image','paid']), remaining=JSON.stringify(['a','image','other']);
    sessionStorage.setItem('hauau.cart.receipt-test',JSON.stringify([purchased,remaining]));
    const originalCart=sessionStorage.getItem('hauau.cart.local-test');
    rememberCartOrder('local-order','local-attempt',[item],true,'receipt-test');
    completeCartOrder('local-order');completeCartOrder('local-order');
    if(sessionStorage.getItem('hauau.cart.receipt-test')!==JSON.stringify([remaining])||
       sessionStorage.getItem('hauau.cart.local-test')!==originalCart)throw Error('Wrong products cleared');
    const copies=[1,2].map(position=>({...item,position,cents:29,currency:'eur',sellerReady:true,version:'v1'}));
    const keys=copies.map(i=>JSON.stringify(['a','image','paid',i.position,i.version]));
    if(restoreCartSelection([purchased],copies).join()!==keys[0])throw Error('Legacy selection duplicated');
    if(restoreCartSelection(keys,[copies[0],{...copies[1],version:'v2'}]).join()!==keys[0])throw Error('Stale position restored');
    const currencies=['usd','chf'];
    const repriced=copies.map((i,n)=>({...i,currency:currencies[n]}));
    if(restoreCartSelection(keys,repriced).join()!==keys[0])throw Error('Only currently offered currencies can be purchased');
    sessionStorage.setItem('hauau.cart.receipt-test',JSON.stringify(keys));
    rememberCartOrder('placed-order','placed-attempt',[copies[1]],true,'receipt-test');completeCartOrder('placed-order');
    if(sessionStorage.getItem('hauau.cart.receipt-test')!==JSON.stringify([keys[0]])||!recentGuestItem([copies[0]]))throw Error('Placement-specific payment return');
    document.documentElement.dataset.check='passed';
  })().catch(error=>{document.documentElement.dataset.check=error.message;});
}

async function checkStorefront(t,{scenario=storefrontScenario,client=sdk,id='local-test',query,rpc,mediaPlayback=false,navigate=false,ownerTool=false,assets={},screenshot,simulateStripe=false}={}){
  const start='/promotion.html?'+new URLSearchParams(query||{campaign:id});
  let finishLayout;
  const layoutFinished=new Promise(resolve=>{finishLayout=resolve;});
  const files=new Set((await fs.readdir(web)).filter(name=>/\.(js|css|html)$/.test(name)));
  const server=http.createServer(async(req,res)=>{
    const file=new URL(req.url,'http://localhost').pathname.slice(1);
    try{
      if(screenshot&&file==='layout-running'){await layoutFinished;return res.writeHead(204).end();}
      if(screenshot&&file==='layout-finished'){finishLayout();return res.writeHead(204).end();}
      if(file==='browser-test'){
        res.setHeader('Content-Type','text/html;charset=utf-8');
        return res.end('<!doctype html><html><iframe '+(ownerTool?'data-hauau-owner-tool ':'')+'style="width:100%;height:95vh" src="'+start+'"></iframe><script type="module">('+scenario.toString()+')();</script></html>');
      }
      if(!file){
        res.setHeader('Content-Type','text/html;charset=utf-8');
        return res.end('<!doctype html><script>if(location.hash==="#/credits-shop"){localStorage.setItem("test.creditshop","opened");window.close();}</script>');
      }
      if(file==='local-firebase.js'){res.setHeader('Content-Type','text/javascript');return res.end(client);}
      if(simulateStripe&&file==='test-stripe'){res.setHeader('Content-Type','text/html');return res.end('<!doctype html><title>Local card provider</title>');}
      if(Object.hasOwn(assets,file)){
        const [relative,mime]=assets[file];res.setHeader('Content-Type',mime);
        const bytes=await fs.readFile(path.join(web,relative));
        const range=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range||'');
        if(range){
          const start=Number(range[1]),end=range[2]?Math.min(Number(range[2]),bytes.length-1):bytes.length-1;
          res.writeHead(206,{'Content-Range':`bytes ${start}-${end}/${bytes.length}`,'Accept-Ranges':'bytes','Content-Length':end-start+1});
          return res.end(bytes.subarray(start,end+1));
        }
        return res.end(bytes);
      }
      if(file==='test-call'&&req.method==='POST'&&rpc){
        const chunks=[];for await(const chunk of req)chunks.push(chunk);
        const input=JSON.parse(Buffer.concat(chunks));
        res.setHeader('Content-Type','application/json');return res.end(JSON.stringify(await rpc(input)));
      }
      if(file==='assets/assets/logo/logo_hauau.png'){
        res.setHeader('Content-Type','image/png');return res.end(await fs.readFile(path.join(web,'../assets/logo/logo_hauau.png')));
      }
      if(file==='__/firebase/init.json'){res.setHeader('Content-Type','application/json');return res.end(JSON.stringify({projectId:'hauau-dev'}));}
      if(/^assets\/assets\/lang\/[a-z]{2}(-Hans|-Hant)?\.json$/.test(file)){res.setHeader('Content-Type','application/json');return res.end(await fs.readFile(path.join(web,'../assets/lang',path.basename(file))));}
      if(file==='campaign-i18n/ta.json'){res.setHeader('Content-Type','application/json');return res.end(await fs.readFile(path.join(web,file)));}
      if(!files.has(file)){res.writeHead(404).end();return;}
      let body=await fs.readFile(path.join(web,file),'utf8');
      if(simulateStripe&&file==='campaign-downloads.js')body=body.replace("'https://checkout.stripe.com'",'location.origin');
      if(file==='promotion.html'||file==='kasse.html'){
        const imports=['app','auth','firestore','functions'].map(k=>JSON.stringify('https://www.gstatic.com/firebasejs/11.10.0/firebase-'+k+'.js')+':"/local-firebase.js"').join(',');
        if(body.includes('{"imports":{'))body=body.replace('{"imports":{','{"imports":{'+imports+',');
        else body=body.replace('<script type="module"','<script type="importmap">{"imports":{'+imports+'}}</script><script type="module"');
        if(!navigate){
          const hold=screenshot?'<img hidden src="/layout-running" alt="">':'';
          const finish=screenshot?'.finally(()=>fetch("/layout-finished"))':'';
          body=body.replace('</html>',hold+'<script type="module">('+scenario.toString()+')()'+finish+';</script></html>');
        }
      }
      res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html;charset=utf-8');
      res.end(body);
    } catch {res.writeHead(500).end();}
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  t.after(()=>server.close());
  const profile=await fs.mkdtemp(path.join(tmpdir(),'hauau-storefront-test-'));
  t.after(()=>fs.rm(profile,{recursive:true,force:true,maxRetries:4,retryDelay:100}));
  const url='http://127.0.0.1:'+server.address().port+(navigate?'/browser-test':start);
  const capture=screenshot&&process.env.HAUAU_SHOP_SCREENSHOTS?['--hide-scrollbars','--window-size=1004,1750','--screenshot='+path.join(process.env.HAUAU_SHOP_SCREENSHOTS,screenshot+'.png')]:[];
  const {stdout}=await promisify(execFile)(chrome,['--headless','--mute-audio',...capture,...(mediaPlayback?['--autoplay-policy=no-user-gesture-required']:[]),'--disable-background-networking','--disable-popup-blocking','--no-first-run','--disable-sync','--disable-extensions','--user-data-dir='+profile,'--dump-dom',screenshot?'--timeout=12000':'--virtual-time-budget=15000',url],{timeout:35000,maxBuffer:2000000});
  assert.equal(stdout.match(/<html[^>]*data-check="([^"]+)"/)?.[1],'passed');
}

async function legacyOfferScenario(){
  try{
    const frame=document.querySelector('iframe'),page=()=>frame.contentDocument,client=frame.contentWindow;
    const wait=async(predicate,label)=>{
      for(let i=0;i<150;i++){if(predicate())return;await new Promise(r=>setTimeout(r,20));}
      throw Error(label+' · '+(page().getElementById('status')?.textContent||''));
    };
    const card=()=>page().querySelector('#content article'),input=name=>card()?.querySelector('input[name="'+name+'"]');
    await wait(()=>input('release'),'Einladung laden');
    const original=page(),direct=new URLSearchParams(client.location.search).has('offer');
    if(client.inboxPath!==['users','local-buyer','campaignInvitations',...(direct?['legacy']:[])].join('/'))throw Error('Falscher Postfachpfad');
    let style;
    if(!direct){
      [...page().querySelectorAll('button')].find(b=>b.textContent==='Eigenes Medium vorschlagen').click();
      await wait(()=>page().querySelector('#content section select'),'Bewerbung öffnen');
      style=page().querySelectorAll('#content section select')[2];style.value='jazz';style.dispatchEvent(new Event('change'));
    }
    input('release').click();input('includeQuestions').click();input('includeQuestions').focus();
    client.changeOffer({confirmed:1,page:{title:'Geänderte Überschrift',description:'Extern geändert'}});
    await wait(()=>card()?.querySelector('h2').textContent==='Geänderte Überschrift','Externen Inhalt anzeigen');
    if(!input('release').checked||!input('includeQuestions').checked||page().activeElement!==input('includeQuestions'))throw Error('Auswahl oder Fokus verloren');
    client.changeOffer({signature:'neue-Konditionen'});
    await wait(()=>input('release')&&!input('release').checked,'Neue Bedingungen benötigen eine neue Freigabe');
    client.changeOffer({acceptedByMe:true});
    await wait(()=>card()?.textContent.includes('Zahlung fortsetzen'),'Externe Zustimmung anzeigen');
    client.changeOffer({confirmedByMe:true,status:'funded'});
    await wait(()=>card()?.textContent.includes('Dein Werbeplatz ist bezahlt.')&&card()?.textContent.includes('Gemeinsame Landingpage'),'Zahlungsbestätigung anzeigen');
    if(input('release')||card().textContent.includes('Zahlung fortsetzen'))throw Error('Überholte Aktion');
    client.changeOffer(null);
    await wait(()=>page().getElementById('content').textContent.includes('keine Kampagnenangebote'),'Zurückgezogener Zugriff');
    if(page()!==original||card()||style&&(!style.isConnected||style.value!=='jazz'))throw Error('Seite, Bewerbungsauswahl oder Zugriff');
    document.documentElement.dataset.check='passed';
  }catch(e){document.documentElement.dataset.check=e.message;}
}

for(const direct of [false,true])test('legacy offer updates in the active '+(direct?'detail':'list')+' without losing input or reloading',{
  skip:!existsSync(chrome),timeout:45000,
},async t=>{
  const client=authSDK+`
    auth.currentUser=account;
    const direct=new URLSearchParams(location.search).has('offer');
    let notify,offer={id:'legacy',page:{title:'Altes Angebot',description:'Frühere Fassung'},items:[{owner:'Artist',name:'Song'}],
      paid:true,status:'invited',confirmed:0,confirmedByMe:false,acceptedByMe:false,signature:'terms',ownerBudget:200,ownerFee:20,net:220,
      metaBudget:100,tiktokBudget:100,creative:'https://example.invalid/ad',start:Date.now()+172800000,end:Date.now()+259200000,deadline:Date.now()+86400000};
    window.testInbox=(ref,fn)=>{window.inboxPath=ref.join('/');notify=fn;queueMicrotask(fn);return ()=>{notify=null;};};
    window.changeOffer=patch=>{offer=patch?{...offer,...patch}:null;notify();};
    export const httpsCallable=(_,name)=>async input=>{
      if(name!=='promotionAction')throw Error('Unerwarteter Aufruf');
      if(input.action==='invitations'){
        if(input.id!==(direct?'legacy':undefined))throw Error('Falsche Angebotsauswahl');
        return {data:{items:offer?[offer]:[]}};
      }
      if(input.action==='myAvatars')return {data:{items:[{avatarId:'avatar',owner:'Artist'}]}};
      if(input.action==='myApplications'||input.action==='myCampaignMedia')return {data:{items:[]}};
      throw Error('Unerwartete Aktion '+input.action);
    };`;
  await checkStorefront(t,{scenario:legacyOfferScenario,client,navigate:true,ownerTool:true,query:direct?{offer:'legacy',ui:'app'}:{ui:'app'}});
});

test('reloading offers validates membership once and reuses only current card copy', {
  skip:!existsSync(chrome),timeout:45000,
},async t=>{
  const copy=JSON.stringify({page:{title:'Sichtbares Angebot',description:''},items:[{name:'Stück',owner:'Artist'}]});
  const revision=require('node:crypto').createHash('sha256').update(JSON.stringify([copy])).digest('hex');
  const client=authSDK+`
    auth.currentUser=account;account.metadata={lastSignInTime:'Sun, 29 Nov 2026 08:00:00 GMT'};
    window.testInbox=(_ref,next)=>{
      window.deliverSignal=(version=sessionStorage.inboxSignal||'same',fromCache=false)=>{
        if(!fromCache)sessionStorage.inboxSignal=version;
        next({metadata:{fromCache},docs:[{id:'legacy',data:()=>({offerChange:version})}]});
      };
      if(!sessionStorage.holdOffers)queueMicrotask(window.deliverSignal);
      return ()=>{};
    };
    export const httpsCallable=(_,name)=>async input=>{
      if(name!=='promotionAction'||input.action!=='invitations'||!input.cardCopy)throw Error('Unerwarteter Abruf');
      sessionStorage.offerChecks=Number(sessionStorage.offerChecks||0)+1;
      if(sessionStorage.holdOffers)await new Promise(resolve=>window.authorize=resolve);
      const same=input.knownCopy?.legacy===${JSON.stringify(revision)};
      if(!same)sessionStorage.copyDownloads=Number(sessionStorage.copyDownloads||0)+1;
      return {data:{items:sessionStorage.revoked?[]:[{id:'legacy',status:'invited',paid:true,signature:'sensitive-signature',
        creative:'https://example.invalid/private-preview',deadline:Date.now()+86400000,start:Date.now()+172800000,end:Date.now()+259200000,
        copyRevision:${JSON.stringify(revision)},cardCopy:same?null:${JSON.stringify(copy)}}]}};
    };`;
  async function scenario(){
    const frame=document.querySelector('iframe'),page=()=>frame.contentDocument,client=frame.contentWindow;
    async function wait(predicate,label){
      for(let i=0;i<180;i++){if(predicate())return;await new Promise(r=>setTimeout(r,20));}
      throw Error(label);
    }
    const title=()=>page()?.querySelector('#content article h2')?.textContent;
    try{
      await wait(()=>title()==='Sichtbares Angebot','Erstaufruf');
      const stored=sessionStorage.getItem('hauau.invitationCopy.v1');
      if(!stored?.includes('Sichtbares Angebot')||/private-preview|sensitive-signature|paid/.test(stored))throw Error('Unzulässige Cachefelder');
      frame.setAttribute('data-hauau-owner-active','false');
      client.deliverSignal('extern');client.deliverSignal('extern');
      await new Promise(r=>setTimeout(r,60));
      if(Number(sessionStorage.offerChecks)!==1)throw Error('Verdecktes Werkzeug lädt Angebote');
      frame.setAttribute('data-hauau-owner-active','true');
      frame.dispatchEvent(new Event('hauau-owner-active'));
      await wait(()=>Number(sessionStorage.offerChecks)===2,'Ein Abgleich beim Zurückkehren');
      await new Promise(r=>setTimeout(r,60));
      sessionStorage.holdOffers='yes';
      for(const revoked of [false,true]){
        if(revoked)sessionStorage.revoked='yes';
        const before=page();client.location.reload();
        await wait(()=>page()!==before&&client.authorize,'Rechteprüfung startet parallel zum Postfach');
        if(title())throw Error('Angebot vor aktueller Autorisierung gerendert');
        client.deliverSignal('stale',true);client.deliverSignal();client.deliverSignal();client.authorize();
        await wait(()=>revoked?page().getElementById('content').textContent.includes('keine Kampagnenangebote'):title()==='Sichtbares Angebot','Aktuelle Rechte');
        await new Promise(r=>setTimeout(r,60));
        if(Number(sessionStorage.offerChecks)!==(revoked?4:3)||Number(sessionStorage.copyDownloads)!==1)throw Error('Doppelter Check oder Inhaltsabruf');
      }
      if(sessionStorage.getItem('hauau.invitationCopy.v1').includes('Sichtbares Angebot'))throw Error('Entzogener Inhalt blieb gespeichert');
      document.documentElement.dataset.check='passed';
    }catch(e){document.documentElement.dataset.check=e.message;}
  }
  await checkStorefront(t,{scenario,client,navigate:true,ownerTool:true,query:{ui:'app'}});
});

test('guest cart opens a standalone checkout, keeps selection through login and creditshop, and returns safely', {skip:!existsSync(chrome),timeout:45000},
  t=>checkStorefront(t,{navigate:true}));

test('one quote and card payment for a mixed-currency, multi-seller basket resumes safely after cancellation', {skip:!existsSync(chrome),timeout:45000}, async t=>{
  const client=authSDK+`
    const items=['A1','B1','A2'].map((name,i)=>({name,avatarId:name,documentId:name,mediaId:name,mediaType:'audio',
      position:i+1,version:'v1',sellerReady:true,cardSellerReady:true,sellerKey:name[0],sellerDisclosure:{name:'Label',kind:'trader',revision:'same'},
      currency:i===1?'usd':'eur',cents:[144,200,100][i],creditPriceEurCents:null}));
    items[1].sellerDisclosure={name:'Zweites Label',kind:'private',revision:'second'};
    const basket='a'.repeat(64),order='1'.repeat(64);
    export const httpsCallable=(_,endpoint)=>async input=>{
      if(input.action==='landing')return {data:{id:'local-test',published:true,page:{title:'Musik',language:'de'},items}};
      if(input.action==='landingTranslation')return {data:{translations:input.texts}};
      if(input.action==='productView')return {data:{}};
      if(input.action==='basketQuote'){
        if(input.items.some(i=>i.deliveryConsent))throw Error('Consent sent before purchase');
        const renewed=!!sessionStorage.getItem('test.renewed'),converted=renewed?102:100;
        return {data:{chargeCurrency:'eur',chargeTotalMinor:244+converted,quoteId:renewed?'mixed-v2':'mixed',expiresAt:Date.now()+600000,
          items:input.items.map((i,index)=>({index,currency:i.currency,amountMinor:i.amount,chargeMinor:index===1?converted:i.amount}))}};
      }
      if(input.action==='basketStart'){
        if(input.quoteId==='mixed'){
          sessionStorage.setItem('test.renewed',input.requestId);
          throw Object.assign(Error('Warenkorbpreis aktualisieren'),{details:{reason:'quote_expired'}});
        }
        if(input.source!=='campaign'||input.expectedTotals.eur!==244||input.expectedTotals.usd!==200||input.quoteId!=='mixed-v2'||input.items.length!==3||
          input.requestId!==sessionStorage.getItem('test.renewed')||
          input.items.map(i=>i.deliveryConsent).join()!=='digital-media-v1,digital-private-v1,digital-media-v1'||!(/^[a-f0-9]{64}$/).test(input.resumeToken))throw Error('Incorrect cart quote');
        if(sessionStorage.getItem('test.started'))throw Error('Duplicate purchase');
        sessionStorage.setItem('test.started',input.resumeToken);
      }else if(input.action!=='basketNext'||input.basket!==basket||input.resumeToken!==sessionStorage.getItem('test.started'))throw Error('Incorrect resume');
      const paid=Number(sessionStorage.getItem('test.paid')||0);
      return {data:{basket,order,state:paid?'paid':'open',totalGroups:1,paidOrders:paid?[order]:[],
        paidItemIndexes:paid?[0,1,2]:[],purchasePages:paid?[location.origin+'/promotion.html?order='+order]:[],
        url:location.origin+'/test-stripe?step=1'}};
    };
  `;
  async function scenario(){
    const frame=document.querySelector('iframe'),page=()=>frame.contentDocument,basket='a'.repeat(64);
    async function until(fn,label){for(let i=0;i<240;i++){const value=fn();if(value)return value;await new Promise(r=>setTimeout(r,25));}throw Error(label);}
    try{
      const {placementKey}=await import('./campaign-cart.js');
      const items=['A1','B1','A2'].map((id,i)=>placementKey({avatarId:id,mediaType:'audio',documentId:id,version:'v1'},i+1));
      sessionStorage.setItem('hauau.cart.local-test',JSON.stringify(items));
      frame.src='/kasse.html?campaign=local-test';
      const form=await until(()=>page()?.querySelector('.checkout-form'),'Checkout');
      const radios=form.querySelectorAll('input[value=stripe]');
      if(radios.length!==1)throw Error('Expected one card option');
      radios[0].click();
      await until(()=>!form.querySelector('input[type=checkbox]').disabled,'Final charge');
      if(page().querySelectorAll('.checkout-lines li:not([hidden])').length!==3||
        !page().querySelector('.checkout-total').textContent.includes('3,44')||form.textContent.includes('separate Zahlungen')||
        form.querySelectorAll('input[type=checkbox]').length!==1||!form.querySelector('[type=submit]').disabled||
        !page().querySelector('.checkout-lines li:nth-child(2)').textContent.includes('→'))throw Error('Cart quote');
      form.querySelector('input[type=checkbox]').click();form.querySelector('[type=submit]').click();
      await until(()=>page()?.querySelector('.checkout-total')?.textContent.includes('3,46'),'Updated quote');
      if(form.querySelector('input[type=checkbox]').checked||!form.querySelector('[type=submit]').disabled||sessionStorage.getItem('test.started'))
        throw Error('New price reused an old confirmation');
      form.querySelector('input[type=checkbox]').click();form.querySelector('[type=submit]').click();
      const step=n=>until(()=>page()?.location.pathname==='/test-stripe'&&page().location.search==='?step='+n,'Stripe step '+n);
      await step(1);
      const token=sessionStorage.getItem('test.started');
      if(!token)throw Error('Missing start');
      sessionStorage.removeItem('hauau.basket.resume.'+basket);
      frame.src='/promotion.html?basket='+basket+'&cancelled=true#resume='+token;
      const resumeButton=()=>[...(page()?.querySelectorAll('#content button')||[])].find(b=>b.textContent==='Zahlung fortsetzen');
      await until(resumeButton,'Resume');
      if(page().location.hash||page().querySelector('#content').textContent.includes('von 1')||
        sessionStorage.getItem('hauau.cart.local-test')!==JSON.stringify(items))throw Error('Cancellation lost cart');
      const partial=page();
      frame.src='/kasse.html?campaign=local-test';
      const resume=await until(()=>page()!==partial&&resumeButton(),'Existing checkout after reopening cart');
      resume.click();await step(1);
      sessionStorage.setItem('test.paid','1');
      frame.src='/promotion.html?basket='+basket+'&order='+'1'.repeat(64)+'&checkout=cs_only';
      await until(()=>page()?.querySelectorAll('#content a[href*="order="]').length===1,'Final receipt');
      if(page().querySelector('#content').textContent.includes('von 1')||sessionStorage.getItem('hauau.cart.local-test')!=='[]')throw Error('Final cart state');
      document.documentElement.dataset.check='passed';
    }catch(error){document.documentElement.dataset.check=error.message;}
  }
  await checkStorefront(t,{scenario,client,navigate:true,simulateStripe:true});
});

test('a declined card authorization keeps the selection and shows a terminal result on both return paths', {skip:!existsSync(chrome),timeout:45000}, async t=>{
  const client=authSDK+`
    export const httpsCallable=()=>async input=>{
      if(input.action==='landing')return {data:{published:false}};
      if(input.action==='basketNext')return {data:{basket:input.basket,state:'expired',reason:'card_authorization_declined',
        totalGroups:1,paidOrders:[],paidItemIndexes:[],purchasePages:[]}};
      if(input.action==='return')return {data:{expired:true,paid:false,reason:'card_authorization_declined'}};
      throw Error('Unexpected request');
    };
  `;
  async function scenario(){
    try{
      const {rememberCartOrder,placementKey}=await import('./campaign-cart.js');
      const frame=document.querySelector('iframe'),basket='a'.repeat(64),order='b'.repeat(64);
      const item={avatarId:'artist',documentId:'title',mediaType:'audio',position:1},campaign='local-test';
      const selected=JSON.stringify([placementKey(item)]);
      sessionStorage.setItem('hauau.cart.'+campaign,selected);
      for(const [id,query] of [[basket,'basket='+basket],[order,'order='+order+'&campaign=local-test&checkout=cs_declined']]){
        const key='attempt-'+id;sessionStorage.setItem(key,'r');
        rememberCartOrder(id,key,[item],true,campaign);
        const previous=frame.contentDocument;frame.src='/promotion.html?'+query;
        let content;
        for(let i=0;i<200;i++){
          const doc=frame.contentDocument;
          if(doc&&doc!==previous&&doc.querySelector('#content')?.textContent.includes('3-D Secure')){content=doc.querySelector('#content');break;}
          await new Promise(resolve=>setTimeout(resolve,25));
        }
        if(!content||content.querySelector('button')||!content.querySelector('a[href*="kasse.html"]')||
            sessionStorage.getItem('hauau.cart.'+campaign)!==selected||sessionStorage.getItem(key))throw Error('Declined cart state');
      }
      document.documentElement.dataset.check='passed';
    }catch(error){document.documentElement.dataset.check=error.message;}
  }
  await checkStorefront(t,{scenario,client,navigate:true});
});

function changedOfferScenario(){
  const frame=document.querySelector('iframe'),doc=()=>frame.contentDocument;
  const until=async(predicate,message)=>{for(let i=0;i<200;i++){const result=predicate();if(result)return result;await new Promise(r=>setTimeout(r,30));}throw Error(message);};
  (async()=>{
    const page=await until(()=>doc()?.querySelector('.scene-shop'),'Landing page not loaded');
    page.querySelector('.buy-media').click();page.querySelectorAll('.shop-tab')[1].click();
    page.querySelector('.shop-offer:not([hidden]) .buy-media').click();
    if(page.querySelector('.shop-cart-count').textContent!=='2')throw Error('Two original offers expected');
    const flag=page.querySelector('.shop-language select');
    flag.value='ar';flag.dispatchEvent(new Event('change'));
    await until(()=>page.lang==='ar','Arabic selection');
    sessionStorage.setItem('test.offerChanged','yes');
    page.querySelector('.basket-checkout').click();
    const notice=await until(()=>doc()?.querySelector('#purchaseDialog [role=status]'),'Changed offer was not reported');
    const labels=await (await fetch('/assets/assets/lang/ar.json')).json(),root=notice.ownerDocument;
    if(root.location.pathname!=='/kasse.html'||root.documentElement.lang!=='ar'||root.documentElement.dir!=='rtl'||
       notice.textContent!==labels['campaignShop.unavailable']||root.querySelector('.checkout-submit'))throw Error('Changed offer must block the complete purchase in the selected language');
    root.querySelector('#checkoutBack').click();
    const back=await until(()=>doc()?.querySelector('.scene-shop'),'Return to updated offer');
    if(back.querySelector('.shop-cart-count').textContent!=='1'||back.querySelector('.cart-name').textContent.includes('Zwei'))throw Error('Changed item was silently re-added');
    document.documentElement.dataset.check='passed';
  })().catch(error=>{document.documentElement.dataset.check=error.message;});
}
test('checkout revalidates changed offers and preserves an RTL visitor language', {skip:!existsSync(chrome),timeout:45000},async t=>{
  const client=authSDK+`
    export const httpsCallable=(_,name)=>async input=>{
      if(name==='promotionAction'&&input.action==='landing'){
        const items=['Eins','Zwei'].map((name,index)=>({name,position:index+1,mediaType:'image',avatarId:'owner',documentId:name,mediaId:name,cents:29,currency:'eur',
          sellerReady:true,version:index===1&&sessionStorage.getItem('test.offerChanged')?'new':'original'}));
        return {data:{id:'local-test',published:true,page:{language:'de',title:'Werke'},items}};
      }
      if(name==='promotionAction'&&input.action==='landingTranslation')return {data:{translations:input.texts}};
      if(name==='getMediaOfferPreview')return {data:{}};
      throw Error('Unexpected call '+name);
    };`;
  await checkStorefront(t,{scenario:changedOfferScenario,client,navigate:true});
});

test('timeline ad opens the booked product position and a changed version cannot open a substitute', {skip:!existsSync(chrome),timeout:45000},async t=>{
  await checkStorefront(t,{query:{campaign:'local-test',trackSlot:3,trackVersion:'item1'},navigate:true,scenario:async function(){
    const frame=document.querySelector('iframe'),page=()=>frame.contentDocument;
    async function until(check){for(let i=0;i<220;i++){if(check())return;await new Promise(r=>setTimeout(r,25));}throw Error('Promotion page did not settle');}
    try{
      await until(()=>page().querySelectorAll('.shop-tab')[3]?.getAttribute('aria-pressed')==='true');
      frame.src='/promotion.html?campaign=local-test&trackSlot=3&trackVersion=removed';
      await until(()=>page().querySelector('#content p')&&!page().querySelector('.shop-tab'));
      if(page().querySelector('.basket-checkout'))throw Error('A changed product was offered');
      document.documentElement.dataset.check='passed';
    }catch(e){document.documentElement.dataset.check=e.message;}
  }});
});

function receiptLanguageScenario(){
  async function until(read,description){
    for(let i=0;i<200;i++){const result=read();if(result)return result;await new Promise(r=>setTimeout(r,15));}
    throw Error(description);
  }
  (async()=>{
    const content=document.getElementById('content'),signin=document.getElementById('signin');
    await until(()=>content.querySelector('button')?.textContent==='Accéder aux fichiers achetés','Guest receipt language');
    await until(()=>content.querySelector('a[href="https://pay.stripe.com/invoice/local-test/pdf"]'),'Guest invoice without sign-in');
    if(!content.textContent.includes('1,43')||location.search.includes('checkout='))throw Error('Paid guest amount or return URL');
    if(document.documentElement.lang!=='fr'||document.title!=='Vos fichiers achetés · hauau'||
       document.querySelector('.campaign-footer a').textContent!=='Mentions légales')throw Error('Receipt metadata or footer');
    content.querySelector('button').click();
    if(document.activeElement!==signin.email||signin.querySelector('h2').textContent!=='Se connecter')throw Error('Localized claim sign-in');
    [...signin.querySelectorAll('button')].find(b=>b.textContent==='Se connecter avec Google').click();
    await until(()=>content.querySelector('article button')?.textContent==='Télécharger','Signed-in receipt language');
    await until(()=>content.querySelector('a[href="https://pay.stripe.com/invoice/local-test/pdf"]')?.textContent==='Télécharger la facture en PDF','Invoice after sign-in');
    if(!content.querySelector('article strong').textContent.includes('Emplacement 2 · Original.jpg')||
       !content.textContent.includes('Ouvrir Mes moments'))throw Error('Localized purchased position or library link');
    document.documentElement.dataset.check='passed';
  })().catch(error=>{document.documentElement.dataset.check=error.message;});
}

test('guest receipt and claimed files preserve the landing language after checkout and sign-in', {skip:!existsSync(chrome),timeout:45000},async t=>{
  const client=authSDK+`
    sessionStorage.setItem('hauau.lastShopLocale','fr');
    if(location.search.includes('checkout=')){
      sessionStorage.setItem('hauau.cart.return.local-receipt',JSON.stringify({guest:true,attempt:'local-attempt',ids:[],media:[]}));
      sessionStorage.setItem('local-attempt','guest-proof');
    }
    export const httpsCallable=(_,name)=>async input=>{
      if(name==='campaignMediaCheckout'&&input.action==='return')return {data:{paid:true}};
      if(name==='campaignMediaCheckout'&&input.action==='claim')return {data:{order:input.order,stripeDocuments:true,items:[{index:0,name:'Original.jpg',position:2}]}};
      if(name==='campaignMediaCheckout'&&input.action==='documents'){
        if(input.session&&(input.requestId!=='guest-proof'||input.session!=='cs_test_local'))throw Error('Guest proof missing');
        return {data:{amountTotal:143,currency:'eur',documents:[{kind:'invoice',url:'https://pay.stripe.com/invoice/local-test/pdf'}]}};
      }
      throw Error('Unerwarteter Aufruf');
    }`;
  await checkStorefront(t,{scenario:receiptLanguageScenario,client,query:{order:'local-receipt',checkout:'cs_test_local'}});
});

function interviewPlaybackScenario(){
  const check=(yes,msg)=>{if(!yes)throw Error(msg);};
  async function wait(fn,msg){
    for(let i=0;i<180;i++){if(fn())return;await new Promise(r=>setTimeout(r,15));}throw Error(msg);
  }
  (async()=>{
    await wait(()=>document.querySelector('.shop-answer-row'),'Interview laden');
    const page=document.querySelector('.scene-shop'),interview=page.querySelector('.shop-questions');
    const [silentRow,recordedRow]=interview.querySelectorAll('.shop-answer-row');
    check(!silentRow.querySelector('button,audio'),'Textantwort ohne Player');
    const play=recordedRow.querySelector('.shop-listen'),panel=recordedRow.querySelector('details');
    check(play&&!panel.open&&play.offsetWidth>=24&&play.querySelector('.shop-listen-icon'),'Play-Symbol direkt neben geschlossener Antwort');
    for(const width of [320,375,560,1024]){
      page.style.width=width+'px';
      const intro=interview.querySelector('.shop-interview-intro'),heading=interview.querySelector('h2');
      const gap=intro.getBoundingClientRect().top-heading.getBoundingClientRect().bottom;
      const question=panel.querySelector('strong').getBoundingClientRect(),icon=play.getBoundingClientRect();
      check(intro.scrollWidth<=intro.clientWidth+1&&gap>=0&&gap<=8,'Einleitung bei '+width+' px, Abstand '+gap);
      check(question.right<=icon.left&&play.offsetHeight>=24,'Klickfläche kollidiert bei '+width+' px');
    }
    check(window.answerReads.length===0,'Vor Ausgabe wurde eine Audiodatei geladen');
    play.click();await wait(()=>play.dataset.playing==='true','Erste Wiedergabe');
    const audio=panel.querySelector('audio');check(panel.open&&!audio.paused,'Geöffnete Antwort läuft');
    const flag=page.querySelector('.shop-language select');flag.value='fr';flag.dispatchEvent(new Event('change'));
    await wait(()=>play.getAttribute('aria-label').includes('en pause'),'Lokalisierte Pausenfunktion');
    check(panel.querySelector('audio')===audio&&!audio.paused,'Sprachwechsel erhält Originalaufnahme');
    play.click();await wait(()=>audio.paused&&play.dataset.playing==='false','Pause');
    play.click();await wait(()=>!audio.paused,'Fortsetzen ohne neues Laden');
    page.querySelectorAll('.shop-tab')[1].click();await wait(()=>audio.paused,'Platzwechsel pausiert');
    page.querySelectorAll('.shop-tab')[0].click();play.click();await wait(()=>!audio.paused,'Erneut öffnen');
    panel.open=false;await wait(()=>audio.paused,'Antwort schließen pausiert');
    check(window.answerReads.length===1&&window.answerReads[0].revision===4&&window.answerReads[0].answerId==='clip','Genau ein Abruf der freigegebenen Fassung');
    document.documentElement.dataset.check='passed';
  })().catch(error=>{document.documentElement.dataset.check=error.message;});
}

function internationalLandingScenario(){
  async function until(predicate,msg){for(let i=0;i<240;i++){if(predicate())return;await new Promise(r=>setTimeout(r,20));}throw Error(msg);}
  (async()=>{
    await until(()=>document.querySelector('.shop-language select'),'Fehlende Sprachwahl');
    const page=document.querySelector('.scene-shop'),select=page.querySelector('.shop-language select'),flag=select.previousElementSibling;
    if(select.length!==37||new Set([...select.options].map(o=>o.value)).size!==37)throw Error('Sprachen unvollständig');
    const add=page.querySelector('.buy-media');add.click();
    const question=page.querySelector('.shop-answer');question.open=false;
    for(const [code,dir] of [['ar','rtl'],['zh-Hant','ltr'],['ta','ltr']]){
      select.value=code;select.dispatchEvent(new Event('change'));
      const catalog=await (await fetch(code==='ta'?'campaign-i18n/ta.json':'assets/assets/lang/'+code+'.json')).json();
      await until(()=>page.lang===code&&question.textContent.includes(code+' · '),'Dynamischer Text '+code);
      if(page.dir!==dir||document.documentElement.dir!==dir||select.value!==code||[...flag.textContent].length!==2)throw Error('Richtung oder Flagge '+code);
      if(add.textContent!==catalog['campaignShop.inBasket']||page.querySelector('.shop-questions h2').textContent!==catalog['campaignShop.interviewTitle'])throw Error('Oberflächentexte '+code);
      if(question.open||page.querySelector('.shop-answer')!==question||page.querySelector('.shop-cart-count').textContent!=='1')throw Error('Zustand nach Sprachwechsel');
      if(document.querySelector('#campaignAccount').dir!==dir)throw Error('Kontodialogrichtung '+code);
    }
    document.documentElement.dataset.check='passed';
  })().catch(error=>{document.documentElement.dataset.check=error.message;});
}

test('visitor flags preserve selection and show localized interface, approved copy and RTL across scripts', {skip:!existsSync(chrome),timeout:45000},async t=>{
  const client=authSDK+`
    const item={avatarId:'a',mediaId:'m',documentId:'m',mediaType:'image',name:'Original.jpg',publicName:'Mimi',cents:29,currency:'eur',sellerReady:true,
      questions:[{id:'q',question:'Eine Frage?',answer:'Meine Geschichte.',audio:true,revision:1}]};
    export const httpsCallable=(_,name)=>async input=>{
      if(name==='promotionAction'&&input.action==='landing')return {data:{id:'local-test',published:true,page:{title:'Einblick',language:'de'},items:[item]}};
      if(name==='promotionAction'&&input.action==='landingTranslation')return {data:{translations:input.texts.map(s=>input.language+' · '+s)}};
      throw Error('Unerwarteter Aufruf');
    }`;
  await checkStorefront(t,{scenario:internationalLandingScenario,client});
});

function recordingURL(){
  const wave=Buffer.alloc(44+8000*8,128);wave.write('RIFF');wave.writeUInt32LE(wave.length-8,4);wave.write('WAVEfmt ',8);wave.writeUInt32LE(16,16);
  wave.writeUInt16LE(1,20);wave.writeUInt16LE(1,22);wave.writeUInt32LE(8000,24);wave.writeUInt32LE(8000,28);wave.writeUInt16LE(1,32);wave.writeUInt16LE(8,34);wave.write('data',36);wave.writeUInt32LE(wave.length-44,40);
  return 'data:audio/wav;base64,'+wave.toString('base64');
}
test('released interview audio has one accessible play control per existing recording and keeps the original through language changes', {skip:!existsSync(chrome),timeout:45000},async t=>{
  const client=authSDK+`
    window.answerReads=[];
    const questions=[{id:'silent',revision:1,question:'Deine Idee?',answer:'Eine Aufnahme am Meer.',audio:false},{id:'clip',revision:4,question:'Was hat dich dort überrascht?',answer:'Die Brandung.',audio:true}];
    const item={avatarId:'own',mediaId:'file',documentId:'file',mediaType:'image',name:'Die Küste',publicName:'Mimi',cents:29,currency:'eur',questions};
    export const httpsCallable=(_,name)=>async input=>{
      if(name!=='promotionAction')throw Error('Unerwarteter Aufruf');
      if(input.action==='landing')return {data:{id:'local-test',published:true,page:{title:'Küste',language:'de'},items:[item,item]}};
      if(input.action==='landingTranslation')return {data:{translations:input.texts}};
      if(input.action==='campaignAnswerAudio'){window.answerReads.push(input);return {data:{url:'${recordingURL()}'}};}
      throw Error('Unerwarteter Aufruf '+input.action);
    }`;
  await checkStorefront(t,{scenario:interviewPlaybackScenario,client,mediaPlayback:true});
});

async function auroraLayoutScenario(){
  const check=(ok,msg)=>{if(!ok)throw Error(msg);};
  async function wait(read,msg){
    for(let i=0;i<240;i++){const value=read();if(value)return value;await new Promise(r=>setTimeout(r,20));}
    throw Error(msg);
  }
  try{
    const shop=await wait(()=>document.querySelector('.scene-shop[lang=de]'),'Shop laden');
    await document.fonts.ready;
    const tabs=[...shop.querySelectorAll('.shop-tab')],active=()=>shop.querySelector('.shop-product:not([hidden])');
    const dialog=document.getElementById('landingMedia'),flag=shop.querySelector('select');
    const rect=node=>node.getBoundingClientRect();
    for(const width of [320,390,768,1004]){
      shop.style.width=width+'px';
      const frame=rect(active().querySelector('.shop-frame'));
      const interviews=rect(shop.querySelector('.shop-interviews'));
      check(interviews.left>=frame.right&&Math.abs(interviews.top-frame.top)<2,'Fragen rechts neben dem Medium bei '+width+' px');
      const answer=shop.querySelector('.shop-aside:not([hidden]) .shop-answer[open]');
      if(answer){
        const text=document.createRange();text.selectNodeContents(answer.querySelector('p'));
        const row=answer.closest('.shop-answer-row');
        check(rect(row).bottom-text.getBoundingClientRect().bottom>=7,'Abstand unter der geöffneten Antwort bei '+width+' px');
        check(getComputedStyle(row,'::before').backgroundImage.includes('radial-gradient'),'Farbiger Schein der offenen Antwort');
      }
      const rail=shop.querySelector('.shop-rail');
      check(rail.scrollWidth<=rail.clientWidth+1&&tabs.every(tab=>Math.abs((rect(tab).top+rect(tab).bottom-rect(tabs[0]).top-rect(tabs[0]).bottom)/2)<1),'Alle Plätze sichtbar in einer Reihe bei '+width+' px');
      check(Math.abs(frame.width-frame.height)<1,'Medienrahmen '+width);
      check(tabs.every(tab=>Math.abs(rect(tab).width-rect(tab).height)<1),'Quadratische Vorschauen '+width);
      check(shop.scrollWidth<=width+1,'Seitenbreite '+width);
      const controls=[...shop.querySelectorAll('.shop-hero-actions button:not([hidden])')];
      check(controls.length===2&&controls.every(b=>rect(b).width&&rect(b).top>=rect(flag).bottom-1&&rect(b).right<=rect(shop).right),'Gastaktionen und Flagge '+width);
      const priceBox=rect(active().querySelector('.shop-price'));
      const purchaseBox=rect(shop.querySelector('.shop-offer:not([hidden]) .buy-media'));
      check(priceBox.top>=frame.bottom,'Preis unter dem Medium');
      check(Math.abs(frame.left-priceBox.left)<1&&Math.abs(frame.left-purchaseBox.left)<1,'Kaufbereich links bündig bei '+width+' px');
      const rim=active().querySelector('.shop-frame .shop-rim-light');
      check(getComputedStyle(rim).pointerEvents==='none'&&getComputedStyle(rim,'::before').backgroundImage.includes('radial-gradient'),'Lokale Reflexe folgen den Ecken');
      const name=rect(active().querySelector('.shop-file'));
      check(name.bottom<=frame.bottom&&name.top>frame.top+frame.height/2,'Dateiname unten im Rahmen');
      check(getComputedStyle(active().querySelector('.shop-art>img')).objectFit==='cover','Foto füllt die Bühne');
    }
    shop.style.removeProperty('width');
    await wait(()=>tabs.every(t=>t.querySelector('img')?.naturalWidth),'Medienmotive laden');
    for(const index of [0,1,2,3]){
      tabs[index].click();active().querySelector('.release-cover-link').click();
      const media=await wait(()=>dialog.querySelector('#landingMediaBody > :is(img:not(.viewer-cover),video,audio)'),'Großansicht');
      check(dialog.open&&dialog.classList.contains('aurora-viewer'),'Gestaltete Großansicht');
      check(dialog.style.getPropertyValue('--shop-scene')===shop.style.getPropertyValue('--shop-scene'),'Aktueller Hintergrund');
      check(getComputedStyle(dialog).getPropertyValue('--light-cool')===getComputedStyle(shop).getPropertyValue('--light-cool'),'Lichtfarbe folgt der aktuellen Stilvorgabe');
      check(shop.classList.contains('aurora-sunset-lights')===!location.search.includes('forest'),'Sonnenuntergangslicht nur bei passender Palette');
      const number=getComputedStyle(shop.querySelector('.shop-question-no'));
      check(number.filter.includes('drop-shadow')&&parseFloat(number.letterSpacing)>0,'Leuchtende Ziffern mit offener Laufweite');
      if(index<3)check(getComputedStyle(media).objectFit==='contain'&&getComputedStyle(media).objectPosition==='50% 50%','Zentriertes Original');
      if(index===1||index===2){
        if(!media.videoWidth)await new Promise((resolve,reject)=>{media.addEventListener('loadedmetadata',resolve,{once:true});media.addEventListener('error',()=>reject(Error('Videoformat '+index)),{once:true});});
        check(index===1?media.videoHeight>media.videoWidth:media.videoWidth>media.videoHeight,'Ausrichtung '+index);
      }
      if(index===3)check(media.controls&&dialog.querySelector('.viewer-cover'),'Audio mit Cover');
      if(index===0){
        media.click();
        check(dialog.open,'Klick auf das Bild lässt die Großansicht offen');
        dialog.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,isPrimary:true,button:0,clientX:1,clientY:1}));
        dialog.dispatchEvent(new MouseEvent('click',{bubbles:true,clientX:1,clientY:1}));
      }else document.getElementById('landingMediaClose').click();
      await wait(()=>!dialog.open&&!dialog.querySelector('#landingMediaBody > *'),'Rückweg');
      check(tabs[index].getAttribute('aria-pressed')==='true','Auswahl nach Rückkehr');
    }
    tabs[0].click();active().querySelector('.shop-next').click();
    check(tabs[1].getAttribute('aria-pressed')==='true','Nächstes Medium');
    active().querySelector('.shop-prev').click();
    check(tabs[0].getAttribute('aria-pressed')==='true','Vorheriges Medium');
    if(location.search.includes('forest'))active().querySelector('.release-cover-link').click();
    document.activeElement?.blur();window.scrollTo(0,0);
    document.documentElement.dataset.check='passed';
  }catch(e){document.documentElement.dataset.check=e.message;}
}

for(const scene of ['coast','forest']){
  test('Aurora layout and centered mixed-media viewer · '+scene,{skip:!existsSync(chrome),timeout:45000},async t=>{
    const art=['sleeve-0.webp','theme-3.png','sleeve-4.webp','sleeve-3.webp'];
    const assets={};
    for(const name of [...art,'cinematic-aurora.png'])assets['campaign-art/'+name]=['campaign-art/'+name,name.endsWith('png')?'image/png':'image/webp'];
    for(const name of ['PlusJakartaSans.ttf','PlusJakartaSans-Italic.ttf'])assets['assets/assets/fonts/'+name]=['../assets/fonts/'+name,'font/ttf'];
    assets['portrait.mp4']=['../assets/basicDefaultDynamics/idle_basicDefaultDynamics.mp4','video/mp4'];
    assets['landscape.mp4']=['../assets/sunriza_complete/videos/candle1.mp4','video/mp4'];
    const labels=JSON.parse(await fs.readFile(path.join(web,'../assets/lang/de.json'),'utf8'));
    const questions=Array.from({length:5},(_,i)=>({id:'q'+i,question:labels['campaignShop.sampleQuestion'+(i+1)],answer:labels['campaignShop.sampleAnswer'+(i+1)]}));
    const items=art.map((name,i)=>({avatarId:'fixture',documentId:String(i),mediaId:String(i),mediaType:['image','video','video','audio'][i],
      name:['Studioaufnahme','Hochformat','Querformat','Originalton'][i],thumbnail:'campaign-art/'+name,cents:29,currency:'eur',creditPriceEurCents:29,sellerReady:true,questions}));
    const client=authSDK+`
      const items=${JSON.stringify(items)};
      export const httpsCallable=(_,name)=>async input=>{
        if(input.action==='landing')return {data:{id:'local-test',published:true,page:{language:'de',look:{scene:'${scene}'}},items}};
        if(name==='getMediaOfferPreview')return {data:{url:[items[0].thumbnail,'portrait.mp4','landscape.mp4','${recordingURL()}'][+input.documentId]}};
        throw Error('Unexpected call');
      };`;
    await checkStorefront(t,{scenario:auroraLayoutScenario,client,assets,query:{campaign:'local-test',scene},screenshot:scene,mediaPlayback:true});
  });
}

function publishedCreatorScenario(){
  const until=async(predicate,description)=>{
    for(let i=0;i<250;i++){const result=predicate();if(result)return result;await new Promise(resolve=>setTimeout(resolve,40));}
    throw Error(description);
  };
  (async()=>{
    const frame=document.querySelector('iframe');
    const page=await until(()=>frame.contentDocument?.querySelector('.scene-shop'),'Creator page unavailable');
    const source=page.ownerDocument, campaignSearch=source.location.search;
    const locale=page.querySelector('.shop-language select');
    locale.value='de';locale.dispatchEvent(new Event('change'));
    await until(()=>page.querySelector('.shop-byline')?.textContent==='Von Luna','Released creator name');
    const interview=page.querySelector('.shop-questions');
    if(!interview.textContent.includes('direkt von Luna hören.')||!interview.textContent.includes('Mein Lieblingsmotiv.'))throw Error('Released interview');
    if(page.textContent.includes('Privater Nachname')||page.textContent.includes('Versteckte Antwort.'))throw Error('Unreleased details');
    const add=()=>page.querySelector('.shop-offer:not([hidden]) .buy-media').click();
    const slots=page.querySelectorAll('.shop-tab');
    if(slots.length!==4)throw Error('Four published placements expected');
    for(const slot of slots){slot.click();add();}
    if(page.querySelector('.shop-total strong').textContent.replace(/\s/g,'')!=='1,16€')throw Error('Wrong cart total');
    const names=[...page.querySelectorAll('.cart-name')].map(n=>n.textContent);
    if(names.join('|')!=='Platz 1 · Küste.jpg|Platz 2 · Küste.jpg|Platz 3 · Wald.jpg|Platz 4 · Wald.jpg')throw Error('Published placements in cart');
    page.querySelector('.basket-checkout').click();
    const review=await until(()=>frame.contentDocument!==source&&frame.contentDocument?.querySelector('#purchaseDialog .checkout-form')?.closest('#purchaseDialog'),'Guest checkout');
    if(review.ownerDocument.location.pathname!=='/kasse.html'||review.ownerDocument.location.search!==campaignSearch)throw Error('Standalone creator checkout');
    if(!review.querySelector('input[value=stripe]')||!review.querySelector('input[value=credits]'))throw Error('Checkout methods');
    review.querySelector('input[value=stripe]').click();
    await until(()=>!review.querySelector('input[type=checkbox]').disabled,'Confirmed cart quote');
    review.querySelector('input[type=checkbox]').click();
    [...review.querySelectorAll('button')].find(b=>b.textContent==='Kostenpflichtig kaufen').click();
    await until(()=>review.ownerDocument.documentElement.dataset.testStripeOrder,'Local Stripe order');
    document.documentElement.dataset.check='passed';
  })().catch(error=>{document.documentElement.dataset.check=error.message;});
}

test('creator publishes two own products, a guest reviews the live page, and both checkout methods settle', {
  skip:!existsSync(chrome)||!process.env.FIRESTORE_EMULATOR_HOST||!process.env.FIREBASE_STORAGE_EMULATOR_HOST,timeout:90000,
},async t=>{
  const admin=require('firebase-admin'),{randomUUID}=require('node:crypto');
  assert.match(process.env.FIRESTORE_EMULATOR_HOST,/^127\.0\.0\.1:\d+$/);
  assert.match(process.env.FIREBASE_STORAGE_EMULATOR_HOST,/^127\.0\.0\.1:\d+$/);
  const previousUrl=process.env.APP_URL;
  process.env.APP_URL='http://127.0.0.1';
  t.after(()=>{if(previousUrl===undefined)delete process.env.APP_URL;else process.env.APP_URL=previousUrl;});
  admin.initializeApp({projectId:'demo-hauau-campaigns',storageBucket:'demo-hauau-campaigns.appspot.com'});
  t.after(()=>admin.app().delete());
  const {promotionAction}=require('../lib/promotions');
  const {startCampaignCart,settleCampaignCart}=require('../lib/campaignCart');
  const {checkoutBasket}=require('../lib/mediaCheckoutBasket');
  t.mock.method(require('../lib/config'),'activeProjectId',()=> 'hauau-dev');
  const {localMediaSeller,localMediaStripe}=require('./localMediaStripe.cjs');
  const {scopeKey,recordingRef}=require('../lib/preparedContent');
  const {sourceVersion}=require('../lib/campaignSeats'),{readMediaOffer}=require('../lib/mediaPricing');
  const seller=localMediaSeller(),stripe=localMediaStripe(),owner=randomUUID(),buyer=randomUUID(),id=randomUUID();
  const db=admin.firestore(),avatar=db.collection('avatars').doc(),bucket=admin.storage().bucket();
  const act=(action,uid,extra={})=>promotionAction.run({auth:uid?{uid,token:{email_verified:true}}:undefined,data:{action,id,...extra}});
  await avatar.set({userId:owner,isPublic:true,publicationEpoch:1,nickname:'Luna',nicknamePublic:true,lastName:'Privater Nachname',
    lastNamePublic:false,training:{voice:{cloneVoiceId:'test-voice'}}});
  await db.doc('users/'+owner).set({...seller,walletVersion:2,credits:0});
  await db.doc('users/'+buyer).set({walletVersion:2,credits:100});
  await db.doc('ownerStorage/'+owner).set({plan:'month',paidUntil:Date.now()+86400000,publicationEpoch:1});
  const items=[];
  for(const name of ['Küste','Wald']){
    const file=avatar.collection('images').doc(),object=bucket.file('avatars/'+avatar.id+'/images/'+file.id+'.jpg');
    await object.save('image fixture',{resumable:false,contentType:'image/jpeg'});
    await file.set({...require('./localMediaStripe.cjs').localSaleRights(owner),url:'gs://'+bucket.name+'/'+object.name,originalFileName:name+'.jpg',price:0.29,creditPriceEurCents:19});
    const input={avatarId:avatar.id,mediaId:file.id,documentId:file.id,mediaType:'image'};
    await require('./music_rights_fixture.cjs').declareFixtureMusicRights({...input,sellerId:owner,expectedUrl:'gs://'+bucket.name+'/'+object.name},{kind:'noMusic'});
    const offer=await db.runTransaction(tx=>readMediaOffer(tx,input));
    items.push({...input,version:sourceVersion(offer)});
    if(items.length===1){
      const stamp=(await file.get()).createTime,sourceVersion=stamp.seconds+'.'+stamp.nanoseconds;
      const base={ownerId:owner,scopeKey:scopeKey(input),sourceVersion,revision:1,question:'Was bedeutet dir das Bild?'};
      await avatar.collection('preparedAnswers').doc('one').set({...base,answer:'Mein Lieblingsmotiv.'});
      await avatar.collection('preparedAnswers').doc('old').set({...base,sourceVersion:'older',answer:'Versteckte Antwort.'});
      const audio=bucket.file('avatars/'+avatar.id+'/voice_previews/one.mp3');
      await audio.save('recorded fixture',{resumable:false,contentType:'audio/mpeg'});
      await recordingRef(await avatar.get(),'one','Mein Lieblingsmotiv.','test-voice').set({path:audio.name});
    }
  }
  const design={title:'Creator Kollektion',description:'',color:'#dd1166',layout:'grid',language:'de',
    look:{master:'showcase-v1',scene:'coast',colors:['#221122','#332233','#ee2266','#fe8844','#ff4455','#ffffff']}};
  const placements=[items[0],items[0],items[1],items[1]];
  const draft=await act('saveCreatorDraft',owner,{avatarId:avatar.id,items:placements,design,includeQuestions:true,revision:0});
  await assert.rejects(act('landing'));
  const live=await act('publishCreator',owner,{revision:draft.revision});
  assert.equal(new URL(live.url,'http://localhost').searchParams.get('campaign'),id);
  const payload=await act('landing');assert.equal(payload.creatorName,'Luna');assert.equal(payload.items.length,4);
  assert.equal((await act('campaignAnswerAudio',null,{item:items[0],answerId:'one',revision:1})).url,
    'data:audio/mpeg;base64,'+Buffer.from('recorded fixture').toString('base64'));
  let checkoutError;
  const rpc=async({name,input})=>{
    if(name==='promotionAction'&&input.action==='landing'&&input.id===id)return act('landing',null,input);
    if(name==='getMediaOfferPreview')return {};
    if(name==='campaignMediaCheckout'&&['basketStart','basketQuote'].includes(input.action)){
      try{return await checkoutBasket(undefined,input,stripe.client,'127.0.0.1',input.origin,startCampaignCart);}
      catch(error){checkoutError=error;throw error;}
    }
    throw Error('Unexpected browser request');
  };
  const client=authSDK+`export const httpsCallable=(_service,name)=>async input=>{
    const response=await fetch('/test-call',{method:'POST',body:JSON.stringify({name,input})});
    if(!response.ok)throw Error('Local request failed');
    const data=await response.json();
    if(name==='campaignMediaCheckout'&&data.url){
      document.documentElement.dataset.testStripeOrder=data.order;
      throw Error('Simulierter Stripe-Checkout wurde erstellt.');
    }
    return {data};
  };`;
  try{await checkStorefront(t,{scenario:publishedCreatorScenario,client,id,rpc,navigate:true});}
  catch(error){throw checkoutError??error;}
  const lines=payload.items.map(i=>({avatarId:i.avatarId,documentId:i.documentId,mediaId:i.mediaId,mediaType:i.mediaType,position:i.position,version:i.version,
    amount:i.cents,currency:i.currency,expectedCredits:i.creditPriceEurCents,sellerRevision:i.sellerDisclosure.revision,deliveryConsent:'digital-media-v1'}));
  const pay=(uid,method)=>startCampaignCart(uid,{campaignId:id,method,requestId:randomUUID(),items:lines},stripe.client);
  assert.ok((await pay(buyer,'credits')).ok);assert.equal((await db.doc('users/'+buyer).get()).get('credits'),24);
  assert.equal(stripe.sessions.size,1);
  const [sessionId]=stripe.sessions.keys();
  stripe.sessions.get(sessionId).customer_details={email:'buyer@example.invalid'};
  const session=stripe.pay(sessionId);
  t.mock.method(admin.auth(),'getUserByEmail',async()=>{throw Object.assign(Error('Local guest'),{code:'auth/user-not-found'});});
  assert.equal(session.amount_total,116);
  await settleCampaignCart(session,stripe.adapter,true);
  const sales=await db.collection('users/'+owner+'/sales').get();
  assert.equal(sales.size,8);
  for(const [card,expected] of [[true,12],[false,8]]){
    const positions=sales.docs.filter(doc=>(doc.get('payoutMethod')==='stripe_connect')===card);
    assert.equal(positions.length,4);
    assert.equal(positions.reduce((total,doc)=>total+doc.get('platformFeeCents'),0),expected);
  }
  assert.equal(sales.docs.filter(doc=>doc.get('payoutMethod')==='stripe_direct').length,0);
});
