// Общий слой работы с ComfyUI для gen-sprite/gen-tile.
// Только HTTP: проверка готовности, отправка графа, ожидание истории, скачивание PNG.
import fs from 'node:fs';
import path from 'node:path';

export const COMFY = 'http://127.0.0.1:8188';
const LLAMA = 'http://127.0.0.1:8080/health';

// Пресеты проверены генерацией на этом ПК (см. C:\AI\general\PLATFORM.md)
export const MODELS = {
  illust: {
    label: 'Illustrious-XL + pixel-art-xl',
    size: 1024, steps: 25, cfg: 5.0, sampler: 'dpmpp_2m_sde', scheduler: 'karras',
    graph: (prompt, negative, o) => ({
      1: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'Illustrious-XL-v2.0.safetensors' } },
      2: { class_type: 'LoraLoader', inputs: { lora_name: 'pixel-art-xl.safetensors', strength_model: 0.8, strength_clip: 0.8, model: ['1', 0], clip: ['1', 1] } },
      3: { class_type: 'CLIPTextEncode', inputs: { text: prompt, clip: ['2', 1] } },
      4: { class_type: 'CLIPTextEncode', inputs: { text: negative, clip: ['2', 1] } },
      5: { class_type: 'EmptyLatentImage', inputs: { width: o.size, height: o.size, batch_size: 1 } },
      6: { class_type: 'KSampler', inputs: { seed: o.seed, steps: o.steps, cfg: o.cfg, sampler_name: o.sampler, scheduler: o.scheduler, denoise: 1, model: ['2', 0], positive: ['3', 0], negative: ['4', 0], latent_image: ['5', 0] } },
      7: { class_type: 'VAEDecode', inputs: { samples: ['6', 0], vae: ['1', 2] } },
      8: { class_type: 'SaveImage', inputs: { filename_prefix: o.prefix, images: ['7', 0] } },
    }),
  },
  sdxl: {
    label: 'SDXL base + pixel-art-xl',
    size: 1024, steps: 25, cfg: 8.0, sampler: 'dpmpp_2m', scheduler: 'karras',
    graph: (prompt, negative, o) => ({
      1: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'sd_xl_base_1.0.safetensors' } },
      2: { class_type: 'LoraLoader', inputs: { lora_name: 'pixel-art-xl.safetensors', strength_model: 0.8, strength_clip: 0.8, model: ['1', 0], clip: ['1', 1] } },
      3: { class_type: 'CLIPTextEncode', inputs: { text: prompt, clip: ['2', 1] } },
      4: { class_type: 'CLIPTextEncode', inputs: { text: negative, clip: ['2', 1] } },
      5: { class_type: 'EmptyLatentImage', inputs: { width: o.size, height: o.size, batch_size: 1 } },
      6: { class_type: 'KSampler', inputs: { seed: o.seed, steps: o.steps, cfg: o.cfg, sampler_name: o.sampler, scheduler: o.scheduler, denoise: 1, model: ['2', 0], positive: ['3', 0], negative: ['4', 0], latent_image: ['5', 0] } },
      7: { class_type: 'VAEDecode', inputs: { samples: ['6', 0], vae: ['1', 2] } },
      8: { class_type: 'SaveImage', inputs: { filename_prefix: o.prefix, images: ['7', 0] } },
    }),
  },
  sdxl_plain: {
    label: 'SDXL base (без пиксельной LoRA)',
    size: 1024, steps: 25, cfg: 7.5, sampler: 'dpmpp_2m', scheduler: 'karras',
    graph: (prompt, negative, o) => ({
      1: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'sd_xl_base_1.0.safetensors' } },
      2: { class_type: 'CLIPTextEncode', inputs: { text: prompt, clip: ['1', 1] } },
      3: { class_type: 'CLIPTextEncode', inputs: { text: negative, clip: ['1', 1] } },
      4: { class_type: 'EmptyLatentImage', inputs: { width: o.size, height: o.size, batch_size: 1 } },
      5: { class_type: 'KSampler', inputs: { seed: o.seed, steps: o.steps, cfg: o.cfg, sampler_name: o.sampler, scheduler: o.scheduler, denoise: 1, model: ['1', 0], positive: ['2', 0], negative: ['3', 0], latent_image: ['4', 0] } },
      6: { class_type: 'VAEDecode', inputs: { samples: ['5', 0], vae: ['1', 2] } },
      7: { class_type: 'SaveImage', inputs: { filename_prefix: o.prefix, images: ['6', 0] } },
    }),
  },
  sd15: {
    label: 'SD1.5 + PixelArtRedmond15V',
    size: 512, steps: 25, cfg: 7.0, sampler: 'dpmpp_2m', scheduler: 'karras',
    graph: (prompt, negative, o) => ({
      1: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'v1-5-pruned-emaonly-fp16.safetensors' } },
      2: { class_type: 'LoraLoader', inputs: { lora_name: 'PixelArtRedmond15V-PixelArt-PIXARFK.safetensors', strength_model: 0.8, strength_clip: 0.8, model: ['1', 0], clip: ['1', 1] } },
      3: { class_type: 'VAELoader', inputs: { vae_name: 'vae-ft-mse-840000-ema-pruned.safetensors' } },
      4: { class_type: 'CLIPTextEncode', inputs: { text: prompt, clip: ['2', 1] } },
      5: { class_type: 'CLIPTextEncode', inputs: { text: negative, clip: ['2', 1] } },
      6: { class_type: 'EmptyLatentImage', inputs: { width: o.size, height: o.size, batch_size: 1 } },
      7: { class_type: 'KSampler', inputs: { seed: o.seed, steps: o.steps, cfg: o.cfg, sampler_name: o.sampler, scheduler: o.scheduler, denoise: 1, model: ['2', 0], positive: ['4', 0], negative: ['5', 0], latent_image: ['6', 0] } },
      8: { class_type: 'VAEDecode', inputs: { samples: ['7', 0], vae: ['3', 0] } },
      9: { class_type: 'SaveImage', inputs: { filename_prefix: o.prefix, images: ['8', 0] } },
    }),
  },
  sd35: {
    label: 'SD3.5 Medium GGUF',
    size: 1024, steps: 20, cfg: 5.0, sampler: 'euler', scheduler: 'simple',
    graph: (prompt, negative, o) => ({
      1: { class_type: 'UnetLoaderGGUF', inputs: { unet_name: 'sd3.5_medium-Q8_0.gguf' } },
      2: { class_type: 'TripleCLIPLoader', inputs: { clip_name1: 'clip_l.safetensors', clip_name2: 'clip_g.safetensors', clip_name3: 't5xxl_fp8_e4m3fn.safetensors', type: 'sd3' } },
      3: { class_type: 'VAELoader', inputs: { vae_name: 'sd3.5_vae_fp16.safetensors' } },
      4: { class_type: 'ModelSamplingSD3', inputs: { shift: 3.0, model: ['1', 0] } },
      5: { class_type: 'CLIPTextEncode', inputs: { text: prompt, clip: ['2', 0] } },
      6: { class_type: 'CLIPTextEncode', inputs: { text: negative, clip: ['2', 0] } },
      7: { class_type: 'EmptySD3LatentImage', inputs: { width: o.size, height: o.size, batch_size: 1 } },
      8: { class_type: 'KSampler', inputs: { seed: o.seed, steps: o.steps, cfg: o.cfg, sampler_name: o.sampler, scheduler: o.scheduler, denoise: 1, model: ['4', 0], positive: ['5', 0], negative: ['6', 0], latent_image: ['7', 0] } },
      9: { class_type: 'VAEDecode', inputs: { samples: ['8', 0], vae: ['3', 0] } },
      10: { class_type: 'SaveImage', inputs: { filename_prefix: o.prefix, images: ['9', 0] } },
    }),
  },
  flux4b: {
    label: 'FLUX.2 klein 4B GGUF',
    size: 1024, steps: 4, cfg: 1.0, sampler: 'euler', scheduler: 'simple',
    unet: 'flux-2-klein-4b-Q4_K_M.gguf',
    clip: 'qwen_3_4b_fp4_flux2.safetensors',
    graph: (prompt, negative, o) => flux(prompt, negative, o, 'flux-2-klein-4b-Q4_K_M.gguf', 'qwen_3_4b_fp4_flux2.safetensors'),
  },
  flux9b: {
    label: 'FLUX.2 klein 9B GGUF',
    size: 1024, steps: 4, cfg: 1.0, sampler: 'euler', scheduler: 'simple',
    unet: 'flux-2-klein-9b-Q4_K_M.gguf',
    clip: 'qwen_3_8b_fp8mixed.safetensors',
    graph: (prompt, negative, o) => flux(prompt, negative, o, 'flux-2-klein-9b-Q4_K_M.gguf', 'qwen_3_8b_fp8mixed.safetensors'),
  },
};

