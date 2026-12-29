// The same controls serve the one-use reload view and the authorized form.
// This module has no account, network or payment dependencies.
export const formKey='hauau.campaignForm.v1';
export function applicationView(labels,styles,choice={}){
  const t=k=>labels['offer.'+k];
  const make=(tag,text)=>{
    const el=document.createElement(tag);if(text!=null)el.textContent=text;return el;
  };
  const section=make('section'),edit=make('a',labels['creatorLanding.heading']);
  const toggle=make('button',t('suggest')),content=make('div');
  edit.href='/creator-landing.html';toggle.type='button';
  section.append(edit,make('h2',t('request')),toggle,content);
  const artist=make('select'),media=make('select'),style=make('select');
  const history=make('div'),submitted=make('div'),send=make('button',t('send'));
  send.type='button';send.disabled=true;
  const field=(title,input)=>{const label=make('label',title);label.append(input);return label;};
  artist.add(new Option(choice.owner||labels['creatorAd.loading'],choice.avatarId||''));
  media.add(new Option(choice.name||t('chooseMedia'),''));
  style.add(new Option(t('chooseGenre'),''));
  for(const id of styles)style.add(new Option(labels['genre.'+id],id));
  style.value=choice.genre||'';
  artist.disabled=media.disabled=true;
  content.hidden=!choice.open;
  // Include collapsed margins at the end of the pending request list.
  if(choice.open&&choice.sectionHeight>0)section.style.minHeight=choice.sectionHeight+'px';
  content.append(make('p',t('info')),field(labels['creatorLanding.avatar'],artist),
    field(t('media'),media),history,field(t('genre'),style),send,submitted);
  return {section,edit,toggle,content,artist,media,style,history,send,submitted};
}

// Called only on a same-tab reload of the generic campaign list.
export function startApplications(saved,host){
  const {labels,styles,choice,login,route}=saved;
  const valid=()=>{
    const viewer=window.hauauAvatarViewer?.();
    return location.hash===route&&window.startupMemberLogin()===login&&
      (viewer===undefined||viewer===login)&&navigator.onLine;
  };
  if(!valid()||!Array.isArray(styles)||!labels||!choice)return;
  const main=host.querySelector('main'),box=document.createElement('div');
  const view=applicationView(labels,styles,choice);
  box.id='offer-start';box.append(view.section);
  if(saved.empty){
    const empty=document.createElement('p');empty.textContent=labels['offer.empty'];box.append(empty);
  }
  const footer=document.createElement('footer');footer.className='campaign-footer';
  for(const key of ['imprint','terms','privacy']){
    const link=document.createElement('a');link.textContent=labels['campaignShop.'+key];
    link.href='/#/legal-'+key;link.target='_blank';link.rel='noopener';footer.append(link);
  }
  box.append(footer);main.append(box);
  main.querySelector('strong').textContent=labels['campaign.offers'];
  main.scrollTop=saved.scroll;
  view.toggle.onclick=()=>{
    view.content.hidden=!view.content.hidden;choice.open=!view.content.hidden;
    view.section.style.minHeight='';
  };
  view.style.onchange=()=>{choice.genre=view.style.value;};
  view.edit.onclick=event=>{
    if(event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
    event.preventDefault();saved.edit=true;
  };
  let leaving;
  const depart=event=>{leaving=event;};
  const keep=()=>{
    if(!box.isConnected||!valid())return;
    saved.departed=Date.now();
    saved.scroll=box.ownerDocument===document?main.scrollTop:box.ownerDocument.defaultView.scrollY;
    try{sessionStorage.setItem(formKey,JSON.stringify(saved));}catch{}
  };
  function finish({failed=false}={}){
    if(failed&&leaving&&!leaving.defaultPrevented)return;
    window.removeEventListener('beforeunload',depart);
    window.removeEventListener('hauau-avatar-viewer',changed);
    box.remove();
    window.removeEventListener('pagehide',keep);
    window.removeEventListener('hashchange',finish);
    window.removeEventListener('storage',changed);
    window.removeEventListener('offline',finish);
    delete window.hauauOfferStart;
  }
  function changed(){if(!valid())finish();}
  window.hauauOfferStart={login,saved,box,finish,valid};
  window.addEventListener('beforeunload',depart);
  window.addEventListener('hauau-avatar-viewer',changed);
  window.addEventListener('pagehide',keep);
  window.addEventListener('hashchange',finish);
  window.addEventListener('storage',changed);
  window.addEventListener('offline',finish);
}

const boot=document.getElementById('offer-start-module');
if(boot?.offerStart){
  const show=()=>{boot.offerStart(startApplications);boot.remove();};
  if(document.readyState==='loading')document.addEventListener('readystatechange',show,{once:true});
  else show();
}
