// What the AI is asked to do. The rules are the same ones the Claude Code skill follows locally.

export function breakdownPrompt({ seconds, width, height, postText }) {
  const aspect = aspectOf(width, height);
  return `You are a senior performance-ad creative strategist. Watch this ad (video + audio) and turn its STRUCTURE into a reusable template that can remake the same ad for ANY other product with AI image and video models.

Facts: the video is ${seconds ? seconds.toFixed(1) + " s" : "of unknown length"}, ${width}x${height} (closest shape ${aspect}).${postText ? ` It was posted with this text: "${postText.slice(0, 400)}"` : ""}

Rules:
- Structure only. Never put the original brand's name, logo, product name, slogans, or any real person's identity into the template. People are described generically (age range, vibe, clothing) so a new, different person is generated.
- Cut the ad into 5 to 10 beats at its real cuts. Merge cuts shorter than ~0.8 s into a neighbour unless the fast cut IS the hook. HARD LIMIT: the beat durations must add up to 32 s or less. If the original is longer, keep its strongest beats (hook, problem, reveal, proof, cta), merge or drop repetitive ones, shorten the lines to fit, and say so in "source.note".
- Keep the original's words, rhythm and claims-structure, but swap specifics for {SLOTS} in CAPITALS, e.g. "Your armpits smell like a crime scene" becomes "Your {PAIN} is a crime scene". Always use {PRODUCT}. Add a slot only when the ad needs it. Every slot used anywhere must be described in "slots".
- A slot holds a whole phrase that reads naturally in its sentence. Use the SAME slots in vo and on_screen_text of a beat (never leave the original's specific words in on_screen_text when vo has a slot). {PRODUCT} is the short name people say out loud (brand + product type), never with scent or size; give scent/flavour/colour its own slot only if the ad names it.
- keyframe_prompt: the FIRST FRAME of the beat as a photo prompt, written for any product, with {PRODUCT} where the product appears: subject, setting, framing, lighting, phone-camera vs studio look. Never ask for text, captions or logos in the image. Never show a phone in the frame for selfie shots ("selfie seen from the phone's camera, no phone visible").
- motion_prompt: what moves during the beat, short and physical, plus what must NOT happen if models usually get it wrong. Empty string for talking beats.
- type "talking" when a person speaks the line to camera with visible lip movement; otherwise omit type (voiceover over footage).
- same_person_as: the id of the earlier beat whose person must appear again (one creator across the ad). uses_product: false when the product is not in the beat.
- on_screen_text: the caption burned on screen in that beat (with slots), or "". vo: what is spoken in that beat (with slots), or "".
- job: one or two plain sentences on what the beat does in the sale ("Stop the scroll...", "Name the pain in the buyer's words...").
- role: one of hook, problem, agitate, villain, reveal, demo, benefit, proof, social-proof, testimonial, offer, cta.
- layout: "tweet" if the footage sits inside a white social-post card with a profile picture, name and post text above it for the whole ad; "receipt" if an itemised offer/price panel sits beside the footage for the whole ad; otherwise "plain". For "tweet", set media_aspect "1:1" and put the post text in "header" with slots. For "plain", header is "" unless a text bar stays on top the whole ad.
- captions.style: "box" (small text on dark boxes), "highlight" (coloured text on white boxes) or "big" (large outlined words). position: top, center or bottom.
- hooks: 3 alternative opening beats (same shape as a beat, without id/duration/role/job), each a different hook type: question, bold claim, pattern break, POV, problem callout.
- defaults: a value for every slot that can be derived from other slots (e.g. "OFFER_VO": "{OFFER}"), so fewer fields need filling.
- levers: one line each for hook, visual, avatar, desire, mechanism, offer.
- example_slots: plausible values for every slot for a made-up product in the same category as the original (never the original brand), so the template can be tried at once.
- Also report what the ORIGINAL did in each beat (original_vo = words spoken, original_text = caption shown) and start/end seconds, so the person can compare.

Return ONLY JSON, no prose, in exactly this shape:
{
 "name": "kebab-case-short-name-of-the-format",
 "title": "Plain 3-6 word name of the format",
 "source": {"category": "what kind of product the original sold, generic", "duration": ${seconds ? seconds.toFixed(1) : 0}, "note": "..."},
 "formula": "beat > beat > beat",
 "why_it_works": "1-2 plain sentences",
 "levers": {"hook": "", "visual": "", "avatar": "", "desire": "", "mechanism": "", "offer": ""},
 "aspect": "${aspect}",
 "layout": "plain",
 "media_aspect": "${aspect}",
 "header": "",
 "tweet": {"name": "", "handle": ""},
 "slots": {"PRODUCT": "product name", "SLOT": "what goes here, with an example"},
 "defaults": {},
 "example_slots": {"PRODUCT": "..."},
 "voice": {"voice_name": "cv-0006", "style": "tone of the voiceover"},
 "captions": {"style": "box", "position": "bottom", "uppercase": false},
 "music": {"prompt": "instrumental bed that matches the original's music, no vocals", "volume": 0.14},
 "scenes": [{"id": 1, "role": "hook", "start": 0.0, "end": 3.1, "duration": 3.1, "shot": "", "camera": "", "uses_product": true, "keyframe_prompt": "", "motion_prompt": "", "on_screen_text": "", "vo": "", "type": "talking", "same_person_as": null, "job": "", "original_vo": "", "original_text": ""}],
 "hooks": [{"keyframe_prompt": "", "motion_prompt": "", "on_screen_text": "", "vo": ""}]
}`;
}

