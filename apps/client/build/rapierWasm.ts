import { createHash } from 'node:crypto';
import type { Plugin } from 'vite';

/**
 * The physics engine package (@dimforge/rapier3d-deterministic-compat) ships its
 * WebAssembly inlined as a base64 string: about 4 MB of JavaScript that the
 * browser must download, parse and decode before it can compile anything.
 *
 * For production builds this plugin decodes that string, emits it as a
 * normal hashed `.wasm` file, and replaces the string with that file's URL.
 * The engine's own loader (wasm-bindgen) then fetches it with
 * `WebAssembly.instantiateStreaming`, which compiles while downloading, and
 * the file is cached separately from the game code.
 *
 * The bytes are exactly the ones the package inlined, so the engine is
 * unchanged. If the package changes shape and the pattern isn't found, the
 * build fails rather than silently shipping the inlined copy.
 */
const INLINE = /module_or_path:\s*([A-Za-z_$][\w$]*)\.toByteArray\("(AGFzbQ[A-Za-z0-9+/=]+)"\)(\.buffer)?/;

export function rapierWasm(): Plugin {
  return {
    name: 'pinaction:rapier-wasm',
    apply: 'build',
    transform(code, id) {
      if (!/rapier3d(?:-deterministic)?-compat[\\/]dist[\\/]rapier\.mjs$/.test(id)) return null;
      const m = INLINE.exec(code);
      if (!m) this.error('rapier-wasm: inlined WebAssembly not found in rapier.mjs (package changed?)');
      const bytes = Buffer.from(m[2], 'base64');
      // "\0asm" magic number.
      if (bytes.readUInt32BE(0) !== 0x0061736d) this.error('rapier-wasm: inlined data is not WebAssembly');
      const ref = this.emitFile({ type: 'asset', name: 'rapier.wasm', source: bytes });
      this.info?.(
        `rapier-wasm: ${(bytes.length / 1e6).toFixed(2)} MB, sha256 ${createHash('sha256').update(bytes).digest('hex').slice(0, 12)}`,
      );
      return {
        // wasm-bindgen fetches a string path itself (and streams the compile).
        code: code.slice(0, m.index) + `module_or_path:import.meta.ROLLUP_FILE_URL_${ref}` + code.slice(m.index + m[0].length),
        map: null,
      };
    },
  };
}
