// The site's page index (helix-query.yaml "pages"), fetched once per page view.

let rows;
/** The index rows, or null when the index can't be read. */
export default function getPageIndex() {
  rows = rows || fetch('/query-index.json?limit=5000')
    .then((resp) => (resp.ok ? resp.json() : null))
    .then((json) => (Array.isArray(json?.data) ? json.data : null))
    .catch(() => null);
  return rows;
}
