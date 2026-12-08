# Alder Basin Flight Simulator

A 3D browser simulator with a civilian airstrip, an explorable coastal region, and aircraft that respond to thrust, lift, drag, gravity, and individual part condition.

Versions 0.1.0 through 0.4.0 were implemented by Codex.

## Run locally

Requires Node.js 20.19+ or 22.12+.

```sh
npm ci
npm run dev
```

Open the URL Vite prints. Use `npm run build` for the static production build in `dist/`.

## Fly the Alder

The default layout is AZERTY. Switch to QWERTY in **Controls** or **Pause**. The in-game key labels follow the selected layout.

1. Select **Start flight**. Approach the nearby parked Alder 120 and press **E** to board.
2. Hold **Shift** to increase throttle. Use **A/R** or **Q/D** to steer during the ground roll. Hold **S** to raise the nose and release it once you are climbing.
3. Use **Z/S** to pitch, **Q/D** to bank, and **A/R** to use the rudder. Press **C** to cycle chase, cockpit, and cinematic views.
4. Use **Ctrl** to reduce throttle for the approach. Touch down gently, brake with **Space**, then press **E** to leave the seat.

| Key | Action |
| --- | --- |
| ZQSD, Shift | Walk and sprint |
| Mouse drag or arrow keys | Look around on foot |
| Space or Ctrl in water | Swim up or down |
| E | Board or leave a stopped vehicle |
| F | Use nearby repairs, hospital recovery, or lab service |
| I | Switch damage display |
| M, H | Map and controls |
| Esc | Pause |
| Backtick or slash | Open the command console |
| `/cheats` | Toggle cheat mode |
| `/tp <x> <y> <z>` | Teleport with cheats enabled |
| `/invincible` | Toggle player invincibility with cheats enabled |

The marina has a car and a boat. Operate them with **Z/S**, **Q/D**, and **Space**. Use **M** to locate the civilian service hangar, hospital, marina, north airbase, and research site.

The flight and surface simulations use a fixed 120 Hz update. Rendering interpolates between simulation states.


## Graphics and time of day

Open **Pause** to select Low, Medium, High, or Ultra and choose Golden Hour, Midday, Dusk, or Night. Use `/time golden`, `/time midday`, `/time dusk`, or `/time night` from the console. Medium is the default.

Aircraft with retractable gear stow it automatically after climbing and deploy it on descent. Aircraft can collide with trees, buildings, and parked vehicles. With cheats enabled, aircraft teleportation above the surface starts in trimmed flight.

## Mobile and terrain map

On a touch screen, drag the stick to walk and steer. After boarding a plane, drag the vertical **Power** lever to set throttle. Hold **Brake** on the runway. Some jets also have a **Speed brake** in flight. **Enable tilt** calibrates the phone for steering, and **Recenter** sets a new neutral angle. The touch stick remains available.

Open **Map** or press **M** to pause and inspect the terrain. Drag to pan and use the scroll wheel, pinch, or the zoom buttons for a closer view. **Center on me** returns to the player. The coordinates in the top-left HUD are in meters.

Choose an avatar before starting. Browser-ready characters are adapted from [MakeHuman CC0 system assets](https://static.makehumancommunity.org/assets/assetpacks/makehuman_system_assets.html), with the editable studio scene in `art/characters`.

## Landscape references and assets

The fictional basin takes its broad valley floor, wooded patches, and rising ridges from the [Willamette Valley basin relief map](https://commons.wikimedia.org/wiki/File:Wpdms_shdrlfi020l_willamette_valley.jpg) and [Polk County landscape photograph](https://commons.wikimedia.org/wiki/File:Wvatbethel1.jpg).

The editable vegetation collection and basin relief scene are in `art/landscape/Alder-Vegetation.blend`. The branch forms and levels of detail were built in Blender. The foliage and bark atlas adapts CC0 textures from Poly Haven's [Fir Tree 01](https://polyhaven.com/a/fir_tree_01), [Tree Small 02](https://polyhaven.com/a/tree_small_02), [Jacaranda Tree](https://polyhaven.com/a/jacaranda_tree), and [Grass Medium 02](https://polyhaven.com/a/grass_medium_02). The meadow surface uses Poly Haven’s [Grass Ground](https://polyhaven.com/a/grass_ground).
