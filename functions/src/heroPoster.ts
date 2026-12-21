import * as admin from 'firebase-admin';
import {storageObjectPath} from './mediaDeletion';
import {validMediaId} from './mediaPricing';

type Video = {id:string; feedVideoUrl?:string};

// GalleryMediaUpload puts the document ID before the first underscore.
// Always verify the actual object too. A trim can keep the document ID.
export async function heroPosters(rows: Video[], tx?: FirebaseFirestore.Transaction) {
  const found = new Map<string, {url:string; path:string}>();
  const bucket = admin.app().options.storageBucket;
  if (!bucket) return found;
  const db = admin.firestore();
  const sources = rows.flatMap(row => {
    const url = row.feedVideoUrl;
    const path = storageObjectPath(url,bucket);
    const prefix = 'avatars/'+row.id+'/videos/';
    if (!url || !path?.startsWith(prefix) || path.startsWith(prefix+'thumbs/')) return [];
    const name = path.slice(prefix.length);
    const id = /^([^/]+?)_[^/]+$/.exec(name)?.[1];
    const videos = db.collection('avatars').doc(row.id).collection('videos');
    return [{row,url,path,prefix,videos,ref:validMediaId(id) ? videos.doc(id) : null}];
  });
  const refs = sources.flatMap(source => source.ref ? [source.ref] : []);
  const fields = ['url','thumbUrl'];
  const docs = refs.length ? await (tx ?? db).getAll(...refs,{fieldMask:fields}) : [];
  await Promise.all(sources.map(async ({row,url,path,prefix,videos,ref}) => {
    let doc = docs.find(item => item.ref.path === ref?.path);
    if (!doc?.exists) {
      // Revisions and older uploads may have an independent document ID.
      const query = videos.where('url','==',url).select(...fields).limit(2);
      const matches = tx ? await tx.get(query) : await query.get();
      if (matches.size !== 1) return;
      doc = matches.docs[0];
    }
    if (storageObjectPath(doc.get('url'),bucket) !== path) return;
    const thumb = doc.get('thumbUrl');
    const object = storageObjectPath(thumb,bucket);
    const base = prefix+'thumbs/'+doc.id+'_';
    if (!object?.startsWith(base) || !/^[\w-]+\.jpe?g$/i.test(object.slice(base.length))) return;
    found.set(row.id,{url:thumb,path:object});
  }));
  return found;
}

// A protected gallery never returns the thumbnail's reusable download URL.
// Only its granted video item may carry the JPEG, in memory with the grant.
export async function privateHeroPoster(id:string, url:string) {
  const poster = (await heroPosters([{id,feedVideoUrl:url}])).get(id);
  if (!poster) return;
  // Keep the base64-encoded response within the callable's payload budget.
  const limit = 6 * 1024 * 1024;
  const [jpeg] = await admin.storage().bucket().file(poster.path).download({start:0,end:limit,validation:false});
  if (jpeg.length > limit || jpeg[0] !== 0xff || jpeg[1] !== 0xd8 || jpeg[2] !== 0xff) return;
  return 'data:image/jpeg;base64,'+jpeg.toString('base64');
}
