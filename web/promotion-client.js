import {initializeApp} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';
import {getAuth,onAuthStateChanged,onIdTokenChanged,createUserWithEmailAndPassword,sendEmailVerification,reload,signInWithEmailAndPassword,GoogleAuthProvider,signInWithPopup,signOut} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
import {getFirestore,doc,onSnapshot} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';
import {getFunctions,httpsCallable} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-functions.js';

let options;
const local = ['localhost','127.0.0.1','[::1]'].includes(location.hostname);
const localFrame = local && window.frameElement?.getAttribute('data-hauau-firebase');
if (localFrame) options = JSON.parse(localFrame);
if (!options) try {
  const response=await fetch('/__/firebase/init.json');
  if(response.ok)options=await response.json();
}catch{}
if(!options && local){
  options={apiKey:'AIzaSyAeRdAKnkLN4P_O3ahbHEUz1Z6QPa51ZPU',appId:'1:198085957474:web:4e496bdac31e4a5f9ffe3b',projectId:'hauau-dev',authDomain:'hauau-dev.firebaseapp.com'};
}
if(!options||!['hauau-prod','hauau-dev'].includes(options.projectId))throw Error('Firebase-Konfiguration fehlt.');
const app=initializeApp(options), auth=getAuth(app), functions=getFunctions(app,'us-central1');
export function watchMediaReceipt(uid,id,onPaid,onError){
  return onSnapshot(doc(getFirestore(app),'users',uid,'transactions',id),snap=>{
    const row=snap.data();
    if(row?.stripeSessionId===id && row.type==='media_purchase' && row.status==='completed')onPaid();
  },onError);
}
export const call=async(action,input={})=>(await httpsCallable(functions,'promotionAction')({action,...input})).data;
export const invoke=async(name,input,timeout=240000)=>(await httpsCallable(functions,name,{timeout})(input)).data;
export const el=id=>document.getElementById(id);
export const node=(tag,text)=>{const item=document.createElement(tag);if(text!=null)item.textContent=text;return item;};
export const money=cents=>new Intl.NumberFormat('de-DE',{style:'currency',currency:'EUR'}).format(cents/100);
export const status=text=>{el('status').textContent=text||'';};
export function button(label,run){
  const b=node('button',label);b.type='button';
  b.onclick=async()=>{if(b.disabled)return;b.disabled=true;status('');try{await run(b);}catch(e){status(e.message);}finally{b.disabled=false;}};
  return b;
}
export function actionLink(label,href){
  const a=node('a',label);a.href=href;return a;
}
export async function campaignReport(id,paid) {
  const [report,platforms]=await Promise.all([call('report',{id}),paid?invoke('paidPromotion',{id,action:'metrics'}):null]);
  const rows=Object.entries(report.owners).map(([owner,v])=>owner+' · '+v.visits+' Produktbesuche · '+v.sales+' Verkäufe');
  if(platforms)for(const [channel,m] of Object.entries(platforms))
    rows.push(channel+' · '+(m?m.reach+' erreichte Konten · '+money(m.spend)+' ausgegeben':'Plattformdaten noch nicht verfügbar'));
  return rows.join('\n');
}
export function login(callback,{registration=false,labels=null,allowSignOut=true}={}){
  const f=el('signin'), submit=f.querySelector('[type=submit]');
  let registering=false, submitting=false;
  const t=(key,fallback)=>labels?.['campaignShop.'+key]||fallback;
  let toggle;
  const verificationRequests=new Map();
  function sendVerification(user){
    if(!verificationRequests.has(user.uid)){
      const request=sendEmailVerification(user).then(()=>{
        if(auth.currentUser?.uid===user.uid)status(t('verificationSent','Bestätigungsmail gesendet.'));
      }).finally(()=>verificationRequests.delete(user.uid));
      verificationRequests.set(user.uid,request);
    }
    return verificationRequests.get(user.uid);
  }
  const google=new GoogleAuthProvider();
  if(registration){
    google.setCustomParameters({prompt:'select_account'});
    toggle=button('Konto registrieren',()=>{
      registering=!registering;
      f.querySelector('h2').textContent=registering?'hauau-Konto registrieren':'Anmelden';
      submit.textContent=registering?'Registrieren':'Anmelden';
      toggle.textContent=registering?'Zur Anmeldung':'Konto registrieren';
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
      status(err.code==='auth/email-already-in-use'?(labels?.['auth.errorEmailInUse']||'Für diese E-Mail gibt es bereits ein Konto. Wähle „Zur Anmeldung“ oder melde dich mit Google an.'):err.message);
    }finally{submitting=false;f.inert=false;}
  };
  const googleButton=button('Mit Google anmelden',()=>signInWithPopup(auth,google)),signout=allowSignOut?button('Abmelden',()=>signOut(auth)):null;
  f.append(googleButton);if(signout)el('account').append(signout);
  if(labels)f.refreshLanguage=()=>{
    f.querySelector('h2').textContent=registering?t('createAccount','hauau-Konto registrieren'):t('signIn','Anmelden');
    submit.textContent=registering?t('register','Registrieren'):t('signIn','Anmelden');
    if(toggle)toggle.textContent=registering?t('backToSignIn','Zur Anmeldung'):t('registerAccount','Konto registrieren');
    f.email.parentNode.firstChild.nodeValue=t('email','E-Mail');f.password.parentNode.firstChild.nodeValue=t('password','Passwort');
    googleButton.textContent=t('googleSignIn','Mit Google anmelden');if(signout)signout.textContent=t('signOut','Abmelden');
  };

  let generation=0;
  async function show(session){
    if(session!==auth.currentUser)return;
    const visit=++generation,current=()=>visit===generation&&session===auth.currentUser;
    const user=registration&&session?.isAnonymous?null:session;
    f.hidden=!!user;el('account').hidden=!user;status('');
    try{await callback(user,current);}catch(err){if(current())status(err.message);}
  }
  return onAuthStateChanged(auth,show);
}
export function adminSession(callback,labels,endSession,recheck){
  const account=el('account'),verify=el('verifyAdmin');
  account.append(button(labels['campaignShop.signOut']||'Abmelden',()=>signOut(auth)));
  let sessionUser,generation=0;
  async function show(user){
    if(user!==auth.currentUser)return;
    const visit=++generation;
    el('desk').hidden=true;el('menuToggle').hidden=true;el('adminLabel').hidden=true;
    document.title='hauau';verify.hidden=true;account.hidden=true;status('');
    if(sessionUser&&sessionUser!==user?.uid)endSession();
    if(!user){
      location.replace(sessionUser ? '/' : '/#/sign-in');
      return;
    }
    if(sessionUser && sessionUser!==user.uid){location.reload();return;}
    sessionUser=user.uid;
    el('accountEmail').textContent=user.email||'';
    if(!user.emailVerified && new URL(location.href).searchParams.get('verify')==='1'){
      verify.hidden=false;account.hidden=false;el('verifyEmail').textContent=user.email;
      el('verificationActions').replaceChildren(button('Bestätigung prüfen',async()=>{
        await reload(user);
        if(auth.currentUser!==user)return;
        if(!user.emailVerified){status('Die E-Mail-Adresse ist noch unbestätigt.');return;}
        await user.getIdToken(true);await show(user);
      }),button('Bestätigungsmail erneut senden',async()=>{
        await sendEmailVerification(user);
        if(auth.currentUser===user)status('Bestätigungsmail gesendet.');
      }));
      return;
    }
    try{await callback(user,()=>visit===generation&&auth.currentUser===user);}catch(err){
      if(visit!==generation||user!==auth.currentUser)return;
      status(err.message);
      el('status').append(' ',button(labels['campaignShop.retryTranslation']||'Erneut versuchen',()=>location.reload()));
    }
  }
  const stop=onAuthStateChanged(auth,show);
  const token=onIdTokenChanged(auth,user=>{
    if(user&&user.uid===sessionUser&&user===auth.currentUser)recheck?.();
  });
  return ()=>{++generation;stop();token();};
}
export async function copyLink(path,message='Link kopiert.'){const url=new URL(path,location.origin);await navigator.clipboard.writeText(url.href);status(message);}
