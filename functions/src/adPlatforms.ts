import {getAutomaticConnection} from './adConnections';
import {problem} from './campaignOffers';
import {baseUrl} from './campaignPayments';
import {mediaKey} from './mediaPricing';
import {activeProjectId} from './config';
import type {SecretManagerServiceClient} from '@google-cloud/secret-manager';

import type {MetaPlacement} from './adProvisionTypes';

export type Channel='meta'|'tiktok';
type AdAccount = {channel: Channel; accountId: string; token: string};
let client: SecretManagerServiceClient | undefined;

// Read credentials only for a specific advertising operation in the active project.
export async function loadAdAccount(channel: Channel): Promise<AdAccount> {
  const prefix = channel === 'meta' ? 'META_ADS' : 'TIKTOK_ADS';
  const project = activeProjectId();
  const read = async (name: string) => {
    if (process.env.FUNCTIONS_EMULATOR === 'true') return process.env[name]?.trim();
    const {SecretManagerServiceClient} = await import('@google-cloud/secret-manager');
    client ??= new SecretManagerServiceClient();
    const [version] = await client.accessSecretVersion({
      name: 'projects/' + project + '/secrets/' + name + '/versions/latest',
    });
    const data = version.payload?.data;
    return typeof data === 'string' ? Buffer.from(data,'base64').toString('utf8').trim() :
      data && Buffer.from(data).toString('utf8').trim();
  };
  try {
    const [accountId, token] = await Promise.all([read(prefix+'_ACCOUNT_ID'), read(prefix+'_ACCESS_TOKEN')]);
    if (accountId && token) return {channel, accountId, token};
  } catch (error) {
    const code = (error as {code?: number}).code;
    if (code !== 5 && code !== 7 && code !== 9) throw problem('Werbezugang momentan nicht abrufbar. Bitte erneut versuchen.');
  }
  throw problem((channel === 'meta' ? 'Meta' : 'TikTok') + ': Werbezugang für ' + project +
    ' fehlt oder ist für den Kampagnendienst nicht lesbar.');
}
async function request(url:URL, options:RequestInit) {
  const response=await fetch(url,{...options,signal:AbortSignal.timeout(15000)});
  if(!response.ok) throw problem('Ad platform HTTP '+response.status);
  const result=await response.json() as any;
  if(result.error||result.code && result.code!==0) throw problem('Ad platform rejected the request.');
  return result;
}
async function meta(token:string,path:string,query:Record<string,string>,write=false){
  const url=new URL('https://graph.facebook.com/v27.0/'+path);
  const params=new URLSearchParams(query);
  if(!write)url.search=params.toString();
  return request(url,{method:write?'POST':'GET',headers:{Authorization:'Bearer '+token},...(write&&{body:params})});
}
async function tiktok(token:string,path:string,data:Record<string,any>,write=false) {
  const url=new URL('https://business-api.tiktok.com/open_api/v1.3/'+path+'/');
  if(!write) for(const [k,v] of Object.entries(data))url.searchParams.set(k,typeof v==='string'?v:JSON.stringify(v));
  return (await request(url,{method:write?'POST':'GET',headers:{'Access-Token':token,'Content-Type':'application/json'},
    ...(write&&{body:JSON.stringify(data)})})).data;
}

export async function readAd({channel,accountId,token}:AdAccount,id:string) {
  if(!/^\d+$/.test(id)) throw problem('Invalid advertising campaign ID.');
  if(channel==='meta'){
    const account=accountId.replace(/^act_/,'');
    const [c,a]=await Promise.all([meta(token,id,{fields:'account_id,lifetime_budget,status'}),meta(token,'act_'+account,{fields:'currency'})]);
    if(c.account_id!==account || a.currency!=='EUR')throw problem('Meta account or currency mismatch.');
    return {budget:Number(c.lifetime_budget),state:c.status==='ACTIVE'?'active':c.status==='PAUSED'?'paused':'unavailable'};
  }
  const advertiser=accountId;
  const [a,r]=await Promise.all([tiktok(token,'advertiser/info',{advertiser_ids:[advertiser],fields:['advertiser_id','currency']}),
    tiktok(token,'campaign/get',{advertiser_id:advertiser,filtering:{campaign_ids:[id]}})]);
  const c=r.list?.find((x:any)=>x.campaign_id===id);
  if(!c || a.list?.find((x:any)=>x.advertiser_id===advertiser)?.currency!=='EUR')throw problem('TikTok account or currency mismatch.');
  return {budget:c.budget_mode==='BUDGET_MODE_TOTAL'?Math.round(Number(c.budget)*100):NaN,
    state:c.operation_status==='ENABLE'?'active':c.operation_status==='DISABLE'?'paused':'unavailable'};
}

