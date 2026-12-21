// Home uses the same media-time target for private chunks and public ranges.
// Read the MP4 sample tables without creating a player or fetching the tail.
// An unindexed source keeps its original loading path.
(() => {
  const seconds = 5;
  function prefixLength(bytes, total, startMs = 0) {
    if (!Number.isSafeInteger(total) || total < bytes.byteLength || total > 50*1024*1024 ||
        !Number.isSafeInteger(startMs) || startMs < 0) return 0;
    const data = new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    const u32 = p => data.getUint32(p);
    const wide = p => u32(p)*4294967296+u32(p+4);
    function* boxes([begin,end],type) {
      for (let p = begin; p + 8 <= end;) {
        const size = u32(p), length = size === 1 ? wide(p+8) : size || end-p;
        const header = size === 1 ? 16 : 8;
        if (length < header || length > end-p) return;
        if (u32(p+4) === type) yield [p+header,p+length];
        p += length;
      }
    }
    const box = (parent,type) => boxes(parent,type).next().value;
    function table(parent,type,stride) {
      const [p,end] = box(parent,type);
      const n = u32(p+4);
      if (!n || n > (end-p-8)/stride) throw RangeError();
      return {p:p+8,n};
    }
    try {
      const moov = box([0,data.byteLength],0x6d6f6f76);
      if (!moov) return 0;
      let end = moov[1], video = false;
      for (const track of boxes(moov,0x7472616b)) {
        const media = box(track,0x6d646961);
        const handler = u32(box(media,0x68646c72)[0]+8);
        if (handler !== 0x76696465 && handler !== 0x736f756e) continue;
        video ||= handler === 0x76696465;
        const header = box(media,0x6d646864)[0];
        const scale = u32(header+(data.getUint8(header) === 1 ? 20 : 12));
        if (!scale) return 0;
        const samples = box(box(media,0x6d696e66),0x7374626c);
        const times = table(samples,0x73747473,8); // stts
        // The edit list can skip encoder priming samples before time zero.
        const edits = box(track,0x65647473); // edts
        const list = edits && box(edits,0x656c7374); // elst
        let skip = 0;
        if (list) {
          const p = list[0], large = data.getUint8(p) === 1;
          const stride = large ? 20 : 12;
          for (let i=0; i<u32(p+4) && p+8+(i+1)*stride <= list[1]; i++) {
            const time = p+8+i*stride+(large ? 8 : 4);
            if (data.getInt32(time) < 0) continue;
            skip = large ? wide(time) : u32(time);
            break;
          }
        }
        let ticks = skip+Math.ceil((seconds + startMs/1000)*scale), count = 0;
        for (let i=0; i<times.n && ticks>0; i++) {
          const n = u32(times.p+8*i), duration = u32(times.p+8*i+4);
          if (!duration) return 0;
          count += Math.min(n,Math.ceil(ticks/duration));
          ticks -= n*duration;
        }
        if (ticks > 0 && handler === 0x76696465) return total;
        const chunks = table(samples,0x73747363,12); // stsc
        const large = !!box(samples,0x636f3634);
        const offsets = table(samples,large ? 0x636f3634 : 0x7374636f,large ? 8 : 4);
        const [sizes,limit] = box(samples,0x7374737a); // stsz
        const fixed = u32(sizes+4);
        if (!count || count > u32(sizes+8) || (!fixed && count > (limit-sizes-12)/4)) return 0;
        let sample = 0, group = 0;
        for (let i=0; i<offsets.n && sample<count; i++) {
          if (group+1 < chunks.n && u32(chunks.p+12*(group+1)) === i+1) group++;
          const n = Math.min(count-sample,u32(chunks.p+12*group+4));
          if (!n) return 0;
          let last = large ? wide(offsets.p+i*8) : u32(offsets.p+i*4);
          if (fixed) last += fixed*n;
          else for (let j=0; j<n; j++) last += u32(sizes+12+4*(sample+j));
          if (last > total) return 0;
          end = Math.max(end,last);
          sample += n;
        }
        if (sample !== count) return 0;
      }
      return video ? end : 0;
    } catch (_) { return 0; }
  }
  // One ordered list for both kinds of video in this login. The private
  // entry contains only the same opaque slot as the encrypted cache.
  const limit = 15;
  function remember(store,viewer,item) {
    const key = JSON.stringify(['home-video-window-v1',viewer]);
    const prior = store.get(key);
    prior.onsuccess = () => {
      const recent = prior.result?.recent ?? [];
      const update = () => {
        const next = recent.filter(old => old.id !== item.id);
        next.push(item);
        const removed = next.splice(0,Math.max(0,next.length-limit));
        store.put({key,recent:next});
        for (const old of removed) {
          if (!old.private) store.delete(old.id);
          else store.transaction.addEventListener('complete',()=>expirePrivate(old));
        }
      };
      if (prior.result) return update();
      // Include previous public entries once, without reading any video.
      const prefix = JSON.stringify([JSON.parse(viewer).project,viewer]).slice(0,-1)+',';
      const scan = store.openKeyCursor(IDBKeyRange.bound(prefix,prefix+'\uffff'));
      scan.onsuccess = () => {
        const cursor = scan.result;
        if (!cursor) return update();
        recent.push({id:cursor.primaryKey});
        cursor.continue();
      };
    };
  }
  // No cross-database transaction is possible. Only remove an older
  // committed entry. In-flight writes and later generations take priority.
  function expirePrivate(old) {
    const open = indexedDB.open('hauau.privateVideo.v1',1);
    open.onupgradeneeded = () => open.transaction.abort();
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(['versions','videos'],'readwrite');
      const versions = tx.objectStore('versions'), get = versions.get(old.id);
      get.onsuccess = () => {
        const row = get.result;
        if (!row || row.pending || row.written > old.time || row.generation !== old.generation) return;
        versions.delete(old.id);
        tx.objectStore('videos').delete(old.id);
      };
      db.close();
    };
  }
  function touchPrivate(viewer,id,generation) {
    const time = Date.now();
    let open;
    try { open = indexedDB.open('hauau.publicPlayback.v1',1); }
    catch (_) { return; }
    open.onupgradeneeded = () => {
      open.result.createObjectStore('clips',{keyPath:'key'}).createIndex('until','until');
    };
    open.onsuccess = () => {
      const db = open.result;
      remember(db.transaction('clips','readwrite').objectStore('clips'),viewer,{id,private:true,time,generation});
      db.close();
    };
  }
  globalThis.hauauHomeVideo = {seconds,prefixLength,remember,touchPrivate};
})();
