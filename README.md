# DoFoVision

An LED wall focus planner, part of [Virtual Film Tools](https://virtualfilmtools.com/dofovision/).

A simple, dependency-free web tool that shows how **field of view** and **depth of field** interact with an **LED volume wall**, and warns you when the wall itself falls into focus. When the wall is in focus, its pixel grid and seams show up and moiré becomes likely.

## Using it

Open `index.html` in a browser. There is no build step and no dependencies. It also works as-is on GitHub Pages: set **Settings → Pages → Deploy from branch** to the repo root.

- **Simple / Advanced:** Simple (the default) is built for a phone on set: the status, the top view with big drag handles, near / focus / far / depth of field in large type, a plain-language verdict with the first fix, and one-tap lens and aperture buttons. Advanced shows every setting and readout below.
- **Drag the depth of field:** drag the green near or far point and the aperture changes smoothly to put it there while the focus stays put, like a de-clicked cine lens (it can show values such as f/3.7). The stop slider and buttons use whole third stops. Drag the orange focus point (on the lens axis, or the end of the focus line) to move the focus. Works in both views.
- **Custom LED walls:** switch the wall to **Custom shape** and place its corners (drag them, add points at either end, or type exact positions). Each run between points is flat, like a chain of cabinets.
- **Wild walls and ceiling:** add freestanding wild walls (move, turn, size) and an LED ceiling (move, resize, set its height and own pixel pitch). Every LED surface gets the same in-focus and moiré checks.
- **Side view layout:** wild walls and the ceiling show in the side view even when the line of sight misses them (dashed, "off to the side"). They also show when placed behind the camera. Drag their square handles left / right to move them back / forward along the view, and up / down for height. The main wall's handle moves it back / forward and up / down (its bottom edge). The camera and the talent (handle at the top of the head) also move back / forward along the view and up / down (lens height, talent height).

- **Top view** shows the camera, the subject (a person), the horizontal FOV, the DOF band, the focus plane and the near, far and hyperfocal points. Drag the camera or the subject to move them.
- **Side view** is a vertical slice along the camera's line of sight. Drag the camera to change the lens height, or drag the aim point to change where on the subject the camera points.
- **LED wall:** width, height, bottom-edge height and **curvature**. Curvature is the total arc angle: positive is concave (the wall wraps around the stage), negative is convex and 0 is flat. The width stays the arc length, the same way curved LED panels bend rather than stretch.
- **LED pixel pitch:** presets (1.2, 1.4, 1.5, 1.9, 2.3, 2.6, 2.8 mm) or any custom value.
- **Camera / sensor format:** generic formats (Full Frame, Large Format 65, Medium Format, VistaVision, APS-H, Super 35 3/4-perf, APS-C, Micro Four Thirds, 1-inch, Super 16, 2/3-inch) and cinema camera presets. The sensor width and height boxes are always editable, and typing a size switches to "Custom". Horizontal resolution sets the photosite size used by the moiré check. You can also set the camera position and lens height.
- **Lens and focus:** focal length, aperture (third stops f/1–f/22) and focus distance. Focus can follow the subject, or you can set it by hand. The circle of confusion is calculated automatically (sensor diagonal ÷ 1500), or you can enter your own.
- **Lens sharpness and filters:** pick a sharpness grade (Very sharp to Very soft; grades describe the look relative to the frame, so their lp/mm are Super 35 values that scale with sensor size), a cine lens family (ARRI, Zeiss, Cooke, Leitz, Sigma, Canon; approximate values) or, in Advanced, a custom MTF50 in lp/mm. Add up to 4 filters (black mist, glimmer, soft effects, low contrast, fog, warm soft, net, ND, polariser, clear) with their strengths. They always count in the moiré check. ND and polariser also show the light lost in stops.
- **Effective DOF switch:** "Include lens and filter softness" is off by default, so the numbers match standard DOF calculators. Switched on, the lens, filters and diffraction use part of the circle of confusion first, and the DOF numbers, the in-focus check and the limit dragging all follow. The label next to the numbers and in the banner always says which one you are looking at. If they use up the whole circle of confusion (for example f/22 on Super 35), the banner says nothing reaches full sharpness.
- **Hazard stripes** appear on every part of the wall that is both in frame and inside the depth of field. The header banner also turns into a hazard warning.
- **Moiré check:** the wall shows a red or orange strip, and the readouts show the risk level, the LED pitch as imaged on the sensor, and the defocus blur at the wall.
- **Guidance** tells you which aperture would bring the wall into focus, or which aperture would throw it out of focus. It also tells you the furthest you can focus before the wall sharpens.
- The whole scene is saved in the URL, so you can share a set-up by copying the link.

## How it works

- Thin-lens DOF: `H = f²/(N·c) + f`, `near = s(H−f)/(H+s−2f)`, `far = s(H−f)/(H−s)` (∞ when `s ≥ H`).
- Defocus blur at depth `d`: `b = f²·|d − s| / (N·d·(s − f))`. It equals the CoC exactly at the near and far limits, so "in focus" means blur ≤ CoC.
- Moiré: the LED pitch is projected onto the sensor along both grid axes, including foreshortening on angled or curved panels. The remaining grid contrast is the MTF of a uniform defocus disc, `|2·J1(x)/x|` with `x = π·b / imaged pitch`. Risk is high when a pattern finer than 4 photosites per LED pixel (the Bayer colour sampling limit) keeps at least 30% contrast, and moderate at 10–30%. The disc MTF has side lobes, so a slightly *more* blurred area can show weak, contrast-reversed grid again. That defocus contrast is multiplied by the lens (a Gaussian MTF from its MTF50, 10% lower per stop wider than T2.8), diffraction (the circular-aperture MTF at 550 nm), each filter's veil (a flat contrast loss) and blur (an angle, so it grows with focal length), and 0.98 per filter glass. Optical low-pass filters are not modelled.
- Effective DOF (switch on): each element becomes the uniform blur disc with the same MTF50 (lens `2.215/(π·MTF50)`, diffraction the same at 0.404 of its cut-off `1/(λN)`, filters their blur). They add root-sum-square into `b_fix`, and the DOF uses `c_eff = √(c² − b_fix²)`. Filter veil lowers contrast but does not count here. Diffraction grows with N, so the effective DOF peaks at one stop; dragging a limit solves on the wide side of that peak and stops there.
- The wall face is sampled on a grid. For each sample point, the tool checks whether it is inside the camera frustum. It then compares the point's depth along the lens axis with the near and far limits. The focus plane is perpendicular to the lens axis, so a panned camera sees one side of the wall closer than the other.

## Local development

Requires Node 18 or newer. Nothing else is needed to run the page or the unit tests.

```bash
git clone https://github.com/JamesWardVP/DoFoVision.git
cd DoFoVision
git checkout claude/led-wall-dof-tool-jk45lr   # if this branch is not the default yet
npm start                                       # http://localhost:8000
npm test                                        # maths unit tests (optics.js)
```

Optional browser smoke test (page errors, phone layout, geometry cross-checks, controls). It also saves screenshots to `screenshots/`:

```bash
npm install
npx playwright install chromium
npm run smoke        # or: npm run check  (unit tests + smoke test)
```

See `CLAUDE.md` for the code layout and conventions.
