# Film pipeline

Renders the social video from the game's own scene, one frame at a time, so a slow (software) renderer still gives
smooth video. Nothing here ships with the game.

1. `npx vite build -c film/vite.film.config.ts` (from the repo root) builds the render page into `../film-dist`.
2. `node probe.js '{"after":27,"dur":1.2,"x":-1,"y":0}' tl-b.json` records the scripted flight (the shots read it).
3. `node shoot.js --probe slip` records the game camera through the game shot (`rig.json`).
4. `node shoot.js [--draft] [--test] [shot] [--from=k --to=k]` renders frames into `frames6/` (run several in parallel).
5. `node events.js > events.json`, then `python3 post.py` cuts, grades, scores and encodes `catch6.mp4`.

`still.js` renders quick look-development stills from a JSON list on stdin.