function flux(prompt, negative, o, unet, clip) {
  return {
    1: { class_type: 'UnetLoaderGGUF', inputs: { unet_name: unet } },
    2: { class_type: 'CLIPLoader', inputs: { clip_name: clip, type: 'flux2', device: 'default' } },
    3: { class_type: 'VAELoader', inputs: { vae_name: 'flux2-vae.safetensors' } },
    4: { class_type: 'CLIPTextEncode', inputs: { text: prompt, clip: ['2', 0] } },
    5: { class_type: 'CLIPTextEncode', inputs: { text: negative, clip: ['2', 0] } },
    6: { class_type: 'EmptyFlux2LatentImage', inputs: { width: o.size, height: o.size, batch_size: 1 } },
    7: { class_type: 'KSampler', inputs: { seed: o.seed, steps: o.steps, cfg: o.cfg, sampler_name: o.sampler, scheduler: o.scheduler, denoise: 1, model: ['1', 0], positive: ['4', 0], negative: ['5', 0], latent_image: ['6', 0] } },
    8: { class_type: 'VAEDecode', inputs: { samples: ['7', 0], vae: ['3', 0] } },
    9: { class_type: 'SaveImage', inputs: { filename_prefix: o.prefix, images: ['8', 0] } },
  };
}

export async function ensureComfy() {
  try {
    const r = await fetch(`${COMFY}/system_stats`, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) throw new Error(`http ${r.status}`);
  } catch {
    throw new Error('ComfyUI не отвечает на http://127.0.0.1:8188 — запусти `powershell -ExecutionPolicy Bypass -File C:\\AI\\start-comfy.ps1` (он остановит llama-server)');
  }
  try {
    const r = await fetch(LLAMA, { signal: AbortSignal.timeout(3000) });
    if (r.ok) console.error('ВНИМАНИЕ: llama-server занимает VRAM — генерация будет медленной или упадёт. Сначала `C:\\AI\\stop-llm.ps1`.');
  } catch { /* локальный LLM не запущен — это норма */ }
}

