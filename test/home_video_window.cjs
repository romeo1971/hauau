const test = require('node:test');
const assert = require('node:assert/strict');
require('../web/home-video.js');
const {prefixLength,remember} = globalThis.hauauHomeVideo;

// An indexed MP4 with six samples in three chunks. The first second takes
// 400 bytes, the next four together take 100. A linear estimate is wrong.
function indexedMovie(skip=0) {
  function words(...entries) {
    const bytes=Buffer.alloc(4*entries.length);
    entries.forEach((value,i)=>bytes.writeUInt32BE(value,i*4));
    return bytes;
  }
  function box(type,...entries) {
    const body=Buffer.concat(entries);
    return Buffer.concat([words(8+body.length),Buffer.from(type),body]);
  }
  const samples=box('stbl',
    box('stts',words(0,1,6,1000)),
    box('stsc',words(0,1,1,2,1)),
    box('stco',words(0,3,2000,3000,4000)),
    box('stsz',words(0,0,6,400,40,10,20,30,555)));
  return box('moov',box('trak',box('edts',box('elst',words(0,1,6000,skip,65536))),
    box('mdia',box('mdhd',words(0,0,0,1000)),
      box('hdlr',words(0,0),Buffer.from('vide')),box('minf',samples))));
}

test('five seconds end at the correct sample, including resume and edit offsets',()=>{
  const header=indexedMovie();
  assert.equal(prefixLength(header,6000),4030);
  assert.equal(prefixLength(header,6000,1000),4585);
  assert.equal(prefixLength(indexedMovie(1000),6000),4585);
  assert.equal(prefixLength(header,6000,2000),6000);
  assert.equal(prefixLength(header.subarray(0,-1),6000),0);
  assert.equal(prefixLength(header,3000),0);
  assert.equal(prefixLength(Buffer.alloc(10),10000),0);
});

test('one Home limit covers both kinds of video and a repeated hit refreshes its position',()=>{
  const viewer=JSON.stringify({project:'test',uid:'A',login:1});
  const evicted=[];
  let history={recent:[]};
  const store={
    get(){return {result:history,set onsuccess(fn){fn();}};},
    put(entry){history=entry;},
    delete(id){evicted.push(id);}
  };
  const entry=i=>i%2 ? {id:'private-slot-'+i,private:true} :
    {id:JSON.stringify(['test',viewer,String(i),'v1','movie-'+i,0])};
  for(let i=0;i<15;i++)remember(store,viewer,entry(i));
  remember(store,viewer,entry(0));
  remember(store,viewer,entry(1));
  remember(store,viewer,entry(15));
  assert.equal(history.recent.length,15);
  assert.deepEqual(history.recent.slice(-3),[entry(0),entry(1),entry(15)]);
  assert.deepEqual(evicted,[entry(2).id]);
});
