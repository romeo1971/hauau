import * as admin from 'firebase-admin';
import {FileMetadata} from '@google-cloud/storage';
import {HttpsError} from 'firebase-functions/v2/https';
import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {promises as fs} from 'node:fs';
import {join,extname} from 'node:path';
import {tmpdir} from 'node:os';
import {promisify} from 'node:util';
import ffmpeg from 'ffmpeg-static';
import sharp from 'sharp';
import {encode,probe} from './mediaOfferPreview';
import {MediaType} from './mediaPricing';

const neutralFormats = {audio:['flac','audio/flac'],video:['mp4','video/mp4'],
  image:['png','image/png'], document:['txt','text/plain; charset=utf-8']};
const previewFormats = {audio:['mp3','audio/mpeg'],video:['mp4','video/mp4'],
  image:['jpg','image/jpeg'],document:neutralFormats.document};

export interface GhostAsset {path:string;generation:string;crc32c:string;size:number;extension:string}
function asset(path:string,m:FileMetadata,extension:string):GhostAsset {
  if(!m.generation || !m.crc32c || !Number.isSafeInteger(Number(m.size)) || !Number(m.size))
    throw new HttpsError('failed-precondition','Unvollständige Mediendatei.');
  return {path,generation:String(m.generation),crc32c:m.crc32c,size:Number(m.size),extension};
}

// Only newly encoded bytes and explicitly selected headers leave the private source.
export async function stageGhostMedia(id:string,path:string,generation:string,type:MediaType,name:string,neutralText:string){
  const bucket=admin.storage().bucket(), source=bucket.file(path,{generation});
  const [metadata]=await source.getMetadata();
  const dir=await fs.mkdtemp(join(tmpdir(),'hauau-ghost-'));
  const prefix='ghostWhiteLabelAssets/'+id+'/'+randomUUID()+'/';
  const saved:string[]=[];
  const input=join(dir,'source'),neutral=join(dir,'neutral'),preview=join(dir,'preview');
  async function stage(local:string,slot:string,ext:string,mime:string) {
    const target=prefix+slot+'.'+ext;
    const [file]=await bucket.upload(local,{destination:target,preconditionOpts:{ifGenerationMatch:0},
      metadata:{contentType:mime,cacheControl:'private, no-store',contentDisposition:'attachment; filename="GHOST.'+ext+'"'}});
    saved.push(target);
    return asset(target,(await file.getMetadata())[0],ext);
  }
  try {
    await source.download({destination:input});
    if(type==='image'){
      await sharp(input,{animated:false}).rotate().png().toFile(neutral);
      await sharp(neutral).resize({width:480,height:480,fit:'inside',withoutEnlargement:true}).blur(6).jpeg().toFile(preview);
    }else if(type==='document'){
      let content=neutralText.trim();
      if(!content) {
        if(!/\.txt$/i.test(name)&&metadata.contentType?.split(';')[0]!=='text/plain')throw new HttpsError('failed-precondition','Für dieses Dokument ist eine anonyme Textfassung erforderlich.');
        try {content=new TextDecoder('utf-8',{fatal:true}).decode(await fs.readFile(input)).trim();}
        catch {throw new HttpsError('failed-precondition','Für dieses Dokument ist eine anonyme Textfassung erforderlich.');}
      }
      if(!content||/[\x00-\x08\x0b\x0e-\x1f]|(?:https?:\/\/|www\.|%PDF-|<html)/i.test(content))
        throw new HttpsError('failed-precondition','Anonyme Textfassung prüfen.');
      await fs.writeFile(neutral,content);
      await fs.writeFile(preview,Array.from(content).slice(0,Math.max(1,Math.min(240,Math.ceil(content.length*.15)))).join(''));
    }else{
      if(!ffmpeg)throw new HttpsError('unavailable','Media encoder unavailable.');
      const {args}=await probe(input,type,true);
      const codec=type==='audio'?['-map','0:a:0','-vn','-c:a','flac','-f','flac']:
        ['-map','0:V:0','-map','0:a:0?','-c:v','libx264','-preset','veryfast','-bsf:v','filter_units=remove_types=6','-c:a','aac','-movflags','+faststart','-f','mp4'];
      await promisify(execFile)(ffmpeg,[...args,'-loglevel','error',...codec,'-map_metadata','-1','-map_metadata:s','-1','-map_chapters','-1','-sn','-dn','-threads','2','-y',neutral],{timeout:360000});
      await encode(neutral,preview,type);
    }
    const [ext,mime]=neutralFormats[type],[sampleExt,sampleMime]=previewFormats[type];
    const neutralAsset=await stage(neutral,'neutral',ext,mime);
    const previewAsset=await stage(preview,'preview',sampleExt,sampleMime);
    const suffix=extname(name).slice(1).toLowerCase();
    const official=await stage(input,'official',/^[a-z0-9]{1,10}$/.test(suffix)?suffix:'bin',String(metadata.contentType||'application/octet-stream'));
    return {neutral:neutralAsset,preview:previewAsset,official};
  }catch(error){
    await Promise.allSettled(saved.map(p=>bucket.file(p).delete()));
    throw error;
  }finally{await fs.rm(dir,{recursive:true,force:true});}
}

export async function ghostSampleUrl(file:GhostAsset) {
  const object=admin.storage().bucket().file(file.path,{generation:file.generation});
  const emulator=process.env.FIREBASE_STORAGE_EMULATOR_HOST;
  if(emulator){
    const [headers]=await object.getMetadata();
    let token=String(headers.metadata?.firebaseStorageDownloadTokens??'').split(',')[0];
    if(!token){token=randomUUID();await object.setMetadata({metadata:{firebaseStorageDownloadTokens:token}});}
    return 'http://'+emulator+'/v0/b/'+object.bucket.name+'/o/'+encodeURIComponent(file.path)+'?alt=media&token='+encodeURIComponent(token);
  }
  const [url]=await object.getSignedUrl({version:'v4',action:'read',expires:Date.now()+5*60000,
    responseDisposition:'inline; filename="GHOST.'+file.extension+'"',queryParams:{generation:file.generation}});
  return url;
}

