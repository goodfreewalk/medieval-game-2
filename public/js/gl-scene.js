// WebGL2-рендер всей сцены: terrain-чанки, батчинг спрайтов (ресурсы, здания,
// юниты, эффекты), перекраска командным цветом в шейдере (без масок и canvas-
// композитинга), цветные фигуры UI/выделений и виньетка — один canvas.
import {
  getArt,
  getArtBox,
  getArtUrl,
  getCoreAssetKeys,
  isArtReady,
  requestArt
} from "./art.js";
import { TILE_W, TILE_H } from "./shared/constants.js";
import { tileToProjected } from "./shared/iso.js";

const CHUNK_SIZE = 256;
const DEFAULT_TEXTURE_BUDGET = 340 * 1024 * 1024;
const DEFAULT_MAX_TEXTURE_SIDE = 2048;
// Крупные листы анимаций готовим в фоне через createImageBitmap (без блокировки
// кадра), затем загружаем в GPU по одной текстуре за кадр.
const LARGE_TEXTURE_PIXELS = 1200000;
// Держим в готовых ImageBitmap не больше двух текстур: иначе на телефоне
// одновременно висят десятки мегабайт листов, пока Worker готовит следующие.
const MAX_READY_PREPARED = 2;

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
in float aAlpha;
uniform vec2 uScale;
uniform vec2 uOffset;
out vec2 vUv;
out float vAlpha;
void main() {
  vUv = aUv;
  vAlpha = aAlpha;
  gl_Position = vec4(aPos * uScale + uOffset, 0.0, 1.0);
}`;

const SPRITE_FS = `#version 300 es
precision mediump float;
uniform sampler2D uTex;
uniform vec3 uColor;
uniform float uTintMode;
uniform vec4 uRule1; // hueMin, hueMax, satMin, satMax
uniform vec4 uRule2; // valMin, valMax, kScale, kMin
uniform float uKMax;
in vec2 vUv;
in float vAlpha;
out vec4 outColor;
void main() {
  vec4 base = texture(uTex, vUv);
  vec4 result = base;
  if (uTintMode > 0.5 && base.a > 0.039) {
    vec3 un = base.rgb / base.a;
    float r = un.r;
    float g = un.g;
    float b = un.b;
    float mx = max(r, max(g, b));
    float mn = min(r, min(g, b));
    float diff = mx - mn;
    if (diff > 1e-5 && mx >= uRule2.x && mx <= uRule2.y) {
      float sat = diff / mx;
      if (sat >= uRule1.z && sat <= uRule1.w) {
        float hue = 0.0;
        if (mx == r) hue = mod((g - b) / diff, 6.0);
        else if (mx == g) hue = (b - r) / diff + 2.0;
        else hue = (r - g) / diff + 4.0;
        hue *= 60.0;
        if (hue < 0.0) hue += 360.0;
        if (hue > uRule1.x && hue < uRule1.y) {
          float k = clamp(mx * uRule2.z, uRule2.w, uKMax);
          vec3 tinted = clamp(uColor * k, 0.0, 1.0);
          result = vec4(tinted * base.a, base.a);
        }
      }
    }
  }
  outColor = result * vAlpha;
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

const VIGNETTE_VS = `#version 300 es
in vec2 aPos;
void main() {
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const VIGNETTE_FS = `#version 300 es
precision mediump float;
uniform vec2 uSize;
uniform float uRadius;
out vec4 outColor;
void main() {
  vec2 p = gl_FragCoord.xy - uSize * 0.5;
  float dist = length(p);
  float t = clamp((dist / uRadius - 0.35) / 0.65, 0.0, 1.0);
  outColor = vec4(0.0, 0.0, 0.0, t * 0.32);
}`;

export class GLSceneRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.available = false;
    this.gl = null;
    this.chunks = [];
    this.textures = new Map();
    this.textureBytes = 0;
    this.textureBudget = DEFAULT_TEXTURE_BUDGET;
    this.maxTextureSide = DEFAULT_MAX_TEXTURE_SIDE;
    this.qualityGeneration = 0;
    this.preparedTextures = new Map();
    this.pendingTextures = new Map();
    this.prepareQueue = [];
    this.prepareActive = false;
    this.prepareActiveJob = null;
    this.prepareWorker = null;
    this.prepareWorkerFailed = false;
    this.prepareJobId = 0;
    this.failedTextures = new Set();
    this.corePreloadQueue = null;
    this.corePreloadIndex = 0;
    this.corePreloadTotal = 0;
    this.chunkScratch = null;
    this.frameId = 0;
    this.scale = [1, 1];
    this.offset = [0, 0];
    this.batches = [];
    this.spriteData = new Float32Array(0);
    this.spriteCapacity = 0;
    this.frameUploadMs = 0;
    this.frameUploadCount = 0;
    this.frameUploadBytes = 0;
    this.frameDrawCalls = 0;
    this.frameTexMs = 0;
    this.frameMipMs = 0;
    this.frameUploadKey = "";
    this.frameEvictions = 0;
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
      this.vignetteProgram = createProgram(gl, VIGNETTE_VS, VIGNETTE_FS);

      this.spriteLoc = {
        pos: gl.getAttribLocation(this.spriteProgram, "aPos"),
        uv: gl.getAttribLocation(this.spriteProgram, "aUv"),
        alpha: gl.getAttribLocation(this.spriteProgram, "aAlpha"),
        scale: gl.getUniformLocation(this.spriteProgram, "uScale"),
        offset: gl.getUniformLocation(this.spriteProgram, "uOffset"),
        tex: gl.getUniformLocation(this.spriteProgram, "uTex"),
        color: gl.getUniformLocation(this.spriteProgram, "uColor"),
        tintMode: gl.getUniformLocation(this.spriteProgram, "uTintMode"),
        rule1: gl.getUniformLocation(this.spriteProgram, "uRule1"),
        rule2: gl.getUniformLocation(this.spriteProgram, "uRule2"),
        kMax: gl.getUniformLocation(this.spriteProgram, "uKMax")
      };
      this.shapeLoc = {
        pos: gl.getAttribLocation(this.shapeProgram, "aPos"),
        color: gl.getAttribLocation(this.shapeProgram, "aColor"),
        scale: gl.getUniformLocation(this.shapeProgram, "uScale"),
        offset: gl.getUniformLocation(this.shapeProgram, "uOffset")
      };
      this.vignetteLoc = {
        pos: gl.getAttribLocation(this.vignetteProgram, "aPos"),
        size: gl.getUniformLocation(this.vignetteProgram, "uSize"),
        radius: gl.getUniformLocation(this.vignetteProgram, "uRadius")
      };

      // Спрайты: pos(2), uv(2), alpha(1) = 5 float, stride 20 байт.
      this.spriteVao = gl.createVertexArray();
      this.spriteVbo = gl.createBuffer();
      gl.bindVertexArray(this.spriteVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.spriteVbo);
      gl.enableVertexAttribArray(this.spriteLoc.pos);
      gl.vertexAttribPointer(this.spriteLoc.pos, 2, gl.FLOAT, false, 20, 0);
      gl.enableVertexAttribArray(this.spriteLoc.uv);
      gl.vertexAttribPointer(this.spriteLoc.uv, 2, gl.FLOAT, false, 20, 8);
      gl.enableVertexAttribArray(this.spriteLoc.alpha);
      gl.vertexAttribPointer(this.spriteLoc.alpha, 1, gl.FLOAT, false, 20, 16);

      // Фигуры: pos(2), rgba(4) = 6 float, stride 24 байта.
      this.shapeVao = gl.createVertexArray();
      this.shapeVbo = gl.createBuffer();
      gl.bindVertexArray(this.shapeVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.shapeVbo);
      gl.enableVertexAttribArray(this.shapeLoc.pos);
      gl.vertexAttribPointer(this.shapeLoc.pos, 2, gl.FLOAT, false, 24, 0);
      gl.enableVertexAttribArray(this.shapeLoc.color);
      gl.vertexAttribPointer(this.shapeLoc.color, 4, gl.FLOAT, false, 24, 8);

      // Виньетка: полноэкранный треугольник.
      this.vignetteVao = gl.createVertexArray();
      this.vignetteVbo = gl.createBuffer();
      gl.bindVertexArray(this.vignetteVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.vignetteVbo);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([-1, -1, 3, -1, -1, 3]),
        gl.STATIC_DRAW
      );
      gl.enableVertexAttribArray(this.vignetteLoc.pos);
      gl.vertexAttribPointer(this.vignetteLoc.pos, 2, gl.FLOAT, false, 8, 0);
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

  // Настройки уровня графики. DPR применяет main.js через resize(); при смене
  // размера листов старые анимационные текстуры сбрасываются и готовятся заново.
  applyQuality(settings = {}) {
    const side = Number(settings.maxTextureSide);
    const budgetMB = Number(settings.textureBudgetMB);
    const nextSide = Number.isFinite(side)
      ? Math.max(512, Math.min(4096, Math.round(side)))
      : DEFAULT_MAX_TEXTURE_SIDE;
    const nextBudget = Number.isFinite(budgetMB)
      ? Math.round(Math.max(64, Math.min(1024, budgetMB)) * 1024 * 1024)
      : DEFAULT_TEXTURE_BUDGET;
    const sideChanged = nextSide !== this.maxTextureSide;
    this.maxTextureSide = nextSide;
    this.textureBudget = nextBudget;
    if (sideChanged) this.resetAnimationTextures();
  }

  resetAnimationTextures() {
    const gl = this.gl;
    this.qualityGeneration += 1;
    for (const [key, entry] of this.textures) {
      if (!key.startsWith("anim/")) continue;
      if (gl) gl.deleteTexture(entry.tex);
      this.textureBytes = Math.max(0, this.textureBytes - entry.bytes);
      this.textures.delete(key);
    }
    for (const prepared of this.preparedTextures.values()) {
      prepared.source?.close?.();
    }
    this.preparedTextures.clear();
    this.pendingTextures.clear();
    this.prepareQueue.length = 0;
    // Активная задача Worker досчитается и будет отброшена по qualityGeneration.
  }

  uploadTexture(source, mipmap = true) {
    const gl = this.gl;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    let start = performance.now();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    this.frameTexMs += performance.now() - start;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    if (mipmap) {
      start = performance.now();
      gl.generateMipmap(gl.TEXTURE_2D);
      this.frameMipMs += performance.now() - start;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    } else {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    }
    return tex;
  }

  isLargeTexture(img) {
    const width = img.naturalWidth || img.width || 1;
    const height = img.naturalHeight || img.height || 1;
    return width * height > LARGE_TEXTURE_PIXELS;
  }

  // Готова ли текстура к отрисовке в этом кадре. Для крупных листов при первом
  // обращении запускает фоновую подготовку и возвращает false — рендер покажет
  // статичный спрайт вместо подвисания кадра. Метаданных из meta.json достаточно:
  // Worker сам скачивает, уменьшает и декодирует исходник вне главного потока.
  isTextureReady(key, box = null) {
    if (!this.isUsable()) return false;
    if (this.textures.has(key)) return true;
    if (this.failedTextures.has(key)) {
      // Worker не сработал — откатываемся на старую загрузку через art.js.
      const img = getArt(key);
      if (img) return Boolean(img.complete && img.naturalWidth);
      if (box || getArtBox(key)) requestArt(key);
      return false;
    }
    const img = getArt(key);
    if (img) {
      if (!img.complete || !img.naturalWidth) return false;
      if (!this.isLargeTexture(img)) return true;
      this.startPrepare(key, box || null);
      return false;
    }
    const info = box || getArtBox(key);
    if (!info) return false;
    if ((info.w || 0) * (info.h || 0) > LARGE_TEXTURE_PIXELS) {
      this.startPrepare(key, info);
      return false;
    }
    requestArt(key);
    return false;
  }

  // Заранее ставит крупный лист в очередь фоновой подготовки (например, для
  // юнитов следующей волны «Набегов»), не дожидаясь его появления в кадре.
  prefetch(key, box = null) {
    if (!this.isUsable() || this.textures.has(key) || this.failedTextures.has(key)) {
      return;
    }
    if (this.preparedTextures.has(key) || this.pendingTextures.has(key)) return;
    const info = box || getArtBox(key);
    if (!info) return;
    if ((info.w || 0) * (info.h || 0) <= LARGE_TEXTURE_PIXELS) return;
    this.startPrepare(key, info);
  }

  startPrepare(key, box = null) {
    if (
      this.textures.has(key) ||
      this.preparedTextures.has(key) ||
      this.pendingTextures.has(key) ||
      this.failedTextures.has(key)
    ) {
      return;
    }
    const img = getArt(key);
    const readyImg = img && img.complete && img.naturalWidth ? img : null;
    if (readyImg && !this.isLargeTexture(readyImg)) return;
    const info = box || getArtBox(key);
    const srcW = readyImg?.naturalWidth || info?.w || 0;
    const srcH = readyImg?.naturalHeight || info?.h || 0;
    const url = readyImg?.currentSrc || readyImg?.src || getArtUrl(key);
    if (!url || !srcW || !srcH) return;
    this.pendingTextures.set(key, true);
    this.prepareQueue.push({
      key,
      img: readyImg,
      url,
      srcW,
      srcH,
      generation: this.qualityGeneration
    });
    this.pumpPrepareQueue();
  }

  ensurePrepareWorker() {
    if (this.prepareWorker) return this.prepareWorker;
    if (this.prepareWorkerFailed) return null;
    if (typeof Worker !== "function") {
      this.prepareWorkerFailed = true;
      return null;
    }
    try {
      const worker = new Worker(new URL("./texture-worker.js", import.meta.url));
      worker.onmessage = (event) => this.onPrepareWorkerMessage(event.data);
      worker.onerror = (event) => {
        event?.preventDefault?.();
        this.prepareWorkerFailed = true;
        if (this.prepareWorker) {
          this.prepareWorker.terminate();
          this.prepareWorker = null;
        }
        if (this.prepareActiveJob) {
          this.finishPrepare(this.prepareActiveJob, null);
        }
      };
      this.prepareWorker = worker;
      return worker;
    } catch {
      this.prepareWorkerFailed = true;
      return null;
    }
  }

  onPrepareWorkerMessage(data) {
    const job = this.prepareActiveJob;
    if (!job || !data || data.id !== job.id) {
      data?.bitmap?.close?.();
      return;
    }
    this.finishPrepare(job, data.ok ? data.bitmap : null);
  }

  finishPrepare(job, bitmap) {
    this.prepareActive = false;
    this.prepareActiveJob = null;
    if (job.generation !== undefined && job.generation !== this.qualityGeneration) {
      // Пока готовился лист, пользователь сменил уровень графики — результат
      // старого размера отбрасываем, очередь уже пересобрана под новый размер.
      bitmap?.close?.();
      this.pumpPrepareQueue();
      return;
    }
    this.pendingTextures.delete(job.key);
    if (bitmap) {
      if (this.textures.has(job.key)) {
        bitmap.close?.();
      } else {
        const width = bitmap.width || 1;
        const height = bitmap.height || 1;
        const bytes = Math.round(width * height * 4 * 1.34);
        this.preparedTextures.set(job.key, {
          source: bitmap,
          w: width,
          h: height,
          bytes
        });
      }
    } else {
      // Worker/createImageBitmap не смогли — грузим старым синхронным путём.
      this.failedTextures.add(job.key);
    }
    if (this.preparedTextures.size < MAX_READY_PREPARED) this.pumpPrepareQueue();
  }

  pumpPrepareQueue() {
    if (this.prepareActive || this.prepareQueue.length === 0) return;
    if (this.preparedTextures.size >= MAX_READY_PREPARED) return;
    const job = this.prepareQueue.shift();
    this.prepareActive = true;
    this.prepareActiveJob = job;
    const srcW = job.srcW || 1;
    const srcH = job.srcH || 1;
    let targetW = srcW;
    let targetH = srcH;
    const maxSide = Math.max(srcW, srcH);
    if (maxSide > this.maxTextureSide) {
      const scale = this.maxTextureSide / maxSide;
      targetW = Math.max(1, Math.round(srcW * scale));
      targetH = Math.max(1, Math.round(srcH * scale));
    }
    const worker = this.ensurePrepareWorker();
    if (worker) {
      const id = ++this.prepareJobId;
      job.id = id;
      try {
        worker.postMessage({
          id,
          key: job.key,
          url: job.url,
          srcW,
          srcH,
          targetW,
          targetH
        });
      } catch {
        this.finishPrepare(job, null);
      }
      return;
    }
    // Fallback в главном потоке (если Worker недоступен): старый путь.
    try {
      if (typeof createImageBitmap !== "function" || !job.img) {
        this.finishPrepare(job, null);
        return;
      }
      const options = { premultiplyAlpha: "premultiply" };
      if (targetW !== srcW || targetH !== srcH) {
        options.resizeWidth = targetW;
        options.resizeHeight = targetH;
        options.resizeQuality = "high";
      }
      createImageBitmap(job.img, options).then(
        (bitmap) => this.finishPrepare(job, bitmap),
        () => this.finishPrepare(job, null)
      );
    } catch {
      this.finishPrepare(job, null);
    }
  }

  // Постепенно загружает базовые текстуры (terrain/ресурсы/здания/юниты) в
  // фоне, по бюджету времени на кадр: новые здания и ресурсы потом не дают
  // задержек при первом появлении.
  preloadStep(budgetMs = 4) {
    if (!this.isUsable()) {
      return { done: true, uploaded: 0, doneCount: 0, total: 0 };
    }
    if (!this.corePreloadQueue) {
      if (!isArtReady()) {
        return { done: false, uploaded: 0, doneCount: 0, total: 0 };
      }
      this.corePreloadQueue = getCoreAssetKeys();
      this.corePreloadTotal = this.corePreloadQueue.length;
      this.corePreloadIndex = 0;
    }
    const start = performance.now();
    let uploaded = 0;
    while (this.corePreloadIndex < this.corePreloadQueue.length) {
      const key = this.corePreloadQueue[this.corePreloadIndex];
      if (this.textures.has(key)) {
        this.corePreloadIndex += 1;
        continue;
      }
      const img = getArt(key);
      if (!img || !img.complete || !img.naturalWidth) {
        // После artReady отсутствие картинки означает ошибку загрузки — пропускаем.
        this.corePreloadIndex += 1;
        continue;
      }
      if (!this.getTexture(key)) break;
      uploaded += 1;
      this.corePreloadIndex += 1;
      if (performance.now() - start >= budgetMs) break;
    }
    return {
      done: this.corePreloadIndex >= this.corePreloadQueue.length,
      uploaded,
      doneCount: this.corePreloadIndex,
      total: this.corePreloadTotal
    };
  }

  getTextureStatus() {
    const coreDone = Boolean(
      this.corePreloadQueue && this.corePreloadIndex >= this.corePreloadQueue.length
    );
    return {
      coreDone,
      coreDoneCount: this.corePreloadQueue ? this.corePreloadIndex : 0,
      coreTotal: this.corePreloadTotal || 0,
      pending: this.preparedTextures.size + this.pendingTextures.size,
      prepared: this.preparedTextures.size,
      preparing: this.prepareActive ? 1 : 0,
      textures: this.textures.size,
      maxTextureSide: this.maxTextureSide,
      textureBudgetMB: Math.round(this.textureBudget / 1048576)
    };
  }

  // Загружаем не больше одной подготовленной текстуры за кадр: 10–20 МБ
  // лист перестаёт быть одним синхронным зависанием на 150–350 мс.
  uploadReadyTexture() {
    if (this.preparedTextures.size === 0) return;
    const next = this.preparedTextures.entries().next();
    if (next.done) return;
    const [key, prepared] = next.value;
    this.preparedTextures.delete(key);
    if (this.textures.has(key)) {
      prepared.source.close?.();
      this.pumpPrepareQueue();
      return;
    }
    const start = performance.now();
    this.evictIfNeeded(prepared.bytes, key);
    const tex = this.uploadTexture(prepared.source, true);
    prepared.source.close?.();
    const entry = {
      tex,
      w: prepared.w,
      h: prepared.h,
      bytes: prepared.bytes,
      lastFrame: this.frameId
    };
    this.textures.set(key, entry);
    this.textureBytes += prepared.bytes;
    this.frameUploadCount += 1;
    this.frameUploadBytes += prepared.bytes;
    this.frameUploadMs += performance.now() - start;
    this.frameUploadKey = key;
    this.pumpPrepareQueue();
  }

  getTexture(key) {
    const cached = this.textures.get(key);
    if (cached) {
      cached.lastFrame = this.frameId;
      return cached;
    }
    if (this.failedTextures.has(key)) {
      const img = getArt(key);
      if (!img || !img.complete || !img.naturalWidth) return null;
      return this.uploadSync(key, img);
    }
    const img = getArt(key);
    if (img) {
      if (!img.complete || !img.naturalWidth) return null;
      if (this.isLargeTexture(img)) {
        this.startPrepare(key, null);
        return null;
      }
      return this.uploadSync(key, img);
    }
    const info = getArtBox(key);
    if (info) this.startPrepare(key, info);
    return null;
  }

  uploadSync(key, img) {
    const start = performance.now();
    const srcW = img.naturalWidth || 1;
    const srcH = img.naturalHeight || 1;
    let source = img;
    let width = srcW;
    let height = srcH;
    // Большие листы анимаций уменьшаем до 2048 px по большей стороне: это
    // в 2.5–4 раза меньше GPU-памяти и времени загрузки/мипмапов, при этом
    // на экране с DPR 2 запас чёткости сохраняется (тело ~128/190 px).
    const maxSide = Math.max(srcW, srcH);
    if (maxSide > this.maxTextureSide) {
      const scale = this.maxTextureSide / maxSide;
      width = Math.max(1, Math.round(srcW * scale));
      height = Math.max(1, Math.round(srcH * scale));
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const cx = canvas.getContext("2d");
      cx.imageSmoothingEnabled = true;
      cx.imageSmoothingQuality = "high";
      cx.drawImage(img, 0, 0, width, height);
      source = canvas;
    }
    const bytes = Math.round(width * height * 4 * 1.34);
    this.evictIfNeeded(bytes, key);
    const tex = this.uploadTexture(source, true);
    const entry = { tex, w: width, h: height, bytes, lastFrame: this.frameId };
    this.textures.set(key, entry);
    this.textureBytes += bytes;
    this.frameUploadCount += 1;
    this.frameUploadBytes += bytes;
    this.frameUploadMs += performance.now() - start;
    this.frameUploadKey = key;
    return entry;
  }

  evictIfNeeded(extraBytes, currentKey) {
    const gl = this.gl;
    while (this.textureBytes + extraBytes > this.textureBudget) {
      let oldest = null;
      let oldestKey = null;
      for (const [key, entry] of this.textures) {
        if (key === currentKey) continue;
        if (entry.lastFrame >= this.frameId) continue;
        if (!oldest || entry.lastFrame < oldest.lastFrame) {
          oldest = entry;
          oldestKey = key;
        }
      }
      if (!oldest) return;
      gl.deleteTexture(oldest.tex);
      this.textures.delete(oldestKey);
      this.textureBytes -= oldest.bytes;
      this.frameEvictions += 1;
    }
  }

  getFrameStats() {
    return {
      uploads: this.frameUploadCount,
      uploadMs: this.frameUploadMs,
      uploadMB: this.frameUploadBytes / 1048576,
      texMs: this.frameTexMs,
      mipMs: this.frameMipMs,
      uploadKey: this.frameUploadKey,
      pending: this.preparedTextures.size + this.pendingTextures.size,
      evictions: this.frameEvictions,
      drawCalls: this.frameDrawCalls,
      textureMB: this.textureBytes / 1048576
    };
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
    let canvas = this.chunkScratch;
    if (!canvas || canvas.width !== w || canvas.height !== h) {
      canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      this.chunkScratch = canvas;
    }
    const cx = canvas.getContext("2d");
    cx.clearRect(0, 0, w, h);
    cx.drawImage(source, x, y, w, h, 0, 0, w, h);
    if (existingTexture) {
      gl.bindTexture(gl.TEXTURE_2D, existingTexture);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      const start = performance.now();
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
      const mipStart = performance.now();
      gl.generateMipmap(gl.TEXTURE_2D);
      this.frameTexMs += mipStart - start;
      this.frameMipMs += performance.now() - mipStart;
      return existingTexture;
    }
    return this.uploadTexture(canvas, true);
  }

  setTerrain(source) {
    if (!this.isUsable()) return;
    this.clearTerrain();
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

  updateTerrainTiles(source, tiles, offsetX) {
    if (!this.isUsable() || !this.chunks.length || !source) {
      this.setTerrain(source);
      return;
    }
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

  beginFrame(view, camera, offsetX) {
    if (!this.isUsable()) return;
    const gl = this.gl;
    this.frameId += 1;
    this.frameUploadMs = 0;
    this.frameUploadCount = 0;
    this.frameUploadBytes = 0;
    this.frameDrawCalls = 0;
    this.frameTexMs = 0;
    this.frameMipMs = 0;
    this.frameUploadKey = "";
    this.frameEvictions = 0;
    this.uploadReadyTexture();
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
    this.scale = [(2 * zoom) / view.width, (-2 * zoom) / view.height];
    this.offset = [
      (-2 * (camera.x + offsetX) * zoom) / view.width,
      (2 * camera.y * zoom) / view.height
    ];
    this.viewSize = [view.width, view.height];
    this.deviceSize = [width, height];
    this.deviceDpr = view.dpr;
  }

  drawTerrain(view, camera, offsetX) {
    if (!this.isUsable() || !this.chunks.length) return;
    const gl = this.gl;
    const zoom = camera.zoom;
    const halfW = view.width / (2 * zoom);
    const halfH = view.height / (2 * zoom);
    const centerX = camera.x + offsetX;
    const viewLeft = centerX - halfW - 64;
    const viewRight = centerX + halfW + 64;
    const viewTop = camera.y - halfH - 128;
    const viewBottom = camera.y + halfH + 64;
    if (!this.terrainQuad) this.terrainQuad = new Float32Array(6 * 5);
    const data = this.terrainQuad;
    gl.useProgram(this.spriteProgram);
    gl.uniform2f(this.spriteLoc.scale, this.scale[0], this.scale[1]);
    gl.uniform2f(this.spriteLoc.offset, this.offset[0], this.offset[1]);
    gl.uniform1i(this.spriteLoc.tex, 0);
    gl.uniform1f(this.spriteLoc.tintMode, 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindVertexArray(this.spriteVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.spriteVbo);
    for (const chunk of this.chunks) {
      if (
        chunk.x + chunk.w < viewLeft ||
        chunk.x > viewRight ||
        chunk.y + chunk.h < viewTop ||
        chunk.y > viewBottom
      ) {
        continue;
      }
      const x0 = chunk.x;
      const y0 = chunk.y;
      const x1 = chunk.x + chunk.w;
      const y1 = chunk.y + chunk.h;
      // TL, TR, BL, TR, BR, BL: pos(2), uv(2), alpha(1)
      data.set([
        x0, y0, 0, 0, 1,
        x1, y0, 1, 0, 1,
        x0, y1, 0, 1, 1,
        x1, y0, 1, 0, 1,
        x1, y1, 1, 1, 1,
        x0, y1, 0, 1, 1
      ]);
      gl.bindTexture(gl.TEXTURE_2D, chunk.tex);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STREAM_DRAW);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      this.frameDrawCalls += 1;
    }
    gl.bindVertexArray(null);
  }

  ensureSpriteCapacity(floats) {
    if (this.spriteData.length >= floats) return;
    let capacity = Math.max(2048, this.spriteData.length);
    while (capacity < floats) capacity *= 2;
    const next = new Float32Array(capacity);
    next.set(this.spriteData);
    this.spriteData = next;
  }

  pushSpriteQuad(data, offset, sprite) {
    let xTL, yTL, xTR, yTR, xBL, yBL, xBR, yBR;
    if (sprite.corners) {
      xTL = sprite.corners[0]; yTL = sprite.corners[1];
      xTR = sprite.corners[2]; yTR = sprite.corners[3];
      xBL = sprite.corners[4]; yBL = sprite.corners[5];
      xBR = sprite.corners[6]; yBR = sprite.corners[7];
    } else {
      const x0 = sprite.left;
      const y0 = sprite.top;
      const x1 = x0 + sprite.w;
      const y1 = y0 + sprite.h;
      xTL = x0; yTL = y0; xTR = x1; yTR = y0;
      xBL = x0; yBL = y1; xBR = x1; yBR = y1;
    }
    const u0 = sprite.u0, u1 = sprite.u1, v0 = sprite.v0, v1 = sprite.v1;
    const a = sprite.alpha === undefined ? 1 : sprite.alpha;
    data[offset++] = xTL; data[offset++] = yTL; data[offset++] = u0; data[offset++] = v0; data[offset++] = a;
    data[offset++] = xTR; data[offset++] = yTR; data[offset++] = u1; data[offset++] = v0; data[offset++] = a;
    data[offset++] = xBL; data[offset++] = yBL; data[offset++] = u0; data[offset++] = v1; data[offset++] = a;
    data[offset++] = xTR; data[offset++] = yTR; data[offset++] = u1; data[offset++] = v0; data[offset++] = a;
    data[offset++] = xBR; data[offset++] = yBR; data[offset++] = u1; data[offset++] = v1; data[offset++] = a;
    data[offset++] = xBL; data[offset++] = yBL; data[offset++] = u0; data[offset++] = v1; data[offset++] = a;
    return offset;
  }

  drawSprites(sprites) {
    if (!this.isUsable() || !sprites || !sprites.length) return;
    const gl = this.gl;
    const floatStride = 5;
    const floatsPerSprite = 6 * floatStride;
    this.ensureSpriteCapacity(sprites.length * floatsPerSprite);
    const data = this.spriteData;
    const batches = this.batches;
    batches.length = 0;
    let at = 0;
    let batchMeta = null;
    for (const sprite of sprites) {
      const imgEntry = this.getTexture(sprite.key);
      if (!imgEntry) continue;
      const color = sprite.color || [1, 1, 1];
      const rule = sprite.rule || null;
      const tintMode = sprite.useTint ? 1 : 0;
      const ruleKey = rule ? rule.id : "";
      const key = `${sprite.key}|${tintMode}|${ruleKey}|${color[0].toFixed(3)},${color[1].toFixed(3)},${color[2].toFixed(3)}`;
      if (!batchMeta || batchMeta.key !== key) {
        if (batchMeta) {
          batches.push({
            key: batchMeta.key,
            imgKey: batchMeta.imgKey,
            color: batchMeta.color,
            useTint: batchMeta.useTint,
            rule: batchMeta.rule,
            start: batchMeta.startFloat / floatStride,
            count: (at - batchMeta.startFloat) / floatStride
          });
        }
        batchMeta = {
          key,
          imgKey: sprite.key,
          color,
          useTint: sprite.useTint,
          rule,
          startFloat: at
        };
      }
      at = this.pushSpriteQuad(data, at, sprite);
    }
    if (batchMeta) {
      batches.push({
        key: batchMeta.key,
        imgKey: batchMeta.imgKey,
        color: batchMeta.color,
        useTint: batchMeta.useTint,
        rule: batchMeta.rule,
        start: batchMeta.startFloat / floatStride,
        count: (at - batchMeta.startFloat) / floatStride
      });
    }
    if (!at) return;
    gl.useProgram(this.spriteProgram);
    gl.uniform2f(this.spriteLoc.scale, this.scale[0], this.scale[1]);
    gl.uniform2f(this.spriteLoc.offset, this.offset[0], this.offset[1]);
    gl.uniform1i(this.spriteLoc.tex, 0);
    gl.bindVertexArray(this.spriteVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.spriteVbo);
    gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, at), gl.STREAM_DRAW);
    for (const b of batches) {
      const imgEntry = this.getTexture(b.imgKey);
      if (!imgEntry) continue;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, imgEntry.tex);
      if (b.useTint && b.rule) {
        gl.uniform1f(this.spriteLoc.tintMode, 1);
        gl.uniform3f(this.spriteLoc.color, b.color[0], b.color[1], b.color[2]);
        gl.uniform4f(this.spriteLoc.rule1, b.rule.hueMin, b.rule.hueMax, b.rule.satMin, b.rule.satMax);
        gl.uniform4f(this.spriteLoc.rule2, b.rule.valMin, b.rule.valMax, b.rule.kScale, b.rule.kMin);
        gl.uniform1f(this.spriteLoc.kMax, b.rule.kMax);
      } else {
        gl.uniform1f(this.spriteLoc.tintMode, 0);
      }
      gl.drawArrays(gl.TRIANGLES, b.start, b.count);
      this.frameDrawCalls += 1;
    }
    gl.bindVertexArray(null);
  }

  drawShapes(batch) {
    if (!this.isUsable() || !batch || !batch.count) return;
    const gl = this.gl;
    gl.useProgram(this.shapeProgram);
    gl.uniform2f(this.shapeLoc.scale, this.scale[0], this.scale[1]);
    gl.uniform2f(this.shapeLoc.offset, this.offset[0], this.offset[1]);
    gl.bindVertexArray(this.shapeVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.shapeVbo);
    gl.bufferData(gl.ARRAY_BUFFER, batch.data.subarray(0, batch.count), gl.STREAM_DRAW);
    gl.drawArrays(gl.TRIANGLES, 0, batch.count / 6);
    this.frameDrawCalls += 1;
    gl.bindVertexArray(null);
  }

  drawVignette() {
    if (!this.isUsable()) return;
    const gl = this.gl;
    gl.useProgram(this.vignetteProgram);
    gl.uniform2f(this.vignetteLoc.size, this.deviceSize[0], this.deviceSize[1]);
    const radius = Math.max(this.viewSize[0], this.viewSize[1]) * 0.75 * this.deviceDpr;
    gl.uniform1f(this.vignetteLoc.radius, radius);
    gl.bindVertexArray(this.vignetteVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.frameDrawCalls += 1;
    gl.bindVertexArray(null);
  }
}
