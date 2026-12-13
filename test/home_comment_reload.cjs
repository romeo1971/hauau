const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../web/owner-avatar-worker.js'), 'utf8');

function fixture() {
  const self = {location:{href:'https://example.test/owner-avatar-worker.js?sdk=1.2.3'}};
  const member = {uid:'member',metadata:{lastSignInTime:new Date(1000).toUTCString()}};
  const options = {projectId:'demo-home',appId:'test'};
  const listeners = new Set(), watches = [], timers = new Set();
  const auth = {
    currentUser:member,
    onAuthStateChanged(callback) {
      listeners.add(callback);
      callback(this.currentUser);
      return () => listeners.delete(callback);
    }
  };
  function query(path = '') {
    return {
      collection:part => query(path + '/' + part),
      doc:part => query(path + '/' + part),
      orderBy:field => query(path + ':' + field),
      limit:count => query(path + ':' + count),
      onSnapshot(options, send, fail) {
        assert.equal(options.includeMetadataChanges,true);
        const watch = {path,fail,emit(text, metadata = {}) {
          send({metadata,docs:text ? [{id:'one',data:() => ({
            comment:text,createdAt:{toMillis:()=>500},privateField:'excluded'
          })}] : []});
        }};
        watches.push(watch);
        return () => { watch.closed = true; };
      }
    };
  }
  const firebase = {firestore:{},initializeApp:()=>({options,auth:()=>auth,firestore:()=>query()})};
  vm.runInNewContext(source,{self,URL,firebase,importScripts(){},
    setTimeout(fn,ms){assert.equal(ms,5000);timers.add(fn);return fn;},
    clearTimeout(fn){timers.delete(fn);}
  });
  const rail = {postMessage(){},close(){}};
  self.onconnect({ports:[rail]});
  rail.onmessage({data:{railViewer:'warm',options,uid:member.uid,login:1000}});
  return {
    watches,
    bind(extra) {
      const port = {events:[],postMessage(value){this.events.push(value);},close(){}};
      const homeComments = {project:options.projectId,uid:member.uid,login:1000,id:'a',epoch:7,limit:121,...extra};
      rail.onmessage({data:{homeComments},ports:[port]});
      return port;
    },
    expire(){for(const fn of timers) fn();},
    signOut(){auth.currentUser = null;for(const listener of listeners) listener(null);}
  };
}

test('one authorized watch delivers updates and removals during the reload gap', () => {
  const f = fixture();
  const first = f.bind();
  const watch = f.watches[0];
  assert.equal(watch.path,'/avatars/a/community/feed/threads:createdAt:121');
  watch.emit('old');
  first.onmessage({data:'detach'});
  watch.emit('edited');
  const next = f.bind();
  assert.deepEqual(JSON.parse(next.events.at(-1)),[['one',{comment:'edited',createdAt:500}]]);
  next.onmessage({data:'detach'});
  watch.emit(null);
  const last = f.bind();
  assert.deepEqual(last.events,['[]']);
  assert.equal(f.watches.length,1);
  f.expire();
  assert.ok(!watch.closed);
  last.onmessage({data:'stop'});
  assert.equal(watch.closed,true);
});

test('permission loss, cache-only data and account changes invalidate the handoff', () => {
  const f = fixture();
  const first = f.bind();
  const watch = f.watches[0];
  watch.emit('verified');
  first.onmessage({data:'detach'});
  watch.emit('offline',{fromCache:true});
  const next = f.bind();
  assert.deepEqual(next.events,[]);
  watch.emit('pending',{hasPendingWrites:true});
  assert.deepEqual(next.events,['pending']);
  watch.fail({code:'permission-denied'});
  assert.equal(next.events.at(-1),'denied');
  assert.equal(watch.closed,true);
  const replacement = f.bind();
  assert.deepEqual(replacement.events,[]);
  f.signOut();
  assert.equal(f.watches[1].closed,true);
  assert.deepEqual(replacement.events,['fallback']);
});

test('a different publication or login cannot reuse a live result and an unused handoff expires', () => {
  const f = fixture();
  const first = f.bind();
  f.watches[0].emit('verified');
  first.onmessage({data:'detach'});
  for (const other of [{project:'other'},{uid:'other'},{login:2000},{id:'a/b'},{limit:500}]) {
    assert.deepEqual(f.bind(other).events,['fallback']);
  }
  assert.deepEqual(f.bind({epoch:8}).events,[]);
  assert.equal(f.watches.length,2);
  f.expire();
  assert.equal(f.watches[0].closed,true);
  assert.deepEqual(f.bind().events,[]);
});
