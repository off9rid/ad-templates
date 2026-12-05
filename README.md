# ad-templates

Take an ad that already works, break it into a template, then remake it for your own product.

A template is a JSON file: the hook, every shot, how long each one runs, what the camera does, the text on screen, the voiceover, the music. The parts that change per product are slots like `{PRODUCT}` and `{PAIN}`. Fill the slots once and you get a full ad. Swap the opening with `--hook 2` and only the first shot gets remade.

Video, images, voice and music come from the [Magic Hour API](https://magichour.ai/api).

## Setup

You need Python 3.9+, ffmpeg and yt-dlp. Optional: whisper.cpp for transcripts (`WHISPER_MODEL=/path/to/ggml-model.bin`).

```
export MAGIC_HOUR_API_KEY=mhk_live_...
```

## The easy way: Studio

```
./adt studio
```

Opens a page at http://127.0.0.1:8960 that runs the whole tool without the terminal:

1. Pick a template (or paste a link to a new ad to break it down).
2. Add your product photo, what it looks like, and the lines for each slot. iPhone HEIC photos work.
3. Check the script, beat by beat, with the job each beat does. Free. Hit **Edit the structure** to change what any beat says, shows and does, its length and order, add or delete beats, or add your own `{SLOTS}`. It saves as your own template (in `studio/templates/`), the original stays untouched, and beats you didn't change reuse their stills.
4. Make the stills (~100 credits each), redo any that look off.
5. Make the ad. You get the video, the breakdown page and the original next to yours.

Paid buttons ask twice before spending. Briefs and photos you add are saved in `studio/`, which isn't committed. It only listens on this computer.

If you change a line, a prompt or the product photo, only the pieces made from it are remade. The rest is reused, and the old versions go to `_old/`.

## Use it from the terminal

```
# 1. break down an ad (free, runs locally)
./adt breakdown "https://x.com/.../status/..." --name my-ad

# 2. fill work/my-ad/template.draft.json and save it to templates/my-ad.json
#    (open this repo in Claude Code and say "break down this ad", the skill does it)

# 3. write a brief for your product
cat examples/flow-bottle/brief.json

# 4. check the prompts, then the still frames, then make the ad
./adt make templates/tweet-header-ugc.json examples/flow-bottle/brief.json --dry-run
./adt make templates/tweet-header-ugc.json examples/flow-bottle/brief.json --frames-only
#    look at out/.../NN_frame.png, delete any you don't like, run --frames-only again
./adt make templates/tweet-header-ugc.json examples/flow-bottle/brief.json

# 5. try another hook (only the first shot is remade), or make every hook at once
./adt make templates/tweet-header-ugc.json examples/flow-bottle/brief.json --hook 2
./adt make templates/tweet-header-ugc.json examples/flow-bottle/brief.json --all-hooks

# 6. original next to yours
./adt compare work/my-ad/ad.mp4 out/tweet-header-ugc-flow-bottle/final.mp4

# 7. the breakdown page: every beat, its timing, the job it does in the sale, what to test
./adt explain templates/tweet-header-ugc.json --made out/tweet-header-ugc-flow-bottle
```

Stills are cheap and video is not, so `--frames-only` lets you fix a bad shot before paying to animate it. Finished pieces are reused on the next run.

Every run also writes `brief.md`, a plain shot list you can hand to an editor.

## Templates

| Template | Built from | Formula |
|---|---|---|
| `tweet-header-ugc` | Dr. Squatch deodorant ad | tweet card hook > old option is gross > old option gets destroyed > reveal > testimonial > proof > offer |
| `ugc-review-demo` | Honeylove bra ad | "I love this" > show the detail > the thing I hate > act out the pain > the fix > second feature > verdict > easy to buy |
| `receipt-split` | Harry's razor ad | one person using it on the left, an itemized offer (crossed-out prices, one small total) on the right the whole time |

Every scene has a `job`: what that beat does in the sale (stop the scroll, name the problem, show the fix, prove it, ask). Every template has `levers`: the hook, visual, avatar, desire, mechanism and offer, so each variant changes one thing and a winner tells you why it won.

Layouts: `"layout": "tweet"` wraps the video in a white post card (avatar, name, handle, the tweet), which is what made the Dr. Squatch ad read like a post. `"layout": "receipt"` puts the offer panel next to the video. Caption styles: `box`, `highlight` (brand-colored text on white) or big outlined text.

`"same_person_as": 1` on a scene keeps the person from scene 1, so one creator carries the whole ad. `"talking_engine": "talking-photo"` makes the on-camera lines with the same voice as the voiceover. Slots can have `defaults`, so older briefs keep working when a template grows.

Templates hold structure only. No brand footage, logos or scripts are copied into this repo.

## License

MIT
