# ad-templates

Remake a winning ad for your own product. Pick an ad that already sells, add a photo of your product, and get the same ad back, made for you, with a page that explains why every beat works.

**Use it in your browser: [adtemplates.vercel.app](https://adtemplates.vercel.app)**. Paste an ad link, add a product photo, done. It runs on your own Magic Hour key.

![Four frames from an ad made with this tool](docs/example-ad.jpg)

*Made from one phone photo of a deodorant stick, using the structure of a Dr. Squatch ad. Spec ad, not affiliated with Every Man Jack.*

## Start in 2 minutes

You need a Mac or Linux (on Windows, use WSL) and a [Magic Hour API key](https://magichour.ai/developer). Every image, video, voice and music track is made with the [Magic Hour API](https://magichour.ai/api) on your own account.

```
git clone https://github.com/off9rid/ad-templates
cd ad-templates
./setup
```

`./setup` checks for Python 3.9+, ffmpeg and yt-dlp (and offers to install them with Homebrew), then opens Studio in your browser. Paste your API key once and you're in.

Use Claude Code? Open this folder and say "remake this ad for my product". The skill in `.claude/skills/ad-templates` runs the same tool.

## Studio

1. **Pick an ad.** Three templates come with it. Paste a link to any other ad (X, TikTok, YouTube, Meta Ad Library) to break it into beats with the words transcribed.
2. **Add your product.** A photo (iPhone HEIC is fine), what it looks like, and your lines: the pain, the offer, the testimonial.
3. **Check the script.** Every beat with its timing, what's said, what's on screen, and the job it does in the sale. Free.

   ![The script, beat by beat](docs/studio-script.png)

   Hit **Edit the structure** to change what any beat says, shows and does, its length and order, or add and delete beats. New `{SLOTS}` you type become fields for your product. It saves as your own template and the original stays untouched.

   ![Editing the structure](docs/studio-edit.png)

4. **Check the stills.** One still per shot. Redo any that look off before paying for video.

   ![The stills](docs/studio-stills.jpg)

5. **Get the ad.** The video, the breakdown page, and the original next to yours.

If you change a line, a prompt or the product photo, only the pieces made from it are remade. Everything else is reused.

## What it costs

| Step | Credits |
|---|---|
| Check the script, edit the structure, break down an ad | free |
| Stills | about 100 each (7 to 9 per ad) |
| A full ad, about 30 to 35 s | about 3,000 to 4,000 (the one above: 3,579 with retakes) |

Buttons that spend credits ask twice.

## Privacy and safety

- Runs only on your computer. Your key is saved in `~/.magichour_key`, readable only by you, and is only ever sent to Magic Hour.
- Studio only answers on `127.0.0.1` and every call needs a token that only its own page has, so a website you visit can't start a job on your account.
- Your product photos and briefs stay in `studio/` and `out/`, which git ignores.
- The original ads aren't in this repo. Studio downloads them from their public links when you click "Get the original ad", to use as framing guides and for the side-by-side.

## Use it from the terminal

Needs Python 3.9+, ffmpeg and yt-dlp, and your key in `MAGIC_HOUR_API_KEY` or `~/.magichour_key`. Optional: whisper.cpp for transcripts (`WHISPER_MODEL=/path/to/ggml-model.bin`).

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
