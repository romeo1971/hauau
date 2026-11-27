import {HttpsError} from 'firebase-functions/v2/https';
import type {VerifiedAdConfig} from './adConnections';

type Channel='meta' | 'tiktok';
type Params=Record<string, string | number | string[]>;
type Get=(path:string,params:Params)=>Promise<any>;
const failed=(message:string)=>new HttpsError('failed-precondition',message);
function field(raw:unknown, name:string, pattern:RegExp) {
  if (typeof raw!=='string' || !pattern.test(raw.trim())) throw new HttpsError('invalid-argument',name+' prüfen.');
  return raw.trim();
}
const digits=/^\d{1,32}$/;
function timezone(raw:unknown) {
  if (typeof raw==='string' && raw) {
    try {new Intl.DateTimeFormat('en',{timeZone:raw});return raw;} catch { /* Invalid provider time zone. */ }
  }
  throw failed('Das Werbekonto meldet keine unterstützte Zeitzone.');
}
function platformReader(channel:Channel,token:string):Get {
  return async(path,params)=>{
    const url=new URL(channel==='meta'?'https://graph.facebook.com/v27.0/'+path:
      'https://business-api.tiktok.com/open_api/v1.3/'+path+'/');
    for (const [key,value] of Object.entries(params)) url.searchParams.set(key, Array.isArray(value)?JSON.stringify(value):String(value));
    try {
      const headers:Record<string,string>=channel==='meta'?{Authorization:'Bearer '+token}:{'Access-Token':token};
      const response=await fetch(url,{headers,redirect:'error',signal:AbortSignal.timeout(15000)});
      if (response.ok) {
        const result=await response.json() as any;
        if (channel==='meta' && !result.error) return result;
        if (channel==='tiktok' && result.code===0) return result.data;
      }
    } catch { /* Provider errors and OAuth parameters must not reach clients or logs. */ }
    throw failed((channel==='meta'?'Meta':'TikTok')+' konnte den Zugriff nicht bestätigen. Prüfe Zugang, Kontokennung und Berechtigungen.');
  };
}
async function hasInstagram(get:Get,account:string,instagramId:string) {
  let after:string|undefined;
  const seen=new Set<string>();
  do {
    const row=await get('act_'+account+'/instagram_accounts',{fields:'id',limit:100,...(after && {after})});
    if (row.data?.some((x:any)=>x.id===instagramId)) return true;
    after=row.paging?.next && row.paging?.cursors?.after;
    if (after && seen.has(after)) break;
    if (after) seen.add(after);
  } while(after);
  return false;
}

async function metaConfig(input:Record<string,unknown>,accountId:string,countries:string[],get:Get) {
  const pageId=field(input.pageId,'Facebook-Seiten-ID',digits), instagramId=field(input.instagramId,'Instagram-Konto-ID',digits);
  const beneficiary=field(input.beneficiary,'Begünstigter',/^[^\x00-\x1f]{1,100}$/), payor=field(input.payor,'Zahlender',/^[^\x00-\x1f]{1,100}$/);
  const [account,permissions,page,instagram]=await Promise.all([
    get('act_'+accountId,{fields:'account_id,name,currency,timezone_name,account_status,user_tasks'}),
    get('me/permissions',{}),get(pageId,{fields:'id,instagram_business_account{id}'}),hasInstagram(get,accountId,instagramId),
  ]);
  if (account.account_id!==accountId || account.currency!=='EUR' || account.account_status!==1)
    throw failed('Für Meta ist ein aktives Werbekonto in EUR erforderlich.');
  if (!account.user_tasks?.some((t:unknown)=>t==='ADVERTISE'||t==='MANAGE') ||
      !permissions.data?.some((p:any)=>p.permission==='ads_management' && p.status==='granted'))
    throw failed('Der Meta-Zugang benötigt ads_management und die Berechtigung zum Schalten von Anzeigen für dieses Konto.');
  if (page.id!==pageId || page.instagram_business_account?.id!==instagramId || !instagram)
    throw failed('Facebook-Seite, professionelles Instagram-Konto und Werbekonto sind nicht miteinander verbunden.');
  const names=new Intl.DisplayNames(['en'],{type:'region'});
  await Promise.all(countries.map(async country=>{
    const result=await get('search',{type:'adgeolocation',location_types:['country'],q:names.of(country) || country});
    if (!result.data?.some((r:any)=>r.type==='country' && r.country_code===country))
      throw failed('Das Meta-Werbekonto unterstützt das gewählte Zielland nicht.');
  }));
  const config:VerifiedAdConfig={channel:'meta',accountId,pageId,instagramId,beneficiary,payor,countries,timezone:timezone(account.timezone_name)};
  return {config,accountName:String(account.name || accountId)};
}

