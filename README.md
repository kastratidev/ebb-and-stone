# Ebb & Stone

A turn-based puzzle about tides, stones and lighthouses. Every move you make turns the tide one notch: low tiles flood, sandbars wash away, and stones you push into the sea sink and raise the ground. Time your steps, build your own way across and reach the lighthouse.

**Play in the browser:** https://opengame.io/g/uqm9ydsrni

- 11 handmade levels in four chapters, each proven solvable by a breadth-first solver; par is the true shortest solution.
- Controls: arrow keys or WASD to move, Space to wait, Z to undo, R to restart, M for sound. Or click a tile next to you.
- Single player, desktop browser, no login, no ads.

## Downloads

See [Releases](../../releases) for the offline ZIP (open `index.html` through any local web server), the gameplay video and the behind-the-scenes video.

To run locally: `python -m http.server 8765` in this folder, then open http://127.0.0.1:8765/

## How it was made

Designed, coded and tested with AI: Claude (Anthropic) through Claude Code. Game rules, three.js rendering, Web Audio sound synthesis, the level solver and an automated browser playtest. No image, video or audio generation models were used: all visuals are built from code and all sound is synthesized live in the browser.

## License

Game code and design: all rights reserved, see [LICENSE](LICENSE). three.js is MIT licensed, see `vendor/three-LICENSE.txt`.
