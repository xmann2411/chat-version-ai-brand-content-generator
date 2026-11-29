# Chat version: AI brand content generator

A chat in the browser that turns a brand name into finished Instagram posts (1080×1350) with captions and an automatic check. It makes **one post at a time**, for as many posts as you want.

This is a separate version of [ai-brand-content-generator](https://github.com/xmann2411/ai-brand-content-generator). That project is a prompt pack for Claude Code plus scripts that make three posts for one brand (Dida Boža). This version is a small local web app that asks the questions itself and works for any brand. The key principle stays the same: **the image model only draws backgrounds**. The logo, the real product photos and all text are placed by code, so labels and logos stay accurate.

> **Disclaimer:** an unofficial demo made for a practical task (an AI products job application). It is not affiliated with, endorsed by or published on behalf of Dida Boža / Hermes International d.o.o. or GymBeam. No posts were published. Brand names, logos and product photos belong to their owners and are not included in this repository.

## How it works

```
brand name → sources → brief → logo and photos → website crawl → analysis
   → 3 ideas (hero, carousel, Paint) → pick one → the post → approve → backgrounds → slides + QA
   → "another post?" → remaining ideas, new ideas or your own wish → …
```

**Once per brand:**

| Step | What the chat does | What you do |
|---|---|---|
| Brand | Guesses the website (`.hr`, `.com`) and checks that it really responds; guesses the Instagram handle | Type the name |
| Sources | Shows what it found | Tick, fix or add sources; for posts about specific products, add their product pages (they are read first) |
| Brief | Asks four questions: products, goal, allowed offer, what to avoid | Answer (buttons or text) |
| Photos | Saves the logo and product photos | Upload them (PNG without background is best) or skip |
| Instagram | Instagram cannot be read without logging in | Optionally paste 3–5 recent captions |
| Crawl | Reads up to 25 pages of the website: brand story and pages about the chosen products first, at most 5 pages per folder, other language versions last. Collects colours and fonts from the CSS | Wait |
| Analysis (AI) | Builds the prompt from the brief and the page text (menus that repeat across pages are removed) | Send it to Claude, or copy it into a free chat and paste the answer |
| Fact check | Looks for every website quote again in the stored page text and saves the page's SHA-256. Instagram quotes are looked up in the pasted captions. A fact without a found quote cannot be used | – |

**Then, post by post:**

| Step | What the chat does | What you do |
|---|---|---|
| Ideas (AI) | Asks for 3 ideas: a hero post (one image), a carousel and a Paint post (a joke, e.g. about the offer). Prefers products that have a photo; a card shows "nema fotke: …" when an idea is about a product without one | Click "Napravi ovu" on one idea, ask for new ideas (optionally with a wish, e.g. "objava za Božić"), add product photos, or finish |
| Missing photo | If the chosen idea is about a product without a photo (e.g. the bestseller the analysis found), asks for that photo first | Upload it, or continue without it |
| The post (AI) | Asks for the finished post: slides with text, background prompts, caption, hashtags, alt text. Checks the format, text length, hashtags, forbidden claims, offer and facts, and writes the fix prompt if something fails | Paste the answer |
| Review | Shows the slides and caption | **Approve** (the post's SHA-256 is recorded), ask for changes, or drop the post |
| Backgrounds | Writes one image prompt per cover slide ("no text, no logos, no products, leave space…") | Generate in free ChatGPT or Gemini and upload, or skip (gradient in the brand colours) |
| Slides and QA | Renders the slides from 4 templates (cover, text, call to action, MS Paint) in the brand's colours and fonts. Product photos on plain white (as on most webshops) are cut out automatically for cover and text slides. Then runs 10 checks | Look at them in the chat and copy the caption |
| Another post? | Shows the ideas that are left, plus "new ideas" and "that's all for now" | Pick the next one, as often as you like |

Formats:
- **hero**: 1 cover slide (AI background + headline + short text + product photo)
- **carousel**: 3–6 slides: cover, text slides, call to action
- **paint**: 1–3 MS Paint style slides drawn entirely by code (no AI background): a short joke in a meme pattern ("Kad…", "Ja: … / Također ja: …"), at most 26 characters of headline and one sentence, the product photo in a dashed selection box, and a red arrow "drawn with the mouse" from a short circled note (e.g. "ja, 23:47") to the product

Each AI step works in two ways, and both produce the same JSON and go through the same checks:
- **Without a key (default, free):** the chat shows the prompt with a "Copy" button and links to ChatGPT, Gemini and Claude.ai. You paste the answer back. The app finds the ```json block in it.
- **With `ANTHROPIC_API_KEY`:** a "Send to Claude" button sends the same prompt through the Claude API (`claude-opus-5-5`, streaming). In the analysis step the product photos are sent along, so Claude can read the labels. Server-side fallback is on (`fallbacks: "default"`): if a safety classifier declines a request, the API retries on another model.

## Running it

Requirements: **Node 22+** and **Chrome or Edge** (used to render the slides).

```bash
npm install
npm start
```

Open http://localhost:3210. The server only listens on this computer.

For the API mode, copy `.env.example` to `.env` and set `ANTHROPIC_API_KEY`. The app works without it.

Tests (no network needed):
```bash
npm test
```

## Automatic checks (QA, per post)

1. Every slide is a 1080×1350 PNG
2. **Layout, measured in the browser:** no text over the product photo, the logo or other text, and no text outside the slide or cut off by its frame. Text is measured by its actual lines and photos by the visible picture, not by their boxes
3. The caption and alt text are saved next to the post
4. Copy rules: format (slide types and count), text length (shorter for Paint), hashtags (including the brand hashtag), forbidden claims, offer only if the brief allows one, known fact ids, and **superlatives** ("naj…": najbolji, najprodavaniji…) only if a checked source quote has them too (quantity words such as "najmanje 22 g" are fine)
5. Every fact used is verified (a website quote found again, a pasted Instagram quote, or a quote from what the user wrote in the brief)
6. The approval matches the post's SHA-256 (any edit after approval fails the check)
7. Text colours meet WCAG contrast 4.5:1 (when the analysis picks colours that do not, e.g. white on a bright orange, the app swaps the text colour for another brand colour, black or white, and says so)
8. Each cover background is an uploaded image or a recorded skip
9. Product photos come from the user's uploads
10. Fonts have Croatian letters (Google Fonts `latin-ext`); a font without them is replaced with Lora or Open Sans

A check that looks at nothing fails, so it cannot pass by accident. Checks that do not apply to a post (a Paint post has no background) are shown as "not applicable".

## Where things are saved

Each brand gets a folder `projects/<brand>/`, so you can close the browser and continue later:

```
state.json            conversation and progress
crawl/                pages.json (URL, SHA-256), txt/ (page text), style.json (CSS colours and fonts)
photos/               logo and product photos
analysis.json         analysis with the verification result for each fact
ideas.json            all ideas so far
posts/postN.json      each post: slides, text, caption, approval (date, sha256)
answer_<step>.txt     raw AI answer for each step (from the API or pasted)
backgrounds/          uploaded backgrounds
build/postN/          HTML of each slide
output/postN/         slideN.png, caption.txt, alt_text.txt, qa_report.json
```

The `projects/` folder is **not in this repository**: it holds copied website text, brand logos and product photos, which belong to the brands. The test runs below were made locally; running the app re-creates such a folder for any brand.

## Test run (2026-11-29)

Dida Boža, without an API key. The AI answers were written by hand and pasted, the way a user pastes an answer from a free chat.
- **Crawl:** the first version read 25 product pages and missed the brand story, so the order was changed (story and brief products first, at most 5 pages per folder, menus removed from the prompt). After the fix, 24 of 25 pages went into the prompt, including the story, awards, recipes and both products.
- **Fact check:** one invented claim ("pun vitamina i minerala") was added on purpose. It was not found on the page and was blocked (12/13 website quotes found).
- **Copy check** (first version of the app): a 52-character headline and "bez šećera" were rejected with a fix prompt.
- **Approval:** changing an approved post made the QA fail; after restoring it, it passed again.
- **One post at a time:** hero "Samo šljiva. Ništa više.", then the carousel "Jedna smokva, četiri ideje" (5 slides), then the Paint post "Dida zna Paint" (2 slides). Each passed its QA (9/9). After each post the chat offered the remaining ideas; "new ideas" with a wish ("objava za Božić s poklon paketima"), "back to ideas" and "that's all for now" all worked.
- **A brand with only Instagram** (first version of the app), no logo, no photos and a skipped background also went through to 9/9.

**GymBeam, by a user with free Gemini** (the first real test). What it showed, and what changed:
- The user pasted the prompt itself into the answer box → the app now recognises its own prompt and explains the step.
- Gemini answered with prose instead of JSON → every prompt now states the JSON rule first, and the app offers a short "rewrite as JSON" prompt for the same conversation.
- White text on GymBeam's orange had contrast 3.5 → the app now picks a readable brand colour itself (navy, 5.4).
- The hero post about the bestseller (Just Whey) had no product photo, because only a Vitamin B photo was uploaded at the start → ideas now say which product has no photo, the app asks for it when such an idea is chosen, and photos can be added at any time.
- The caption called Just Whey "najrecenziraniji" (most reviewed), which the website does not say → unsupported superlatives are now rejected.
- A "brief" fact was only a sentence about uploaded files → brief facts must now be quotes of what the user wrote.
- The Paint post read like an ad, with text running into the product box → Paint now has joke rules, short limits, a drawn arrow and note, a layout that keeps text left of the photo, and the browser-measured layout check.
- On a test copy of the project, the new hero (with an uploaded photo, cut out from white automatically) and the new Paint post passed 10/10.

**GymBeam again, on the improved app** (answers written by hand from the real prompts, the user's own Gemini backgrounds). What it showed, and what changed:
- The crawler got lost in a 9,000-product shop: first filter pages ("bez glutena / čokolada"), then blog tags and author pages; neither the Vitamin B page nor the bestsellers were read. Now general brief words ("proizvodi", "najpopularniji") are ignored, filter/tag/author/"page 2" pages come last, product pages and (when the brief asks for popular products) bestseller pages come first, pages the user adds as sources are read first, and root-level pages of flat shop URLs each get a place in the prompt.
- Result: all 10 website quotes and the Instagram quote were found; white on orange was swapped for navy automatically.
- The layout check caught a real bug on the first hero: the text panel covered the bottom of the bottle. The cover template now stacks the product on top of the panel. A hyphenated word ("B-Complex") no longer breaks across lines.
- Hero "8 vitamina B. 1 tableta.", carousel "Što ti daje B-Complex?" (5 slides) and Paint "Ja: samo vitamin B": 10/10 each.

## What this version does not do (yet)

- **The API mode is not tested with a real key.** It is written against the official SDK (`@anthropic-ai/sdk`), but the test run used copy and paste only.
- **The four templates are generic.** They take the brand's colours, fonts, logo and photos, but every brand gets the same layouts. A brand with a strong visual style needs its own templates (as in the main project).
- **Instagram is not read automatically.** It needs a login, so the user pastes captions.
- **The `latin-ext` check proves the letters exist, not that they look right.** Cormorant Garamond passes it but draws the caron on š, č and ž badly (found in the Croxet test). Look at the slides.
- **Background images are not checked automatically** for text, logos or a drawn product. A person has to look at them.
- **The white cut-out is simple:** it removes white that touches the edge of the photo. A product photo with a grey or coloured background, or a white product without any outline, needs a proper cut-out (PNG without background).
- **Prices count as an offer.** The brief asks one question about offers; there is no separate "may posts show prices?" question yet, so without an offer the copy check rejects prices.
- Facts from label photos are not checked automatically.

## Structure

```
server.js             local web server (node:http) and JSON API
lib/flow.js           the conversation: steps, messages, widgets, saving uploads
lib/sources.js        source suggestions and the website crawler
lib/prompts.js        prompts for analysis, ideas and one post (same for the API and copy-paste); post formats
lib/llm.js            Claude API call (Anthropic SDK)
lib/validate.js       checks for the AI answers, fact verification, approval hash
lib/templates.js      4 slide templates (cover, text, cta, paint)
lib/render.js         rendering with Chrome or Edge, font check, QA
lib/util.js           helpers (JSON extraction, contrast, hashing)
public/               chat UI (HTML, CSS, JS, no framework)
test/                 unit tests (node --test)
```