export async function render(graph, { timeoutMs = 600000, pollMs = 2000 } = {}) {
  const res = await fetch(`${COMFY}/prompt`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: graph, client_id: 'medieval-gen' }),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`POST /prompt -> ${res.status}: ${(await res.text()).slice(0, 800)}`);
  const { prompt_id: id } = await res.json();
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    await new Promise((r) => setTimeout(r, pollMs));
    const h = await (await fetch(`${COMFY}/history/${id}`, { signal: AbortSignal.timeout(20000) })).json();
    const item = h[id];
    if (!item) continue;
    const status = item.status || {};
    if (status.status_str !== 'success') {
      const msgs = (status.messages || []).map((m) => (Array.isArray(m) ? m[1] : m));
      throw new Error(`генерация завершилась со статусом ${status.status_str}: ${JSON.stringify(msgs).slice(0, 800)}`);
    }
    const files = [];
    for (const out of Object.values(item.outputs || {})) {
      for (const im of out.images || []) files.push(im);
    }
    if (!files.length) throw new Error('в истории нет выходных изображений');
    return { files, elapsedMs: Date.now() - t0, id };
  }
  throw new Error(`ожидание превысило ${Math.round(timeoutMs / 1000)} с (prompt_id=${id})`);
}

export async function download(file, dest) {
  const url = `${COMFY}/view?type=output&subfolder=${encodeURIComponent(file.subfolder || '')}&filename=${encodeURIComponent(file.filename)}`;
  const buf = Buffer.from(await (await fetch(url, { signal: AbortSignal.timeout(60000) })).arrayBuffer());
  fs.mkdirSync(dest.replace(/[\\/][^\\/]*$/, ''), { recursive: true });
  fs.writeFileSync(dest, buf);
  return { dest, bytes: buf.length };
}

