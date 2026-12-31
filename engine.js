// Runs the parser. Each file gets a fresh copy, so one bad file cannot affect the next.
(function () {
  let ready;

  function load() {
    if (!ready) {
      const bytes = Uint8Array.from(atob(window.REMIT_WASM), (c) => c.charCodeAt(0));
      ready = WebAssembly.compile(bytes);
    }
    return ready;
  }

  // 835 files are usually plain ASCII, but some payers send Windows-encoded names.
  function toUtf8(buffer) {
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(buffer);
      return new Uint8Array(buffer);
    } catch {
      return new TextEncoder().encode(new TextDecoder('windows-1252').decode(buffer));
    }
  }

  async function read(buffer) {
    const input = toUtf8(buffer);
    const { exports: e } = await WebAssembly.instantiate(await load(), {});
    if (e.__wasm_call_ctors) e.__wasm_call_ctors();
    const alloc = (n) => {
      const p = e.blood_alloc(n, 16) >>> 0;
      if (p === 0) throw new Error('out of memory');
      return p;
    };
    const inAt = alloc(input.length || 1);
    new Uint8Array(e.memory.buffer, inAt, input.length).set(input);
    let room = input.length * 6 + 65536;
    for (let tries = 0; tries < 2; tries++) {
      const outAt = alloc(room);
      const size = Number(e.remit_parse(inAt, input.length, outAt, room));
      if (size <= room) return JSON.parse(new TextDecoder().decode(new Uint8Array(e.memory.buffer, outAt, size)));
      e.blood_free(outAt, room);
      room = size;
    }
    throw new Error('report did not fit');
  }

  window.Remit = { read };
})();
