import * as admin from 'firebase-admin';
import {createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID} from 'node:crypto';
import {HttpsError, onCall} from 'firebase-functions/v2/https';
import {SecretManagerServiceClient} from '@google-cloud/secret-manager';
import {activeProjectId} from './config';
import {campaignRole} from './campaignCatalog';
import {accountDeletionPending} from './stripeAccountOwner';
import {verifyAdConnection} from './adConnectionVerification';

type Channel = 'meta' | 'tiktok';
interface BaseConnection {
  accountId: string;
  token: string;
  revision: string;
  timezone: string;
  countries: string[];
}
export interface MetaConnection extends BaseConnection {
  channel: 'meta';
  pageId: string;
  instagramId: string;
  beneficiary: string;
  payor: string;
}
export interface TikTokConnection extends BaseConnection {
  channel: 'tiktok';
  identityId: string;
  identityType: 'TT_USER' | 'BC_AUTH_TT';
  identityAuthorizedBcId?: string;
  locationIds: string[];
}
type Connection = MetaConnection | TikTokConnection;
export type VerifiedAdConfig = Omit<MetaConnection, 'token'|'revision'> | Omit<TikTokConnection, 'token'|'revision'>;
type Stored = {config: VerifiedAdConfig; accountName: string; revision: string; version: string; secretVersion: string; sealKey?: string; updatedAt: number};

export interface AdTokenVault {
  add(channel: Channel, token: string): Promise<string>;
  read(channel: Channel, version: string): Promise<string>;
  discard(channel: Channel, version: string): Promise<void>;
}

const ref = (channel: Channel) => admin.firestore().collection('campaignAdConnections').doc(channel);
const missing = (channel: Channel) => new HttpsError('failed-precondition',
  (channel === 'meta' ? 'Meta' : 'TikTok')+' ist noch nicht eingerichtet. Öffne im Adminbereich „Werbekonten“.');
const conflict = () => new HttpsError('aborted','Das Werbekonto wurde inzwischen geändert. Lade den aktuellen Stand und prüfe deine Eingaben.');
let secretClient: SecretManagerServiceClient;
function vault(): AdTokenVault {
  if (process.env.FUNCTIONS_EMULATOR === 'true') {
    if (!/^(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || ''))
      throw new HttpsError('failed-precondition','Für lokale Werbezugänge wird der Firestore-Emulator benötigt.');
    const local = (channel: Channel, version: string) => ref(channel).collection('emulatorTokens').doc(version);
    return {
      async add(channel, token) {
        const version = randomUUID();
        await local(channel,version).create({token});
        return version;
      },
      async discard(channel,version) { await local(channel,version).delete(); },
      async read(channel,version) {
        const token=(await local(channel,version).get()).get('token');
        if (typeof token !== 'string' || !token) throw missing(channel);
        return token;
      },
    };
  }
  const name = (channel: Channel) => 'projects/'+activeProjectId()+'/secrets/HAUAU_AD_'+channel.toUpperCase()+'_TOKEN';
  secretClient ??= new SecretManagerServiceClient();
  return {
    async add(channel, token) {
      try {
        const [version]=await secretClient.addSecretVersion({parent:name(channel),payload:{data:Buffer.from(token)}});
        const id=version.name?.split('/').pop();
        if (id && /^\d+$/.test(id)) return id;
      } catch { /* Credential and provider details stay server-side. */ }
      throw new HttpsError('failed-precondition','Der Projektspeicher für '+channel+' ist nicht schreibbar. Richte die Werbekonto-Secrets und die IAM-Rechte des Kampagnendienstes ein.');
    },
    async discard(channel,version) {
      if (!/^\d+$/.test(version)) throw missing(channel);
      try {
        await secretClient.disableSecretVersion({name:name(channel)+'/versions/'+version});
      } catch {
        throw new HttpsError('internal','Werbezugang konnte nicht deaktiviert werden.');
      }
    },
    async read(channel,version) {
      if (!/^\d+$/.test(version)) throw missing(channel);
      try {
        const [row]=await secretClient.accessSecretVersion({name:name(channel)+'/versions/'+version});
        const bytes=row.payload?.data;
        if (bytes) return (typeof bytes==='string'?Buffer.from(bytes,'base64'):Buffer.from(bytes)).toString('utf8');
      } catch { /* Never expose the provider error or secret resource. */ }
      throw new HttpsError('failed-precondition','Der Werbezugang für '+channel+' ist momentan nicht lesbar. Prüfe die Secret-Version und die IAM-Rechte des Kampagnendienstes.');
    },
  };
}