export async function creativeVersion({channel,accountId,token}:AdAccount,id:string,offerId:string,automatic=false,placement?:MetaPlacement) {
  const expected=new URL('/promotion.html',baseUrl());
  const check=(s:unknown)=>{
    let url:URL;
    try{url=new URL(typeof s==='string'?s:'');}catch{throw problem('Missing campaign landing URL.');}
    if(url.origin!==expected.origin || url.pathname!==expected.pathname || url.searchParams.get('campaign')!==offerId)
      throw problem('The ad must link to the agreed landing page.');
  };
  const parts:string[]=[];
  if(channel==='meta'){
    let after:string|undefined;
    do{
      const r=await meta(token,id+'/ads',{fields:'id,creative{id,object_story_spec,asset_feed_spec}',limit:'100',...(after && {after})});
      for(const ad of r.data){
        const creative=ad.creative, spec=creative?.object_story_spec;
        const links=[spec?.link_data?.link,spec?.link_data?.call_to_action?.value?.link,spec?.video_data?.call_to_action?.value?.link,
          ...(spec?.link_data?.child_attachments??[]).map((entry:any)=>entry.link),
          ...(creative?.asset_feed_spec?.link_urls??[]).map((entry:any)=>entry.website_url)].filter(Boolean);
        if(!links.length||!creative?.id) throw problem('Meta website ad creative required.');
        links.forEach(check);parts.push(mediaKey([String(ad.id),String(creative.id)]));
      }
      after=r.paging?.next?r.paging?.cursors?.after:undefined;
    }while(after);
  }else{
    let page=1;
    for(;;){
      const r=await tiktok(token,'ad/get',{advertiser_id:accountId,filtering:{campaign_ids:[id]},
        fields:['ad_id','campaign_id','landing_page_url','video_id','image_ids','ad_text','call_to_action',...(automatic?['tiktok_item_id','identity_type','identity_id']:[])],page,page_size:100});
      for(const ad of r.list??[]){
        if(ad.campaign_id!==id)throw problem('Unexpected TikTok campaign.');
        check(ad.landing_page_url);parts.push(mediaKey([ad.ad_id,ad.landing_page_url,ad.video_id??'',...(ad.image_ids??[]),ad.ad_text??'',ad.call_to_action??'',...(automatic?[ad.tiktok_item_id??'',ad.identity_type??'',ad.identity_id??'']:[])]));
      }
      if(page>=Number(r.page_info?.total_page??1))break;
      page++;
    }
  }
  if(!parts.length)throw problem('Prepare ads on both platforms before inviting owners.');
  if(automatic){
    // A provider user can edit the ad set after one channel was prepared while
    // the other channel is still processing. Recheck its delivery window at booking.
    if(channel==='meta'){
      const r=await meta(token,id+'/adsets',{fields:'id,start_time,end_time,configured_status,targeting,dsa_payor,dsa_beneficiary',limit:'2'});
      const group=r.data?.[0];
      if(r.paging?.next||r.data?.length!==1||!group?.start_time||!group.end_time||group.configured_status!=='ACTIVE')
        throw problem('Die geplante Meta-Anzeigengruppe ist nicht verfügbar.');
      if(placement&&(group.targeting?.publisher_platforms?.length!==1||group.targeting.publisher_platforms[0]!==placement))
        throw problem('Die Meta-Platzierung weicht von der freigegebenen Budgetaufteilung ab.');
      parts.push(mediaKey([group.id,group.start_time,group.end_time,...(group.targeting?.geo_locations?.countries??[]).sort(),
        ...(group.targeting?.publisher_platforms??[]).sort(),...(group.targeting?.facebook_positions??[]).sort(),
        ...(group.targeting?.instagram_positions??[]).sort(),String(group.targeting?.age_min),group.dsa_payor??'',group.dsa_beneficiary??'']));
    }else{
      const r=await tiktok(token,'adgroup/get',{advertiser_id:accountId,filtering:{campaign_ids:[id]},page_size:2});
      const group=r.list?.[0];
      if(r.list?.length!==1||Number(r.page_info?.total_page)>1||!group?.schedule_start_time||!group.schedule_end_time||group.operation_status!=='ENABLE')
        throw problem('Die geplante TikTok-Anzeigengruppe ist nicht verfügbar.');
      parts.push(mediaKey([group.adgroup_id,group.schedule_start_time,group.schedule_end_time,group.schedule_type,
        group.budget_mode,String(group.budget),...(group.location_ids??[]).sort(),...(group.placements??[]).sort()]));
    }
  }
  return mediaKey(parts.sort());
}
export async function changeAdState({channel,accountId,token}:AdAccount,id:string,enable:boolean) {
  if(channel==='meta')await meta(token,id,{status:enable?'ACTIVE':'PAUSED'},true);
  else await tiktok(token,'campaign/status/update',{advertiser_id:accountId,campaign_ids:[id],operation_status:enable?'ENABLE':'DISABLE'},true);
}

export async function adMetrics(channel:Channel,id:string,start:number,end:number,revision?:string) {
  if(Date.now()<start)return {reach:0,spend:0};
  const {accountId,token}=revision?await getAutomaticConnection(channel,revision):await loadAdAccount(channel);
  const day=(n:number)=>new Date(n).toISOString().slice(0,10);
  let row;
  if(channel==='meta'){
    const r=await meta(token,id+'/insights',{fields:'reach,spend',date_preset:'maximum'});
    row=r.data?.[0];
  }else{
    const r=await tiktok(token,'report/integrated/get',{advertiser_id:accountId,report_type:'BASIC',
      data_level:'AUCTION_CAMPAIGN',dimensions:['campaign_id'],metrics:['reach','spend'],start_date:day(start),end_date:day(Math.min(end,Date.now())),
      filtering:[{field_name:'campaign_ids',filter_type:'IN',filter_value:JSON.stringify([id])}]});
    row=r.list?.find((s:any)=>s.dimensions?.campaign_id===id)?.metrics;
  }
  const reach=Number(row?.reach??0),spend=Math.round(Number(row?.spend??0)*100);
  if(!Number.isSafeInteger(reach)||!Number.isSafeInteger(spend))throw problem('Advertising metrics unavailable.');
  return {reach,spend};
}
