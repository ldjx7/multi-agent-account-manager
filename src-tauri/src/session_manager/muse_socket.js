// Only injected for proxied Muse webviews on macOS.
(() => {
  if (location.protocol !== 'https:' || !/(^|\.)muse\.ai$/.test(location.hostname)) return;
  const Native = window.WebSocket;
  const active = new Set();
  window.addEventListener('pagehide', () => { for (const ws of active) ws.close(); });
  function encode(bytes) {
    let raw = '';
    for (let i = 0; i < bytes.length; i += 8192)
      raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(raw);
  }
  class MuseSocket extends EventTarget {
    readyState = 0;
    bufferedAmount = 0;
    protocol = '';
    extensions = '';
    binaryType = 'blob';
    #id = crypto.randomUUID();
    #chain = Promise.resolve();
    #callback;
    constructor(url, protocols) {
      super();
      this.url = url.href;
      active.add(this);
      for (const name of ['open','close','message','error'])
        this.addEventListener(name, event => this['on'+name]?.call(this, event));
      const pending = new Map();
      let next = 0;
      const ipc = window.__TAURI_INTERNALS__;
      if (!ipc) { queueMicrotask(() => this.#fail()); return; }
      this.#callback = ipc.transformCallback(packet => {
        pending.set(packet.index, packet);
        while (pending.has(next)) {
          const item = pending.get(next);
          pending.delete(next++);
          if ('end' in item) {
            if (this.readyState === 2) this.#finish(1000, '');
            else if (this.readyState !== 3) this.#fail();
            return;
          }
          this.#receive(item.message);
        }
      });
      this.#call('open', url.href, {
        protocols: typeof protocols === 'string' ? [protocols] : protocols || [],
        events: '__CHANNEL__:' + this.#callback
      }).catch(() => this.#fail());
    }
    #call(op, data, extra) {
      return window.__TAURI_INTERNALS__.invoke('muse_socket', {id:this.#id, op, data, ...extra});
    }
    #receive(m) {
      if (m.type === 'close') return this.#finish(m.code, m.reason);
      if (this.readyState >= 2) return;
      if (m.type === 'open') {
        this.readyState = 1;
        this.protocol = m.protocol;
        this.dispatchEvent(new Event('open'));
        return;
      }
      let data = m.data;
      if (m.type === 'binary') {
        const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
        data = this.binaryType === 'arraybuffer' ? bytes.buffer : new Blob([bytes]);
      }
      this.dispatchEvent(new MessageEvent('message',{data,origin:new URL(this.url).origin}));
    }
    #finish(code, reason) {
      if (this.readyState === 3) return;
      this.readyState = 3;
      active.delete(this);
      if (this.#callback !== undefined) window.__TAURI_INTERNALS__.unregisterCallback(this.#callback);
      this.dispatchEvent(new CloseEvent('close',{code,reason,wasClean:code !== 1006}));
    }
    #fail() {
      if (this.readyState === 3) return;
      this.dispatchEvent(new Event('error'));
      this.#finish(1006, '');
    }
    send(data) {
      if (this.readyState === 0) throw new DOMException('Connecting','InvalidStateError');
      if (this.readyState !== 1) return;
      const text = typeof data === 'string';
      const blob = data instanceof Blob ? data : new Blob([data]);
      this.bufferedAmount += blob.size;
      this.#chain = this.#chain.then(async () => {
        try {
          if (text) await this.#call('text', data);
          else await this.#call('binary', encode(new Uint8Array(await blob.arrayBuffer())));
        } finally { this.bufferedAmount -= blob.size; }
      }).catch(() => this.#fail());
    }
    close() {
      if (this.readyState >= 2) return;
      this.readyState = 2;
      this.#chain = this.#chain.then(() => this.#call('close')).catch(() => this.#fail());
    }
  }
  for (const key of ['CONNECTING','OPEN','CLOSING','CLOSED'])
    Object.defineProperty(MuseSocket.prototype, key, {value:Native[key]});
  window.WebSocket = new Proxy(Native, {
    construct(target, args, newTarget) {
      const url = new URL(args[0], document.baseURI);
      if (url.protocol === 'https:') url.protocol = 'wss:';
      if (url.protocol === 'wss:' && /(^|\.)metaaivm\.com$/.test(url.hostname))
        return new MuseSocket(url, args[1]);
      return Reflect.construct(target, args, newTarget);
    },
    get(target, key, receiver) {
      if (key === Symbol.hasInstance) return obj => obj instanceof MuseSocket || obj instanceof Native;
      return Reflect.get(target, key, receiver);
    }
  });
})();
