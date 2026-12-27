// WebGL2-рендер фона сцены: terrain-чанки и батчинг спрайтов растительности/ресурсов.
// Юниты, здания, эффекты и UI остаются на 2D-оверлее (public/js/render.js),
// а сотни деревьев/ресурсов рисуются одним-двумя десятками draw call.
import { getArt } from "./art.js";
import { TILE_W, TILE_H } from "./shared/constants.js";
import { tileToProjected } from "./shared/iso.js";

const CHUNK_SIZE = 1024;
const SHADOW_SEGMENTS = 12;

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`shader compile failed: ${log}`);
  }
  return shader;
}

function createProgram(gl, vsSource, fsSource) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSource);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSource);
  const program = gl.createProgram();
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program);
    gl.deleteProgram(program);
    throw new Error(`program link failed: ${log}`);
  }
  return program;
}

const SPRITE_VS = `#version 300 es
in vec2 aPos;
in vec2 aUv;
uniform vec2 uScale;
uniform vec2 uOffset;
out vec2 vUv;
void main() {
  vUv = aUv;
  gl_Position = vec4(aPos * uScale + uOffset, 0.0, 1.0);
}`;

const SPRITE_FS = `#version 300 es
precision mediump float;
uniform sampler2D uTex;
in vec2 vUv;
out vec4 outColor;
void main() {
  outColor = texture(uTex, vUv);
}`;

const SHAPE_VS = `#version 300 es
in vec2 aPos;
in vec4 aColor;
uniform vec2 uScale;
uniform vec2 uOffset;
out vec4 vColor;
void main() {
  vColor = aColor;
  gl_Position = vec4(aPos * uScale + uOffset, 0.0, 1.0);
}`;

const SHAPE_FS = `#version 300 es
precision mediump float;
in vec4 vColor;
out vec4 outColor;
void main() {
  outColor = vec4(vColor.rgb * vColor.a, vColor.a);
}`;