// The Secret Manager write and the Firestore commit cannot be atomic. A
// version created just before a crash must be unusable without the commit.
// A space distinguishes the envelope from all accepted legacy tokens.
const sealedPrefix = 'hauau-ad-v1 ';
function sealToken(channel: Channel, token: string) {
  const key = randomBytes(32);
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(Buffer.from(channel));
  const body = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return {
    key: key.toString('base64'),
    payload: sealedPrefix + Buffer.concat([nonce, cipher.getAuthTag(), body]).toString('base64'),
  };
}

async function readToken(storage: AdTokenVault, channel: Channel, row: Stored) {
  const payload = await storage.read(channel, row.secretVersion);
  if (row.sealKey === undefined && payload && !/\s/.test(payload)) return payload;
  if (!row.sealKey || !payload.startsWith(sealedPrefix)) throw missing(channel);
  try {
    const bytes = Buffer.from(payload.slice(sealedPrefix.length), 'base64');
    if (bytes.length <= 28) throw missing(channel);
    const decipher = createDecipheriv('aes-256-gcm', Buffer.from(row.sealKey, 'base64'), bytes.subarray(0,12));
    decipher.setAAD(Buffer.from(channel));
    decipher.setAuthTag(bytes.subarray(12,28));
    return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
  } catch {
    throw missing(channel);
  }
}

const summary = (row: Stored) => ({...row.config,accountName:row.accountName,currency:'EUR',revision:row.revision,version:row.version,updatedAt:row.updatedAt});
export async function getAutomaticRevision(channel: Channel): Promise<string> {
  const revision=(await ref(channel).get()).get('revision');
  if (typeof revision !== 'string') throw missing(channel);
  return revision;
}

export function getAutomaticConnection(channel:'meta', revision?:string): Promise<MetaConnection>;
export function getAutomaticConnection(channel:'tiktok', revision?:string): Promise<TikTokConnection>;
export function getAutomaticConnection(channel:Channel, revision?:string): Promise<Connection>;
export async function getAutomaticConnection(channel:Channel, revision?:string): Promise<Connection> {
  if (revision !== undefined && !/^[a-f0-9]{64}$/.test(revision)) throw missing(channel);
  const doc=revision ? ref(channel).collection('revisions').doc(revision) : ref(channel);
  const saved=(await doc.get()).data() as Stored | undefined;
  if (!saved || saved.config.channel !== channel || (revision && saved.revision !== revision)) throw missing(channel);
  return {...saved.config,revision:saved.revision,token:await readToken(vault(),channel,saved)};
}

async function requireCurrentAdmin(tx:FirebaseFirestore.Transaction,uid:string){
  if(await accountDeletionPending(tx,uid)||await campaignRole(uid,tx)==='none')
    throw new HttpsError('permission-denied','Adminberechtigung erforderlich.');
}

