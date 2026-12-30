import * as admin from 'firebase-admin';
import {execFile} from 'node:child_process';
import {promises as fs} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';
import ffmpeg from 'ffmpeg-static';
import sharp from 'sharp';
import {AdAsset} from './adProvisionTypes';
import {problem} from './campaignOffers';
import {Candidate} from './campaignSeats';
import {MediaOffer,mediaKey} from './mediaPricing';
import {preparedOfferPreview} from './mediaOfferPreview';
import {sourcePath} from './mediaMoment';
import {profileForViewer} from './profileStorageTier';

const exec = promisify(execFile);
const width = 720, height = 1280;
const escapeText = (value:string) => value.replace(/[<>&"']/g, c => ({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&apos;'}[c]!));
const shorten = (value:string, length:number) => Array.from(value).length <= length ? value : Array.from(value).slice(0,length-1).join('')+'…';

async function ownedCover(offer:MediaOffer,item:Candidate) {
  const bucket = admin.storage().bucket();
  for (const url of [offer.thumbUrl,item.picture]) {
    if (!url || url===offer.mediaUrl) continue;
    if(url===item.picture){
      const current=await profileForViewer(offer.avatar);
      if(url!==(current.avatarImageUrl || current.imageUrls?.[0]))continue;
    }
    const path=sourcePath(offer,url);
    if (!path || path===sourcePath(offer,offer.mediaUrl)) continue;
    const file=bucket.file(path);
    let meta;
    try { [meta]=await file.getMetadata(); }
    catch(error){ if(Number((error as {code?:number}).code)===404)continue; throw error; }
    if(meta.generation && meta.contentType?.startsWith('image/') && Number(meta.size)<=12*1024*1024)
      return bucket.file(path,{generation:meta.generation});
  }
  return undefined;
}

function titleCard(owner:string,title:string,accent:string) {
  const color=/^#[a-f\d]{6}$/i.test(accent)?accent:'#ea43aa';
  const words=shorten(title,68).match(/.{1,23}(?:\s|$)|.{1,23}/gu) || [];
  const lines=words.slice(0,3).map((s,i)=>'<text x="52" y="'+(943+i*58)+'" fill="white" font-size="49">'+escapeText(s.trim())+'</text>').join('');
  return Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="720" height="1280" font-family="sans-serif">'+
    '<rect width="720" height="1280" fill="#141219"/><rect x="0" y="102" width="720" height="668" fill="'+color+'"/>'+
    '<text x="52" y="72" font-size="40" font-weight="bold" fill="white">hauau</text>'+
    '<text x="52" y="852" font-size="34" fill="'+color+'">'+escapeText(shorten(owner,31))+'</text>'+lines+
    '<text x="52" y="1160" font-size="32" fill="white">Auf hauau entdecken</text></svg>');
}

// Both advertising platforms receive the same short vertical edition of the approved preview.
// The signed download link to a purchased original never leaves Hauau.
export async function renderAdVideo(dir:string,card:Buffer,preview:string|undefined,type:MediaOffer['mediaType']) {
  if(!ffmpeg)throw problem('Videoencoder für Anzeigen nicht verfügbar.');
  const cardPath=join(dir,'card.jpg'), output=join(dir,'clip.mp4');
  await fs.writeFile(cardPath,card);
  const args=['-hide_banner','-loglevel','error','-nostdin','-y','-filter_complex_threads','1','-loop','1','-framerate','25','-i',cardPath];
  const motion=type==='video' && !!preview, sound=type==='audio' && !!preview;
  if(motion || sound)args.push('-protocol_whitelist','file,pipe','-i',preview!);
  if(motion){
    // Hauau video previews can legitimately be silent. Both ad exports include AAC.
    const probe=await exec(ffmpeg,['-hide_banner','-protocol_whitelist','file,pipe','-i',preview!])
      .catch((error:{stderr?:string})=>({stderr:error.stderr??''}));
    const hasAudio=/Stream #[^\n]*: Audio:/.test(probe.stderr);
    if(!hasAudio)args.push('-f','lavfi','-i','anullsrc=r=44100:cl=stereo');
    args.push('-filter_complex','[1:v]fps=25,scale=720:668:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=720:668:(ow-iw)/2:(oh-ih)/2,tpad=stop_mode=clone:stop_duration=8[clip];[0:v][clip]overlay=0:102[v]','-map','[v]','-map',hasAudio?'1:a:0':'2:a:0');
  }else{
    if(!sound)args.push('-f','lavfi','-i','anullsrc=r=44100:cl=stereo');
    args.push('-map','0:v','-map','1:a:0');
  }
  args.push('-t','8','-af','apad','-c:a','aac','-b:a','96k','-c:v','libx264','-threads','2','-preset','veryfast','-crf','24','-pix_fmt','yuv420p','-map_metadata','-1','-movflags','+faststart',output);
  const options={timeout:90000,maxBuffer:262144};
  await exec(ffmpeg,args,options);
  if(motion)await exec(ffmpeg,['-hide_banner','-loglevel','error','-y','-i',output,'-frames:v','1',cardPath],options);
  return {cover:await fs.readFile(cardPath),video:await fs.readFile(output)};
}

export async function adAsset(campaignId:string,item:Candidate,offer:MediaOffer,color:string,recheck:()=>Promise<MediaOffer>):Promise<AdAsset>{
  const preview=offer.mediaType==='document'||!await permitsMusicSample(offer)?null:await preparedOfferPreview(offer,recheck);
  const poster=offer.mediaType==='video'||offer.mediaType==='image'?undefined:await ownedCover(offer,item);
  const key=mediaKey(['ad-v1',item.version,preview?.version??'',poster?.name??'',String(poster?.generation??''),color,item.owner,item.name]);
  const bucket=admin.storage().bucket(),cache=bucket.file('campaignAdRenditions/'+campaignId+'/'+key+'/clip.mp4');
  const jacket=bucket.file('campaignAdRenditions/'+campaignId+'/'+key+'/cover.jpg');
  const info={key,title:item.name,owner:item.owner};
  if((await cache.exists())[0]&&(await jacket.exists())[0]){
    const [[video],[coverBytes]]=await Promise.all([cache.download(),jacket.download()]);
    return {...info,video,cover:coverBytes};
  }
  const dir=await fs.mkdtemp(join(tmpdir(),'hauau-ad-'));
  try{
    const input=join(dir,'preview');
    if(preview)await bucket.file(preview.cache.name,{generation:preview.metadata.generation}).download({destination:input});
    const base=sharp(titleCard(item.owner,item.name,color));
    const photo=offer.mediaType==='image'&&preview?input:poster?(await poster.download())[0]:undefined;
    if(photo){
      const resized=await sharp(photo,{limitInputPixels:50_000_000,pages:1}).rotate().resize(width,668,{fit:'contain',background:'#141219'}).jpeg().toBuffer();
      base.composite([{input:resized,top:102,left:0}]);
    }
    const card=await base.resize(width,height).jpeg({quality:85}).toBuffer();
    const bytes=await renderAdVideo(dir,card,preview?input:undefined,offer.mediaType);
    await admin.firestore().doc('campaignAdJobs/'+campaignId).update({renditionsStored:true});
    await Promise.all([cache.save(bytes.video,{metadata:{contentType:'video/mp4',cacheControl:'private'}}),
      jacket.save(bytes.cover,{metadata:{contentType:'image/jpeg',cacheControl:'private'}})]);
    return {...info,...bytes};
  }finally{await fs.rm(dir,{recursive:true,force:true});}
}

export async function releaseAdAssets(campaignId:string){
  const prefix='campaignAdRenditions/'+campaignId+'/';
  const [files]=await admin.storage().bucket().getFiles({prefix});
  await Promise.all(files.filter(file=>/^[0-9a-f]{64}\/(clip\.mp4|cover\.jpg)$/.test(file.name.slice(prefix.length)))
    .map(file=>file.delete({ignoreNotFound:true})));
}
import {permitsMusicSample} from './mediaMusicLicense';
