import {createCipheriv, randomBytes} from 'node:crypto';
import type {SecretManagerServiceClient} from '@google-cloud/secret-manager';
import type {File} from '@google-cloud/storage';
import {activeProjectId} from './config';

type Settings = {project:string; origin:string; key:Buffer};
type Kind = 'image' | 'video' | 'audio';
let client:SecretManagerServiceClient|undefined;
let settings:Promise<Settings|null>|undefined;
let nextRead = 0;

// The same build can run before R2 provisioning and during a rollback. A missing
// secret preserves the existing authorized Firebase responses. No client flags.
export function deliverySettings():Promise<Settings|null> {
  if (process.env.FUNCTIONS_EMULATOR==='true' || process.env.FIRESTORE_EMULATOR_HOST ||
      process.env.FIREBASE_STORAGE_EMULATOR_HOST) return Promise.resolve(null);
  if (!settings || Date.now() >= nextRead) {
    nextRead = Date.now()+300000;
    settings = loadSettings().catch((error:unknown)=>{
      if ((error as {code?:number})?.code !== 5) console.warn('R2 configuration unavailable. Using Firebase media.');
      return null;
    });
  }
  return settings;
}

async function loadSettings() {
  const project = activeProjectId();
  const {SecretManagerServiceClient} = await import('@google-cloud/secret-manager');
  client ??= new SecretManagerServiceClient();
  const [secret] = await client.accessSecretVersion({
    name:'projects/'+project+'/secrets/HAUAU_MEDIA_DELIVERY/versions/latest',
  },{timeout:2500});
  const data = secret.payload?.data;
  const config = JSON.parse((typeof data==='string'?Buffer.from(data,'base64'):Buffer.from(data??[])).toString());
  if (config.enabled===false) return null;
  const origin = new URL(config.origin);
  if (origin.protocol!=='https:' || origin.origin!==config.origin ||
      config.project!==project || !/^[a-f0-9]{64}$/.test(config.key)) throw Error('Invalid delivery settings');
  return {project,origin:origin.origin,key:Buffer.from(config.key,'hex')};
}

// Only the matching project's Worker may see the origin bearer credential.
// A public read ticket cannot be changed into an eviction command.
function ticket(config:Settings, body:object) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm',config.key,iv);
  cipher.setAAD(Buffer.from('hauau-v1:'+config.project));
  const content = Buffer.concat([iv,cipher.update(JSON.stringify(body)),cipher.final(),cipher.getAuthTag()]);
  return config.origin+'/v1/'+content.toString('base64url');
}

export function publicMediaUrl(config:Settings, avatar:string, owner:string, kind:Kind, raw:string, until?:number) {
  try {
    const url = new URL(raw);
    const prefix = '/v0/b/'+config.project+'.firebasestorage.app/o/';
    const token = url.searchParams.get('token');
    if (url.origin!=='https://firebasestorage.googleapis.com' || url.username || url.password ||
        !url.pathname.startsWith(prefix) || url.hash || url.searchParams.get('alt')!=='media' ||
        url.searchParams.size!==2 || !token || !/^[a-zA-Z0-9_-]{16,128}$/.test(token)) return raw;
    const path = decodeURIComponent(url.pathname.slice(prefix.length));
    const parts = path.split('/');
    if (Buffer.byteLength(path)>1024 || /[\\\p{Cc}]/u.test(path) ||
        parts.some(p=>!p || p==='.' || p==='..')) return raw;
    const folders = kind==='audio'?['audio','audios']:[kind+'s'];
    const scope = parts[0]==='avatars' && parts[1]===avatar && parts.length===4 && folders.includes(parts[2]);
    const upload = parts[0]==='users' && parts[1]===owner && parts[2]==='uploads' &&
      parts.length===5 && folders.includes(parts[3]);
    const thumb = kind==='image' && parts[0]==='avatars' && parts[1]===avatar && parts.length===5 &&
      ['images','videos','audio','audios'].includes(parts[2]) && parts[3]==='thumbs';
    const portrait = kind==='image' && parts[0]==='avatars' && parts[1]===avatar &&
      parts.length===3 && /^avatar_\d+\.jpe?g$/i.test(parts[2]);
    if (!scope && !upload && !thumb && !portrait) return raw;
    return ticket(config,{op:'file',kind,path,token,until});
  } catch { return raw; }
}

// Keep the canonical URLs in Firestore. Rewrite only a verified visitor's
// response after poster lookup, including keys that are indexed by source URL.
export function embedMedia(config:Settings, profile:FirebaseFirestore.DocumentData, owner:string, until:number) {
  const mapped = new Map<string,string>();
  const photo = (url:string) => {
    if (!url) return url;
    if (!mapped.has(url)) mapped.set(url,publicMediaUrl(config,profile.id,owner,'image',url,until));
    return mapped.get(url)!;
  };
  profile.avatarImageUrl = photo(profile.avatarImageUrl);
  profile.imageUrls = profile.imageUrls.map(photo);
  if (profile.heroImageDurations) profile.heroImageDurations = Object.fromEntries(
    Object.entries(profile.heroImageDurations).map(([url,length])=>[photo(url),length]));
  if (profile.feedVideoUrl) {
    profile.feedVideoUrl = publicMediaUrl(config,profile.id,owner,'video',profile.feedVideoUrl,until);
    if (profile.feedVideoPoster) profile.feedVideoPoster = {
      source:profile.feedVideoUrl,url:photo(profile.feedVideoPoster.url),
    };
  }
}

export function embedPosterUrl(config:Settings, id:string, version:string, deadline:number) {
  return ticket(config,{op:'poster',id,version,until:Math.min(deadline,Date.now()+60000)});
}

// Only server-rendered, clipped A/V derivatives. No seller original, receipt,
// admin variant, inline owner media or arbitrary path can be signed here.
export async function previewUrl(config:Settings, file:File, generation:string, kind:'audio'|'video', size:number, deadline?:number) {
  if (!Number.isSafeInteger(size) || size<=0 || file.bucket.name!==config.project+'.firebasestorage.app' ||
      !/^mediaOfferPreviews\/[a-f0-9]{64}\/(preview|campaign-audio)$/.test(file.name) ||
      !/^\d+$/.test(generation)) return null;
  const until=Math.min(deadline ?? Infinity,Date.now()+600000);
  const [source]=await file.getSignedUrl({action:'read',version:'v4',expires:until,queryParams:{generation}});
  return ticket(config,{op:'sample',path:file.name,kind,source,generation,size,until});
}

export function evictionUrl(config:Settings,path:string,generation:string) {
  return ticket(config,{op:'delete',path,generation,until:Date.now()+60000});
}

export async function evictMedia(path:string,generation:string) {
  const config = await deliverySettings();
  if (!config) return;
  const url = evictionUrl(config,path,generation);
  const res = await fetch(url,{method:'DELETE',redirect:'error',signal:AbortSignal.timeout(10000)})
    .catch(()=>null);
  if (res?.status!==204) throw Error('R2 eviction failed');
}
