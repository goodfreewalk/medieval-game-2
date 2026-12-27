// Диагностика производительности для теста (включается ?perf=1).
// Собирает интервалы кадров, тайминги этапов кадра, промахи кэшей,
// движение/зум камеры, long tasks и отправляет батчи на сервер.
import { getRenderStats } from "./render.js";
import { getArtStats } from "./art.js";

const FLUSH_MS = 5000;

export function createPerfLogger({ getBuild, getContext }) {
  const params = new URLSearchParams(window.location.search);
  const enabled =
    params.get("perf") === "1" || params.get("perf") === "true" || params.get("perf") === "on";
  if (!enabled) {
    return { enabled: false, recordFrame() {}, flush() {} };
  }

  const sessionId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const endpoint = new URL("api/client-perf?perf=1", document.baseURI).href;
  const device = {
    ua: navigator.userAgent,
    platform: navigator.platform || "",
    cores: navigator.hardwareConcurrency || null,
    memoryGb: navigator.deviceMemory || null,
    touch: "ontouchstart" in window || navigator.maxTouchPoints > 0,
    screenW: window.screen?.width || null,
    screenH: window.screen?.height || null,
    innerW: window.innerWidth,
    innerH: window.innerHeight,
    dpr: window.devicePixelRatio || 1,
    lang: document.documentElement.lang || navigator.language || "",
    startedAt: new Date().toISOString()
  };

  const badge = document.createElement("div");
  badge.style.cssText =
    "position:fixed;left:6px;top:6px;z-index:99999;pointer-events:none;" +
    "background:rgba(0,0,0,0.62);color:#9fe870;font:11px/1.3 monospace;" +
    "padding:3px 6px;border-radius:6px;white-space:pre;";
  badge.textContent = "perf: запуск…";
  document.body.appendChild(badge);

  let seq = 0;
  let sent = 0;
  let sendErrors = 0;
  let lastFps = 0;
  let lastBatchSummary = "";
  let batchStart = performance.now();

  function newBatch() {
    return {
      frames: 0,
      intervals: [],
      workSum: 0,
      workMax: 0,
      inputSum: 0,
      inputMax: 0,
      simSum: 0,
      simMax: 0,
      rebakeSum: 0,
      rebakeMax: 0,
      rebakeCount: 0,
      renderSum: 0,
      renderMax: 0,
      minimapSum: 0,
      minimapMax: 0,
      hudSum: 0,
      hudMax: 0,
      render: {
        terrain: 0, terrainMax: 0,
        build: 0, buildMax: 0,
        sort: 0, sortMax: 0,
        scene: 0, sceneMax: 0,
        overlay: 0, overlayMax: 0,
        vignette: 0, vignetteMax: 0,
        visibleMax: 0, visibleSum: 0,
        visibleUnitsMax: 0, visibleBuildingsMax: 0, visibleTreesMax: 0, visibleResourcesMax: 0,
        tintMisses: 0, tintMs: 0, scaledMisses: 0, scaledMs: 0,
        uploadsTotal: 0, uploadMBTotal: 0, uploadMsMax: 0,
        uploadTexMsMax: 0, uploadMipMsMax: 0, uploadKeys: [],
        evictionsTotal: 0, pendingUploads: 0,
        bucket: 1, pixelScale: 1
      },
      camera: { moved: 0, still: 0, zoomChanges: 0, minZoom: Infinity, maxZoom: 0 },
      events: { wheel: 0, touchstart: 0, touchmove: 0, pointerdown: 0 },
      longTasks: [],
      longTaskCount: 0,
      longTaskTotal: 0,
      longTaskMax: 0,
      worst: [],
      over33: 0,
      over50: 0,
      over100: 0
    };
  }
  let batch = newBatch();

  // Счётчики пользовательских жестов (только чтобы отличать скролл/зум от простоя).
  const onWheel = () => (batch.events.wheel += 1);
  const onTouchStart = () => (batch.events.touchstart += 1);
  const onTouchMove = () => (batch.events.touchmove += 1);
  const onPointerDown = () => (batch.events.pointerdown += 1);
  window.addEventListener("wheel", onWheel, { passive: true });
  window.addEventListener("touchstart", onTouchStart, { passive: true });
  window.addEventListener("touchmove", onTouchMove, { passive: true });
  window.addEventListener("pointerdown", onPointerDown, { passive: true });

  let longTaskObserver = null;
  if (typeof PerformanceObserver !== "undefined") {
    try {
      longTaskObserver = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          const duration = entry.duration || 0;
          batch.longTaskCount += 1;
          batch.longTaskTotal += duration;
          if (duration > batch.longTaskMax) batch.longTaskMax = duration;
          if (batch.longTasks.length < 40) {
            batch.longTasks.push({ at: Math.round(entry.startTime), ms: Math.round(duration * 10) / 10 });
          }
        }
      });
      longTaskObserver.observe({ entryTypes: ["longtask"] });
    } catch {
      longTaskObserver = null;
    }
  }

  function percentile(sorted, p) {
    if (!sorted.length) return 0;
    const index = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p));
    return sorted[index];
  }
  const round1 = (value) => Math.round(value * 10) / 10;

  function buildPayload(reason) {
    const intervals = batch.intervals.slice().sort((a, b) => a - b);
    const frames = batch.frames;
    const renderStats = getRenderStats();
    const art = getArtStats();
    const game = getContext ? getContext() : {};
    const mem = performance.memory
      ? {
          usedMB: round1(performance.memory.usedJSHeapSize / 1048576),
          totalMB: round1(performance.memory.totalJSHeapSize / 1048576),
          limitMB: round1(performance.memory.jsHeapSizeLimit / 1048576)
        }
      : null;
    const windowMs = Math.max(1, performance.now() - batchStart);
    return {
      sessionId,
      seq: ++seq,
      build: getBuild ? getBuild() : null,
      reason,
      windowMs: Math.round(windowMs),
      t: new Date().toISOString(),
      device,
      game,
      frames: {
        count: frames,
        fps: round1((frames * 1000) / windowMs),
        avgMs: round1(intervals.reduce((sum, value) => sum + value, 0) / Math.max(1, frames)),
        p50Ms: round1(percentile(intervals, 0.5)),
        p95Ms: round1(percentile(intervals, 0.95)),
        p99Ms: round1(percentile(intervals, 0.99)),
        maxMs: round1(intervals.length ? intervals[intervals.length - 1] : 0),
        workAvgMs: round1(batch.workSum / Math.max(1, frames)),
        workMaxMs: round1(batch.workMax),
        over33: batch.over33,
        over50: batch.over50,
        over100: batch.over100
      },
      parts: {
        inputAvgMs: round1(batch.inputSum / Math.max(1, frames)),
        inputMaxMs: round1(batch.inputMax),
        simAvgMs: round1(batch.simSum / Math.max(1, frames)),
        simMaxMs: round1(batch.simMax),
        renderAvgMs: round1(batch.renderSum / Math.max(1, frames)),
        renderMaxMs: round1(batch.renderMax),
        minimapAvgMs: round1(batch.minimapSum / Math.max(1, frames)),
        minimapMaxMs: round1(batch.minimapMax),
        hudAvgMs: round1(batch.hudSum / Math.max(1, frames)),
        hudMaxMs: round1(batch.hudMax),
        rebakeCount: batch.rebakeCount,
        rebakeMsTotal: round1(batch.rebakeSum),
        rebakeMsMax: round1(batch.rebakeMax)
      },
      render: {
        glActive: renderStats.glActive || 0,
        glUploads: batch.render.uploadsTotal,
        glUploadMs: round1(batch.render.uploadMsMax),
        glUploadMB: round1(batch.render.uploadMBTotal),
        glUploadTexMs: round1(batch.render.uploadTexMsMax),
        glUploadMipMs: round1(batch.render.uploadMipMsMax),
        glUploadKeys: batch.render.uploadKeys,
        glPendingUploads: renderStats.glPendingUploads || 0,
        glEvictions: batch.render.evictionsTotal,
        glDrawCalls: renderStats.glDrawCalls || 0,
        glTextureMB: round1(renderStats.glTextureMB || 0),
        bucket: renderStats.bucket,
        pixelScale: round1(renderStats.pixelScale * 100) / 100,
        terrainAvgMs: round1(batch.render.terrain / Math.max(1, frames)),
        terrainMaxMs: round1(batch.render.terrainMax),
        buildAvgMs: round1(batch.render.build / Math.max(1, frames)),
        buildMaxMs: round1(batch.render.buildMax),
        sortAvgMs: round1(batch.render.sort / Math.max(1, frames)),
        sortMaxMs: round1(batch.render.sortMax),
        sceneAvgMs: round1(batch.render.scene / Math.max(1, frames)),
        sceneMaxMs: round1(batch.render.sceneMax),
        overlayAvgMs: round1(batch.render.overlay / Math.max(1, frames)),
        overlayMaxMs: round1(batch.render.overlayMax),
        vignetteAvgMs: round1(batch.render.vignette / Math.max(1, frames)),
        vignetteMaxMs: round1(batch.render.vignetteMax),
        visibleAvg: round1(batch.render.visibleSum / Math.max(1, frames)),
        visibleMax: batch.render.visibleMax,
        visibleUnitsMax: batch.render.visibleUnitsMax,
        visibleBuildingsMax: batch.render.visibleBuildingsMax,
        visibleTreesMax: batch.render.visibleTreesMax,
        visibleResourcesMax: batch.render.visibleResourcesMax,
        tintMisses: batch.render.tintMisses,
        tintMs: round1(batch.render.tintMs),
        scaledMisses: batch.render.scaledMisses,
        scaledMs: round1(batch.render.scaledMs),
        caches: {
          unitEntries: renderStats.unitCacheEntries,
          unitMB: round1(renderStats.unitCacheBytes / 1048576),
          buildingEntries: renderStats.buildingCacheEntries,
          buildingMB: round1(renderStats.buildingCacheBytes / 1048576),
          scaledEntries: renderStats.scaledCacheEntries,
          scaledMB: round1(renderStats.scaledCacheBytes / 1048576)
        }
      },
      camera: {
        movedFrames: batch.camera.moved,
        stillFrames: batch.camera.still,
        zoomChanges: batch.camera.zoomChanges,
        minZoom: Number.isFinite(batch.camera.minZoom) ? round1(batch.camera.minZoom * 100) / 100 : null,
        maxZoom: batch.camera.maxZoom ? round1(batch.camera.maxZoom * 100) / 100 : null
      },
      events: { ...batch.events },
      longTasks: {
        count: batch.longTaskCount,
        totalMs: round1(batch.longTaskTotal),
        maxMs: round1(batch.longTaskMax),
        entries: batch.longTasks
      },
      art: {
        loaded: art.loaded,
        animLoaded: art.animLoaded,
        animTotal: art.animTotal,
        pending: art.pending,
        failed: art.failed
      },
      memory: mem,
      worst: batch.worst.slice(0, 20)
    };
  }

  function send(payload, keepalive = false) {
    try {
      const promise = fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        keepalive
      });
      sent += 1;
      lastBatchSummary = `${payload.frames.fps}fps/${payload.frames.maxMs}ms`;
      if (promise?.catch) {
        promise.catch(() => {
          sendErrors += 1;
        });
      }
    } catch {
      sendErrors += 1;
    }
  }

  function flush(reason = "interval", keepalive = false) {
    if (batch.frames === 0 && reason === "interval") return;
    const payload = buildPayload(reason);
    send(payload, keepalive);
    batch = newBatch();
    batchStart = performance.now();
  }

  function recordFrame(frame) {
    const rs = getRenderStats();
    batch.frames += 1;
    batch.intervals.push(frame.intervalMs);
    if (batch.intervals.length > 4000) batch.intervals.shift();
    if (frame.intervalMs > 33) batch.over33 += 1;
    if (frame.intervalMs > 50) batch.over50 += 1;
    if (frame.intervalMs > 100) batch.over100 += 1;

    batch.workSum += frame.workMs;
    if (frame.workMs > batch.workMax) batch.workMax = frame.workMs;
    batch.inputSum += frame.inputMs;
    if (frame.inputMs > batch.inputMax) batch.inputMax = frame.inputMs;
    batch.simSum += frame.simMs;
    if (frame.simMs > batch.simMax) batch.simMax = frame.simMs;
    batch.renderSum += frame.renderMs;
    if (frame.renderMs > batch.renderMax) batch.renderMax = frame.renderMs;
    batch.minimapSum += frame.minimapMs;
    if (frame.minimapMs > batch.minimapMax) batch.minimapMax = frame.minimapMs;
    batch.hudSum += frame.hudMs;
    if (frame.hudMs > batch.hudMax) batch.hudMax = frame.hudMs;
    const rebakeMs = frame.rebakeMs || 0;
    if (rebakeMs > 0) {
      batch.rebakeCount += 1;
      batch.rebakeSum += rebakeMs;
      if (rebakeMs > batch.rebakeMax) batch.rebakeMax = rebakeMs;
    }
    const r = batch.render;
    for (const key of ["terrain", "build", "sort", "scene", "overlay", "vignette"]) {
      const value = rs[`${key}Ms`] || 0;
      r[key] += value;
      if (value > r[`${key}Max`]) r[`${key}Max`] = value;
    }
    r.visibleSum += rs.visible;
    if (rs.visible > r.visibleMax) r.visibleMax = rs.visible;
    if (rs.visibleUnits > r.visibleUnitsMax) r.visibleUnitsMax = rs.visibleUnits;
    if (rs.visibleBuildings > r.visibleBuildingsMax) r.visibleBuildingsMax = rs.visibleBuildings;
    if (rs.visibleTrees > r.visibleTreesMax) r.visibleTreesMax = rs.visibleTrees;
    if (rs.visibleResources > r.visibleResourcesMax) r.visibleResourcesMax = rs.visibleResources;
    r.tintMisses += rs.tintMisses;
    r.tintMs += rs.tintMs;
    r.scaledMisses += rs.scaledMisses;
    r.scaledMs += rs.scaledMs;
    r.evictionsTotal += rs.glEvictions || 0;
    if (rs.glUploads > 0) {
      r.uploadsTotal += rs.glUploads;
      r.uploadMBTotal += rs.glUploadMB || 0;
      if (rs.glUploadMs > r.uploadMsMax) r.uploadMsMax = rs.glUploadMs;
      if (rs.glTexMs > r.uploadTexMsMax) r.uploadTexMsMax = rs.glTexMs;
      if (rs.glMipMs > r.uploadMipMsMax) r.uploadMipMsMax = rs.glMipMs;
      if (r.uploadKeys.length < 12) {
        r.uploadKeys.push({
          key: rs.glUploadKey || "?",
          ms: round1(rs.glUploadMs || 0),
          texMs: round1(rs.glTexMs || 0),
          mipMs: round1(rs.glMipMs || 0),
          mb: round1(rs.glUploadMB || 0)
        });
      }
    }
    r.pendingUploads = rs.glPendingUploads || 0;
    r.bucket = rs.bucket;
    r.pixelScale = rs.pixelScale;

    if (frame.cameraMoved) batch.camera.moved += 1;
    else batch.camera.still += 1;
    if (frame.zoomChanged) batch.camera.zoomChanges += 1;
    if (frame.zoom < batch.camera.minZoom) batch.camera.minZoom = frame.zoom;
    if (frame.zoom > batch.camera.maxZoom) batch.camera.maxZoom = frame.zoom;

    const slow = frame.intervalMs > 40 || frame.workMs > 25 || frame.renderMs > 20;
    if (slow && batch.worst.length < 20) {
      const ctx = getContext ? getContext() : {};
      batch.worst.push({
        at: Math.round(performance.now()),
        intervalMs: round1(frame.intervalMs),
        workMs: round1(frame.workMs),
        inputMs: round1(frame.inputMs),
        simMs: round1(frame.simMs),
        rebakeMs: round1(rebakeMs),
        renderMs: round1(frame.renderMs),
        minimapMs: round1(frame.minimapMs),
        hudMs: round1(frame.hudMs),
        rs: {
          terrainMs: round1(rs.terrainMs),
          buildMs: round1(rs.buildMs),
          sortMs: round1(rs.sortMs),
          sceneMs: round1(rs.sceneMs),
          overlayMs: round1(rs.overlayMs),
          vignetteMs: round1(rs.vignetteMs),
          visible: rs.visible,
          trees: rs.visibleTrees,
          resources: rs.visibleResources,
          units: rs.visibleUnits,
          buildings: rs.visibleBuildings,
          tintMisses: rs.tintMisses,
          tintMs: round1(rs.tintMs),
          scaledMisses: rs.scaledMisses,
          glUploads: rs.glUploads || 0,
          glUploadMs: round1(rs.glUploadMs || 0),
          glUploadKey: rs.glUploadKey || "",
          glPendingUploads: rs.glPendingUploads || 0,
          bucket: rs.bucket
        },
        cameraMoved: Boolean(frame.cameraMoved),
        zoomChanged: Boolean(frame.zoomChanged),
        zoom: round1(frame.zoom * 100) / 100,
        game: ctx
      });
    }

    if (rs.unitCacheEntries !== undefined) {
      // актуальные размеры кэшей попадут в payload при отправке
    }

    const nowMs = performance.now();
    const elapsed = nowMs - batchStart;
    lastFps = round1((batch.frames * 1000) / Math.max(1, elapsed));
    if (nowMs - lastBadgeAt > 500) {
      lastBadgeAt = nowMs;
      badge.textContent = `perf: ${lastFps} fps\nбатчей: ${sent}${sendErrors ? ` (ошибок ${sendErrors})` : ""}\n${lastBatchSummary || "…"}`;
    }
    if (elapsed >= FLUSH_MS) flush("interval");
  }

  let lastBadgeAt = performance.now();
  const interval = setInterval(() => {
    if (performance.now() - batchStart >= FLUSH_MS) flush("interval");
  }, 1000);
  window.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flush("hidden", true);
  });
  window.addEventListener("pagehide", () => flush("pagehide", true));

  // Первичное устройство отправляем сразу, чтобы точно знать, что логгер жив.
  setTimeout(() => {
    send(
      {
        sessionId,
        seq: 0,
        build: getBuild ? getBuild() : null,
        reason: "hello",
        t: new Date().toISOString(),
        device,
        game: getContext ? getContext() : {}
      },
      false
    );
  }, 300);

  return {
    enabled: true,
    sessionId,
    recordFrame,
    flush,
    destroy() {
      clearInterval(interval);
      if (longTaskObserver) longTaskObserver.disconnect();
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("pointerdown", onPointerDown);
    }
  };
}
