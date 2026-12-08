// Детерминированный генератор случайных чисел (xorshift32).
// Одинаковый seed даёт одинаковую последовательность в браузере и Node.js.
export function createRng(seed = 1) {
  let state = (seed >>> 0) || 0x9e3779b9;
  return function next() {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state;
  };
}

export function randomInt(rng, max) {
  if (max <= 0) return 0;
  return Math.floor((rng() / 4294967296) * max);
}
