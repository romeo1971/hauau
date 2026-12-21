// Only the two authenticated owner workers read the owner's video document.
// The thumbnail belongs to this exact upload, never to the profile portrait.
self.hauauOwnerVideoPoster = async (app,id,source) => {
  const bucket = app.options.storageBucket;
  const path = raw => {
    const url = new URL(raw);
    if (url.protocol !== 'https:') return '';
    const prefix = url.hostname === 'firebasestorage.googleapis.com' ? '/v0/b/'+bucket+'/o/' :
      url.hostname === 'storage.googleapis.com' ? '/'+bucket+'/' :
      url.hostname === bucket+'.storage.googleapis.com' ? '/' : null;
    return prefix && url.pathname.startsWith(prefix) ? decodeURIComponent(url.pathname.slice(prefix.length)) : '';
  };
  const folder = 'avatars/'+id+'/videos/';
  const file = source.startsWith('gs://'+bucket+'/') ? decodeURIComponent(new URL(source).pathname.slice(1)) : path(source);
  if (!bucket || !file.startsWith(folder) || file.startsWith(folder+'thumbs/')) return;
  const result = await app.firestore().collection('avatars').doc(id).collection('videos')
    .where('url','==',source).limit(2).get({source:'server'});
  const doc = result.docs[0];
  if (result.size !== 1 || doc.metadata.fromCache || doc.metadata.hasPendingWrites) return;
  const {url,thumbUrl} = doc.data();
  if (url !== source || !thumbUrl) return;
  const object = path(thumbUrl), prefix = folder+'thumbs/'+doc.id+'_';
  if (object.startsWith(prefix) && /^[\w-]+\.jpe?g$/i.test(object.slice(prefix.length))) return thumbUrl;
};
