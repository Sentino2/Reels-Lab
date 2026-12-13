# Reel Lab

An agent-driven engine for Instagram **Trial Reels**. It takes one idea and your
own photos and clips, renders several structurally different versions with
[Remotion](https://remotion.dev), posts them as trial reels (shown to
non-followers only), reads how each one performed, and builds the next batch
from what won.

![Agents working](docs/dashboard.png)

## How it works

Eight agents, each with one job. The dashboard shows them working live.

| Agent | Job |
| --- | --- |
| **Scout** | Imports your gallery from `media/inbox/`. Probes every photo and clip, converts HEIC and HEVC, measures motion, and tags each item by folder name and orientation. |
| **Writer** | Scores the hooks with `/ig-reel`'s `hookscore.py` and times the script with `beats.py`. |
| **Strategist** | Decides which variants to make next (see *How it learns*). |
| **Editor** | Turns each variant's settings into a timed storyboard: segments, cuts, and on-screen text inside the Instagram safe zone. |
| **Renderer** | Renders each variant with Remotion as an H.264 video at 1080×1920. |
| **Publisher** | Posts approved variants as Trial Reels through the Graph API. It uses a resumable upload, so no public URL is needed. **Nothing is posted without your approval.** |
| **Analyst** | Pulls insights and turns them into a score, an estimated retention curve, and weak spots and winning points placed on the reel's own timeline. |
| **Optimizer** | Updates how well each setting is doing and feeds that back to the Strategist. |

### What a variant can change

| Setting | Options |
| --- | --- |
| structure | `hook-stake-payoff` · `fast-cut` · `list-3` · `before-after` · `loop-story` |
| hook | one of the 3 hooks in the brief |
| pace | `slow` (cut every 2.6s) · `medium` (1.6s) · `fast` (0.8s) |
| textStyle | `bold-center` · `subtitle` · `kinetic` (word by word) |
| open | `motion-punch` · `text-card` · `mid-action` (cold open on the payoff) |
| length | 8s · 15s · 25s |
| captions | `standard` (on-screen cards) · `word-pop` (word-synced, hero word behind your head) |

### How it learns

- **Generation 0** makes one reel per structure and holds every other setting
  fixed, so the first round measures structure on its own.
- **Later generations** keep the current champion and add copies of it with
  **exactly one setting changed**. Any difference between two such reels can be
  pinned on that one setting.
- **The rest of each batch** is exploration, drawn from what has scored well so
  far (Thompson sampling per setting).

**Score**: each reel is compared with your own median, as a weighted log2 ratio.
0 means typical and +1 means twice as good. The weights are:

| Metric | Weight |
| --- | --- |
| completion (avg watch time ÷ length) | 35% |
| shares per reach | 25% |
| saves per reach | 15% |
| views | 15% |
| likes per reach | 10% |

### Weak spots and winning points

![Variant detail](docs/detail.png)

- **Measured:** sibling comparisons. For example, *"hook #2 beat hook #1:
  +33% completion, identical except for the hook."*
- **Measured:** engagement compared with your median, such as shares, saves,
  comments and views.
- **Estimated:** where viewers leave. The Instagram API gives the *average*
  watch time, not the per-second retention graph you see in the app. The
  engine fits a drop-off curve to that number and maps it onto the reel's own
  segments ("average viewer is gone by 6.1s, during Beat 2"). The dashboard
  labels these as estimates.

## Setup

```bash
git clone https://github.com/Sentino2/Reels-Lab.git && cd Reels-Lab
./scripts/setup.sh
```

`setup.sh` installs the dependencies and copies the Instagram skills into
`~/.claude/skills/`, so `/ig-reel` works everywhere. It also seeds
`~/.claude/instagram/voice.md` and creates `.env`.

### Connect Instagram

You need a **Professional** account (Business or Creator) linked to a Meta app.