// Загрузка картинки-референса во входную папку ComfyUI.
export async function uploadImage(file) {
  const form = new FormData();
  form.append(
    'image',
    new Blob([fs.readFileSync(file)], { type: 'image/png' }),
    path.basename(file)
  );
  form.append('overwrite', 'true');
  const response = await fetch(`${COMFY}/upload/image`, { method: 'POST', body: form });
  if (!response.ok) {
    throw new Error(`upload ${file} -> ${response.status}: ${(await response.text()).slice(0, 300)}`);
  }
  return (await response.json()).name;
}

// Редактирование по референсу (FLUX.2 klein): сохраняет персонажа,
// меняет только позу из промпта. Схема повторяет blueprint
// "Image Edit (Flux.2 Klein 4B)" из ComfyUI.
export function fluxEditGraph(prompt, negative, o) {
  return {
    1: { class_type: 'UnetLoaderGGUF', inputs: { unet_name: o.unet } },
    2: { class_type: 'CLIPLoader', inputs: { clip_name: o.clip, type: 'flux2', device: 'default' } },
    3: { class_type: 'VAELoader', inputs: { vae_name: 'flux2-vae.safetensors' } },
    4: { class_type: 'LoadImage', inputs: { image: o.ref } },
    5: { class_type: 'ImageScaleToTotalPixels', inputs: { image: ['4', 0], upscale_method: 'nearest-exact', megapixels: 1.0, resolution_steps: 1 } },
    6: { class_type: 'VAEEncode', inputs: { pixels: ['5', 0], vae: ['3', 0] } },
    7: { class_type: 'CLIPTextEncode', inputs: { text: prompt, clip: ['2', 0] } },
    8: { class_type: 'CLIPTextEncode', inputs: { text: negative, clip: ['2', 0] } },
    9: { class_type: 'ReferenceLatent', inputs: { conditioning: ['7', 0], latent: ['6', 0] } },
    10: { class_type: 'ReferenceLatent', inputs: { conditioning: ['8', 0], latent: ['6', 0] } },
    11: { class_type: 'RandomNoise', inputs: { noise_seed: o.seed } },
    12: { class_type: 'KSamplerSelect', inputs: { sampler_name: 'euler' } },
    13: { class_type: 'Flux2Scheduler', inputs: { steps: o.steps, width: o.width, height: o.height } },
    14: { class_type: 'CFGGuider', inputs: { model: ['1', 0], positive: ['9', 0], negative: ['10', 0], cfg: o.cfg } },
    15: { class_type: 'SamplerCustomAdvanced', inputs: { noise: ['11', 0], guider: ['14', 0], sampler: ['12', 0], sigmas: ['13', 0], latent_image: ['16', 0] } },
    16: { class_type: 'EmptyFlux2LatentImage', inputs: { width: o.width, height: o.height, batch_size: 1 } },
    17: { class_type: 'VAEDecode', inputs: { samples: ['15', 0], vae: ['3', 0] } },
    18: { class_type: 'SaveImage', inputs: { filename_prefix: o.prefix, images: ['17', 0] } }
  };
}

export function parseArgs(spec) {
  // Ключи со значением 'on'/'off' по умолчанию — это флаги-переключатели:
  // важно само их наличие, а не следующее слово.
  const boolKeys = new Set(
    Object.entries(spec).filter(([, def]) => def === 'on' || def === 'off').map(([k]) => k)
  );
  const out = {};
  for (const [name, def] of Object.entries(spec)) {
    const i = process.argv.indexOf(`--${name}`);
    if (i < 0) {
      out[name] = def;
      continue;
    }
    if (boolKeys.has(name)) {
      const next = process.argv[i + 1];
      if (next === 'on' || next === 'off') {
        out[name] = next;
      } else {
        out[name] = def === 'on' ? 'off' : 'on';
      }
      continue;
    }
    const next = process.argv[i + 1];
    out[name] = next !== undefined && !next.startsWith('--') ? next : def;
  }
  return out;
}
