# ad-templates

Take an ad that already works, break it into a template, then remake it for your own product.

A template is a JSON file: the hook, every shot, how long each one runs, what the camera does, the text on screen, the voiceover, the music. The parts that change per product are slots like `{PRODUCT}` and `{PAIN}`. Fill the slots once and you get a full ad. Swap the opening with `--hook 2` and only the first shot gets remade.

Video, images, voice and music come from the [Magic Hour API](https://magichour.ai/api).

## Setup

You need Python 3.9+, ffmpeg and yt-dlp. Optional: whisper.cpp for transcripts (`WHISPER_MODEL=/path/to/ggml-model.bin`).

```
export MAGIC_HOUR_API_KEY=mhk_live_...
```

## Use it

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

# 5. try another hook (only the first shot is remade)
./adt make templates/tweet-header-ugc.json examples/flow-bottle/brief.json --hook 2

# 6. original next to yours
./adt compare work/my-ad/ad.mp4 out/tweet-header-ugc-flow-bottle/final.mp4
```

Stills are cheap and video is not, so `--frames-only` lets you fix a bad shot before paying to animate it. Finished pieces are reused on the next run.

Every run also writes `brief.md`, a plain shot list you can hand to an editor.

## Templates

| Template | Built from | Formula |
|---|---|---|
| `tweet-header-ugc` | Dr. Squatch deodorant ad | tweet bar hook > old option is gross > old option gets destroyed > reveal > testimonial > offer |

A template can set `"layout": "tweet"`: the ad becomes a white post card (avatar, name, handle, the tweet) with the video inside it, which is what made the original read like a post instead of an ad. Slots can have `defaults`, so older briefs keep working when a template grows.

Templates hold structure only. No brand footage, logos or scripts are copied into this repo.

## License

MIT
