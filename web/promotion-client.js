import {campaignError} from './campaign-language.js';
import {initializeApp} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';
import {getAuth,onAuthStateChanged,onIdTokenChanged,createUserWithEmailAndPassword,sendEmailVerification,reload,signInWithEmailAndPassword,GoogleAuthProvider,signInWithPopup,signOut} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
import {getFirestore,doc,onSnapshot} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';
import {getFunctions,httpsCallable} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-functions.js';

let options;
const local = ['localhost','127.0.0.1','[::1]'].includes(location.hostname);
const localFrame = local && window.frameElement?.getAttribute('data-hauau-firebase');
const release = document.getElementById('hauau-firebase-release');
const bound = release && JSON.parse(release.textContent).options;
if (localFrame) options = JSON.parse(localFrame);
else if (local && bound) options = bound;
if (!options) try {
  const response=await fetch('/__/firebase/init.json');
  if(response.ok)options=await response.json();
}catch{}
if(!options && local && !release){
  options={apiKey:'AIzaSyAeRdAKnkLN4P_O3ahbHEUz1Z6QPa51ZPU',appId:'1:198085957474:web:4e496bdac31e4a5f9ffe3b',projectId:'hauau-dev',authDomain:'hauau-dev.firebaseapp.com'};
}
if(!options||!['hauau-prod','hauau-dev'].includes(options.projectId))throw Error('firebase-config-missing');
if(release && options.projectId!==bound?.projectId)throw Error('firebase-config-mismatch');
const app=initializeApp(options), auth=getAuth(app), functions=getFunctions(app,'us-central1');
export const shopProject=options.projectId;
export const publicShopOrigin=local?'https://'+options.projectId+'.web.app':location.origin;
export function watchMediaReceipt(uid,id,onResult,onError){
  return onSnapshot(doc(getFirestore(app),'users',uid,'transactions',id),snap=>{
    const row=snap.data();
    if(row?.stripeSessionId!==id || row.userId!=null && row.userId!==uid)return;
    if(row.type==='media_payment_declined'){
      if(row.status==='card_authorization_declined')onResult('cardAuthorizationDeclined');
      if(row.status==='seller_tax_review')onResult('saleUnavailable');
      return;
    }
    if(row.type==='media_purchase' && row.status==='completed')onResult('paid');
    if(row.type==='media_purchase_duplicate'||row.type==='media_purchase_refund'){
      if(['refunded','duplicate_refunded'].includes(row.status))onResult('refunded');
      else if(['pending','requires_action','refund_pending','duplicate_refund_pending'].includes(row.status)||row.refundStatus==='requires_action')onResult('refundPending');
      else onResult('refundReview');
    }
  },onError);
}
const previewPort=local&&options.projectId==='hauau-dev'&&Number(document.querySelector('meta[name=hauau-landing-media-port]')?.content);
// Same callables, without credentials, in the opt-in loopback preview.
async function localGuestRead(name,input){
  const response=await fetch('http://127.0.0.1:'+previewPort+'/'+name,{
    method:'POST',credentials:'omit',headers:{'Content-Type':'application/json'},body:JSON.stringify({data:input})
  }).catch(error=>{
    // A transport failure carries no decision about publication or access.
    throw Object.assign(new Error(error.message,{cause:error}),{code:'unavailable'});
  });
  const {result,error}=await response.json();
  if(!response.ok||error)throw Object.assign(Error(error?.message),{code:error?.status?.toLowerCase().replaceAll('_','-')});
  return result;
}
export async function call(action,input={}){
  if(previewPort&&action==='landing'&&input.knownPhotos&&!auth.currentUser)return localGuestRead('promotionAction',{action,...input});
  return (await httpsCallable(functions,'promotionAction')({action,...input})).data;
}
export async function invoke(name,input,timeout=240000){
  if(previewPort&&name==='getMediaOfferPreview'&&input.campaignId&&input.mediaType==='image'&&!auth.currentUser)return localGuestRead(name,input);
  return (await httpsCallable(functions,name,{timeout})(input)).data;
}
export const el=id=>document.getElementById(id);
export const node=(tag,text)=>{const item=document.createElement(tag);if(text!=null)item.textContent=text;return item;};
export const money=cents=>new Intl.NumberFormat(document.documentElement.lang,{style:'currency',currency:'EUR'}).format(cents/100);
export const status=text=>{el('status').textContent=text||'';};
let accountMessages;
function errorMessage(error){
  return accountMessages?.['offer.error']?campaignError(error,accountMessages):error.message;
}
export function button(label,run){
  const b=node('button',label);b.type='button';
  b.onclick=async()=>{if(b.disabled)return;b.disabled=true;status('');try{await run(b);}catch(e){status(errorMessage(e));}finally{b.disabled=false;}};
  return b;
}
export function actionLink(label,href){
  const a=node('a',label);a.href=href;return a;
}
export async function campaignReport(id,paid,labels) {
  const [report,platforms]=await Promise.all([call('report',{id}),paid?invoke('paidPromotion',{id,action:'metrics'}):null]);
  const number=n=>n.toLocaleString(document.documentElement.lang);
  const rows=Object.entries(report.owners).map(([owner,v])=>owner+' · '+number(v.visits)+' '+labels['offer.products']+' · '+number(v.sales)+' '+labels['offer.sales']);
  if(platforms)for(const [channel,m] of Object.entries(platforms))
    rows.push(channel+' · '+(m?number(m.reach)+' '+labels['offer.reach']+' · '+labels['campaignShop.adStats']+' '+money(m.spend):labels['offer.noReport']));
  return rows.join('\n');
}
export function login(callback,{registration=false,labels,allowSignOut=true}={}){
  accountMessages=labels;
  const f=el('signin'), submit=f.querySelector('[type=submit]');
  let registering=false, submitting=false;
  const t=key=>labels['campaignShop.'+key];
  let toggle;
  const verificationRequests=new Map();
  function sendVerification(user){
    if(!verificationRequests.has(user.uid)){
      const request=sendEmailVerification(user).then(()=>{
        if(auth.currentUser?.uid===user.uid)status(t('verificationSent'));
      }).finally(()=>verificationRequests.delete(user.uid));
      verificationRequests.set(user.uid,request);
    }
    return verificationRequests.get(user.uid);
  }
  const google=new GoogleAuthProvider();
  if(registration){
    google.setCustomParameters({prompt:'select_account'});
    toggle=button(t('registerAccount'),()=>{
      registering=!registering;
      f.password.autocomplete=registering?'new-password':'current-password';
      f.refreshLanguage?.();f.password.value='';f.email.focus();
    });
    f.append(toggle);
  }
  f.onsubmit=async e=>{
    e.preventDefault();if(submitting)return;
    submitting=true;f.inert=true;status('');
    try{
      const email=f.email.value.trim(),password=f.password.value;
      if(registering){
        const {user}=await createUserWithEmailAndPassword(auth,email,password);
        await sendVerification(user);
      }else await signInWithEmailAndPassword(auth,email,password);
      f.reset();
    }catch(err){
      const key={'auth/email-already-in-use':'errorEmailInUse','auth/invalid-email':'errorInvalidEmail',
        'auth/weak-password':'errorWeakPassword','auth/invalid-credential':'errorInvalidCredential',
        'auth/too-many-requests':'errorTooManyRequests','auth/network-request-failed':'errorNetworkFailed'}[err.code];
      status(labels['auth.'+key]||labels['auth.errorDefault']||t('loadFailed'));
    }finally{submitting=false;f.inert=false;}
  };
  const googleButton=button(t('googleSignIn'),()=>signInWithPopup(auth,google)),signout=allowSignOut?button(t('signOut'),()=>signOut(auth)):null;
  f.append(googleButton);if(signout)el('account').append(signout);
  f.refreshLanguage=()=>{
    if(!t('signIn'))return;
    f.querySelector('h2').textContent=registering?t('createAccount'):t('signIn');
    submit.textContent=registering?t('register'):t('signIn');
    if(toggle)toggle.textContent=registering?t('backToSignIn'):t('registerAccount');
    f.email.parentNode.querySelector('span').textContent=t('email');f.password.parentNode.querySelector('span').textContent=t('password');
    googleButton.textContent=t('googleSignIn');if(signout)signout.textContent=t('signOut');
  };

  f.refreshLanguage();
  return watchLogin(callback,{registration,form:f});
}
export function watchLogin(callback,{registration=false,form}={}){
  let generation=0;
  async function show(session){
    if(session!==auth.currentUser)return;
    const visit=++generation,current=()=>visit===generation&&session===auth.currentUser;
    const user=registration&&session?.isAnonymous?null:session;
    if(form){form.hidden=!!user;el('account').hidden=!user;}
    status('');
    try{await callback(user,current);}catch(err){if(current())status(errorMessage(err));}
  }
  return onAuthStateChanged(auth,show);
}
export function adminSession(callback,labels,endSession,recheck){
  accountMessages=labels;
  const account=el('account'),verify=el('verifyAdmin');
  account.append(button(labels['campaignShop.signOut'],()=>signOut(auth)));
  function hideDesk(){
    el('desk').hidden=el('menuToggle').hidden=el('adminLabel').hidden=account.hidden=true;
    el('accountEmail').textContent='';
  }
  let sessionUser,generation=0;
  async function show(user){
    if(user!==auth.currentUser)return;
    const visit=++generation;
    if(sessionUser||!user)hideDesk();
    document.title='hauau';verify.hidden=true;status('');
    if(sessionUser&&sessionUser!==user?.uid)endSession();
    if(!user){
      location.replace(sessionUser ? '/' : '/#/sign-in');
      return;
    }
    if(sessionUser && sessionUser!==user.uid){location.reload();return;}
    sessionUser=user.uid;
    if(!user.emailVerified && new URL(location.href).searchParams.get('verify')==='1'){
      hideDesk();el('accountEmail').textContent=user.email||'';
      verify.hidden=false;account.hidden=false;el('verifyEmail').textContent=user.email;
      el('verificationActions').replaceChildren(button(labels['campaignAdmin.checkEmail'],async()=>{
        await reload(user);
        if(auth.currentUser!==user)return;
        if(!user.emailVerified){status(labels['campaignAdmin.unverified']);return;}
        await user.getIdToken(true);await show(user);
      }),button(labels['campaignAdmin.resend'],async()=>{
        await sendEmailVerification(user);
        if(auth.currentUser===user)status(labels['campaignShop.verificationSent']);
      }));
      return;
    }
    try{await callback(user,()=>visit===generation&&auth.currentUser===user);}catch(err){
      if(visit!==generation||user!==auth.currentUser)return;
      hideDesk();
      status(errorMessage(err));
      el('status').append(' ',button(labels['campaignShop.retryTranslation'],()=>location.reload()));
    }
  }
  const stop=onAuthStateChanged(auth,show);
  const token=onIdTokenChanged(auth,user=>{
    if(user&&user.uid===sessionUser&&user===auth.currentUser)recheck?.();
  });
  return ()=>{++generation;stop();token();};
}
export async function copyLink(path,message){const url=new URL(path,location.origin);await navigator.clipboard.writeText(url.href);status(message);}
