# Saltwake: Open Ocean

An original browser vehicle-action roguelike built on the supplied Three.js sailing simulator. Explore a textured, multi-ridge mainland and a seeded archipelago of 60 additional islands. The explorable bounds span roughly 15 km by 12 km (over 100 times the previous map's area), with grass cover, marked asphalt roads, a harbor, coastal town, broadleaf forests, rocky shorelines, beacon outposts, and Echo Relays. Walk, drive, sail, and fly; fight AI raiders, recover salvage, solve the relay sequence with your crew, resupply at outposts, and survive escalating waves. Food and water slowly deplete; beacon stores can replenish supplies and patch hull damage. The on-foot captain uses a rigged, animated male or female model with selectable hair, skin tone, jacket color, and accessories. The chase camera can tilt vertically with pointer drag. The tank model uses a skeleton-aware clone so its articulated tracks and turret stay intact. Terrain uses sourced diffuse and normal maps while vertex colors preserve grass, sand, and rock biomes; broadleaf trees use textured bark and opacity-mapped leaves. Frustum culling is enabled for scenery batches, with conservative terrain-based occlusion culling for tree chunks and islands hidden behind terrain. Bundled licensed models are used for vehicles, town buildings, houses, trees, palms, and enemy sailboats, with procedural buildings and trees as loading fallbacks. Downloaded Krew.io assets are not used.

## 3D asset credits and licenses

- **Caravel Ship** by Ginny Sutton, via [Sketchfab](https://sketchfab.com/3d-models/caravel-ship-c9819a0e8a57429f888b74978219fb7a), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- **Sports Car**, **Tank**, **House**, **Trees** (legacy bundled model), **Palm Tree**, and **Sail Boat** by [Quaternius](https://poly.pizza/u/Quaternius), via [Poly Pizza](https://poly.pizza/), each released under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). The original model pages are linked here: [Sports Car](https://poly.pizza/m/1mkmFkAz5v), [Tank](https://poly.pizza/m/FA5daiyZQq), [House](https://poly.pizza/m/roqiHdrpgc), [Trees](https://poly.pizza/m/etFGNvsiFv), [Palm Tree](https://poly.pizza/m/A6cKJYFsIb), [Sail Boat](https://poly.pizza/m/BgSZXwmm7k).
- **Tree Small 02** by [Poly Haven](https://polyhaven.com/a/tree_small_02), released under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). Its bundled runtime model is simplified for instancing; the original bark, branch, and leaf textures are retained, and the matching leaf opacity map is included separately.
- **Grass Ground** diffuse and normal textures by [Poly Haven](https://polyhaven.com/a/grass_ground), released under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).
- **Airplane** by Poly by Google, via [Poly Pizza](https://poly.pizza/m/8ciDd9k8wha), licensed under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).
- **Rigged captain characters and animations** by Kayquer, from [scitizia-pessoas-64](https://github.com/kayquer/scitizia-pessoas-64), released under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).
- **Small city buildings and garage** by Kenney, from [Starter Kit: City Builder](https://github.com/KenneyNL/Starter-Kit-City-Builder), released under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).

## Publish on GitHub Pages

In the [ShipWreck repository](https://github.com/DigitalRage1/ShipWreck), open **Settings > Pages** and select **Deploy from a branch**, branch `main`, folder `/ (root)`. GitHub Pages will deploy the site and update it whenever `main` changes. The game will appear at `https://digitalrage1.github.io/ShipWreck/`. The game itself is static; automatic Main Room multiplayer additionally needs the separately hosted room server described below. The Three.js/UI libraries still load from CDNs, so players need internet access.

## Main room multiplayer

The game automatically joins one shared **Main Room** when served over HTTP(S) with the room server available. There are no invite/answer codes and no browser-to-browser peer connections: a small self-hosted WebSocket server relays player position, appearance, chat, and actions. Connections retry automatically after a temporary disconnect. The room supports up to 16 players and retains the latest 30 chat messages in memory while the server is running.

To run the game and room server together locally, install [Node.js 18 or newer](https://nodejs.org/) and run these commands from the repository root:

```sh
npm --prefix server install
npm --prefix server start
```

Then open `http://localhost:8080`. The server hosts both the game and the `/room` WebSocket endpoint. For public hosting, put the server behind HTTPS/WSS TLS termination and set `SALTWAKE_ALLOWED_ORIGINS` to a comma-separated list of the exact game-site origins allowed to connect. Set `PORT` if the hosting platform assigns a port.

GitHub Pages cannot run WebSockets. If the game remains on Pages, deploy the room server separately and open the game with a server URL, for example `https://digitalrage1.github.io/ShipWreck/?roomServer=wss%3A%2F%2Frooms.example.com%2Froom`; allow the GitHub Pages origin in `SALTWAKE_ALLOWED_ORIGINS`. The server sees relayed game state and chat, so use a server you control and do not send private information through the room. The main room is shared and has no password or account system.

The previous manual WebRTC flow remains under **Advanced: manual peer invite** for direct peer connections. It is separate from the automatic Main Room and may still need TURN on restrictive NATs.

Raider waves, enemy health, salvage, and upgrades still run locally on each player's game; the Main Room relays presence and interactions, not a fully authoritative co-op campaign. Sparring hits and Echo Relay sequence progress are shared crew interactions.

## Ship asset workshop

Open **Asset Workshop** from the vessel upload panel to inspect a GLB hierarchy and author a reusable `.shipwreck.json` package. The editor supports hull stats, part metadata, node-attached shell hardpoints, animation bindings, fictional munition profiles, trigger rules, movement tuning, and a gameplay-only armor comparison. Packages embed the GLB as base64 and are limited to 100 MB of model data; import and export are local to the browser. If the browser isolates local-file tabs and cannot message the game directly, **Apply to Game** exports the package; load it in the game with **Import Asset Package**. Trigger rules are validated data and never execute arbitrary JavaScript.

Applying a package loads its model into the game, uses its HP and arcade armor rating, fires configured shell hardpoints, and runs the supported `spawn_in`, `hit`, `shoot`, `shot`, `repair`, `spawn_entity`, `die`, and `armor_punctured` triggers. Runtime trigger actions support messages, repairs, named animations, and shell spawning. Armor reduces incoming game damage by up to 50%; this is a gameplay tuning rule, not a physical armor simulation.

Part breakage/internal reveal, `part_destroyed` behavior, non-shell entities (missiles, drones, torpedoes, aircraft, and so on), dynamic collision/fragmentation, and detailed wheel/tread, aerodynamic, hydrodynamic, or space physics are currently saved as authoring data only; the game does not yet simulate them. The armor calculator and all penetration/impact values are fictional arcade ratings, not a real-world penetration model.

## Controls and run loop

- Open **Controls > Captain appearance** to customize your avatar. Changes are saved in that browser and shared with connected peers. Open **Keyboard bindings** to change movement, vehicle, combat, and camera keys; **Restore defaults** resets them. Arrow keys remain alternate movement controls.
- On foot, **W / A / S / D** move, **Shift** sprints, **Space** jumps, and **E** enters or leaves the nearby vehicle. The **1–4** shortcuts and Garage buttons enter a matching vehicle only when you are close to it.
- In a boat, **W / S** trim sails and **A / D** steer. In a car, **W / S** drive and **A / D** steer; **Shift** drifts, while **Q / Z** shift through gears 1–4. In a tank, **W / S** drive, **A / D** steer, **Q / E** aim the turret, **R / F** raise or lower the gun, **Space** fires, and **X** exits. In a plane, **W / S** pitches nose-down/up, **A / D** banks, **Q / E** controls rudder, **Shift / Ctrl** adjusts throttle, and **Space** fires. Plane entry starts in flight at 140 m and 90 m/s, matching the reference simulator's starting state; land before pressing **X** to leave. Flight uses the reference simulator's airspeed, lift, drag, angle-of-attack, stall, coordinated-turn, and four-substep control model; the HUD reports altitude, throttle, angle of attack, and bank. All bindings are editable in **Controls**.
- **E** activates nearby Echo Relays, greets a nearby crewmate, or charts/resupplies at a beacon outpost; solve the Tide → Gale → Ember sequence for a gold reward. Food and water slowly drain during play. Empty supplies cause hull damage; outposts have limited stores that replenish over time. **F** fires from boats/cars or spars with a nearby crew member; **Space** fires tank/plane weapons; **R** repairs outside tanks, where it raises the gun; **U** upgrades weapons. Recover floating salvage, clear waves for a bonus, and face a boss every fifth wave.
- **C** cycle cameras, **G** walk the boat deck, **H** hide/show the HUD. Drag vertically in chase mode to tilt the camera up or down.
- Choose Low, Medium, High, or Ultra graphics in the Realism bar. Low starts selected for Chromebook-friendly play, and grass density scales up with the preset.
- Use **FPS: Unlocked** in the Realism bar to render as fast as the browser and hardware allow; switch to **FPS: 60 cap** to limit rendering and simulation updates. The counter shows the uncapped loop rate, frames drawn, and frames skipped by the cap. A display can only present frames up to its own refresh rate.
- Open **Deck radio • MP3 player** for the bundled soundtrack in `assets/music/`. Use **Loop** to repeat the current track or **Shuffle** to randomize track advancement. Selecting files from your device appends them to the playlist; those local selections stay in your browser and are never uploaded or shared.

## WebGPU and multiplayer performance

The WebGPU renderer is available as an opt-in preview: append `?renderer=webgpu` to the game URL. The default remains WebGL, and unsupported devices or initialization failures fall back to WebGL. WebGPU uses Three.js r180 and NodeMaterials/TSL, with WGSL wave displacement from [ocean-webgpu.wgsl](./ocean-webgpu.wgsl), a texture-based fast sky, and layered water normals, Fresnel reflections, sun glints, and foam. Its tier settings cap pixel ratio and ocean mesh work to avoid the excessive cost of the full WebGL settings. The standalone shader ports also include [sky-webgpu.wgsl](./sky-webgpu.wgsl), [god-rays-webgpu.wgsl](./god-rays-webgpu.wgsl), [post-bloom-webgpu.wgsl](./post-bloom-webgpu.wgsl), [splash-webgpu.wgsl](./splash-webgpu.wgsl), and [sail-wind-webgpu.wgsl](./sail-wind-webgpu.wgsl).

This is not yet a full visual or feature-parity port: ocean and sky shading are approximations, god rays use a lightweight node effect, and the custom sail-billowing shader and WebGPU shadow maps are not enabled. The WebGPU path skips the unused planar-reflection and passthrough post-process renders. Some standalone WGSL files are not wired into the live scene. Keep WebGL selected for the complete original shader effects; performance varies by device, so the preview does not guarantee a speedup. A background compute pass also tests mainland height generation, but keeps the CPU terrain unless GPU results match reference samples and the full grid within tolerance.

The automatic Main Room relays pose snapshots over its WebSocket connection; sequence numbers discard stale updates and the client avoids adding more state when its send buffer is congested. The optional manual WebRTC path retains its separate unordered, non-retransmitting pose channel, with chat, actions, and room control on the reliable channel.