1. At [developers.facebook.com](https://developers.facebook.com), create an app
   and add the **Instagram** product.
   - "API setup with Instagram login" is the simplest option. Set
     `IG_GRAPH_HOST=graph.instagram.com`.
2. Grant these permissions:
   - `instagram_business_basic`
   - `instagram_business_content_publish`
   - `instagram_business_manage_insights`

   With Facebook Login, the equivalents are `instagram_basic`,
   `instagram_content_publish` and `instagram_manage_insights`.
3. Generate a **long-lived token** and paste it into `.env` as
   `IG_ACCESS_TOKEN`. That's all; your account id is looked up from the token.
4. Run `npm run engine -- sync` and check that your username appears in the
   dashboard.

Trial reels are created with
`trial_params={"graduation_strategy":"MANUAL"}`. You graduate winners to your
followers in the Instagram app. Set `IG_TRIAL_GRADUATION=SS_PERFORMANCE` to let
Instagram do it automatically.

### No Meta token? Manual mode

The token is optional. Without it, the engine runs in **manual mode**: it still
writes, renders and learns, but you do the two steps that need Instagram.

1. **Post by hand.** Open a reel in the dashboard and work through its
   **Post it yourself** panel:
   - Download the reel and copy its caption.
   - In the Instagram app, go to **+ → Reel**, add the video and caption, turn
     on **Trial**, and share.
   - Press **Mark as posted**. Pasting the reel's link is optional.
2. **Type in the numbers.** After 24–72 h, open the reel in the app →
   **View insights**. Enter the views, accounts reached, likes, comments,
   shares, saves, average watch time and skip rate, then press
   **Save & analyze**.

The skip rate (viewers who swiped away in the first 3 s) is only shown in the
app, not in the API, so manual mode gets it and uses it to judge the hook. You
can enter a reel's numbers again later; the newest ones count.

The same two steps from the terminal:

```bash
npm run engine -- posted <variant id> --link https://www.instagram.com/reel/…
npm run engine -- record <variant id> --views 812 --reach 790 --likes 40 --comments 3 --shares 6 --saves 9 --avg-watch 7.4 --skip 38
```

### Your media

Pull an iCloud shared link straight in. This downloads the originals into
`media/inbox/<album>/` and ingests them:

```bash
npm run engine -- icloud https://share.icloud.com/photos/<id> [more links…] [--folder gym]
```

Or drop photos and videos into `media/inbox/` yourself. Subfolders become tags:
for example, `media/inbox/gym/` tags its clips `gym`, and a brief with
`"mediaTags": ["gym"]` prefers them. HEIC photos and HEVC videos are converted
automatically, with `sips` on macOS or `pip install pillow-heif` as the
fallback.

## Voice Studio

Open **http://localhost:4321/studio**. It's for recording voiceovers that come out already cut.

1. Pick a brief. The teleprompter shows every line, all three hooks included,
   so each variant can use any hook from the same take.
2. Press **Test level** and speak until your peaks sit in the green zone
   (−12 to −6 dB). Then press **Record** and read top to bottom. If you flub a
   line, pause and say it again: **the last clean pass of each line is kept**.
3. When you stop, the take is uploaded and cut automatically by
   `studio/process.py`:
   - It masters the audio: high-pass, de-noise, compression, then loudness to
     −16 LUFS.
   - It transcribes word by word with Whisper and snaps each word start to the
     waveform, because Whisper tends to start words about 0.1 s early.
   - It matches the words to your script and keeps the last pass of each line.
     Misheard words are fixed to the script's spelling but keep their spoken
     timing.
   - It shortens long pauses.
4. The result card shows the waveform with word marks and how well each line
   matched. From then on, every variant of that brief is timed to this voice:
   segments follow the spoken lines and captions land on the exact frame of
   each word.

Takes are never overwritten (`studio/takes/<brief>/`), and you can re-cut any
of them. All of it stays on your machine and is gitignored. The method follows
the principles of
[shortform-edit-kit](https://github.com/JasperKallfelz/shortform-edit-kit);
the code here is written from scratch.

### Word-pop captions

These follow the "word behind your head" style:
- **Captions:** Inter Bold at about 7% of the frame width, at most three words
  at a time, each word appearing on the frame you say it. They stay between 15%
  and 65% of the frame height, clear of Instagram's buttons.
- **Hero word:** each line has one big word in Anton capitals (a word you mark
  `*like this*`, a number, or the strongest name or word). It pops in and isn't
  repeated in the small captions.
- **Behind your head:** on talking-to-camera clips, run `cutout` once to put
  the word behind your head:

  ```bash
  npm run engine -- cutout --media <mediaId>
  ```

  It cuts you out with rembg (birefnet-portrait) and draws the cut-out over
  the hero word.

Whether variants use them is up to you. Both the dashboard and the studio ask
**"Do you want this type of captions?"** with three answers:
- **Yes:** every variant uses word-pop.
- **No:** every variant keeps the standard cards.
- **Test both:** captions become a gene that the trials decide.

You can also answer from the CLI:

```bash
npm run engine -- captions word-pop|standard|test
```

CLI equivalents of the studio:

```bash
npm run engine -- voice-process --brief <id> --take <take-file>
npx tsx scripts/preview.mts <briefId> out/x.mp4 '<genome json>'   # one-off render, FRAMES=a-b for a range
```

Python needs (installed by `setup.sh`): `openai-whisper` (or `faster-whisper`),
`pillow-heif` for iPhone HEIC files, and `rembg` for cut-outs. Point the engine
at that Python with `REEL_PYTHON=/path/to/python` if it isn't `python3`.
`ffmpeg` must be on your PATH.

## Daily loop

```bash
npm run dashboard                      # http://localhost:4321
```

1. In Claude Code, run `/reel-lab <idea>`. It writes the brief with `/ig-reel`
   in your voice and saves it as `briefs/<id>.json`.
2. Prepare the batch:

   ```bash
   npm run engine -- brief briefs/<id>.json
   npm run engine -- ingest
   npm run engine -- cycle --n 5
   ```

   `cycle` writes, plans, edits and renders the variants, then waits for your
   approval.
3. Watch the files in `out/` or in the dashboard. Then press **Approve & post**,
   or run `npm run engine -- publish --approve`.
4. 24 to 72 hours later, read the results and start the next generation:

   ```bash
   npm run engine -- sync && npm run engine -- analyze
   npm run engine -- cycle
   ```

   The next `cycle` is built from what won.

Before connecting your account, run `npm run engine -- demo` and open
`/?mode=demo`. This runs the whole loop on **simulated** numbers, which are kept
in `data/demo.json` and badged as such. Add `--render` to the demo command to
render real files too.

![Render sample](docs/render-sample.jpg)

## Project layout

```
shared/       types + timeline builder (structures → timed segments), used by both sides
remotion/     the Reel composition: MediaLayer (cuts, Ken Burns, punch-in), TextLayer (safe zone), WordPop (word-synced captions)
studio/       process.py (master, transcribe, keep last clean pass, tighten) and cutout.py (rembg matte)
engine/       agents, bus (live events), bandit (optimizer), analysis, Graph API client, server
dashboard/    the live view (vanilla JS, SSE, no build step)
.claude/skills/  the Instagram skill pack (MIT, Jake Schincariol) + reel-lab skill
briefs/       one JSON per idea
voice/        voice.md template (your filled copy is gitignored)
```

## Credits

The Instagram skills in `.claude/skills/ig-*` come from
[Jakeschincariol/instagram-agent-skill](https://github.com/Jakeschincariol/instagram-agent-skill)
under the MIT license. Inter and Anton are bundled under the OFL.