export async function saveAdConnection(
  uid:string, channel:Channel, input:Record<string,unknown>,
  storage:AdTokenVault=vault(), verify:typeof verifyAdConnection=verifyAdConnection,
) {
  const doc=ref(channel);
  const current=await doc.firestore.runTransaction(async tx=>{
    await requireCurrentAdmin(tx,uid);
    return (await tx.get(doc)).data() as Stored | undefined;
  },{readOnly:true});
  if ((current?.version ?? null) !== input.previousVersion) throw conflict();
  if (input.token !== undefined && typeof input.token !== 'string') throw new HttpsError('invalid-argument','Ungültiger Zugangstoken.');
  const entered=(input.token as string | undefined)?.trim();
  if (entered && (entered.length > 8192 || /\s/.test(entered))) throw new HttpsError('invalid-argument','Ungültiger Zugangstoken.');
  const token=entered || (current && await readToken(storage,channel,current));
  if (!token) throw new HttpsError('invalid-argument','Zugangstoken erforderlich.');
  const {config,accountName}=await verify(channel,input,token);
  const revision=createHash('sha256').update(JSON.stringify(config,Object.keys(config).sort())).digest('hex');
  const version=randomUUID(), rotation=doc.collection('locks').doc('rotation');
  const abandoned=await doc.firestore.runTransaction(async tx=>{
    await requireCurrentAdmin(tx,uid);
    const [latest,lock]=await tx.getAll(doc,rotation);
    if ((latest.get('version') ?? null)!==input.previousVersion) throw conflict();
    if (lock.exists && lock.get('until')>Date.now()) throw new HttpsError('aborted','Eine Werbekonto-Änderung wird bereits gespeichert.');
    // A published revision deletes its lock atomically. Only an expired,
    // uncommitted rotation can leave an outstanding version here.
    const orphan=lock.get('unpublished') as string|undefined;
    tx.set(rotation,{version,until:Date.now()+180000,...(orphan&&{unpublished:orphan})});
    return orphan;
  });
  let added:string|undefined;
  try {
    if(abandoned){
      if(abandoned===current?.secretVersion)throw conflict();
      await storage.discard(channel,abandoned);
      await doc.firestore.runTransaction(async tx=>{
        if((await tx.get(rotation)).get('version')!==version)throw conflict();
        tx.update(rotation,{unpublished:admin.firestore.FieldValue.delete()});
      });
    }
    let sealKey=current?.sealKey;
    if (entered) {
      const sealed=sealToken(channel,token);
      sealKey=sealed.key;
      added=await storage.add(channel,sealed.payload);
      if(added!==current?.secretVersion)await doc.firestore.runTransaction(async tx=>{
        if((await tx.get(rotation)).get('version')!==version)throw conflict();
        tx.update(rotation,{unpublished:added});
      });
    }
    const secretVersion=added??current!.secretVersion;
    const row:Stored={config,accountName,revision,version,secretVersion,...(sealKey&&{sealKey}),updatedAt:Date.now()};
    await doc.firestore.runTransaction(async tx=>{
      await requireCurrentAdmin(tx,uid);
      const [latest,lock]=await tx.getAll(doc,rotation);
      if((entered && added===current?.secretVersion)||lock.get('version')!==version||lock.get('until')<=Date.now()||
          (latest.get('version')??null)!==input.previousVersion)throw conflict();
      tx.set(doc,{...row,updatedBy:uid});
      tx.set(doc.collection('revisions').doc(revision),{...row,updatedBy:uid});
      tx.delete(rotation);
    });
    return summary(row);
  } catch(error) {
    // A timeout may follow a successful commit. Never disable a version
    // referenced by the live account or by a previously booked campaign.
    const orphan=await doc.firestore.runTransaction(async tx=>{
      const lock=await tx.get(rotation);
      if (added && added!==current?.secretVersion) {
        const active=await tx.get(doc);
        const linked=await tx.get(doc.collection('revisions').where('secretVersion','==',added).limit(1));
        if (active.get('secretVersion')===added || !linked.empty) return false;
      }
      if (lock.get('version')===version && !lock.get('unpublished')) tx.delete(rotation);
      return true;
    });
    if (orphan && added && added!==current?.secretVersion) {
      await storage.discard(channel,added);
      await doc.firestore.runTransaction(async tx=>{
        if((await tx.get(rotation)).get('version')===version)tx.delete(rotation);
      });
    }
    throw error;
  }
}

export const manageAdConnections=onCall({region:'us-central1',timeoutSeconds:120},async({auth,data})=>{
  if (!auth || await campaignRole(auth.uid)==='none') throw new HttpsError('permission-denied','Adminberechtigung erforderlich.');
  if (data?.action==='list') {
    return admin.firestore().runTransaction(async tx=>{
      await requireCurrentAdmin(tx,auth.uid);
      const docs=await tx.getAll(ref('meta'),ref('tiktok'));
      return {connections:docs.map(d=>d.exists?summary(d.data() as Stored):null)};
    },{readOnly:true});
  }
  if (data?.action!=='save' || (data.channel!=='meta' && data.channel!=='tiktok'))
    throw new HttpsError('invalid-argument','Ungültiges Werbekonto.');
  return saveAdConnection(auth.uid,data.channel,data);
});
