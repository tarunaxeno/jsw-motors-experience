// the Combat snap fixes apply only where the page enables them (body.snap-combat, scripts.js)
const isCombat = () => document.body.classList.contains('snap-combat');

export default isCombat;