async function tiktokConfig(input:Record<string,unknown>,accountId:string,countries:string[],get:Get) {
  const identityId=field(input.identityId,'TikTok-Identitäts-ID',/^[A-Za-z0-9_-]{1,128}$/);
  const identityType=input.identityType;
  if (identityType!=='TT_USER' && identityType!=='BC_AUTH_TT') throw new HttpsError('invalid-argument','TikTok-Identitätstyp auswählen.');
  const identityAuthorizedBcId=identityType==='BC_AUTH_TT'? field(input.identityAuthorizedBcId,'Business-Center-ID',digits):undefined;
  const appId=field(input.appId,'TikTok-App-ID',digits), appSecret=field(input.appSecret,'TikTok-App-Secret',/^\S{1,512}$/);
  const [grants,accounts,geo]=await Promise.all([
    get('oauth2/advertiser/get',{app_id:appId,secret:appSecret}),
    get('advertiser/info',{advertiser_ids:[accountId],fields:['advertiser_id','name','currency','timezone','status']}),
    get('tool/region',{advertiser_id:accountId,placements:['PLACEMENT_TIKTOK'],objective_type:'TRAFFIC',level_range:'TO_COUNTRY'}),
    get('campaign/get',{advertiser_id:accountId,page_size:1}),
  ]);
  if (!grants.list?.some((g:any)=>g.advertiser_id===accountId)) throw failed('TikTok hat dieser App die Verwaltung dieses Werbekontos nicht freigegeben.');
  const account=accounts.list?.find((a:any)=>a.advertiser_id===accountId);
  if (account?.currency!=='EUR'||account.status!=='STATUS_ENABLE') throw failed('Für TikTok ist ein aktives Werbekonto in EUR erforderlich.');
  let identity;
  for (let page=1;;page++) {
    const r=await get('identity/get',{advertiser_id:accountId,identity_type:identityType,...(identityAuthorizedBcId&&{identity_authorized_bc_id:identityAuthorizedBcId}),page,page_size:100});
    identity=r.identity_list?.find((i:any)=>i.identity_id===identityId && i.identity_type===identityType &&
      (!identityAuthorizedBcId || i.identity_authorized_bc_id===identityAuthorizedBcId));
    if (identity || page>=Number(r.page_info?.total_page ?? 1)) break;
  }
  if (!identity || identity.available_status!=='AVAILABLE' || identity.can_push_video!==true || identity.is_gpppa===true)
    throw failed('Die TikTok-Identität muss für Videoanzeigen freigegeben und mit dem Werbekonto verbunden sein.');
  const names=new Intl.DisplayNames(['en'],{type:'region'});
  const locationIds=countries.map(country=>{
    const region=geo.region_info?.find((r:any)=>r.level==='COUNTRY' && (
      typeof r.region_code==='string' && r.region_code.toUpperCase()===country || r.name===names.of(country)));
    if (typeof region?.location_id!=='string' || !digits.test(region.location_id)) throw failed('Das TikTok-Werbekonto unterstützt das gewählte Zielland nicht.');
    return region.location_id as string;
  });
  const config:VerifiedAdConfig={channel:'tiktok',accountId,identityId,identityType,...(identityAuthorizedBcId && {identityAuthorizedBcId}),countries,locationIds,timezone:timezone(account.timezone)};
  return {config,accountName:String(account.name || accountId)};
}
export async function verifyAdConnection(channel:Channel,input:Record<string,unknown>,token:string,get:Get=platformReader(channel,token)) {
  const accountId=field(typeof input.accountId==='string' && channel==='meta'?input.accountId.replace(/^act_/,''):input.accountId,'Werbekonto-ID',digits);
  const regions=input.countries;
  if (!Array.isArray(regions) || regions.length===0 || regions.length>10) throw new HttpsError('invalid-argument','Ein bis zehn Zielländer auswählen.');
  const countries=[...new Set(regions.map(r=>field(r,'ISO-Ländercode',/^[A-Za-z]{2}$/).toUpperCase()))].sort();
  return channel==='meta'?metaConfig(input,accountId,countries,get):tiktokConfig(input,accountId,countries,get);
}
