// Video times of the flight's events, from the shots, for the sound.
const { shots, G0, G1 } = require('./shots');
const S = Object.fromEntries(shots.map((s) => [s.name, s]));
const when = (name, simT) => { const s = S[name]; for (let v = s.from; v <= s.to; v += 1 / 300) if (s.at(v).t >= simT) return +v.toFixed(3); return null; };
const tl = require('./tl-b.json');
console.log(JSON.stringify({ ignite: when('descent', tl.find((r) => r.spool > 0.02).t), flip: when('descent', 16.8), gameIn: G0, gameOut: G1 - 0.8,
  slip: when('slip', 48.4), save: when('slip', 49.7), closing: when('landing', 63.2), armsMeet: when('landing', 65.2),
  slow: when('landing', 74.9), contact: when('landing', 75.27), total: S.landing.to }));
