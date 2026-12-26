// Shawarma's experiment, one at a time. Before the page draws, each visitor is put on side A or B for good
// (localStorage) and <html data-x-variant> says which; the page shows elements marked data-x="b" only on side B and
// data-x="a" only on side A (landing.css), and Umami gets x=<id>:<side> as session data, so every report can be cut
// by side (seo/track.ts identifyVisit). EXPERIMENT null: no experiment, everyone sees A (shape: { id, b: 'what side
// B changes, in a few words', started: 'YYYY-MM-DD' }).
(function () {
  var EXPERIMENT = null;
  if (!EXPERIMENT) return;
  try {
    var key = 'shawarma-x-' + EXPERIMENT.id;
    var side = localStorage.getItem(key);
    if (side !== 'a' && side !== 'b') { side = Math.random() < 0.5 ? 'a' : 'b'; localStorage.setItem(key, side); }
    document.documentElement.setAttribute('data-x-variant', side);
    window.__shawarmaX = EXPERIMENT.id + ':' + side;
  } catch (e) { /* no storage (private mode, bots): side A, not counted */ }
})();
