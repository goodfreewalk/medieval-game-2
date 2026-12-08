const cards = {
  v1: {
    card: document.querySelector(".card-v1"),
    tag: document.querySelector(".card-v1 .tag"),
    meta: document.querySelector(".card-v1 .card-meta"),
    action: document.querySelector(".card-v1 .card-action")
  },
  v2: {
    card: document.querySelector(".card-v2"),
    tag: document.querySelector(".card-v2 .tag"),
    meta: document.querySelector(".card-v2 .card-meta"),
    action: document.querySelector(".card-v2 .card-action")
  }
};

const footerStatus = document.getElementById("footerStatus");
const actions = { v1: "Играть", v2: "Открыть разработку" };

async function checkGame(id) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);

  try {
    const response = await fetch(`/${id}/health`, {
      cache: "no-store",
      signal: controller.signal
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function markOnline(id, data) {
  const view = cards[id];
  if (!view) return;
  view.tag.textContent = "Доступна";
  view.tag.className = "tag tag-live";
  view.card.classList.remove("is-offline");
  const build = data && data.build ? ` • сборка ${data.build}` : "";
  view.action.innerHTML = `${actions[id] || "Играть"}${build} <span aria-hidden="true">→</span>`;
}

function markOffline(id) {
  const view = cards[id];
  if (!view) return;
  view.card.classList.add("is-offline");
  view.tag.textContent = "Не запущена";
  view.tag.className = "tag tag-offline";
  view.action.innerHTML = `Открыть <span aria-hidden="true">→</span>`;
}

async function refresh() {
  const [v1, v2] = await Promise.all([checkGame("v1"), checkGame("v2")]);

  if (v1) markOnline("v1", v1);
  else markOffline("v1");

  if (v2) {
    markOnline("v2", v2);
    cards.v2.tag.textContent = "В разработке";
    cards.v2.tag.className = "tag tag-dev";
  } else {
    markOffline("v2");
    cards.v2.tag.textContent = "В разработке";
    cards.v2.tag.className = "tag tag-dev";
  }

  const online = [v1, v2].filter(Boolean).length;
  footerStatus.textContent =
    online === 2
      ? "оба сервера на связи"
      : online === 1
        ? "на связи одна игра"
        : "серверы недоступны — попробуйте позже";
}

refresh();
setInterval(refresh, 15000);
