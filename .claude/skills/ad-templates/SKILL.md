---
name: ad-templates
description: Break a winning ad into a reusable template (hook, scenes, pacing, voiceover, captions), then remake it for any product with the Magic Hour API. Use when someone says "break down this ad", "make a template from this ad", "remake this ad for my product", or "make hook variants".
---

# Ad templates

Run everything from the repo root. Needs ffmpeg, yt-dlp, Python 3.9+, and a
Magic Hour API key in `MAGIC_HOUR_API_KEY`.

If the person isn't technical, start `./adt studio` and point them to
http://127.0.0.1:8960. It does steps 3 to 6 on one page. Turning a new ad into
a template (step 1) still happens here.

## 1. Break down an ad

```
./adt breakdown <ad video file or URL> --name <short-name>
```

That gives you `work/<name>/sheet.jpg` (one frame per scene), `scenes.json`
(cut times and the words spoken in each scene) and `template.draft.json`.

Now look at the sheet and every frame in `work/<name>/frames/`, read
`scenes.json`, and fill in the draft. Save it as `templates/<name>.json`.

How to fill each field:

- `formula`: the beats in order, e.g. "pattern-break hook > problem > product reveal > proof > offer".
- `why_it_works`: one or two plain sentences. What makes someone stop and keep watching.
- `slots`: the parts that change per product. Keep the 4 defaults; add more only if the ad needs them
  (e.g. `{AUDIENCE}`, `{RIVAL}`).
- `voice.style` and `music.prompt`: describe the original's tone and music so the remake feels the same.
- Per scene:
  - `role`: hook, problem, agitate, reveal, demo, proof, social-proof, offer, cta.
  - `shot` and `camera`: framing and movement, e.g. "extreme close-up", "slow push-in".
  - `keyframe_prompt`: what the first frame shows, written for ANY product. Put `{PRODUCT}` where the
    product goes. Describe setting, subject, lighting, composition. Never name the original brand.
  - `motion_prompt`: what moves during the shot. Short and physical.
  - `on_screen_text` and `vo`: keep the original's structure and rhythm, swap the specifics for slots.
    "Your armpits smell like a crime scene" becomes "Your {PAIN} is a crime scene".
  - `job`: one or two sentences on what this beat does in the sale, e.g. "Name the pain in the buyer's words."
  - `same_person_as`: the scene id whose person should appear again (one creator across the ad).
  - `uses_product`: false for scenes with no product in them (a person reacting, a problem shot).
  - Merge scenes shorter than about 0.8 s into a neighbour unless the fast cut IS the hook.
- `levers`: hook, visual, avatar, desire, mechanism, offer. One line each on what this ad uses.
- `hooks`: 3 to 5 alternative opening scenes in the same object shape (`keyframe_prompt`,
  `motion_prompt`, `on_screen_text`, `vo`). Each uses a different hook type: question, bold claim,
  pattern break, "POV", problem callout.

- `defaults`: give new slots a default so older briefs still work.
- For a real brand's product (spec ad), only use claims printed on the pack, and set `"disclaimer"`
  in the brief so the small print says it's AI-made and not affiliated.

Templates describe structure only. Never copy the original brand's name, logo, slogans or people.

## 2. Make an ad for a product

Write a `brief.json` next to a product photo (clean photo, plain background works best):

```json
{"product_image": "photo.png",
 "slots": {"PRODUCT": "...", "BENEFIT": "...", "PAIN": "...", "OFFER": "..."}}
```

Check the prompts first (costs nothing), then the stills, then make it. After
`--frames-only`, open every `out/<name>-<product>/NN_frame.png`. Check the product label matches
the photo, no stray phones or hands, and the shot can actually do what the motion prompt says.
Delete bad frames, fix the prompt, and run `--frames-only` again before paying for video.

```
./adt make templates/<name>.json path/to/brief.json --dry-run
./adt make templates/<name>.json path/to/brief.json --frames-only
./adt make templates/<name>.json path/to/brief.json
./adt make templates/<name>.json path/to/brief.json --hook 2     # only re-makes the opening
./adt compare work/<name>/ad.mp4 out/<name>-<product>/final.mp4
```

Then `./adt explain templates/<name>.json --made out/<name>-<product>` for the breakdown page.

Known model habits: deodorant being applied comes out with white streaks or foam, and water
droplets in a still turn into flying specks. Show the result instead (a clean shirt), keep stills dry.

Output: `out/<name>-<product>/final.mp4`, `brief.md` (a shootable creative brief), `run.json`.
