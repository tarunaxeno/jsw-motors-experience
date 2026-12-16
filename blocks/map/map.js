import { loadScript } from '../../scripts/aem.js';
import { getPlaceholder } from '../../scripts/utils/common.js';

// Mappls (MapmyIndia) Web Maps: https://github.com/mappls-api/mappls-web-maps-js
const STYLE = 'sublime-grey';
// the style is part of the SDK's URL, so the map is drawn in it from the start
const SDK = `https://sdk.mappls.com/map/sdk/web?v=3.0&style=${STYLE}&access_token=`;
// the Mappls static key; whitelist it to the site's domains in the Mappls console
const MAPPLS_KEY = '';
// a placeholders key of the same name, per environment, takes its place
const KEY_NAME = 'mappls-map-key';
// the SDK's sample centre (New Delhi), when the visitor's location isn't available
const FALLBACK = { lat: 28.612964, lng: 77.229463 };
const ZOOM = 14;
const FALLBACK_ZOOM = 11;
const LOAD_MS = 15000;

// the live site uses only the placeholder or the code's key
const LIVE_HOSTS = ['jswmotors.com', 'www.jswmotors.com'];

/** A key saved in this browser by the earlier test field (not on the live site). */
function savedKey() {
  if (LIVE_HOSTS.includes(window.location.hostname)) return '';
  try {
    return localStorage.getItem(KEY_NAME)?.trim() || '';
  } catch {
    return '';
  }
}

/** The key: this environment's placeholder, else the one in the code, else one saved here. */
async function mapKey() {
  return (await getPlaceholder(KEY_NAME))?.trim() || MAPPLS_KEY || savedKey();
}

/** The visitor's position, or null if refused or unavailable. */
const currentPosition = () => new Promise((resolve) => {
  if (!navigator.geolocation) {
    resolve(null);
    return;
  }
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => resolve({ lat: coords.latitude, lng: coords.longitude }),
    () => resolve(null),
    { timeout: 8000, maximumAge: 600000 },
  );
});

/** Resolves once the SDK has defined window.mappls (it loads in parts). */
const sdkReady = () => new Promise((resolve, reject) => {
  const start = performance.now();
  const check = () => {
    if (window.mappls?.Map) resolve(window.mappls);
    else if (performance.now() - start > LOAD_MS) reject(new Error('Mappls SDK timed out'));
    else setTimeout(check, 100);
  };
  check();
});

function note(block, text) {
  let p = block.querySelector('.map-note');
  if (!p) {
    p = document.createElement('p');
    p.className = 'map-note';
    block.append(p);
  }
  p.textContent = text;
}

async function showMap(block, key) {
  const canvas = document.createElement('div');
  canvas.className = 'map-canvas';
  canvas.id = `map-${Math.random().toString(36).slice(2, 8)}`;
  block.replaceChildren(canvas);
  note(block, 'Loading the map…');

  let mappls;
  let map;
  let position;
  try {
    [position] = await Promise.all([
      currentPosition(),
      loadScript(`${SDK}${encodeURIComponent(key)}`, { referrerpolicy: 'origin' }),
    ]);
    mappls = await sdkReady();
    map = new mappls.Map(canvas.id, {
      center: position || FALLBACK,
      zoom: position ? ZOOM : FALLBACK_ZOOM,
      zoomControl: true,
      fullscreenControl: false,
    });
    await new Promise((resolve, reject) => {
      map.addListener('load', resolve);
      setTimeout(() => reject(new Error('Mappls map timed out')), LOAD_MS);
    });
  } catch (error) {
    // an unknown key, or a domain it isn't whitelisted for, fails the SDK script itself (401)
    note(block, 'The map isn’t available right now.');
    throw error instanceof Error ? error : new Error('Mappls SDK failed to load (check the key)');
  }
  if (position) {
    // eslint-disable-next-line no-new
    new mappls.Marker({ map, position });
    block.querySelector('.map-note')?.remove();
  } else {
    note(block, 'Your location isn’t available (not allowed or not supported), so the map shows New Delhi.');
  }
}

/**
 * A map of a given place, for other blocks (e.g. the Test Drive block's Visit style): the same
 * Mappls map, centred on the place, with no marker of its own (the caller draws its pin and
 * label over the centre).
 * @param {Element} container where the map is drawn (it fills it)
 * @param {{lat: number, lng: number}} position
 * @returns {Promise<{moveTo: Function}|null>} moves the map to another place; null without a
 *   key, or when the map can't load
 */
export async function showPlace(container, position) {
  const key = await mapKey();
  if (!key) return null;
  const canvas = document.createElement('div');
  canvas.className = 'map-canvas';
  canvas.id = `map-${Math.random().toString(36).slice(2, 8)}`;
  container.append(canvas);
  try {
    await loadScript(`${SDK}${encodeURIComponent(key)}`, { referrerpolicy: 'origin' });
    const mappls = await sdkReady();
    const map = new mappls.Map(canvas.id, {
      center: position,
      zoom: ZOOM,
      zoomControl: false,
      fullscreenControl: false,
    });
    await new Promise((resolve, reject) => {
      map.addListener('load', resolve);
      setTimeout(() => reject(new Error('Mappls map timed out')), LOAD_MS);
    });
    return { moveTo: (to) => (map.setCenter ? map.setCenter(to) : map.panTo?.(to)) };
  } catch (error) {
    canvas.remove();
    // eslint-disable-next-line no-console
    console.warn('map:', error.message);
    return null;
  }
}

/**
 * Map: a Mappls vector map in the Sublime Grey style, centred on the visitor's location.
 * @param {Element} block
 */
export default async function decorate(block) {
  block.replaceChildren();
  const key = await mapKey();
  if (!key) {
    note(block, 'The map isn’t available right now.');
    // eslint-disable-next-line no-console
    console.warn(`map: no Mappls key (MAPPLS_KEY in map.js, or the ${KEY_NAME} placeholder)`);
    return;
  }
  // eslint-disable-next-line no-console
  showMap(block, key).catch((error) => console.warn('map:', error.message));
}
