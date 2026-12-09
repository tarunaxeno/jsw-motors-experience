// Tells a new trackpad or wheel swipe from the momentum of the last one

/** a pause longer than this (ms) ends a wheel gesture */
export const QUIET_MS = 200;

/**
 * Starts watching the wheel
 * @returns {{swipeRose: function(): boolean, waitForRise: function(): void}}
 */
export default function createWheelSpeed() {
  // wheel speed (px/ms): median of recent per-event speeds, so merges and spikes can't fake a swipe
  const RISE_MIN = 0.8;
  const SPEED_GAP_MAX = 40;
  const wheelLog = [];
  let wheelRates = 0;
  let wheelSpeed = 0;
  let wheelPeak = 0;
  let slowest = Infinity;
  let pastPeak = false;
  window.addEventListener('wheel', (e) => {
    // event time, not handling time
    const now = e.timeStamp || performance.now();
    const prev = wheelLog[wheelLog.length - 1];
    if (!prev || now - prev.at > QUIET_MS) {
      wheelLog.length = 0;
      wheelPeak = 0;
      pastPeak = false;
    }
    const mag = Math.abs(e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY);
    const last = wheelLog[wheelLog.length - 1];
    const gap = last ? now - last.at : Infinity;
    // a gap wider than a trackpad's (8-33ms) gives no speed
    wheelLog.push({ at: now, rate: gap <= SPEED_GAP_MAX ? mag / Math.max(4, gap) : null });
    if (wheelLog.length > 6) wheelLog.shift();
    const rates = wheelLog.map(({ rate }) => rate).filter((r) => r !== null).sort((x, y) => x - y);
    wheelRates = rates.length;
    wheelSpeed = rates.length ? rates[Math.floor(rates.length / 2)] : 0;
    if (pastPeak) {
      slowest = Math.min(slowest, wheelSpeed);
    } else {
      wheelPeak = Math.max(wheelPeak, wheelSpeed);
      slowest = wheelSpeed;
      pastPeak = wheelSpeed < wheelPeak * 0.7;
    }
  }, { capture: true, passive: true });
  // a new swipe: the speed rising again (momentum only slows)
  const swipeRose = () => pastPeak && wheelRates >= 3 && wheelSpeed >= RISE_MIN
    && wheelSpeed > slowest * 2;
  // only the next swipe counts
  const waitForRise = () => { pastPeak = false; wheelPeak = wheelSpeed; slowest = wheelSpeed; };

  return { swipeRose, waitForRise };
}
