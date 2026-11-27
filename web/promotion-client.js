import {initializeApp} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';
import {getAuth,onAuthStateChanged,createUserWithEmailAndPassword,sendEmailVerification,reload,signInWithEmailAndPassword,GoogleAuthProvider,signInWithPopup,signOut} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
import {getFirestore,doc,onSnapshot} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';
import {getFunctions,httpsCallable} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-functions.js';

let options;
try {
  const response=await fetch('/__/firebase/init.json');
  if(response.ok)options=await response.json();
}catch{}
if(!options && ['localhost','127.0.0.1','[::1]'].includes(location.hostname)){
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
export const invoke=async(name,input)=>(await httpsCallable(functions,name,{timeout:240000})(input)).data;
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
export function login(callback,{adminEntry=false}={}){
  const f=el('signin'), submit=f.querySelector('[type=submit]');
  let registering=false, submitting=false;
  const verificationRequests=new Map();
  function sendVerification(user){
    if(!verificationRequests.has(user.uid)){
      const request=sendEmailVerification(user).then(()=>{
        if(auth.currentUser?.uid===user.uid)status('Bestätigungsmail gesendet.');
      }).finally(()=>verificationRequests.delete(user.uid));
      verificationRequests.set(user.uid,request);
    }
    return verificationRequests.get(user.uid);
  }
  const google=new GoogleAuthProvider();
  if(adminEntry){
    google.setCustomParameters({prompt:'select_account'});
    const toggle=button('Konto registrieren',()=>{
      registering=!registering;
      f.querySelector('h2').textContent=registering?'Hauau-Konto registrieren':'Anmelden';
      submit.textContent=registering?'Registrieren':'Anmelden';
      toggle.textContent=registering?'Zur Anmeldung':'Konto registrieren';
      f.password.autocomplete=registering?'new-password':'current-password';
      f.password.value='';f.email.focus();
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
      status(err.code==='auth/email-already-in-use'?'Für diese E-Mail gibt es bereits ein Konto. Wähle „Zur Anmeldung“ oder melde dich mit Google an.':err.message);
    }finally{submitting=false;f.inert=false;}
  };
  f.append(button('Mit Google anmelden',()=>signInWithPopup(auth,google)));
  el('account').append(button('Abmelden',()=>signOut(auth)));

  async function show(user){
    if(user!==auth.currentUser)return;
    f.hidden=!!user;el('account').hidden=!user;status('');
    if(adminEntry){
      el('accountEmail').textContent=user?.email||'';
      const verify=el('verifyAdmin');
      verify.hidden=!user||user.emailVerified;
      if(!verify.hidden){
        el('desk').hidden=true;
        el('verifyEmail').textContent=user.email;
        el('verificationActions').replaceChildren(button('Bestätigung prüfen',async()=>{
          await reload(user);
          if(user!==auth.currentUser)return;
          if(!user.emailVerified){status('Die E-Mail-Adresse ist noch unbestätigt.');return;}
          await user.getIdToken(true);await show(user);
        }),button('Bestätigungsmail erneut senden',async()=>{
          await sendVerification(user);
        }));return;
      }
    }
    try{await callback(user);}catch(err){if(user===auth.currentUser)status(err.message);}
  }
  return onAuthStateChanged(auth,show);
}
export async function copyLink(path){const url=new URL(path,location.origin);await navigator.clipboard.writeText(url.href);status('Link kopiert.');}
