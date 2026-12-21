import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {randomUUID} from 'node:crypto';
const src = readFileSync(new URL('../src-tauri/src/session_manager/muse_socket.js',import.meta.url),'utf8');
const calls=[], callbacks=new Map();
let seq=0, reject=false;
class Native { static OPEN=1 }
class CloseEvent extends Event { constructor(type, opts) {super(type); this.code=opts.code;} }
const window = {WebSocket:Native, addEventListener(){}, __TAURI_INTERNALS__:{
  transformCallback(fn){callbacks.set(++seq,fn); return seq},
  unregisterCallback(n){callbacks.delete(n)},
  async invoke(name,arg){assert.equal(name,'muse_socket'); calls.push(arg); if(reject) throw Error('no proxy')}
}};
runInNewContext(src,{window,location:new URL('https://muse.ai/'),document:{baseURI:'https://muse.ai/'},
  EventTarget, Event, MessageEvent, CloseEvent, Uint8Array, URL, Blob, btoa, atob,crypto:{randomUUID}});
const Socket=window.WebSocket;
assert(new Socket('wss://metaaivm.com.bad.invalid') instanceof Native);
const url='wss://hatch.metaaivm.com/v1/noise?example=1';
const a=new Socket(url), b=new Socket(url);
assert(a instanceof Socket);
assert.notEqual(calls[0].id,calls[1].id);
assert.equal(calls[0].data,url);
const received=[];
a.binaryType='arraybuffer';
a.onmessage=e=>received.push(e.data);
callbacks.get(1)({index:1,message:{type:'binary',data:'AP8='}});
callbacks.get(1)({index:0,message:{type:'open',protocol:''}});
assert.deepEqual([...new Uint8Array(received[0])],[0,255]);
assert.equal(a.readyState,Socket.OPEN);
assert.equal(b.readyState,0);
a.send(new Uint8Array([1,2,3]).subarray(1));
a.send('hello');
a.close();
await new Promise(setImmediate);
assert.deepEqual(calls.slice(2).map(x=>[x.op,x.data]),[['binary','AgM='],['text','hello'],['close',undefined]]);
callbacks.get(1)({index:2,end:true});
assert.equal(a.readyState,3);
reject=true;
const c=new Socket(url);
await new Promise(setImmediate);
assert.equal(c.readyState,3);
assert(!(c instanceof Native));
console.log('Muse bridge tests passed');
