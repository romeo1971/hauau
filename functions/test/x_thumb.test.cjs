'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const admin=require('firebase-admin');
const {xThumb}=require('../lib/x_thumb');

async function preview(query){
  const headers={};
  const res=Object.assign(new EventEmitter(),{
    setHeader(name,value){headers[name.toLowerCase()]=value;},
    getHeader(name){return headers[name.toLowerCase()];},
    status(code){this.code=code;return this;},
    send(data){this.data=data;this.emit('finish');},
    json(data){this.send(data);},
    sendStatus(code){this.status(code).send('');},
  });
  await xThumb({method:'GET',headers:{},query,get:()=>undefined},res);
  assert.match(headers['cache-control'],/no-store/);
  return res;
}

test('X returns a public source without storing a copy and honors only existing signed previews',async t=>{
  const bucket='demo-hauau-x.appspot.com';
  const app=admin.initializeApp({projectId:'demo-hauau-x',storageBucket:bucket});
  t.after(()=>app.delete());
  let uses=0;
  t.mock.method(app.storage(),'bucket',()=>{uses++;return {name:bucket};});
  const thumb='https://pbs.twimg.com/media/photo.jpg?format=jpg&name=small';
  const old='https://storage.googleapis.com/'+bucket+'/social/x/12.jpg?Signature=fixture';
  const calls=[];
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    calls.push([url,options.redirect]);
    if(url.endsWith('/tweet?id=12')){
      return Response.json({photos:[{url:thumb.replace('&','&amp;')}],text:'Public title'});
    }
    if(url===old||url===thumb)return new Response('fixture',{headers:{'content-type':'image/jpeg'}});
    if(url===old+'expired')return new Response('',{status:403});
    throw Error('private upstream details');
  });
  const metadata=await preview({url:'https://twitter.com/public/status/12?extra=discard'});
  assert.equal(metadata.code,200);
  assert.deepEqual(metadata.data,{thumb,title:'Public title'});
  assert.equal((await preview({img:metadata.data.thumb})).data.toString(),'fixture');
  assert.equal(uses,0);
  assert.deepEqual(calls,[
    ['https://cdn.syndication.twimg.com/tweet?id=12','error'],[thumb,'error'],
  ]);
  assert.equal((await preview({img:old})).data.toString(),'fixture');
  assert.equal((await preview({img:old+'expired'})).code,403);
  const previous=calls.length;
  for(const query of [
    {url:'https://example.invalid/user/status/12'},
    {img:old.replace('/social/x/','/avatars/')},
    {img:old.replace(bucket,'elsewhere')},
    {img:thumb.replace('pbs.twimg.com','example.invalid')},
  ])assert.equal((await preview(query)).code,400);
  assert.equal(calls.length,previous);
  assert.deepEqual((await preview({img:thumb+'bad'})).data,{error:'proxy failed'});
});
