// Фоновая подготовка крупных текстур вне главного потока: скачиваем исходник,
// декодируем и при необходимости уменьшаем до лимита GPU, возвращаем ImageBitmap.
// createImageBitmap с resize на телефоне может блокировать поток на 100–300 мс,
// поэтому для листов анимаций он выполняется здесь, в Worker.
self.onmessage = async (event) => {
  const data = event.data || {};
  const { id, key, url, srcW, srcH, targetW, targetH } = data;
  try {
    if (!url) throw new Error("no url");
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const blob = await response.blob();
    const options = { premultiplyAlpha: "premultiply" };
    if (targetW && targetH && (targetW !== srcW || targetH !== srcH)) {
      options.resizeWidth = targetW;
      options.resizeHeight = targetH;
      options.resizeQuality = "high";
    }
    const bitmap = await createImageBitmap(blob, options);
    self.postMessage(
      { id, key, ok: true, bitmap, width: bitmap.width, height: bitmap.height },
      [bitmap]
    );
  } catch (error) {
    self.postMessage({
      id,
      key,
      ok: false,
      error: String(error?.message || error)
    });
  }
};