export function condensePrompt(t) {
  const total = t.scenes.reduce((a, s) => a + s.duration, 0);
  return `This ad template runs ${total.toFixed(1)} s. Condense it to 32 s or less so it's affordable to remake: keep the hook, the clearest problem, the reveal, the best proof and the call to action; merge or drop repetitive beats; shorten lines so they can be spoken in each beat's time (about 2.5 words per second). Keep every other field and the same JSON shape, renumber ids from 1, keep same_person_as pointing at the right beats, and note the cut in "source.note". Return ONLY the JSON.\n\n${JSON.stringify(t)}`;
}

export function fillPrompt({ template, name, notes, url }) {
  const t = template;
  const slotList = Object.entries(t.slots || {}).map(([k, v]) => `- ${k}: ${v}`).join("\n");
  const beats = (t.scenes || []).map((s) => `${s.id}. [${s.role}] says: "${s.vo || ""}" | on screen: "${s.on_screen_text || ""}"`).join("\n");
  return `You write direct-response ad scripts. The image is a photo of the product to advertise.${name ? ` It's called "${name}".` : ""}${url ? ` Its website: ${url}.` : ""}${notes ? `\nWhat the owner says about it: ${notes.slice(0, 800)}` : ""}

The ad format ("${t.title || t.name}"): ${t.formula || ""}
Why it works: ${t.why_it_works || ""}

Beats (with {SLOTS}):
${beats}
${t.header ? `Post text on top: "${t.header}"` : ""}

Fill every slot for THIS product:
${slotList}

Rules:
- Each value is pasted into the sentence exactly where its {SLOT} is. Read the words right before and after it: the finished sentence must be grammatical and must not repeat a word ("It {BENEFIT}" needs "stays on all day", not "it stays on all day"). Never repeat what another slot in the same sentence already says.
- PRODUCT is the short name people say out loud, 2-4 words (e.g. "Every Man Jack deodorant"), never with scent, size or full label text.
- Short, spoken, casual words that sound like a real person, not marketing copy. Match the length of the example in each slot description.
- Only claim what's visible on the product or what the owner said. No invented numbers, awards, reviews or medical claims. If unsure, pick something sensory and true from the photo.
- If the product name isn't given, read it from the label; if there's none, invent a short plausible one.
- "look": one sentence describing exactly how the product looks in the photo (shape, colours, material, label text, logo placement), used to keep it consistent in AI images.
- If this is a real, well-known brand, "disclaimer" = "AI-generated spec ad, made with Magic Hour. Not affiliated with <brand>."; otherwise "AI-generated ad, made with Magic Hour."
- tweet: a believable first name and @handle for the person posting${t.layout === "tweet" ? " (the ad looks like their post)" : ""}.
- No em dashes.

Return ONLY JSON: {"slots": {"PRODUCT": "...", ...every slot above...}, "look": "...", "disclaimer": "...", "tweet": {"name": "", "handle": ""}, "offer": {"brand": "", "items": [["item", "$12"]], "free": [], "total": "$", "was": "$", "shipping": "FREE", "button": "SHOP NOW"}}
(offer only matters for price-panel ads; keep it short and realistic.)`;
}

export function aspectOf(w, h) {
  if (!w || !h) return "9:16";
  const r = w / h;
  const opts = [["9:16", 9 / 16], ["4:5", 4 / 5], ["1:1", 1], ["16:9", 16 / 9]];
  return opts.reduce((a, b) => (Math.abs(b[1] - r) < Math.abs(a[1] - r) ? b : a))[0];
}