export class GLSceneRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.available = false;
    this.gl = null;
    this.chunks = [];
    this.textures = new Map();
    this.terrainSource = null;
    this.spriteCapacity = 0;
    this.spriteData = new Float32Array(0);
    this.shapeCapacity = 0;
    this.shapeData = new Float32Array(0);
    this.batches = [];
    try {
      const gl = canvas.getContext("webgl2", {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        premultipliedAlpha: true,
        preserveDrawingBuffer: false,
        powerPreference: "high-performance"
      });
      if (!gl) return;
      this.gl = gl;
      this.spriteProgram = createProgram(gl, SPRITE_VS, SPRITE_FS);
      this.shapeProgram = createProgram(gl, SHAPE_VS, SHAPE_FS);
      this.spriteLoc = {
        pos: gl.getAttribLocation(this.spriteProgram, "aPos"),
        uv: gl.getAttribLocation(this.spriteProgram, "aUv"),
        scale: gl.getUniformLocation(this.spriteProgram, "uScale"),
        offset: gl.getUniformLocation(this.spriteProgram, "uOffset"),
        tex: gl.getUniformLocation(this.spriteProgram, "uTex")
      };
      this.shapeLoc = {
        pos: gl.getAttribLocation(this.shapeProgram, "aPos"),
        color: gl.getAttribLocation(this.shapeProgram, "aColor"),
        scale: gl.getUniformLocation(this.shapeProgram, "uScale"),
        offset: gl.getUniformLocation(this.shapeProgram, "uOffset")
      };
      this.spriteVao = gl.createVertexArray();
      this.spriteVbo = gl.createBuffer();
      gl.bindVertexArray(this.spriteVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.spriteVbo);
      gl.enableVertexAttribArray(this.spriteLoc.pos);
      gl.vertexAttribPointer(this.spriteLoc.pos, 2, gl.FLOAT, false, 16, 0);
      gl.enableVertexAttribArray(this.spriteLoc.uv);
      gl.vertexAttribPointer(this.spriteLoc.uv, 2, gl.FLOAT, false, 16, 8);

      this.shapeVao = gl.createVertexArray();
      this.shapeVbo = gl.createBuffer();
      gl.bindVertexArray(this.shapeVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.shapeVbo);
      gl.enableVertexAttribArray(this.shapeLoc.pos);
      gl.vertexAttribPointer(this.shapeLoc.pos, 2, gl.FLOAT, false, 24, 0);
      gl.enableVertexAttribArray(this.shapeLoc.color);
      gl.vertexAttribPointer(this.shapeLoc.color, 4, gl.FLOAT, false, 24, 8);
      gl.bindVertexArray(null);

      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      this.available = true;
      canvas.addEventListener("webglcontextlost", (event) => event.preventDefault());
    } catch {
      this.available = false;
      this.gl = null;
    }
  }

  isUsable() {
    return this.available && this.gl && !this.gl.isContextLost();
  }

  uploadTexture(source, mipmap = true) {
    const gl = this.gl;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    if (mipmap) {
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    } else {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    }
    return tex;
  }

  getSpriteTexture(key) {
    const cached = this.textures.get(key);
    if (cached) return cached;
    const img = getArt(key);
    if (!img || !img.complete || !img.naturalWidth) return null;
    const tex = this.uploadTexture(img, true);
    const entry = { tex, w: img.naturalWidth, h: img.naturalHeight };
    this.textures.set(key, entry);
    return entry;
  }

  clearTerrain() {
    const gl = this.gl;
    for (const chunk of this.chunks) {
      if (chunk.tex) gl.deleteTexture(chunk.tex);
    }
    this.chunks = [];
  }

  uploadChunk(source, x, y, w, h, existingTexture = null) {
    const gl = this.gl;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    canvas.getContext("2d").drawImage(source, x, y, w, h, 0, 0, w, h);
    if (existingTexture) {
      gl.bindTexture(gl.TEXTURE_2D, existingTexture);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
      gl.generateMipmap(gl.TEXTURE_2D);
      return existingTexture;
    }
    return this.uploadTexture(canvas, true);
  }

  setTerrain(source) {
    if (!this.isUsable()) return;
    this.clearTerrain();
    this.terrainSource = source;
    if (!source || !source.width || !source.height) return;
    for (let y = 0; y < source.height; y += CHUNK_SIZE) {
      for (let x = 0; x < source.width; x += CHUNK_SIZE) {
        const w = Math.min(CHUNK_SIZE, source.width - x);
        const h = Math.min(CHUNK_SIZE, source.height - y);
        const tex = this.uploadChunk(source, x, y, w, h);
        this.chunks.push({ x, y, w, h, tex });
      }
    }
  }

  // После вырубки/изменения клетки перепекается весь terrain-canvas, но в GPU
  // перезаливаем только чанки, пересекающие изменившиеся клетки.
  updateTerrainTiles(source, tiles, offsetX) {
    if (!this.isUsable() || !this.chunks.length || !source) {
      this.setTerrain(source);
      return;
    }
    this.terrainSource = source;
    const dirtyChunks = new Set();
    const margin = 64;
    for (const tile of tiles) {
      const point = tileToProjected(tile.x, tile.y);
      const left = point.x + offsetX - TILE_W / 2 - margin;
      const right = point.x + offsetX + TILE_W / 2 + margin;
      const top = point.y - margin;
      const bottom = point.y + TILE_H + margin;
      for (let index = 0; index < this.chunks.length; index++) {
        const chunk = this.chunks[index];
        if (
          right >= chunk.x &&
          left <= chunk.x + chunk.w &&
          bottom >= chunk.y &&
          top <= chunk.y + chunk.h
        ) {
          dirtyChunks.add(index);
        }
      }
    }
    for (const index of dirtyChunks) {
      const chunk = this.chunks[index];
      this.uploadChunk(source, chunk.x, chunk.y, chunk.w, chunk.h, chunk.tex);
    }
  }

  ensureSpriteCapacity(floats) {
    if (this.spriteData.length >= floats) return;
    let capacity = Math.max(1024, this.spriteData.length);
    while (capacity < floats) capacity *= 2;
    const next = new Float32Array(capacity);
    next.set(this.spriteData);
    this.spriteData = next;
  }

  ensureShapeCapacity(floats) {
    if (this.shapeData.length >= floats) return;
    let capacity = Math.max(1024, this.shapeData.length);
    while (capacity < floats) capacity *= 2;
    const next = new Float32Array(capacity);
    next.set(this.shapeData);
    this.shapeData = next;
  }

  appendQuad(data, offset, left, top, right, bottom, u0, v0, u1, v1) {
    // (left,top), (right,top), (left,bottom), (right,top), (right,bottom), (left,bottom)
    data[offset++] = left; data[offset++] = top; data[offset++] = u0; data[offset++] = v0;
    data[offset++] = right; data[offset++] = top; data[offset++] = u1; data[offset++] = v0;
    data[offset++] = left; data[offset++] = bottom; data[offset++] = u0; data[offset++] = v1;
    data[offset++] = right; data[offset++] = top; data[offset++] = u1; data[offset++] = v0;
    data[offset++] = right; data[offset++] = bottom; data[offset++] = u1; data[offset++] = v1;
    data[offset++] = left; data[offset++] = bottom; data[offset++] = u0; data[offset++] = v1;
    return offset;
  }

  drawQuad(data, floats, tex) {
    const gl = this.gl;
    gl.useProgram(this.spriteProgram);
    gl.uniform1i(this.spriteLoc.tex, 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.bindVertexArray(this.spriteVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.spriteVbo);
    gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, floats), gl.STREAM_DRAW);
    gl.drawArrays(gl.TRIANGLES, 0, floats / 4);
  }

  render(view, camera, offsetX, sprites, shadows) {
    if (!this.isUsable()) return;
    const gl = this.gl;
    const width = Math.max(1, Math.round(view.width * view.dpr));
    const height = Math.max(1, Math.round(view.height * view.dpr));
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    gl.viewport(0, 0, width, height);
    gl.clearColor(0.039, 0.051, 0.043, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    const zoom = camera.zoom;
    const scaleX = (2 * zoom) / view.width;
    const scaleY = (-2 * zoom) / view.height;
    const offsetClipX = (-2 * (camera.x + offsetX) * zoom) / view.width;
    const offsetClipY = (2 * camera.y * zoom) / view.height;
    const scale = [scaleX, scaleY];
    const offset = [offsetClipX, offsetClipY];

    // 1. Terrain-чанки (только пересекающие экран).
    const halfW = view.width / (2 * zoom);
    const halfH = view.height / (2 * zoom);
    const centerX = camera.x + offsetX;
    const viewLeft = centerX - halfW - 64;
    const viewRight = centerX + halfW + 64;
    const viewTop = camera.y - halfH - 128;
    const viewBottom = camera.y + halfH + 64;
    if (this.chunks.length) {
      gl.useProgram(this.spriteProgram);
      gl.uniform2f(this.spriteLoc.scale, scale[0], scale[1]);
      gl.uniform2f(this.spriteLoc.offset, offset[0], offset[1]);
      gl.uniform1i(this.spriteLoc.tex, 0);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindVertexArray(this.spriteVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.spriteVbo);
      let terrainData = this.terrainQuadData || null;
      if (!terrainData) terrainData = this.terrainQuadData = new Float32Array(24);
      for (const chunk of this.chunks) {
        if (
          chunk.x + chunk.w < viewLeft ||
          chunk.x > viewRight ||
          chunk.y + chunk.h < viewTop ||
          chunk.y > viewBottom
        ) {
          continue;
        }
        this.appendQuad(
          terrainData, 0,
          chunk.x, chunk.y, chunk.x + chunk.w, chunk.y + chunk.h,
          0, 0, 1, 1
        );
        gl.bindTexture(gl.TEXTURE_2D, chunk.tex);
        gl.bufferData(gl.ARRAY_BUFFER, terrainData, gl.STREAM_DRAW);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }
    }

    // 2. Тени растительности (пачка цветных треугольников).
    if (shadows && shadows.length) {
      const vertsPerShadow = SHADOW_SEGMENTS * 3;
      const floatsPerShadow = vertsPerShadow * 6;
      const totalFloats = shadows.length * floatsPerShadow;
      this.ensureShapeCapacity(totalFloats);
      const data = this.shapeData;
      let at = 0;
      for (const shadow of shadows) {
        const { x, y, rx, ry, color } = shadow;
        const r = color[0], g = color[1], b = color[2], a = color[3];
        let prevX = x + rx;
        let prevY = y;
        for (let i = 1; i <= SHADOW_SEGMENTS; i++) {
          const angle = (Math.PI * 2 * i) / SHADOW_SEGMENTS;
          const nx = x + Math.cos(angle) * rx;
          const ny = y + Math.sin(angle) * ry;
          // центр
          data[at++] = x; data[at++] = y; data[at++] = r; data[at++] = g; data[at++] = b; data[at++] = a;
          // предыдущая точка
          data[at++] = prevX; data[at++] = prevY; data[at++] = r; data[at++] = g; data[at++] = b; data[at++] = a;
          // текущая точка
          data[at++] = nx; data[at++] = ny; data[at++] = r; data[at++] = g; data[at++] = b; data[at++] = a;
          prevX = nx;
          prevY = ny;
        }
      }
      if (at > 0) {
        gl.useProgram(this.shapeProgram);
        gl.uniform2f(this.shapeLoc.scale, scale[0], scale[1]);
        gl.uniform2f(this.shapeLoc.offset, offset[0], offset[1]);
        gl.bindVertexArray(this.shapeVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.shapeVbo);
        gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, at), gl.STREAM_DRAW);
        gl.drawArrays(gl.TRIANGLES, 0, at / 6);
      }
    }

    // 3. Спрайты растительности/ресурсов: порядок по глубине сохраняем
    // run-length батчами (соседние спрайты одного ключа текстуры — один draw call).
    if (sprites && sprites.length) {
      const floatsPerSprite = 24;
      this.ensureSpriteCapacity(sprites.length * floatsPerSprite);
      const data = this.spriteData;
      const batches = this.batches;
      batches.length = 0;
      let at = 0;
      let batchKey = null;
      let batchStart = 0;
      for (const sprite of sprites) {
        const entry = this.getSpriteTexture(sprite.key);
        if (!entry) continue;
        const u0 = sprite.flip ? sprite.u1 : sprite.u0;
        const u1 = sprite.flip ? sprite.u0 : sprite.u1;
        if (sprite.key !== batchKey) {
          if (batchKey !== null) {
            batches.push({ key: batchKey, start: batchStart / 4, count: (at - batchStart) / 4 });
          }
          batchKey = sprite.key;
          batchStart = at;
        }
        at = this.appendQuad(
          data, at,
          sprite.left, sprite.top, sprite.left + sprite.w, sprite.top + sprite.h,
          u0, sprite.v0, u1, sprite.v1
        );
      }
      if (batchKey !== null) {
        batches.push({ key: batchKey, start: batchStart / 4, count: (at - batchStart) / 4 });
      }
      if (at > 0) {
        gl.useProgram(this.spriteProgram);
        gl.uniform2f(this.spriteLoc.scale, scale[0], scale[1]);
        gl.uniform2f(this.spriteLoc.offset, offset[0], offset[1]);
        gl.uniform1i(this.spriteLoc.tex, 0);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindVertexArray(this.spriteVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.spriteVbo);
        gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, at), gl.STREAM_DRAW);
        for (const batch of batches) {
          const entry = this.getSpriteTexture(batch.key);
          if (!entry) continue;
          gl.bindTexture(gl.TEXTURE_2D, entry.tex);
          gl.drawArrays(gl.TRIANGLES, batch.start, batch.count);
        }
      }
    }
    gl.bindVertexArray(null);
  }
}
